import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import type { SavedFolder } from "./mediaIndex.ts";

/** Raised when the lists are written differently, so older ones are not read. */
const FORMAT = 1;
const FORGET_AFTER_MS = 45 * 24 * 60 * 60_000;

/** Two paths can get the same name, so the file says which one it is about. */
type Remembered = readonly [format: number, root: string, folders: ReadonlyArray<SavedFolder>];
const print = (...remembered: Remembered) => JSON.stringify(remembered);
function parse(text: string, root: string) {
  try {
    const [format, about, folders] = JSON.parse(text) as Remembered;
    return format === FORMAT && about === root ? folders : null;
  } catch {
    return null;
  }
}

/** What the folders of large projects had in them the last time, so that those open at once. */
export const rememberedMedia = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { providerStatusCacheDir } = yield* ServerConfig.ServerConfig;
  const directory = path.join(providerStatusCacheDir, "studio-folders");

  const fileFor = (root: string) =>
    path.join(directory, `${root.replace(/[^\p{L}\p{N}]+/gu, "-").slice(-100)}.json`);

  const read = Effect.fn("RememberedMedia.read")(function* (root: string) {
    const text = yield* fs.readFileString(fileFor(root)).pipe(Effect.option);
    return Option.isSome(text) ? parse(text.value, root) : null;
  });

  /** Drops the lists of projects nobody opens any more, such as worktrees that are gone. */
  const prune = Effect.fn("RememberedMedia.prune")(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const name of yield* fs.readDirectory(directory)) {
      const file = path.join(directory, name);
      const writtenMs = Option.getOrUndefined((yield* fs.stat(file)).mtime)?.getTime() ?? now;
      if (now - writtenMs > FORGET_AFTER_MS) yield* fs.remove(file, { force: true });
    }
  });

  const write = Effect.fn("RememberedMedia.write")(
    function* (root: string, folders: ReadonlyArray<SavedFolder>) {
      const file = fileFor(root);
      yield* fs.makeDirectory(directory, { recursive: true });
      yield* fs.writeFileString(`${file}.tmp`, print(FORMAT, root, folders));
      yield* fs.rename(`${file}.tmp`, file);
      yield* prune();
    },
    Effect.ignore({ log: "Warn" }),
  );

  const forget = Effect.fn("RememberedMedia.forget")(
    function* (root: string) {
      yield* fs.remove(fileFor(root), { force: true });
    },
    Effect.ignore({ log: "Warn" }),
  );

  return { read, write, forget };
});
