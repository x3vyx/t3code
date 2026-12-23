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
const RESCAN_EVERY = "30 seconds";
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
    const wake = yield* Queue.sliding<void>(1);
    const dirty = new Set<string>();
    let everything = false;
    let settingsChanged = false;
    let watching = false;

    const bump = SubscriptionRef.update(state, (current) => ({
      ...current,
      revision: current.revision + 1,
    }));
    const read = <A>(run: (signal: AbortSignal) => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (cause) => studioFailure("readLibrary", cause) });

    const onChange = (event: string, name: string | null) => {
      if (name === null) {
        everything = true;
      } else {
        const path = name.replaceAll("\\", "/");
        if (path === CONFIG_FILE || path === REVIEWS_FILE) {
          settingsChanged = true;
        } else if (path.split("/").some(isUnreadFolder)) {
          return;
        } else if (event === "change" && !mediaTypeOf(path)) {
          // A folder reports a change when something in it does, which has its own event.
          return;
        } else {
          dirty.add(index.nearestFolder(parentOf(path)));
        }
      }
      Queue.offerUnsafe(wake, undefined);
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

    const watch = Effect.acquireRelease(
      Effect.sync(() => {
        try {
          const watcher = NodeFS.watch(root, { recursive: true }, onChange);
          watcher.on("error", () => {
            watching = false;
          });
          watching = true;
          return watcher;
        } catch {
          return undefined;
        }
      }),
      (watcher) => Effect.sync(() => watcher?.close()),
    );

    const reloadSettings = Effect.gen(function* () {
      const config = yield* readConfig(root);
      yield* SubscriptionRef.update(state, (current) => ({
        ...current,
        config,
        revision: current.revision + 1,
      }));
      // A file someone is still editing by hand keeps the last reviews that could be read.
      const next = yield* stored.read(root).pipe(Effect.option);
      if (next._tag === "Some") yield* SubscriptionRef.set(reviews, next.value);
    });

    const readChanges = Effect.gen(function* () {
      yield* Queue.take(wake);
      // Let a burst of writes finish, so a folder of frames is read once.
      yield* Effect.sleep("350 millis");
      if (settingsChanged) {
        settingsChanged = false;
        yield* reloadSettings;
      }
      if (!everything && dirty.size === 0) return;
      const folders = [...dirty];
      const full = everything;
      dirty.clear();
      everything = false;
      const [elapsed, result] = yield* read((signal) =>
        full ? index.rescan(signal) : index.refresh(folders, signal),
      ).pipe(Effect.timed);
      if (full || result.changed) yield* bump;
      if (result.unsettled.size > 0) {
        yield* Effect.sync(() => {
          for (const folder of result.unsettled) dirty.add(folder);
          Queue.offerUnsafe(wake, undefined);
        }).pipe(Effect.delay("1 second"), Effect.forkScoped);
      }
      // A folder someone keeps writing to is read again at a pace its size allows.
      const pause = Math.min(15_000, Math.max(400, Duration.toMillis(elapsed) * 4));
      yield* Effect.sleep(Duration.millis(pause));
    });

    const rescanUnwatched = Effect.sync(() => {
      if (watching) return;
      everything = true;
      Queue.offerUnsafe(wake, undefined);
    }).pipe(Effect.delay(RESCAN_EVERY), Effect.forever);

    /** The first folders are worth showing while a large project is still being read. */
    const tellProgress = Effect.gen(function* () {
      for (let pause = 500; ; pause *= 2) {
        yield* Effect.sleep(Duration.millis(pause));
        yield* bump;
        yield* Deferred.succeed(started, undefined);
      }
    });

    yield* Effect.gen(function* () {
      if (platform !== "linux") yield* watch;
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
      for (const folder of scan.unsettled) dirty.add(folder);
      if (dirty.size > 0) Queue.offerUnsafe(wake, undefined);
      yield* SubscriptionRef.update(state, (current) => ({
        ...current,
        revision: current.revision + 1,
        scanning: false,
      }));
      yield* Deferred.succeed(scanned, undefined);
      yield* remember;
      if (platform === "linux" && index.folderCount <= MAX_LINUX_WATCHES) {
        yield* watch;
        // Whatever changed while the first read ran had no watch on it yet.
        onChange("rename", null);
      }
      yield* rescanUnwatched.pipe(Effect.forkScoped);
      return yield* readChanges.pipe(
        Effect.catch((error) => Effect.logWarning("Could not read a media folder.", { error })),
        Effect.forever,
      );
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
