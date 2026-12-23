import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  GameAssetEntry,
  GameAssetText,
  GameStoryMessage,
  GameStudioPath,
  StudioFolderHolds,
} from "./gameStudio.ts";

const Name = TrimmedNonEmptyString.check(Schema.isMaxLength(255));

/** One finished video, song, character or picture, with every version of it. */
export const StudioPiece = Schema.Struct({
  /** Its newest folder, or its file when it has no folder of its own. */
  id: GameStudioPath,
  name: Name,
  /** The path of the shelf it is on. */
  shelf: GameStudioPath,
  /** The final file, or the newest one until the user approves one. */
  main: GameAssetEntry,
  /** A picture that stands for `main`, for a song or a model. */
  cover: Schema.optionalKey(GameAssetEntry),
  /** How many media files it has. */
  files: NonNegativeInt,
  versions: NonNegativeInt,
  modifiedAt: IsoDateTime,
});
export type StudioPiece = typeof StudioPiece.Type;

/** A folder of pieces, or one inside it that sorts them, such as `characters` or an album. */
export const StudioShelf = Schema.Struct({
  path: GameStudioPath,
  name: Name,
  total: NonNegativeInt,
});
export type StudioShelf = typeof StudioShelf.Type;

export const StudioKnownFolder = Schema.Struct({
  path: GameStudioPath,
  holds: StudioFolderHolds,
  /** Nobody said so: its name does. */
  guessed: Schema.optionalKey(Schema.Literal(true)),
});
export type StudioKnownFolder = typeof StudioKnownFolder.Type;

export const GameStudioPiecesListInput = Schema.Struct({
  cwd: GameStudioPath,
  /** Only the pieces on this shelf. */
  shelf: Schema.optionalKey(GameStudioPath),
  limit: PositiveInt.check(Schema.isLessThanOrEqualTo(1_000)),
});
export type GameStudioPiecesListInput = typeof GameStudioPiecesListInput.Type;

export const GameStudioPiecesListResult = Schema.Struct({
  /** Newest first. */
  pieces: Schema.Array(StudioPiece),
  total: NonNegativeInt,
  /** All of them, the one with the newest piece first. */
  shelves: Schema.Array(StudioShelf),
  folders: Schema.Array(StudioKnownFolder),
});
export type GameStudioPiecesListResult = typeof GameStudioPiecesListResult.Type;

export const GameStudioPieceReadInput = Schema.Struct({
  cwd: GameStudioPath,
  id: StudioPiece.fields.id,
});
export type GameStudioPieceReadInput = typeof GameStudioPieceReadInput.Type;

export const GameStudioPieceReadResult = Schema.Struct({
  piece: StudioPiece,
  /** Its final version, then the others, newest first. */
  versions: Schema.Array(
    Schema.Struct({
      file: GameAssetEntry,
      /** The same version in other sizes, qualities or languages. */
      sizes: Schema.Array(GameAssetEntry),
    }),
  ),
  /** What else is in its folders, such as covers. */
  others: Schema.Array(GameAssetEntry),
  moreOthers: NonNegativeInt,
  /** How it was made, in the words of the agent that made it. */
  notes: Schema.NullOr(GameAssetText),
  texts: Schema.Array(GameAssetText),
  /** All of its folders, newest first. None when it is a file. */
  folders: Schema.Array(GameStudioPath),
});
export type GameStudioPieceReadResult = typeof GameStudioPieceReadResult.Type;

/** A request that led to a piece, with what is left of what came of it. */
export const StudioPieceStep = Schema.Struct({
  threadId: ThreadId,
  chat: Schema.String.check(Schema.isMaxLength(300)),
  ask: GameStoryMessage,
  files: Schema.Array(GameAssetEntry),
});
export type StudioPieceStep = typeof StudioPieceStep.Type;

export const GameStudioPieceStoryResult = Schema.Struct({
  /** Oldest first. */
  steps: Schema.Array(StudioPieceStep),
  /** How many requests came between the first and the ones shown after it. */
  left: NonNegativeInt,
  /** The programs, models and services it was made with, by name. */
  madeWith: Schema.Array(Schema.String),
});
export type GameStudioPieceStoryResult = typeof GameStudioPieceStoryResult.Type;

const size = {
  sizeBytes: NonNegativeInt,
  files: NonNegativeInt,
};

/** What someone can clear away: a folder of drafts, or the files that lie beside such folders. */
export const StudioDraft = Schema.Struct({
  path: GameStudioPath,
  /** `path` is the folder the files lie in. */
  loose: Schema.optionalKey(Schema.Literal(true)),
  ...size,
  /** When something in it was last written. */
  modifiedAt: IsoDateTime,
  /** The finished piece it has the name of, or the whole shelf when there is no `piece`. */
  finished: Schema.optionalKey(
    Schema.Struct({
      name: Name,
      shelf: GameStudioPath,
      piece: Schema.optionalKey(StudioPiece.fields.id),
    }),
  ),
  /** How many files in it the user approved or keeps behind the chats. */
  wanted: Schema.optionalKey(NonNegativeInt),
  note: Schema.optionalKey(Schema.String),
  canGo: Schema.optionalKey(Schema.Boolean),
});
export type StudioDraft = typeof StudioDraft.Type;

export const StudioSetAsideItem = Schema.Struct({
  path: GameStudioPath,
  loose: Schema.optionalKey(Schema.Literal(true)),
  ...size,
});

/** Drafts that left the project, and are still on the disk. */
export const StudioSetAside = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isPattern(/^[a-z0-9]{1,32}$/u)),
  at: IsoDateTime,
  items: Schema.Array(StudioSetAsideItem),
  /** The user deleted it for good, which takes a while. */
  deleting: Schema.optionalKey(Schema.Literal(true)),
  /** Some of it could not be deleted, because a program still uses it. */
  stuck: Schema.optionalKey(Schema.Literal(true)),
});
export type StudioSetAside = typeof StudioSetAside.Type;

export const GameStudioStorage = Schema.Struct({
  /** Not everything was counted yet, so the numbers still grow. */
  measuring: Schema.Boolean,
  ...size,
  /** What is left on the disk the project is on. */
  freeBytes: Schema.optionalKey(NonNegativeInt),
  /** The folders of the project, largest first, with what each one holds. */
  folders: Schema.Array(
    Schema.Struct({
      path: GameStudioPath,
      holds: StudioFolderHolds,
      ...size,
      /** The largest folders in it. Drafts have none, since they are listed below. */
      parts: Schema.Array(Schema.Struct({ path: GameStudioPath, ...size })),
    }),
  ),
  /** Largest first. */
  drafts: Schema.Array(StudioDraft),
  /** Newest first. */
  setAside: Schema.Array(StudioSetAside),
});
export type GameStudioStorage = typeof GameStudioStorage.Type;

export const GameStudioStorageSubscribeInput = Schema.Struct({ cwd: GameStudioPath });
export type GameStudioStorageSubscribeInput = typeof GameStudioStorageSubscribeInput.Type;

export const GameStudioCleanUpInput = Schema.Struct({
  cwd: GameStudioPath,
  change: Schema.Union([
    Schema.Struct({
      op: Schema.Literal("setAside"),
      drafts: Schema.Array(
        Schema.Struct({ path: GameStudioPath, loose: StudioDraft.fields.loose }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    }),
    Schema.Struct({ op: Schema.Literal("putBack"), id: StudioSetAside.fields.id }),
    Schema.Struct({ op: Schema.Literal("delete"), id: StudioSetAside.fields.id }),
  ]),
});
export type GameStudioCleanUpInput = typeof GameStudioCleanUpInput.Type;

export const GameStudioCleanUpResult = Schema.Struct({
  /** What stayed where it was, and why. */
  stayed: Schema.Array(
    Schema.Struct({
      path: GameStudioPath,
      why: Schema.Literals(["recent", "tracked", "inUse", "taken", "gone"]),
    }),
  ),
});
export type GameStudioCleanUpResult = typeof GameStudioCleanUpResult.Type;
