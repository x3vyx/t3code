import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { chatRuns } from "../../chatRuns.ts";
import { isShownMedia } from "../../mediaKinds.ts";
import * as MediaLibrary from "../../MediaLibrary.ts";
import { studioFailure } from "../../studioPaths.ts";
import { codeNames, isCode } from "./codeNames.ts";
import { writtenSince } from "./projectFiles.ts";
import type { AgentWork } from "./prompts.ts";

const EARLIER_TURNS = 3;
const MAX_EARLIER = 300;
const MAX_ASK = 4_000;
const MAX_REPLY = 3_000;
const MAX_FILES = 80;
const MAX_CODE_FILES = 24;
const MAX_CODE_NAMES = 160;
const MAX_CODE_SIZE = 400_000;
const MAX_MADE = 40;
/** What a person can open, beside pictures and sounds. */
const PAGE = /\.(?:html?|pdf|docx|exe|apk|zip)$/iu;

interface ChangedFile {
  readonly path: string;
  readonly kind?: string;
  readonly additions?: number;
}

export interface ChatTurn {
  readonly run: OrchestrationV2Run;
  readonly title: string;
  /** The folder its agent works in, which may be a checkout of its own. */
  readonly checkout: string;
}

export interface ChatWork {
  readonly work: AgentWork;
  /** Pictures, sounds and pages it made, which show what a task came to. */
  readonly results: ReadonlyArray<string>;
}

/** Reads what a chat did in one of its turns, short enough for a small model. */
export const chatWork = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const libraries = yield* MediaLibrary.MediaLibrary;
  const turns = yield* chatRuns;

  const asksOf = Effect.fn("ChatWork.asksOf")(function* ({
    threadId,
    ordinal,
    id,
  }: OrchestrationV2Run) {
    const heads = yield* turns.heads(
      threadId,
      Math.max(1, ordinal - EARLIER_TURNS),
      2 * EARLIER_TURNS,
    );
    const before = heads.filter((head) => head.ordinal < ordinal);
    const asks = yield* turns.asks([...before.map((head) => head.id), id]);
    const textsOf = (runId: string) => (asks.get(runId) ?? []).map(({ text }) => text.trim());
    return {
      asks: textsOf(id).map((text) => text.slice(0, MAX_ASK)),
      earlier: before
        .flatMap((head) => textsOf(head.id))
        .slice(-EARLIER_TURNS)
        .map((text) => text.slice(0, MAX_EARLIER)),
    };
  });

  /** Its checkpoint has every file. Without one, these are those it changed with its own tools. */
  const changedIn = (runId: string) =>
    sql<ChangedFile>`
      SELECT json_extract(file.value, '$.path') AS path,
        json_extract(file.value, '$.kind') AS kind,
        json_extract(file.value, '$.additions') AS additions
      FROM orchestration_v2_projection_checkpoints, json_each(payload_json, '$.files') AS file
      WHERE run_id = ${runId} AND status = 'ready'
      UNION
      SELECT coalesce(json_extract(change.value, '$.path'), json_extract(payload_json, '$.fileName')),
        NULL, NULL
      FROM orchestration_v2_projection_turn_items AS item
        LEFT JOIN json_each(payload_json, '$.changes') AS change
      WHERE run_id = ${runId} AND item.type = 'file_change'
    `;

  /** A project without git has no checkpoints, nor has a turn before its end. */
  const isSaved = (runId: string) =>
    sql`
      SELECT 1 FROM orchestration_v2_projection_checkpoints
      WHERE run_id = ${runId} AND status = 'ready'
      LIMIT 1
    `.pipe(Effect.map((rows) => rows.length > 0));

  const checklistOf = (runId: string) =>
    sql<{ readonly text: string; readonly status: string }>`
      SELECT json_extract(step.value, '$.text') AS text, json_extract(step.value, '$.status') AS status
      FROM orchestration_v2_projection_plans, json_each(payload_json, '$.steps') AS step
      WHERE run_id = ${runId} AND kind = 'todo_list'
    `;

  const replyOf = (runId: string) =>
    sql<{ readonly text: string }>`
      SELECT json_extract(payload_json, '$.text') AS text
      FROM orchestration_v2_projection_messages
      WHERE run_id = ${runId} AND role = 'assistant' AND json_extract(payload_json, '$.text') <> ''
      ORDER BY created_at DESC
      LIMIT 1
    `.pipe(Effect.map(([reply]) => reply?.text ?? ""));

  /** Tools and scripts write most pictures and sounds, which no chat lists. */
  const mediaSince = Effect.fn("ChatWork.mediaSince")(
    function* (checkout: string, fromMs: number) {
      const library = yield* libraries.open(checkout);
      yield* library.scanned.pipe(Effect.timeoutOption("5 seconds"));
      const { config } = yield* SubscriptionRef.get(library.state);
      return library.index
        .writtenSince(fromMs, config)
        .filter(({ name }) => isShownMedia(name))
        .map((item) => item.path);
    },
    Effect.scoped,
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );

  const namesIn = Effect.fn("ChatWork.namesIn")(function* (
    checkout: string,
    files: ReadonlyArray<string>,
  ) {
    const names = yield* Effect.forEach(
      files.filter(isCode).slice(0, MAX_CODE_FILES),
      Effect.fnUntraced(
        function* (file) {
          const absolute = path.resolve(checkout, file);
          const { size } = yield* fs.stat(absolute);
          return Number(size) > MAX_CODE_SIZE ? [] : codeNames(yield* fs.readFileString(absolute));
        },
        Effect.orElseSucceed((): ReadonlyArray<string> => []),
      ),
      { concurrency: 4 },
    );
    return [...new Set(names.flat())].slice(0, MAX_CODE_NAMES);
  });

  /** What was asked, before anything of it is made. */
  const begun = Effect.fn("ChatWork.begun")(function* ({ run, title }: ChatTurn) {
    const { asks, earlier } = yield* asksOf(run);
    const work: AgentWork = {
      chat: earlier.length > 0 ? title : "",
      earlier,
      asks,
      checklist: [],
      files: [],
      code: [],
      reply: "",
    };
    return work;
  });

  const done = Effect.fn("ChatWork.done")(
    function* ({ run, title, checkout }: ChatTurn) {
      const { asks, earlier } = yield* asksOf(run);
      const relative = (file: string) => {
        const inside = path.relative(checkout, path.resolve(checkout, file));
        return inside.replaceAll(path.sep, "/");
      };
      const changed = new Map<string, ChangedFile>();
      for (const file of yield* changedIn(run.id)) {
        const place = relative(file.path);
        if (/^(?:\.\.|\.t3\/|\.git\/)/u.test(place) || path.isAbsolute(place)) continue;
        if (!changed.has(place) || file.kind) changed.set(place, file);
      }
      const startedMs = DateTime.toEpochMillis(run.startedAt ?? run.requestedAt);
      if (!(yield* isSaved(run.id))) {
        // What a command wrote is in no list of the chat.
        const byDate = yield* Effect.promise(() => writtenSince(checkout, startedMs));
        for (const place of byDate) {
          if (!changed.has(place) && !isShownMedia(place)) changed.set(place, { path: place });
        }
      }
      const written = yield* mediaSince(checkout, startedMs);
      const media = written.filter((file) => !changed.has(file));
      const [reply, checklist, code] = yield* Effect.all(
        [replyOf(run.id), checklistOf(run.id), namesIn(checkout, [...changed.keys()])],
        { concurrency: "unbounded" },
      );
      // The folder of the project says nothing and stands in most paths an agent writes.
      const places = [checkout, checkout.replaceAll("\\", "/")].flatMap((place) => [
        `${place}\\`,
        `${place}/`,
      ]);
      const shorten = (text: string) =>
        places.reduce((shorter, place) => shorter.replaceAll(place, ""), text);
      const work: AgentWork = {
        chat: title,
        earlier: earlier.map(shorten),
        asks: asks.map(shorten),
        checklist,
        files: [
          ...[...changed].map(([place, { kind, additions }]) =>
            kind ? `${place} (${kind}${additions ? `, ${additions} lines` : ""})` : place,
          ),
          ...media,
        ].slice(0, MAX_FILES),
        code,
        reply: shorten(reply).slice(0, MAX_REPLY),
      };
      const pages = [...changed.keys()].filter((file) => PAGE.test(file) || isShownMedia(file));
      return { work, results: [...media, ...pages].slice(0, MAX_MADE) } satisfies ChatWork;
    },
    NodeSqliteClient.readOnly,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(studioFailure("readChat", cause)) }),
  );

  return { begun, done };
});
