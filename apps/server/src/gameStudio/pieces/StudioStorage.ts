// oxlint-disable effecttsgo/node-builtin-import -- FileSystem does not say how much of a disk is free.
import * as NodeFSP from "node:fs/promises";

import { GameStudioError } from "@t3tools/contracts/gameStudio";
import type {
  GameStudioCleanUpInput,
  GameStudioCleanUpResult,
  GameStudioStorage,
  GameStudioStorageSubscribeInput,
} from "@t3tools/contracts/studioPieces";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as RcMap from "effect/RcMap";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ProcessRunner from "../../processRunner.ts";
import * as MediaLibrary from "../MediaLibrary.ts";
import { studioPaths } from "../studioPaths.ts";
import { FolderSizes, type FolderSize } from "./folderSizes.ts";
import { projectFolders } from "./projectFolders.ts";
import { SET_ASIDE, setAside, type SetAsideRecord } from "./setAside.ts";
import {
  describeStorage,
  finishedFrom,
  isDraftPlace,
  isInPlace,
  type DraftPlace,
  type StorageLayout,
} from "./storageView.ts";

/** How long the sizes of a project are good for. A larger one is counted less often. */
const FRESH_MS = 3 * 60_000;
const REST_FACTOR = 20;
const TELL_EVERY = "700 millis";
/** Something written this recently may be what an agent works on. */
const RECENT_MS = 10 * 60_000;
const MAX_TRACKED_BYTES = 8 * 1024 * 1024;

export class StudioStorage extends Context.Service<
  StudioStorage,
  {
    /** What each part of a project weighs, while it is counted and after each change. */
    readonly subscribe: (
      input: GameStudioStorageSubscribeInput,
    ) => Stream.Stream<GameStudioStorage, GameStudioError>;
    /** Only for what the user asks for in the app. Agents have no tool that does this. */
    readonly cleanUp: (
      input: GameStudioCleanUpInput,
    ) => Effect.Effect<GameStudioCleanUpResult, GameStudioError>;
  }
>()("t3/gameStudio/pieces/StudioStorage") {}

interface Measured {
  readonly sizes: FolderSizes;
  readonly measuring: boolean;
  readonly freshUntilMs: number;
  /** Moves each time something was cleared away or put back. */
  readonly cleared: number;
}

type Stayed = GameStudioCleanUpResult["stayed"][number];

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths;
  const libraries = yield* MediaLibrary.MediaLibrary;
  const runner = yield* ProcessRunner.ProcessRunner;
  const aside = yield* setAside;
  const serviceScope = yield* Effect.scope;
  const deleting = new Set<string>();

  const projects = yield* RcMap.make({
    lookup: Effect.fn("StudioStorage.openProject")(function* (root: string) {
      const records = yield* aside.read(root);
      for (const record of records) if (record.deleting) yield* deleteForGood(root, record.id);
      return {
        root,
        measured: yield* SubscriptionRef.make<Measured>({
          sizes: new FolderSizes(root, [SET_ASIDE]),
          measuring: false,
          freshUntilMs: 0,
          cleared: 0,
        }),
        records: yield* SubscriptionRef.make<ReadonlyArray<SetAsideRecord>>(records),
        lock: yield* Semaphore.make(1),
        scope: yield* Effect.scope,
      };
    }),
    idleTimeToLive: "10 minutes",
  });
  type Project = Effect.Success<ReturnType<typeof open>>;
  const open = Effect.fn("StudioStorage.open")(function* (cwd: string) {
    const root = yield* paths.root(cwd);
    // The sizes outlive a visit. The library does not, as it goes on reading while it is open.
    return { ...(yield* RcMap.get(projects, root)), library: yield* libraries.open(root) };
  });

  /** Goes on when the user leaves, since a hundred thousand files take a minute. */
  function deleteForGood(root: string, id: string): Effect.Effect<void> {
    const key = `${root}\0${id}`;
    if (deleting.has(key)) return Effect.void;
    deleting.add(key);
    return Effect.gen(function* () {
      const { records } = yield* RcMap.get(projects, root);
      const isGone = yield* aside.remove(root, id).pipe(
        Effect.as(true),
        Effect.catch((error) =>
          Effect.as(Effect.logWarning("Could not delete all of the drafts.", { error }), false),
        ),
      );
      yield* SubscriptionRef.update(records, (current) =>
        current.flatMap((record) => {
          if (record.id !== id) return record;
          return isGone ? [] : { ...record, stuck: true as const };
        }),
      );
    }).pipe(
      Effect.scoped,
      Effect.ensuring(Effect.sync(() => deleting.delete(key))),
      Effect.forkIn(serviceScope),
    );
  }

  const count = Effect.fn("StudioStorage.count")(function* (
    { root, measured }: Project,
    isFirst: boolean,
  ) {
    const sizes = new FolderSizes(root, [SET_ASIDE]);
    const { cleared } = yield* SubscriptionRef.updateAndGet(measured, (current) =>
      isFirst ? { ...current, sizes } : current,
    );
    const tell = SubscriptionRef.update(measured, (current) => ({ ...current }));
    const [elapsed] = yield* Effect.raceFirst(
      Effect.promise((signal) => sizes.measure("", signal, libraries.disk)),
      tell.pipe(Effect.delay(TELL_EVERY), Effect.forever),
    ).pipe(Effect.timed);
    const rest = Math.max(FRESH_MS, Duration.toMillis(elapsed) * REST_FACTOR);
    const freshUntilMs = (yield* Clock.currentTimeMillis) + rest;
    return yield* SubscriptionRef.modify(measured, (current) =>
      // What left while it was counted is in the new numbers or not, depending on when it was read.
      current.cleared === cleared ? [true, { ...current, sizes, freshUntilMs }] : [false, current],
    );
  });

  /** Counts everything, unless that was done a moment ago. The last numbers stay until then. */
  const measure = Effect.fn("StudioStorage.measure")(function* (project: Project) {
    const { measured, scope } = project;
    const now = yield* Clock.currentTimeMillis;
    const due = yield* SubscriptionRef.modify(measured, (current) =>
      current.measuring || now < current.freshUntilMs
        ? [null, current]
        : [{ isFirst: current.freshUntilMs === 0 }, { ...current, measuring: true }],
    );
    if (!due) return;
    yield* count(project, due.isFirst).pipe(
      Effect.repeat({ until: (isCurrent) => isCurrent }),
      Effect.ensuring(
        SubscriptionRef.update(measured, (current) => ({ ...current, measuring: false })),
      ),
      Effect.forkIn(scope),
    );
  });

  const layoutOf = Effect.fn("StudioStorage.layoutOf")(function* (
    library: MediaLibrary.OpenLibrary,
  ) {
    const { approved, config, roles, shelves } = yield* projectFolders(library);
    return {
      roles,
      finishedFrom: finishedFrom(shelves),
      said: new Map(config.folders?.map((folder) => [folder.path, folder])),
      wanted: [...approved, ...(config.scene ? [config.scene] : [])],
    } satisfies StorageLayout;
  });

  const view = Effect.fn("StudioStorage.view")(function* (
    { root, measured, records }: Project,
    layout: StorageLayout,
  ) {
    const { freshUntilMs, sizes } = yield* SubscriptionRef.get(measured);
    const disk = yield* Effect.promise(() => NodeFSP.statfs(root).catch(() => undefined));
    return describeStorage(layout, sizes, {
      measuring: freshUntilMs === 0,
      freeBytes: disk && disk.bavail * disk.bsize,
      setAside: (yield* SubscriptionRef.get(records)).map(({ items, ...record }) => ({
        ...record,
        items: items.map(({ place: _, modifiedMs: __, ...item }) => item),
      })),
    });
  });

  const subscribe = Effect.fn("StudioStorage.subscribe")(function* ({
    cwd,
  }: GameStudioStorageSubscribeInput) {
    const project = yield* open(cwd);
    const { library, measured, records } = project;
    const layouts = Stream.merge(
      SubscriptionRef.changes(library.state).pipe(
        // Both read the disk, and the pieces are what the user waits for.
        Stream.tap(({ scanning }) => (scanning ? Effect.void : measure(project))),
        Stream.changesWith((a, b) => a.config === b.config && a.scanning === b.scanning),
      ),
      SubscriptionRef.changes(library.reviews),
    ).pipe(
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.mapEffect(() => layoutOf(library)),
    );
    const numbers = Stream.merge(
      SubscriptionRef.changes(measured),
      SubscriptionRef.changes(records),
    );
    return Stream.zipLatestWith(layouts, numbers, (layout) => layout).pipe(
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.mapEffect((layout) => view(project, layout)),
    );
  });

  /** The files in some folders that git keeps, or null when there is no telling. */
  const trackedIn = Effect.fn("StudioStorage.trackedIn")(function* (
    root: string,
    folders: ReadonlyArray<string>,
  ) {
    const listed = yield* runner
      .run({
        command: "git",
        args: ["ls-files", "-z", "--", ...folders.map((folder) => `:(literal)${folder}`)],
        cwd: root,
        maxOutputBytes: MAX_TRACKED_BYTES,
        outputMode: "truncate",
        timeout: "30 seconds",
      })
      .pipe(Effect.option);
    if (listed._tag === "Some" && listed.value.code === 0) {
      return listed.value.stdoutTruncated ? null : listed.value.stdout.split("\0").filter(Boolean);
    }
    const isRepository = yield* fs
      .exists(path.join(root, ".git"))
      .pipe(Effect.orElseSucceed(() => true));
    return isRepository ? null : [];
  });

  /** Counts one place again, as it is now. */
  const sizeNow = Effect.fn("StudioStorage.sizeNow")(function* (root: string, place: DraftPlace) {
    const sizes = new FolderSizes(root);
    yield* Effect.promise((signal) => sizes.measure(place.path, signal));
    return place.loose ? sizes.at(place.path)?.own : sizes.at(place.path)?.all;
  });

  const adjust = ({ measured }: Project, change: (sizes: FolderSizes) => void) =>
    SubscriptionRef.update(measured, (current) => {
      change(current.sizes);
      return { ...current, cleared: current.cleared + 1 };
    });

  const clearAway = Effect.fn("StudioStorage.clearAway")(function* (
    project: Project,
    drafts: ReadonlyArray<DraftPlace>,
  ) {
    const { library, records, root } = project;
    // Until then, a folder of drafts looks like any other.
    yield* library.known;
    const { roles } = yield* projectFolders(library);
    const places = yield* Effect.forEach(drafts, ({ path: written, loose }) =>
      Effect.map(
        paths.resolve(root, written, { directory: true }),
        ({ relativePath }): DraftPlace => ({ path: relativePath, ...(loose ? { loose } : {}) }),
      ),
    );
    const other = places.find((place) => !isDraftPlace(roles, place));
    if (other) {
      return yield* new GameStudioError({
        operation: "setAside",
        code: "invalid_input",
        detail: `${other.path} is not a folder of drafts.`,
      });
    }
    const owners = new Set(places.map((place) => roles.ownerOf(place.path)!.path));
    const tracked = yield* trackedIn(root, [...owners]);
    const now = yield* Clock.currentTimeMillis;
    const stayed: Stayed[] = [];
    const ready: Array<DraftPlace & { readonly size: FolderSize }> = [];
    for (const place of places) {
      const size = yield* sizeNow(root, place);
      if (!size || size.files === 0) stayed.push({ path: place.path, why: "gone" });
      else if (now - size.modifiedMs < RECENT_MS) stayed.push({ path: place.path, why: "recent" });
      else if (!tracked || tracked.some((file) => isInPlace(place, file))) {
        stayed.push({ path: place.path, why: "tracked" });
      } else ready.push({ ...place, size });
    }
    if (ready.length === 0) return { stayed };
    const { record, stayed: left } = yield* aside.move(root, ready);
    if (record) {
      yield* SubscriptionRef.update(records, (current) => [record, ...current]);
      yield* adjust(project, (sizes) => {
        for (const item of record.items) sizes.remove(item.path, item.loose === true);
      });
    }
    return { stayed: [...stayed, ...left] };
  });

  const recordOf = Effect.fn("StudioStorage.recordOf")(function* (
    { records }: Project,
    id: string,
  ) {
    const record = (yield* SubscriptionRef.get(records)).find((candidate) => candidate.id === id);
    return record ?? (yield* new GameStudioError({ operation: "setAside", code: "not_found" }));
  });

  const replaceRecord = ({ records }: Project, id: string, next: SetAsideRecord | null) =>
    SubscriptionRef.update(records, (current) =>
      current.flatMap((record) => (record.id === id ? (next ?? []) : record)),
    );

  const bringBack = Effect.fn("StudioStorage.bringBack")(function* (project: Project, id: string) {
    const saved = yield* recordOf(project, id);
    if (saved.deleting) {
      return yield* new GameStudioError({
        operation: "putBack",
        code: "conflict",
        detail: "It is being deleted.",
      });
    }
    const { back, record, stayed } = yield* aside.putBack(project.root, saved);
    yield* replaceRecord(project, id, record);
    yield* adjust(project, (sizes) => {
      for (const { path: at, loose, ...size } of back) sizes.restore(at, loose === true, size);
    });
    return { stayed };
  });

  const cleanUp = Effect.fn("StudioStorage.cleanUp")(function* ({
    cwd,
    change,
  }: GameStudioCleanUpInput) {
    const project = yield* open(cwd);
    return yield* project.lock.withPermits(1)(
      Effect.gen(function* () {
        switch (change.op) {
          case "setAside":
            return yield* clearAway(project, change.drafts);
          case "putBack":
            return yield* bringBack(project, change.id);
          case "delete": {
            const { stuck: _, ...record } = yield* recordOf(project, change.id);
            const next: SetAsideRecord = { ...record, deleting: true };
            yield* aside.write(project.root, next);
            yield* replaceRecord(project, change.id, next);
            yield* deleteForGood(project.root, change.id);
            return { stayed: [] };
          }
        }
      }),
    );
  }, Effect.scoped);

  return StudioStorage.of({ subscribe: (input) => Stream.unwrap(subscribe(input)), cleanUp });
});

export const layer = Layer.effect(StudioStorage, make);
