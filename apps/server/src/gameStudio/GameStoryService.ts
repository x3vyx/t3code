import type {
  GameAssetEntry,
  GameStoryEvent,
  GameStoryMessage,
  GameStoryResult,
  GameStoryStep,
  GameStudioError,
  GameStudioStorySubscribeInput,
} from "@t3tools/contracts/gameStudio";
import type { OrchestrationV2StoredEvent } from "@t3tools/contracts/orchestrationV2";
import { truncate } from "@t3tools/shared/String";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as RcMap from "effect/RcMap";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { chatRuns, type RunHead } from "./chatRuns.ts";
import {
  tellStory,
  type StoryAsk,
  type StoryFile,
  type StoryFiles,
  type StoryResult,
  type StoryRun,
  type StoryStep,
} from "./chatStory.ts";
import { findMedia, locate, nameOf, type MediaItem } from "./mediaIndex.ts";
import { extensionOf, isShownMedia, mediaTypeOf } from "./mediaKinds.ts";
import * as MediaLibrary from "./MediaLibrary.ts";
import { StudioMediaUrls } from "./studioMedia.ts";
import { studioFailure, studioPaths } from "./studioPaths.ts";

const DEFAULT_RUNS = 120;
const MAX_RUNS = 4_000;
/** Checkpoints and last replies are saved a while after a turn ends, so it is read again until then. */
const SETTLED_MS = 2 * 60_000;
/** Lets a burst of changes finish, such as a message and the turn it starts. */
const DEBOUNCE_MS = 150;
const MIN_REST_MS = 2_000;
/** Media addresses last an hour at least. */
const RENEW_EVERY = "25 minutes";
const FILES_AT_ONCE = 16;
/** How many new files stand for a turn that has not said yet what it makes. */
const MAX_UNNAMED = 6;
const MAX_TALK = 20;
const MAX_ATTACHMENTS = 12;

const WORK = new Set(["command_execution", "dynamic_tool", "file_change", "subagent"]);

/** Whether an event can change a story. Most only tell how a reply is coming along. */
function matters({ event }: OrchestrationV2StoredEvent) {
  switch (event.type) {
    case "run.created":
    case "run.updated":
    case "checkpoint.captured":
      return true;
    case "message.updated":
      return event.payload.role === "user";
    case "turn-item.updated":
      return WORK.has(event.payload.type);
    default:
      return false;
  }
}

/** What is known of one chat, kept so that telling its story again reads only what is new. */
interface Chat {
  readonly runs: Map<string, { readonly completedAt: string | null; readonly run: StoryRun }>;
  /** Where the paths its turns name lead to, as of a revision of the library. */
  readonly files: Map<string, { readonly file: StoryFile | null; readonly revision: number }>;
  readonly places: Map<string, string | null>;
}

export class GameStoryService extends Context.Service<
  GameStoryService,
  {
    /** What a chat made, step by step, and then each change to it. */
    readonly subscribe: (
      input: GameStudioStorySubscribeInput,
    ) => Stream.Stream<GameStoryEvent, GameStudioError>;
  }
>()("t3/gameStudio/GameStoryService") {}

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const toMessage = (ask: StoryAsk, length: number): GameStoryMessage => ({
  messageId: ask.messageId,
  text: truncate(ask.text, length),
  at: iso(ask.atMs),
  by: ask.by,
  attachments: ask.attachments.slice(0, MAX_ATTACHMENTS),
});

const toStep = (step: StoryStep, results: ReadonlyArray<GameStoryResult>): GameStoryStep => ({
  id: step.id,
  ordinal: step.ordinal,
  ask: step.ask && toMessage(step.ask, 600),
  talk: step.talk.slice(-MAX_TALK).map((message) => toMessage(message, 240)),
  state: step.state,
  startedAt: iso(step.startedMs),
  ...(step.endedMs === null ? {} : { endedAt: iso(step.endedMs) }),
  results,
  others: step.others,
  changedFiles: step.changedFiles,
  reply: truncate(step.reply, 400),
  sources: step.sources,
});

const pathsOf = ({ named, generated, viewed }: StoryRun) => [...named, ...generated, ...viewed];

const toStoryFile = ({ path, size, modifiedMs, createdMs }: MediaItem): StoryFile => ({
  path,
  outside: false,
  size,
  modifiedMs,
  createdMs,
});

const toMediaItem = ({ path, outside, size, modifiedMs, createdMs }: StoryFile): MediaItem => {
  const name = nameOf(path);
  return {
    path: outside ? name : path,
    name,
    directory: outside ? "" : path.slice(0, Math.max(0, path.length - name.length - 1)),
    kind: mediaTypeOf(name)!.kind,
    extension: extensionOf(name),
    size,
    modifiedMs,
    createdMs,
  };
};

const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const paths = yield* studioPaths;
  const libraries = yield* MediaLibrary.MediaLibrary;
  const urls = yield* StudioMediaUrls;
  const threads = yield* Orchestrator.OrchestratorV2;
  const database = yield* chatRuns;
  const chats = yield* RcMap.make({
    lookup: (_chat: { readonly root: string; readonly threadId: string }) =>
      Effect.sync((): Chat => ({ runs: new Map(), files: new Map(), places: new Map() })),
    // Reading a long chat costs hundreds of megabytes, and what is kept of it is small.
    idleTimeToLive: "1 hour",
  });

  const readRuns = Effect.fn("GameStoryService.readRuns")(function* (
    chat: Chat,
    threadId: string,
    root: string,
    heads: ReadonlyArray<RunHead>,
  ) {
    const known = ({ id, completedAt }: RunHead) => {
      const saved = chat.runs.get(id);
      return saved?.completedAt === completedAt ? saved.run : undefined;
    };
    const read = yield* database.read(
      threadId,
      root,
      heads.filter((head) => !known(head)),
    );
    const fresh = new Map(read.map((run) => [run.id, run]));
    const now = yield* Clock.currentTimeMillis;
    const runs = heads.map((head) => {
      const run = fresh.get(head.id) ?? known(head)!;
      const { completedAt } = head;
      if (completedAt !== null && now - Date.parse(completedAt) > SETTLED_MS) {
        chat.runs.set(head.id, { completedAt, run });
      }
      return run;
    });
    return { runs, fresh: read };
  });

  /** Looks up the paths that are new, or that can lead somewhere else than the last time. */
  const findFiles = Effect.fn("GameStoryService.findFiles")(function* (
    chat: Chat,
    library: MediaLibrary.OpenLibrary,
    revision: number,
    runs: ReadonlyArray<StoryRun>,
    fresh: ReadonlyArray<StoryRun>,
  ) {
    const isCurrent = (written: string) => {
      const known = chat.files.get(written);
      if (!known || known.revision === revision) return known !== undefined;
      const { file } = known;
      return (
        file !== null &&
        !file.outside &&
        library.index.find(file.path)?.modifiedMs === file.modifiedMs
      );
    };
    const again = new Set(fresh.flatMap(pathsOf));
    const wanted = new Set(runs.flatMap(pathsOf));
    yield* Effect.forEach(
      [...wanted].filter((written) => again.has(written) || !isCurrent(written)),
      (written) =>
        Effect.promise(async () => {
          const known = library.index.findWritten(written);
          const file =
            known && isShownMedia(known.name)
              ? toStoryFile(known)
              : await findMedia(library.root, written);
          chat.files.set(written, { file, revision });
        }),
      { concurrency: FILES_AT_ONCE, discard: true },
    );
    yield* Effect.forEach(
      new Set(fresh.flatMap(({ places }) => places)),
      (written) =>
        Effect.promise(async () => {
          chat.places.set(written, await locate(library.root, written));
        }),
      { concurrency: FILES_AT_ONCE, discard: true },
    );
  });

  const filesOf = Effect.fn("GameStoryService.filesOf")(function* (
    chat: Chat,
    { index, state }: MediaLibrary.OpenLibrary,
  ) {
    const { config } = yield* SubscriptionRef.get(state);
    return {
      find: (written) => chat.files.get(written)?.file ?? null,
      hasFolder: (folder) => index.hasFolder(folder),
      countNamed: (names) => index.countNamed(names),
      writtenIn: (folder, fromMs, toMs) => {
        const directory = chat.places.has(folder) ? chat.places.get(folder) : folder;
        if (directory === null || directory === undefined) return [];
        return index
          .siblings(`${directory}/`)
          .filter(
            ({ name, modifiedMs, createdMs }) =>
              isShownMedia(name) &&
              [modifiedMs, createdMs].some((at) => at >= fromMs && at <= toMs),
          )
          .map(toStoryFile);
      },
      writtenSince: (fromMs) =>
        index
          .writtenSince(fromMs, config)
          .filter(({ name }) => isShownMedia(name))
          .slice(0, MAX_UNNAMED)
          .map(toStoryFile),
    } satisfies StoryFiles;
  });

  /** What the client needs to show one result, and an address when it is not in the workspace. */
  const toResult = Effect.fn("GameStoryService.toResult")(function* (
    library: MediaLibrary.OpenLibrary,
    result: StoryResult,
  ) {
    const { role, variants } = result;
    if (!result.outside) {
      const [asset, ...others] = yield* library.entries(
        [result, ...variants].map((file) => library.index.find(file.path) ?? toMediaItem(file)),
      );
      return { asset: asset!, role, variants: others } satisfies GameStoryResult;
    }
    const { dir, base } = path.parse(path.normalize(result.path));
    const [asset] = yield* library.entries([toMediaItem(result)], dir);
    const { relativeUrl } = yield* urls.issue(dir, base);
    // Each address is for one file, so the other sizes of a picture kept elsewhere are left out.
    const none: ReadonlyArray<GameAssetEntry> = [];
    return { asset: asset!, role, variants: none, mediaUrl: relativeUrl } satisfies GameStoryResult;
  });

  const subscribe = Effect.fn("GameStoryService.subscribe")(function* (
    input: GameStudioStorySubscribeInput,
  ) {
    const { threadId } = input;
    const limit = input.limit ?? DEFAULT_RUNS;
    const root = yield* paths.root(input.cwd);
    const library = yield* libraries.open(root);
    const chat = yield* RcMap.get(chats, { root, threadId });
    // The links between steps depend on the folders a project has, so most of them come first.
    const foldersRead = library.scanned.pipe(Effect.timeoutOption("5 seconds"));
    const failed = (cause: unknown) => studioFailure("followChat", cause);
    const afterSequence = yield* threads
      .getThreadEventSequence(threadId)
      .pipe(Effect.mapError(failed));

    let start: { readonly ordinal: number; readonly earlier: boolean } | null = null;
    let sent: ReadonlyMap<string, GameStoryStep> | null = null;
    let revision = -1;
    let restUntil = 0;

    /** The story as it is now, which always starts at the same turn. */
    const tell = Effect.fn("GameStoryService.tell")(function* () {
      let heads = yield* database.heads(
        threadId,
        start?.ordinal ?? 0,
        start ? MAX_RUNS : limit + 1,
      );
      if (!start) {
        const earlier = heads.length > limit;
        heads = heads.slice(-limit);
        start = { ordinal: earlier ? heads[0]!.ordinal : 0, earlier };
      }
      const [{ runs, fresh }] = yield* Effect.all(
        [readRuns(chat, threadId, root, heads), foldersRead],
        { concurrency: 2 },
      );
      ({ revision } = yield* SubscriptionRef.get(library.state));
      yield* findFiles(chat, library, revision, runs, fresh);
      // A turn that goes on with one from before the first would look like a request without words.
      const first = start.earlier ? runs.findIndex(({ asks }) => asks.length > 0) : 0;
      const steps = tellStory(runs.slice(Math.max(0, first)), yield* filesOf(chat, library));
      return yield* Effect.forEach(
        steps,
        (step) =>
          Effect.map(
            Effect.forEach(step.results, (result) => toResult(library, result)),
            (results) => toStep(step, results),
          ),
        { concurrency: FILES_AT_ONCE },
      );
    });

    const next = Effect.gen(function* () {
      const asked = yield* Clock.currentTimeMillis;
      if (sent) yield* Effect.sleep(Duration.millis(Math.max(DEBOUNCE_MS, restUntil - asked)));
      const [elapsed, steps] = yield* tell().pipe(Effect.timed);
      // A chat at work changes all the time, and a long one takes longer to tell.
      const rest = Math.max(MIN_REST_MS, Duration.toMillis(elapsed) * 10);
      restUntil = (yield* Clock.currentTimeMillis) + rest;
      const last = sent;
      const told = new Map(steps.map((step) => [step.id, step]));
      sent = told;
      return {
        whole: last === null,
        steps: last ? steps.filter((step) => !Equal.equals(last.get(step.id), step)) : steps,
        removed: last ? [...last.keys()].filter((id) => !told.has(id)) : [],
        earlier: start?.earlier ?? false,
      } satisfies GameStoryEvent;
    });

    const changes = Stream.mergeAll(
      Array.of<Stream.Stream<unknown, GameStudioError>>(
        Stream.tick(RENEW_EVERY),
        threads
          .streamStoredEventsFrom({ threadId, afterSequence })
          .pipe(Stream.filter(matters), Stream.mapError(failed)),
        SubscriptionRef.changes(library.state).pipe(
          Stream.filter((state) => state.revision !== revision),
        ),
      ),
      { concurrency: "unbounded" },
    );
    return changes.pipe(
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.mapEffect(() => next),
      Stream.filter(({ whole, steps, removed }) => whole || steps.length + removed.length > 0),
    );
  });

  return GameStoryService.of({ subscribe: (input) => Stream.unwrap(subscribe(input)) });
});

export const layer = Layer.effect(GameStoryService, make);
