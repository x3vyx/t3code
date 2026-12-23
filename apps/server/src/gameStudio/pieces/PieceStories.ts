import type { GameStudioError } from "@t3tools/contracts/gameStudio";
import type {
  GameStudioPieceReadInput,
  GameStudioPieceStoryResult,
  StudioPieceStep,
} from "@t3tools/contracts/studioPieces";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { namedIn } from "../chatMentions.ts";
import { chatRuns } from "../chatRuns.ts";
import { toStoryMessage, type StoryAsk } from "../chatStory.ts";
import { nameOf } from "../mediaIndex.ts";
import * as MediaLibrary from "../MediaLibrary.ts";
import { studioFailure, studioPaths } from "../studioPaths.ts";
import { TOOL_RECIPES } from "../tools/catalog.ts";
import { toolMentions } from "../tools/searchScripts.ts";
import { findPiece, plainName, type FoundPiece } from "./findPieces.ts";
import { projectFolders } from "./projectFolders.ts";

/** The first request and the last ones tell how a piece came to be. */
const MAX_STEPS = 12;
const MAX_NAMES = 40;
/** The search finds parts of words, of three letters at least. */
const MIN_NAME = 3;
const MAX_REPLIES = 400;
const MAX_FILES = 6;
const MAX_ASK = 1_200;
const MAX_RUNS = 4_000;
/** How many turns can lie between a reply and the request it answers. */
const MAX_BACK = 12;
const MAX_COMMANDS = 3_000;

export class PieceStories extends Context.Service<
  PieceStories,
  {
    /** The requests that led to a piece, as the chats of its project have them. */
    readonly read: (
      input: GameStudioPieceReadInput,
    ) => Effect.Effect<GameStudioPieceStoryResult, GameStudioError>;
  }
>()("t3/gameStudio/pieces/PieceStories") {}

interface Reply {
  readonly runId: string;
  readonly threadId: string;
  readonly chat: string;
  readonly text: string;
}

const NOTHING: GameStudioPieceStoryResult = { steps: [], left: 0, madeWith: [] };

function searchFor({ folders, versions }: FoundPiece) {
  const names = [...folders.map(nameOf), ...versions.map(({ file }) => plainName(file.name))];
  return [...new Set(names)]
    .filter((name) => name.length >= MIN_NAME)
    .slice(0, MAX_NAMES)
    .map((name) => `"${name.replaceAll('"', '""')}"`)
    .join(" OR ");
}

const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const paths = yield* studioPaths;
  const libraries = yield* MediaLibrary.MediaLibrary;
  const chats = yield* chatRuns;
  const toolsIn = toolMentions();

  const projectsAt = Effect.fn("PieceStories.projectsAt")(function* (root: string) {
    const projects = yield* sql<{ readonly id: string; readonly folder: string }>`
      SELECT project_id AS id, workspace_root AS folder
      FROM projection_projects WHERE deleted_at IS NULL
    `;
    return projects.flatMap(({ id, folder }) => (path.relative(root, folder) === "" ? id : []));
  });

  /** The replies that could be about a piece, newest first. */
  const repliesWith = (search: string, projects: ReadonlyArray<string>) =>
    sql<Reply>`
      SELECT messages.run_id AS "runId", messages.thread_id AS "threadId", threads.title AS chat,
        json_extract(messages.payload_json, '$.text') AS text
      FROM orchestration_v2_message_search AS search
      JOIN orchestration_v2_projection_messages AS messages ON messages.rowid = search.rowid
      JOIN orchestration_v2_projection_threads AS threads
        ON threads.thread_id = messages.thread_id
      WHERE orchestration_v2_message_search MATCH ${search}
        AND messages.role = 'assistant' AND messages.run_id IS NOT NULL
        AND threads.project_id IN ${sql.in(projects)}
      ORDER BY messages.created_at DESC
      LIMIT ${MAX_REPLIES}
    `;

  const commandsOf = (runIds: ReadonlyArray<string>) =>
    sql<{ readonly input: string }>`
      SELECT substr(json_extract(payload_json, '$.input'), 1, 1000) AS input
      FROM orchestration_v2_projection_turn_items
      WHERE run_id IN ${sql.in(runIds)} AND type = 'command_execution'
        AND json_extract(payload_json, '$.input') IS NOT NULL
      LIMIT ${MAX_COMMANDS}
    `;

  /** The files of a piece that a reply names, as the project has them. */
  const filesIn = (root: string, { folders, items }: FoundPiece, text: string) => {
    const own = new Set(items.map((item) => item.path));
    const { media, places } = namedIn(text);
    const inProject = (written: string) =>
      path.relative(root, path.resolve(root, written)).replaceAll(path.sep, "/");
    const isInside = (at: string) =>
      own.has(at) || folders.some((folder) => at === folder || at.startsWith(`${folder}/`));
    const files = [...media].map(inProject).filter(isInside);
    return files.length > 0 || [...places].map(inProject).some(isInside) ? files : null;
  };

  /** The request behind each of some turns of a chat, which can be a few turns earlier. */
  const asksBehind = Effect.fn("PieceStories.asksBehind")(function* (
    threadId: string,
    runIds: ReadonlySet<string>,
  ) {
    const heads = yield* chats.heads(threadId, 0, MAX_RUNS);
    const places = new Map(heads.map(({ id }, index) => [id, index]));
    const near = new Set<string>();
    for (const runId of runIds) {
      const at = places.get(runId) ?? -1;
      for (const { id } of heads.slice(Math.max(0, at - MAX_BACK), at + 1)) near.add(id);
    }
    const asks = yield* chats.asks([...near]);
    const askBehind = (runId: string) => {
      for (let at = places.get(runId) ?? -1, back = 0; at >= 0 && back <= MAX_BACK; back++) {
        const { id, continues } = heads[at]!;
        const ask = asks.get(id)?.[0];
        if (ask) return ask;
        const from = continues === null ? undefined : places.get(continues);
        at = from !== undefined && from < at ? from : at - 1;
      }
      return undefined;
    };
    return new Map([...runIds].map((runId) => [runId, askBehind(runId)]));
  });

  const read = Effect.fn("PieceStories.read")(
    function* ({ cwd, id }: GameStudioPieceReadInput) {
      const root = yield* paths.root(cwd);
      const library = yield* libraries.open(root);
      yield* library.known.pipe(Effect.timeoutOption("5 seconds"));
      const { shelves } = yield* projectFolders(library);
      const piece = findPiece(shelves, id);
      const search = piece && searchFor(piece);
      const projects = yield* projectsAt(root);
      if (!piece || !search || projects.length === 0) return NOTHING;

      interface Step extends Pick<StudioPieceStep, "chat"> {
        readonly threadId: string;
        readonly ask: StoryAsk;
        readonly files: Set<string>;
        readonly runs: Set<string>;
      }
      const steps = new Map<string, Step>();
      const about = (yield* repliesWith(search, projects)).flatMap((reply) => {
        const files = filesIn(root, piece, reply.text);
        return files ? { ...reply, files } : [];
      });
      for (const [threadId, replies] of Map.groupBy(about, (reply) => reply.threadId)) {
        const asks = yield* asksBehind(threadId, new Set(replies.map(({ runId }) => runId)));
        for (const { chat, files, runId } of replies) {
          const ask = asks.get(runId);
          if (!ask) continue;
          const step: Step = steps.get(ask.messageId) ?? {
            threadId,
            chat,
            ask,
            files: new Set(),
            runs: new Set(),
          };
          for (const file of files) step.files.add(file);
          step.runs.add(runId);
          steps.set(ask.messageId, step);
        }
      }

      // What was asked for after its last file was written did not make it.
      const madeMs = Math.max(
        ...piece.items.map(({ createdMs, modifiedMs }) => Math.max(createdMs, modifiedMs)),
      );
      const all = [...steps.values()]
        .filter(({ ask }) => ask.atMs < madeMs)
        .toSorted((a, b) => a.ask.atMs - b.ask.atMs);
      const shown = all.length > MAX_STEPS ? [all[0]!, ...all.slice(1 - MAX_STEPS)] : all;
      const runIds = shown.flatMap(({ runs }) => [...runs]);
      const commands = runIds.length > 0 ? yield* commandsOf(runIds) : [];
      const used = toolsIn(commands.map(({ input }) => input).join("\n"));
      return {
        steps: yield* Effect.forEach(shown, ({ threadId, chat, ask, files }) =>
          Effect.map(
            library.entries(
              [...files].flatMap((file) => library.index.find(file) ?? []).slice(0, MAX_FILES),
            ),
            (entries) => ({
              threadId: ThreadId.make(threadId),
              chat: chat.slice(0, 300),
              ask: toStoryMessage(ask, MAX_ASK),
              files: entries,
            }),
          ),
        ),
        left: all.length - shown.length,
        madeWith: TOOL_RECIPES.flatMap((tool) => (used.has(tool.id) ? tool.name : [])),
      };
    },
    Effect.scoped,
    NodeSqliteClient.readOnly,
    Effect.catchTags({
      SqlError: (cause) => Effect.fail(studioFailure("readPieceStory", cause)),
    }),
  );

  return PieceStories.of({ read });
});

export const layer = Layer.effect(PieceStories, make);
