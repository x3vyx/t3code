import type { GameAssetText } from "@t3tools/contracts/gameStudio";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { nameOf, parentOf, versionStem } from "./mediaIndex.ts";
import { studioPaths } from "./studioPaths.ts";

/** Beyond this many text files a folder keeps data, not the notes of one deliverable. */
const MAX_TEXTS = 12;
const MAX_TEXT_BYTES = 64 * 1024;
const TEXT_FILE = /\.(?:txt|md|srt|vtt)$/iu;

/** What a file name starts with, a word longer each time. */
function beginnings(name: string) {
  const words = versionStem(name).split(" ");
  return words.map((_, index) => words.slice(0, index + 1).join(" "));
}

export const studioTexts = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths;

  /** The texts named like a file, and those that are about the whole folder. */
  const textsBeside = Effect.fn("StudioTexts.beside")(function* (
    root: string,
    relativePath: string,
    siblings: ReadonlyArray<string>,
  ) {
    const directory = parentOf(relativePath);
    const names = (yield* fs
      .readDirectory(path.join(root, directory))
      .pipe(Effect.orElseSucceed(() => []))).filter((name) => TEXT_FILE.test(name));
    const own = new Set(beginnings(nameOf(relativePath)));
    const others = new Set(siblings.flatMap(beginnings));
    // A text goes with the file whose name it shares the most words with.
    const near = names
      .map((name) => {
        const starts = beginnings(name);
        return {
          name,
          common: starts.filter((start) => own.has(start)).length,
          closest: starts.filter((start) => others.has(start)).length,
        };
      })
      .filter(
        ({ common, closest }) => closest <= common && (common > 0 || names.length <= MAX_TEXTS),
      )
      .toSorted((a, b) => b.common - a.common);
    const texts = yield* Effect.forEach(
      near.slice(0, MAX_TEXTS),
      ({ name }) =>
        Effect.gen(function* () {
          const target = yield* paths.resolve(root, directory ? `${directory}/${name}` : name);
          const info = yield* fs.stat(target.absolutePath);
          if (info.type !== "File" || Number(info.size) > MAX_TEXT_BYTES) return null;
          const text = yield* fs.readFileString(target.absolutePath);
          return {
            relativePath: target.relativePath,
            name,
            text: text.replace(/^\uFEFF/u, "").slice(0, 20_000),
          } satisfies GameAssetText;
        }).pipe(Effect.orElseSucceed(() => null)),
      { concurrency: 4 },
    );
    return texts.filter((text) => text !== null);
  });

  return { textsBeside };
});
