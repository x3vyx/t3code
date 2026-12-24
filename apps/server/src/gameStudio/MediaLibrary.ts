// oxlint-disable effecttsgo/node-builtin-import -- A recursive watch needs native names to skip dependency folders before queueing.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  GameAssetConfig,
  GameStudioError,
  type GameAssetEntry,
  type GameReview,
  type GameStudioReviewUpdateInput,
} from "@t3tools/contracts/gameStudio";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { DiskTurns } from "./diskTurns.ts";
import { projectConfig } from "./GameStudioProjectConfig.ts";
import { MediaIndex, parentOf, type MediaItem } from "./mediaIndex.ts";
import { extensionOf, isUnreadFolder, mediaTypeOf } from "./mediaKinds.ts";
import { probeFile, type MediaFacts } from "./mediaProbe.ts";
import { rememberedMedia } from "./rememberedMedia.ts";
import { studioFailure } from "./studioPaths.ts";
import { REVIEWS_FILE, reviseReview, studioReviews } from "./studioReviews.ts";

const CONFIG_FILE = ".t3/game-studio.json";
/** Node watches one folder at a time on Linux; past this many, the tree is read again instead. */
const MAX_LINUX_WATCHES = 5_000;
const LOOK_AFTER_WATCHES_EVERY = "30 seconds";
/** A branch rests this many times what reading it took, so a project of any size costs a tenth. */
const REST_FACTOR = 10;
const FULL_REST_FACTOR = 20;
/** On a busy computer even a small read takes long, which is no reason to rest after it. */
const MAX_REST_PER_NAME_MS = 2;
/** A branch nobody wrote to for this long is worth reading in full, and one that never rests too. */
const QUIET_FOR = "15 seconds";
const MAX_WAITS_FOR_QUIET = 20;
/** More folders than this at the top of a project are looked at now and then instead. */
const MAX_BRANCH_WATCHES = 200;
/**
 * Node looks up the whole path of every change, so a watch costs half a core while a build is
 * copied, and loses most names even so. That branch goes unwatched this long, and is checked.
 */
const UNWATCHED_FOR = "1500 millis";
const MAX_FACTS = 50_000;
/** A project with fewer files and folders opens at once anyway. */
const MIN_REMEMBERED = 800;
/** A longer list takes about as long to keep as to read again. */
const MAX_REMEMBERED = 200_000;

const decodeConfig = Schema.decodeUnknownEffect(GameAssetConfig);

interface LibraryState {
  /** Moves whenever a listing could read differently. */
  readonly revision: number;
  readonly scanning: boolean;
  readonly config: GameAssetConfig;
}

/**
 * A folder at the top of the project with all that is in it, or the files beside those. Each is
 * read at its own pace, so a picture in one does not wait for the builds someone copies in another.
 */
interface Branch {
  readonly dirty: Set<string>;
  /** Its folders may have changed in ways no watch gave a name to. */
  isShuffled: boolean;
  isReading: boolean;
  /** A file may have been written again in a folder that shows no sign of it. */
  isDoubted: boolean;
  isReadInFull: boolean;
  /** Moves with each change that had a name. */
  changes: number;
}

export interface OpenLibrary {
  readonly root: string;
  readonly index: MediaIndex;
  readonly state: SubscriptionRef.SubscriptionRef<LibraryState>;
  readonly reviews: SubscriptionRef.SubscriptionRef<ReadonlyArray<GameReview>>;
  /** Completes when every folder has been read once. */
  readonly scanned: Effect.Effect<void>;
  /** Completes when every folder is known, from now or from the last time. */
  readonly known: Effect.Effect<void>;
  /** Completes soon, when there is something to show. A later revision has the rest. */
  readonly started: Effect.Effect<void>;
  /** `folder` is where the items are, when that is not the workspace. */
  readonly entries: (
    items: ReadonlyArray<MediaItem>,
    folder?: string,
  ) => Effect.Effect<ReadonlyArray<GameAssetEntry>>;
  /** Reads a folder now instead of when the watcher reports it, for a file the Studio wrote. */
  readonly wrote: (relativePath: string) => Effect.Effect<void>;
  readonly saveConfig: (config: GameAssetConfig) => Effect.Effect<void, GameStudioError>;
  readonly updateReview: (
    input: GameStudioReviewUpdateInput,
  ) => Effect.Effect<GameReview | null, GameStudioError>;
}

/** One live index per workspace, shared by every client and agent that looks at it. */
export class MediaLibrary extends Context.Service<
  MediaLibrary,
  {
    /** Takes a root that `studioPaths` accepted. */
    readonly open: (root: string) => Effect.Effect<OpenLibrary, GameStudioError, Scope.Scope>;
    /** Has the root of every library whose settings were saved here. */
    readonly configSaves: PubSub.PubSub<string>;
    /** For work that should not slow down the first read of a project. */
    readonly disk: DiskTurns;
  }
>()("t3/gameStudio/MediaLibrary") {}

const PROBED = new Set<MediaItem["kind"]>(["image", "audio", "video"]);

const make = Effect.gen(function* () {
  const project = yield* projectConfig;
  const stored = yield* studioReviews;
  const platform = yield* HostProcess.Platform;
  const configSaves = yield* PubSub.unbounded<string>();
  const remembered = yield* rememberedMedia;
  const disk = new DiskTurns();

  const readConfig = Effect.fn("MediaLibrary.readConfig")(function* (root: string) {
    const { settings } = yield* project.read(root);
    return yield* decodeConfig(settings.assets ?? {}).pipe(
      Effect.orElseSucceed((): GameAssetConfig => ({})),
    );
  });

  const openLibrary = Effect.fn("MediaLibrary.openLibrary")(function* (root: string) {
    const index = new MediaIndex(root);
    const lastTime = yield* remembered.read(root);
    if (lastTime) index.load(lastTime);
    const state = yield* SubscriptionRef.make<LibraryState>({
      revision: lastTime ? 1 : 0,
      scanning: true,
      config: yield* readConfig(root),
    });
    const reviews = yield* SubscriptionRef.make(
      yield* stored.read(root).pipe(Effect.orElseSucceed((): ReadonlyArray<GameReview> => [])),
    );
    const reviewLock = yield* Semaphore.make(1);
    const scanned = yield* Deferred.make<void>();
    const started = yield* Deferred.make<void>();
    if (lastTime) yield* Deferred.succeed(started, undefined);
    const scope = yield* Effect.scope;
    const settingsChanges = yield* Queue.sliding<void>(1);
    const branches = new Map<string, Branch>();
    const fullReads = yield* Semaphore.make(1);
    const branchesToRead = yield* Queue.unbounded<string>();
    /** By branch, or under null the one for the whole project. */
    const watchers = new Map<string | null, NodeFS.FSWatcher>();
    const unwatched = new Set<string>();
    const branchesToWatch = yield* Queue.unbounded<string>();
    let isWatchedByBranch = false;
    let isCalm = true;

    const bump = SubscriptionRef.update(state, (current) => ({
      ...current,
      revision: current.revision + 1,
    }));
    const read = <A>(run: (signal: AbortSignal) => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (cause) => studioFailure("readLibrary", cause) });

    const branchOf = (folder: string) => {
      const top = folder.split("/", 1)[0]!;
      let branch = branches.get(top);
      if (!branch) {
        branch = {
          dirty: new Set(),
          isShuffled: false,
          isReading: false,
          isDoubted: false,
          isReadInFull: false,
          changes: 0,
        };
        branches.set(top, branch);
      }
      if (!branch.isReading) {
        branch.isReading = true;
        Queue.offerUnsafe(branchesToRead, top);
      }
      return branch;
    };

    /** Much that changes at once has no names. */
    const loseNames = (top: string) => {
      const branch = branchOf(top);
      branch.isShuffled = true;
      branch.isDoubted = true;
    };
    const everyBranch = () => ["", ...index.foldersIn("")];

    const stopWatching = (what: string | null) => {
      watchers.get(what)?.close();
      watchers.delete(what);
    };

    const onChange = (event: string, name: string) => {
      const path = name.replaceAll("\\", "/");
      if (path === CONFIG_FILE || path === REVIEWS_FILE) {
        Queue.offerUnsafe(settingsChanges, undefined);
      } else if (path.split("/").some(isUnreadFolder)) {
        return;
      } else if (event === "change" && !mediaTypeOf(path)) {
        // A folder reports a change when something in it does, which has its own event.
        return;
      } else {
        const folder = index.nearestFolder(parentOf(path));
        const branch = branchOf(folder);
        branch.dirty.add(folder);
        branch.changes++;
        if (event !== "rename" || !index.hasFolder(path)) return;
        // Another folder may have taken its place, of which its own watch says nothing.
        branchOf(path).isShuffled = true;
        stopWatching(path);
      }
    };

    let rememberedRevision: number | undefined;
    const remember = Effect.gen(function* () {
      const { revision } = yield* SubscriptionRef.get(state);
      if (revision === rememberedRevision) return;
      rememberedRevision = revision;
      const size = index.folderCount + index.fileCount;
      if (size >= MIN_REMEMBERED && size <= MAX_REMEMBERED) {
        yield* remembered.write(root, index.save());
      } else if (lastTime) yield* remembered.forget(root);
    });
    // Until everything was read once, half of it would be missing.
    yield* Effect.addFinalizer(() => (rememberedRevision === undefined ? Effect.void : remember));

    const watch = (what: string | null) => {
      try {
        const folder = NodePath.join(root, what ?? "");
        const watcher = NodeFS.watch(folder, { recursive: what !== "" }, (event, name) => {
          if (name === null) onLostNames(what);
          else if (NodePath.isAbsolute(name)) onGone(what);
          else onChange(event, what ? `${what}/${name}` : name);
        });
        watcher.on("error", () => stopWatching(what));
        watchers.set(what, watcher);
      } catch {
        // It is looked after with the others.
      }
    };

    /** One busy branch makes a watch lose names from all it covers, so each gets its own then. */
    const watchBranches = () => {
      for (const top of everyBranch()) {
        if (watchers.has(top) || unwatched.has(top)) continue;
        if (watchers.size < MAX_BRANCH_WATCHES) watch(top);
        loseNames(top);
      }
    };

    const onLostNames = (what: string | null) => {
      isCalm = false;
      stopWatching(what);
      if (what === null) {
        isWatchedByBranch = true;
        watchBranches();
      } else {
        unwatched.add(what);
        loseNames(what);
        Queue.offerUnsafe(branchesToWatch, what);
      }
    };
    /** Windows would say so without end. */
    const onGone = (what: string | null) => {
      stopWatching(what);
      loseNames("");
    };
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const what of watchers.keys()) stopWatching(what);
      }),
    );

    const reloadSettings = Effect.fnUntraced(function* (hasChanged: boolean) {
      const config = yield* readConfig(root);
      // A file someone is still editing by hand keeps the last reviews that could be read.
      const next = yield* stored.read(root).pipe(Effect.option);
      const isNewConfig = !Equal.equals((yield* SubscriptionRef.get(state)).config, config);
      const isNewReviews =
        next._tag === "Some" && !Equal.equals(yield* SubscriptionRef.get(reviews), next.value);
      if (hasChanged || isNewConfig || isNewReviews) {
        yield* SubscriptionRef.update(state, (current) => ({
          ...current,
          config,
          revision: current.revision + 1,
        }));
      }
      if (next._tag === "Some" && (hasChanged || isNewReviews)) {
        yield* SubscriptionRef.set(reviews, next.value);
      }
    });

    /** Rests after a read. Branches with something to read share the time there is. */
    const rest = (elapsed: Duration.Duration, names: number, factor: number) => {
      const reading = [...branches.values()].filter(({ isReading }) => isReading).length;
      const fair = Duration.toMillis(elapsed) * factor * Math.max(1, reading);
      const longest = names * MAX_REST_PER_NAME_MS;
      return Effect.sleep(Duration.millis(Math.max(400, Math.min(fair, longest))));
    };

    const readAgainSoon = (folders: ReadonlySet<string>) =>
      folders.size === 0
        ? Effect.void
        : Effect.sync(() => {
            for (const folder of folders) branchOf(folder).dirty.add(folder);
          }).pipe(Effect.delay("1 second"), Effect.forkIn(scope));

    const onlyWarn = Effect.catch((error: GameStudioError) =>
      Effect.logWarning("Could not read a media folder.", { error }),
    );

    /** Finds the files that were written again in place, which only a look at each one shows. */
    const readInFull = Effect.fnUntraced(function* (top: string, branch: Branch) {
      while (branch.isDoubted) {
        for (let waits = 0, seen = -1; seen !== branch.changes; waits++) {
          if (waits === MAX_WAITS_FOR_QUIET) break;
          seen = branch.changes;
          yield* Effect.sleep(QUIET_FOR);
        }
        branch.isDoubted = false;
        const [elapsed, result] = yield* read((signal) =>
          index.refresh(index.branch(top), signal),
        ).pipe(Effect.timed, fullReads.withPermits(1));
        if (result.changed) yield* bump;
        yield* readAgainSoon(result.unsettled);
        yield* rest(elapsed, result.names, FULL_REST_FACTOR);
      }
    });

    const readBranch = Effect.fnUntraced(function* (top: string, branch: Branch) {
      while (branch.isShuffled || branch.dirty.size > 0) {
        // Let a burst of writes finish, so a folder of frames is read once.
        yield* Effect.sleep("350 millis");
        const { isShuffled } = branch;
        const folders = [...branch.dirty];
        branch.dirty.clear();
        branch.isShuffled = false;
        const lookedAt = isShuffled ? index.branch(top).length : 0;
        const [elapsed, result] = yield* read(async (signal) => {
          const moved = isShuffled ? await index.moved(top, signal) : [];
          return index.refresh([...folders, ...moved], signal);
        }).pipe(Effect.timed);
        if (result.changed) yield* bump;
        if (top === "" && isWatchedByBranch) watchBranches();
        yield* readAgainSoon(result.unsettled);
        if (branch.isDoubted && !branch.isReadInFull) {
          branch.isReadInFull = true;
          yield* readInFull(top, branch).pipe(
            onlyWarn,
            Effect.ensuring(Effect.sync(() => (branch.isReadInFull = false))),
            Effect.forkIn(scope),
          );
        }
        yield* rest(elapsed, lookedAt + result.names, REST_FACTOR);
      }
    });

    const readChanges = Effect.gen(function* () {
      const top = yield* Queue.take(branchesToRead);
      const branch = branches.get(top)!;
      yield* readBranch(top, branch).pipe(
        onlyWarn,
        Effect.andThen(
          Effect.sync(() => {
            branch.isReading = false;
            // A change may have come between the last look and now.
            if (branch.isShuffled || branch.dirty.size > 0) branchOf(top);
          }),
        ),
        Effect.forkIn(scope),
      );
    });

    const watchAgain = Effect.gen(function* () {
      const top = yield* Queue.take(branchesToWatch);
      yield* Effect.sync(() => {
        unwatched.delete(top);
        if (isWatchedByBranch) watchBranches();
      }).pipe(Effect.delay(UNWATCHED_FOR), Effect.forkIn(scope));
    });

    const canWatch = () => platform !== "linux" || index.folderCount <= MAX_LINUX_WATCHES;

    const lookAfterWatches = Effect.gen(function* () {
      yield* Effect.sleep(LOOK_AFTER_WATCHES_EVERY);
      if (isWatchedByBranch) {
        // The settings are in none of the branches.
        yield* reloadSettings(false);
        if (isCalm) {
          isWatchedByBranch = false;
          watch(null);
          for (const what of watchers.keys()) if (what !== null) stopWatching(what);
          for (const top of everyBranch()) branchOf(top).isShuffled = true;
        } else watchBranches();
        isCalm = true;
      } else if (watchers.size === 0) {
        if (canWatch()) watch(null);
        for (const top of everyBranch()) loseNames(top);
      }
    });

    /** The first folders are worth showing while a large project is still being read. */
    const tellProgress = Effect.gen(function* () {
      for (let pause = 500; ; pause *= 2) {
        yield* Effect.sleep(Duration.millis(pause));
        yield* bump;
        yield* Deferred.succeed(started, undefined);
      }
    });

    yield* Effect.gen(function* () {
      if (platform !== "linux") watch(null);
      const firstRead = lastTime
        ? read((signal) => index.rescan(signal))
        : Effect.raceFirst(
            read((signal) => index.scan(signal, () => {})),
            tellProgress,
          );
      const scan = yield* Effect.acquireUseRelease(
        Effect.sync(() => disk.begin()),
        () => firstRead,
        () => Effect.sync(() => disk.end()),
      );
      yield* readAgainSoon(scan.unsettled);
      yield* SubscriptionRef.update(state, (current) => ({
        ...current,
        revision: current.revision + 1,
        scanning: false,
      }));
      yield* Deferred.succeed(scanned, undefined);
      yield* remember;
      if (platform === "linux" && canWatch()) {
        watch(null);
        // Whatever changed while the first read ran had no watch on it yet.
        for (const top of everyBranch()) loseNames(top);
      }
      yield* lookAfterWatches.pipe(Effect.forever, Effect.forkScoped);
      yield* watchAgain.pipe(Effect.forever, Effect.forkScoped);
      yield* Queue.take(settingsChanges).pipe(
        Effect.andThen(Effect.sleep("350 millis")),
        Effect.andThen(reloadSettings(true)),
        Effect.forever,
        Effect.forkScoped,
      );
      return yield* Effect.forever(readChanges);
    }).pipe(
      Effect.catch((error) => Effect.logWarning("Could not read the media library.", { error })),
      Effect.ensuring(Deferred.succeed(scanned, undefined)),
      Effect.forkScoped,
    );

    const facts = new Map<string, MediaFacts>();
    // Runs once for each file of the enclosing listing, which has the span.
    const entry = Effect.fnUntraced(function* (item: MediaItem, folder: string) {
      const file = NodePath.join(folder, item.sequence?.cover ?? item.path);
      const key = `${item.modifiedMs}:${item.size}:${file}`;
      let known = facts.get(key);
      if (!known) {
        known = PROBED.has(item.kind)
          ? yield* Effect.promise(() => probeFile(file, item.extension, item.size))
          : {};
        if (facts.size >= MAX_FACTS) facts.clear();
        facts.set(key, known);
      }
      const { width, height, durationSeconds } = known;
      return {
        relativePath: item.path,
        name: item.name,
        directory: item.directory,
        kind: item.kind,
        extension: extensionOf(item.name),
        sizeBytes: item.size,
        modifiedAt: DateTime.formatIso(DateTime.makeUnsafe(item.modifiedMs)),
        ...(width && height ? { dimensions: { width, height } } : {}),
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        ...(item.sequence
          ? { sequence: { count: item.sequence.count, coverPath: item.sequence.cover } }
          : {}),
      } satisfies GameAssetEntry;
    });

    const library: OpenLibrary = {
      root,
      index,
      state,
      reviews,
      scanned: Deferred.await(scanned),
      known: lastTime ? Effect.void : Deferred.await(scanned),
      started: Effect.raceFirst(Deferred.await(started), Deferred.await(scanned)),
      entries: Effect.fn("MediaLibrary.entries")(function* (items, folder = root) {
        return yield* Effect.forEach(items, (item) => entry(item, folder), { concurrency: 16 });
      }),
      wrote: Effect.fn("MediaLibrary.wrote")(function* (relativePath) {
        const folder = index.nearestFolder(parentOf(relativePath));
        yield* read((signal) => index.refresh([folder], signal, { settled: true })).pipe(
          Effect.ignore,
        );
        yield* bump;
      }),
      saveConfig: Effect.fn("MediaLibrary.saveConfig")(function* (config) {
        yield* project.save(root, { assets: config });
        yield* SubscriptionRef.update(state, (current) => ({
          ...current,
          config,
          revision: current.revision + 1,
        }));
        yield* PubSub.publish(configSaves, root);
      }),
      updateReview: Effect.fn("MediaLibrary.updateReview")(function* (input) {
        return yield* reviewLock.withPermits(1)(
          Effect.gen(function* () {
            // The file is the record: another tool may have written it since it was last read.
            const saved = yield* stored.read(root);
            const { relativePath } = input;
            const review = reviseReview(
              saved.find((candidate) => candidate.relativePath === relativePath),
              input,
              DateTime.formatIso(yield* DateTime.now),
            );
            const others = saved.filter((candidate) => candidate.relativePath !== relativePath);
            const next = review ? [...others, review] : others;
            yield* stored.write(root, next);
            yield* SubscriptionRef.set(reviews, next);
            return review;
          }).pipe(Effect.uninterruptible),
        );
      }),
    };
    return library;
  });

  const libraries = yield* RcMap.make({
    lookup: openLibrary,
    // Closing a panel to look at the chat should not cost another full read.
    idleTimeToLive: "3 minutes",
  });

  return MediaLibrary.of({
    open: Effect.fn("MediaLibrary.open")(function* (root) {
      return yield* RcMap.get(libraries, root);
    }),
    configSaves,
    disk,
  });
});

export const layer = Layer.effect(MediaLibrary, make);
