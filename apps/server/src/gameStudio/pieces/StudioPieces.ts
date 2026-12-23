import { GameStudioError } from "@t3tools/contracts/gameStudio";
import type {
  GameStudioPieceReadInput,
  GameStudioPieceReadResult,
  GameStudioPiecesListInput,
  GameStudioPiecesListResult,
  StudioPiece,
} from "@t3tools/contracts/studioPieces";
import { setProjectNote } from "@t3tools/provider-core/server/runtimeInstructions";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { parentOf } from "../mediaIndex.ts";
import * as MediaLibrary from "../MediaLibrary.ts";
import { studioPaths } from "../studioPaths.ts";
import { studioTexts } from "../studioTexts.ts";
import { findPiece, type FoundPiece } from "./findPieces.ts";
import { projectFolders } from "./projectFolders.ts";
import { describeProject } from "./projectNote.ts";

const MAX_VERSIONS = 60;
const MAX_OTHERS = 120;
const NOTES =
  /^(?:notes?|about|read[-_ ]?me|how[-_ ]it[-_ ]was[-_ ]made|making[-_ ]of|notas?|leia[-_ ]?me)\.(?:md|txt)$/iu;

export class StudioPieces extends Context.Service<
  StudioPieces,
  {
    /** The newest finished videos, songs and characters of a project. */
    readonly list: (
      input: GameStudioPiecesListInput,
    ) => Effect.Effect<GameStudioPiecesListResult, GameStudioError>;
    readonly read: (
      input: GameStudioPieceReadInput,
    ) => Effect.Effect<GameStudioPieceReadResult, GameStudioError>;
  }
>()("t3/gameStudio/pieces/StudioPieces") {}

const make = Effect.gen(function* () {
  setProjectNote(describeProject);
  const paths = yield* studioPaths;
  const libraries = yield* MediaLibrary.MediaLibrary;
  const { textsBeside } = yield* studioTexts;

  const open = Effect.fn("StudioPieces.open")(function* (cwd: string) {
    const library = yield* libraries.open(yield* paths.root(cwd));
    yield* library.started;
    return library;
  });

  const describe = Effect.fn("StudioPieces.describe")(function* (
    library: MediaLibrary.OpenLibrary,
    shelf: string,
    { id, name, cover, items, versions, modifiedMs }: FoundPiece,
  ) {
    const { file } = versions[0]!;
    const [main, coverEntry] = yield* library.entries(cover ? [file, cover] : [file]);
    return {
      id,
      name,
      shelf,
      main: main!,
      ...(coverEntry ? { cover: coverEntry } : {}),
      files: items.length,
      versions: versions.length,
      modifiedAt: DateTime.formatIso(DateTime.makeUnsafe(modifiedMs)),
    } satisfies StudioPiece;
  });

  const list = Effect.fn("StudioPieces.list")(function* ({
    cwd,
    limit,
    shelf,
  }: GameStudioPiecesListInput) {
    const library = yield* open(cwd);
    const { roles, shelves } = yield* projectFolders(library);
    const found = shelves
      .filter(({ path }) => shelf === undefined || path === shelf)
      .flatMap(({ path, pieces }) => pieces.map((piece) => ({ path, piece })))
      .toSorted((a, b) => b.piece.modifiedMs - a.piece.modifiedMs);
    return {
      pieces: yield* Effect.forEach(
        found.slice(0, limit),
        ({ path, piece }) => describe(library, path, piece),
        { concurrency: 8 },
      ),
      total: found.length,
      shelves: shelves.map(({ path, name, pieces }) => ({ path, name, total: pieces.length })),
      folders: roles.known,
    };
  }, Effect.scoped);

  const read = Effect.fn("StudioPieces.read")(function* ({ cwd, id }: GameStudioPieceReadInput) {
    const library = yield* open(cwd);
    const { shelves } = yield* projectFolders(library);
    const found = findPiece(shelves, id);
    if (!found) {
      return yield* new GameStudioError({ operation: "readPiece", code: "not_found" });
    }
    const { folders, items, versions } = found;
    const shelf = shelves.find(({ pieces }) => pieces.includes(found))!;
    const { file: main } = versions[0]!;
    const beside = parentOf(main.path);
    const texts = yield* Effect.forEach(new Set([folders[0] ?? beside, beside]), (folder) =>
      textsBeside(
        library.root,
        `${folder}/${main.name}`,
        // What lies beside a loose file is mostly about the other ones there.
        folders.length > 0 ? [] : library.index.siblings(main.path).map((item) => item.name),
      ),
    );
    const notes = texts.flat().find((text) => NOTES.test(text.name)) ?? null;
    const isVersion = new Set(versions.flatMap(({ file, sizes }) => [file, ...sizes]));
    const others = items
      .filter((item) => !isVersion.has(item))
      .toSorted((a, b) => b.modifiedMs - a.modifiedMs || a.path.localeCompare(b.path));
    return {
      piece: yield* describe(library, shelf.path, found),
      versions: yield* Effect.forEach(versions.slice(0, MAX_VERSIONS), ({ file, sizes }) =>
        Effect.map(library.entries([file, ...sizes]), ([entry, ...rest]) => ({
          file: entry!,
          sizes: rest,
        })),
      ),
      others: yield* library.entries(others.slice(0, MAX_OTHERS)),
      moreOthers: Math.max(0, others.length - MAX_OTHERS),
      notes,
      texts: texts.flat().filter((text) => text !== notes),
      folders,
    };
  }, Effect.scoped);

  return StudioPieces.of({ list, read });
});

export const layer = Layer.effect(StudioPieces, make);
