// oxlint-disable effecttsgo/node-builtin-import -- Deleting a hundred thousand files goes by in plain calls; one effect per file costs more than the call.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { GameStudioError } from "@t3tools/contracts/gameStudio";
import {
  StudioSetAside,
  StudioSetAsideItem,
  type GameStudioCleanUpResult,
} from "@t3tools/contracts/studioPieces";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import { fileFailure, studioPaths } from "../studioPaths.ts";
import type { FolderSize } from "./folderSizes.ts";
import type { DraftPlace } from "./storageView.ts";

/** In the project, so that a folder of any size gets there and back at once. */
export const SET_ASIDE = ".t3/set-aside";

const Item = Schema.Struct({
  ...StudioSetAsideItem.fields,
  modifiedMs: Schema.Number,
  /** The name it has where it waits. */
  place: Schema.String.check(Schema.isPattern(/^\d+$/u)),
});
const Record = Schema.Struct({
  at: StudioSetAside.fields.at,
  deleting: StudioSetAside.fields.deleting,
  items: Schema.Array(Item),
});
const RecordJson = Schema.fromJsonString(Record, { space: 2 });
const decode = Schema.decodeEffect(RecordJson);
const encode = Schema.encodeEffect(RecordJson);

export interface SetAsideRecord extends Schema.Schema.Type<typeof Record> {
  readonly id: string;
  /** Known only while the server runs, which tries again when it starts. */
  readonly stuck?: true;
}

type Stayed = GameStudioCleanUpResult["stayed"][number];

const REMOVE_AT_ONCE = 3;

/** Removes a folder a few files at a time, so the server keeps reading files for everyone else. */
async function removeTree(folder: string, signal: AbortSignal): Promise<void> {
  const entries = await NodeFSP.readdir(folder, { withFileTypes: true });
  let next = 0;
  const removeSome = async () => {
    while (next < entries.length && !signal.aborted) {
      const entry = entries[next++]!;
      const path = NodePath.join(folder, entry.name);
      if (entry.isDirectory()) await removeTree(path, signal);
      else {
        // Windows does not delete a file that is marked read-only, as those of a git folder are.
        await NodeFSP.unlink(path).catch(async () => {
          await NodeFSP.chmod(path, 0o666);
          await NodeFSP.unlink(path);
        });
      }
    }
  };
  await Promise.all(Array.from({ length: REMOVE_AT_ONCE }, removeSome));
  if (!signal.aborted) await NodeFSP.rmdir(folder);
}

/** Removes a folder that has nothing in it, and says whether it is gone. */
const removeEmpty = (folder: string) =>
  Effect.promise(() =>
    NodeFSP.rmdir(folder).then(
      () => true,
      (error: NodeJS.ErrnoException) => error.code === "ENOENT",
    ),
  );

const whyStays = (error: PlatformError.PlatformError): Stayed["why"] =>
  error.reason._tag === "NotFound"
    ? "gone"
    : error.reason._tag === "AlreadyExists"
      ? "taken"
      : "inUse";

/** Moves drafts out of a project and back. Nothing is deleted until someone asks for it again. */
export const setAside = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths;

  /** Never a link, which could lead out of a project that someone else made. */
  const folderOf = Effect.fn("SetAside.folder")(function* (root: string, ...inside: string[]) {
    const folder = [SET_ASIDE, ...inside].join("/");
    return (yield* paths.resolve(root, folder, { directory: true })).absolutePath;
  });

  const write = Effect.fn("SetAside.write")(function* (
    root: string,
    { id, stuck: _, ...record }: SetAsideRecord,
  ) {
    const folder = yield* folderOf(root);
    const text = yield* encode(record).pipe(Effect.orDie);
    yield* paths
      .replace(path.join(folder, `${id}.json`), Buffer.from(text))
      .pipe(Effect.mapError(fileFailure("setAside")));
  });

  /** Forgets one there is nothing left of. */
  const forget = Effect.fn("SetAside.forget")(function* (root: string, id: string) {
    const folder = yield* folderOf(root);
    yield* removeEmpty(path.join(folder, id));
    yield* fs
      .remove(path.join(folder, `${id}.json`), { force: true })
      .pipe(Effect.mapError(fileFailure("setAside")));
  });

  const save = (root: string, record: SetAsideRecord) =>
    record.items.length > 0 ? write(root, record) : forget(root, record.id);

  /** Newest first. */
  const read = Effect.fn("SetAside.read")(
    function* (root: string) {
      const folder = yield* folderOf(root);
      const names = yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => []));
      const records = yield* Effect.forEach(
        names.flatMap((name) => /^([a-z0-9]{1,32})\.json$/u.exec(name)?.[1] ?? []),
        (id) =>
          fs.readFileString(path.join(folder, `${id}.json`)).pipe(
            Effect.flatMap(decode),
            Effect.map((record): SetAsideRecord => ({ id, ...record })),
            Effect.orElseSucceed(() => null),
          ),
      );
      const kept: SetAsideRecord[] = [];
      for (const record of records) {
        if (!record) continue;
        const items = yield* Effect.filter(record.items, ({ place }) =>
          fs.exists(path.join(folder, record.id, place)).pipe(Effect.orElseSucceed(() => true)),
        );
        if (items.length > 0) kept.push({ ...record, items });
      }
      return kept.toSorted((a, b) => b.at.localeCompare(a.at));
    },
    Effect.orElseSucceed((): SetAsideRecord[] => []),
  );

  const filesIn = Effect.fn("SetAside.filesIn")(function* (folder: string) {
    const names = yield* fs.readDirectory(folder);
    return yield* Effect.filter(
      names,
      (name) =>
        fs.stat(path.join(folder, name)).pipe(
          Effect.map(({ type }) => type === "File"),
          Effect.orElseSucceed(() => false),
        ),
      { concurrency: 4 },
    );
  });

  /** Moves the files that lie in one folder into another, and returns the ones that stayed. */
  const moveFiles = Effect.fn("SetAside.moveFiles")(function* (from: string, to: string) {
    yield* fs.makeDirectory(to, { recursive: true });
    const stayed: Array<Stayed["why"]> = [];
    for (const name of yield* filesIn(from)) {
      const target = path.join(to, name);
      if (yield* fs.exists(target)) stayed.push("taken");
      else {
        yield* fs
          .rename(path.join(from, name), target)
          .pipe(Effect.catch((error) => Effect.sync(() => stayed.push(whyStays(error)))));
      }
    }
    return stayed;
  });

  const move = Effect.fn("SetAside.move")(function* (
    root: string,
    drafts: ReadonlyArray<DraftPlace & { readonly size: FolderSize }>,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const id = now.toString(36);
    const folder = yield* folderOf(root);
    const waiting = yield* folderOf(root, id);
    const record: SetAsideRecord = {
      id,
      at: DateTime.formatIso(DateTime.makeUnsafe(now)),
      items: drafts.map(({ path: from, loose, size }, index) => ({
        path: from,
        ...(loose ? { loose } : {}),
        ...size,
        place: String(index),
      })),
    };
    const failed = Effect.mapError(fileFailure("setAside"));
    yield* fs.makeDirectory(waiting, { recursive: true }).pipe(failed);
    yield* fs.writeFileString(path.join(folder, ".gitignore"), "*\n").pipe(failed);
    // Written first: if the server stops half way, what was moved is still known.
    yield* write(root, record);
    const stayed: Stayed[] = [];
    const moved: Array<SetAsideRecord["items"][number]> = [];
    for (const item of record.items) {
      const { absolutePath } = yield* paths.resolve(root, item.path, { directory: true });
      const place = path.join(waiting, item.place);
      const whys = yield* (
        item.loose ? moveFiles(absolutePath, place) : Effect.as(fs.rename(absolutePath, place), [])
      ).pipe(Effect.catch((error) => Effect.succeed([whyStays(error)])));
      if (whys[0]) stayed.push({ path: item.path, why: whys[0] });
      if (whys.length === 0 || (item.loose && !(yield* removeEmpty(place)))) moved.push(item);
    }
    const saved = { ...record, items: moved };
    yield* save(root, saved);
    return { record: saved.items.length > 0 ? saved : null, stayed };
  }, Effect.uninterruptible);

  const putBack = Effect.fn("SetAside.putBack")(function* (root: string, record: SetAsideRecord) {
    const stayed: Stayed[] = [];
    const left: Array<SetAsideRecord["items"][number]> = [];
    const back: Array<SetAsideRecord["items"][number]> = [];
    for (const item of record.items) {
      const { absolutePath } = yield* paths.resolve(root, item.path, { directory: true });
      const place = yield* folderOf(root, record.id, item.place);
      const whys = yield* Effect.gen(function* () {
        if (item.loose) {
          const whys = yield* moveFiles(place, absolutePath);
          return whys.length > 0 || (yield* removeEmpty(place)) ? whys : ["inUse" as const];
        }
        if (yield* fs.exists(absolutePath)) return ["taken" as const];
        yield* fs.makeDirectory(path.dirname(absolutePath), { recursive: true });
        yield* fs.rename(place, absolutePath);
        return [];
      }).pipe(Effect.catch((error) => Effect.succeed([whyStays(error)])));
      if (whys[0]) {
        stayed.push({ path: item.path, why: whys[0] });
        left.push(item);
      } else back.push(item);
    }
    const saved = { ...record, items: left };
    yield* save(root, saved);
    return { record: left.length > 0 ? saved : null, back, stayed };
  }, Effect.uninterruptible);

  const remove = Effect.fn("SetAside.remove")(function* (root: string, id: string) {
    const waiting = yield* folderOf(root, id);
    if (yield* fs.exists(waiting).pipe(Effect.orElseSucceed(() => false))) {
      yield* Effect.tryPromise({
        try: (signal) => removeTree(waiting, signal),
        catch: () =>
          new GameStudioError({
            operation: "deleteDrafts",
            code: "runtime_error",
            detail: "Something still uses these files. Close it and try again.",
          }),
      });
    }
    yield* forget(root, id);
  });

  return { read, write, move, putBack, remove };
});
