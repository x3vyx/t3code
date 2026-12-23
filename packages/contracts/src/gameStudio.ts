import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

const STUDIO_PATH_MAX_LENGTH = 1024;
const STUDIO_ID_MAX_LENGTH = 96;
const STUDIO_TITLE_MAX_LENGTH = 200;
const STUDIO_BODY_MAX_LENGTH = 64_000;
const STUDIO_COMMAND_MAX_LENGTH = 1024;

export const GameStudioPath = TrimmedNonEmptyString.check(
  Schema.isMaxLength(STUDIO_PATH_MAX_LENGTH),
);
export type GameStudioPath = typeof GameStudioPath.Type;

export const GameCanvasBoardId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,63}$/u),
);
export type GameCanvasBoardId = typeof GameCanvasBoardId.Type;

export const GameStudioEntityId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(STUDIO_ID_MAX_LENGTH),
);
export type GameStudioEntityId = typeof GameStudioEntityId.Type;

export const GameStudioErrorCode = Schema.Literals([
  "invalid_input",
  "not_found",
  "conflict",
  "outside_workspace",
  "unsupported_format",
  "runtime_error",
]);
export type GameStudioErrorCode = typeof GameStudioErrorCode.Type;

export class GameStudioError extends Schema.TaggedError<GameStudioError>()("GameStudioError", {
  operation: TrimmedNonEmptyString.check(Schema.isMaxLength(96)),
  code: GameStudioErrorCode,
  detail: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(500))),
}) {
  override get message(): string {
    return this.detail ?? `Game Studio ${this.operation} failed (${this.code}).`;
  }
}

export const GameAssetKind = Schema.Literals([
  "image",
  "audio",
  "video",
  "model3d",
  "font",
  "data",
]);
export type GameAssetKind = typeof GameAssetKind.Type;

export const GameAssetDimensions = Schema.Struct({
  width: PositiveInt,
  height: PositiveInt,
});
export type GameAssetDimensions = typeof GameAssetDimensions.Type;

/** Numbered images shown as one entry, whose `relativePath` is the first of them. */
export const GameAssetSequence = Schema.Struct({
  count: PositiveInt,
  /** The frame that stands for the rest in a thumbnail; the first one is often blank. */
  coverPath: GameStudioPath,
});
export type GameAssetSequence = typeof GameAssetSequence.Type;

export const GameAssetEntry = Schema.Struct({
  relativePath: GameStudioPath,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  directory: Schema.String.check(Schema.isMaxLength(STUDIO_PATH_MAX_LENGTH)),
  kind: GameAssetKind,
  extension: TrimmedNonEmptyString.check(Schema.isMaxLength(24)),
  sizeBytes: NonNegativeInt,
  modifiedAt: IsoDateTime,
  dimensions: Schema.optionalKey(GameAssetDimensions),
  durationSeconds: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  sequence: Schema.optionalKey(GameAssetSequence),
});
export type GameAssetEntry = typeof GameAssetEntry.Type;

export const GameAssetSort = Schema.Literals(["newest", "name", "size"]);
export type GameAssetSort = typeof GameAssetSort.Type;

/**
 * `pieces` has a folder for each finished video, song, character or picture. `source` is what they
 * are made from, and `drafts` what was made along the way.
 */
export const StudioFolderHolds = Schema.Literals(["pieces", "source", "drafts", "other"]);
export type StudioFolderHolds = typeof StudioFolderHolds.Type;

/** What someone who looked at a folder says about it. */
export const StudioFolder = Schema.Struct({
  path: GameStudioPath,
  holds: Schema.optionalKey(StudioFolderHolds),
  /** What is in it, and why it can go or has to stay. */
  note: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(300))),
  /** Whether the project does without it. */
  canGo: Schema.optionalKey(Schema.Boolean),
});
export type StudioFolder = typeof StudioFolder.Type;

export const GameAssetConfig = Schema.Struct({
  /** Folders left out of the library until hidden folders are shown. */
  hiddenDirs: Schema.optionalKey(Schema.Array(GameStudioPath)),
  importDir: Schema.optionalKey(GameStudioPath),
  /** The picture or video the app shows behind this project's chats. */
  scene: Schema.optionalKey(GameStudioPath),
  folders: Schema.optionalKey(Schema.Array(StudioFolder).check(Schema.isMaxLength(500))),
});
export type GameAssetConfig = typeof GameAssetConfig.Type;

export const GameReviewVerdict = Schema.Literals(["approved", "changes"]);
export type GameReviewVerdict = typeof GameReviewVerdict.Type;

const Fraction = Schema.Finite.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(1),
);

export const GameReviewNote = Schema.Struct({
  id: GameStudioEntityId,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  createdAt: IsoDateTime,
  /** Where in a video or sound the note applies. */
  atSeconds: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Where on the picture it applies, as fractions of its width and height. */
  point: Schema.optionalKey(Schema.Struct({ x: Fraction, y: Fraction })),
  resolvedAt: Schema.optionalKey(IsoDateTime),
});
export type GameReviewNote = typeof GameReviewNote.Type;

/** What the user decided about a file, kept in the project so its agents can read it. */
export const GameReview = Schema.Struct({
  relativePath: GameStudioPath,
  verdict: Schema.optionalKey(GameReviewVerdict),
  notes: Schema.Array(GameReviewNote).check(Schema.isMaxLength(200)),
  /** When the user last judged it or left a note. A file written after this has not been judged. */
  reviewedAt: IsoDateTime,
});
export type GameReview = typeof GameReview.Type;

export const GameReviewFilter = Schema.Literals(["changes", "approved"]);
export type GameReviewFilter = typeof GameReviewFilter.Type;

export const GameAssetFolderSummary = Schema.Struct({
  relativePath: GameStudioPath,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  count: NonNegativeInt,
  modifiedAt: IsoDateTime,
  hidden: Schema.optionalKey(Schema.Boolean),
  /** Its newest files, up to the number asked for. Only the newest folders have any. */
  assets: Schema.Array(GameAssetEntry),
});
export type GameAssetFolderSummary = typeof GameAssetFolderSummary.Type;

export const GameAssetKindCounts = Schema.Struct({
  image: NonNegativeInt,
  audio: NonNegativeInt,
  video: NonNegativeInt,
  model3d: NonNegativeInt,
  font: NonNegativeInt,
  data: NonNegativeInt,
});
export type GameAssetKindCounts = typeof GameAssetKindCounts.Type;

export const GameStudioAssetsListInput = Schema.Struct({
  cwd: GameStudioPath,
  directory: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(STUDIO_PATH_MAX_LENGTH))),
  /** Whether files in subfolders count too. */
  recursive: Schema.optionalKey(Schema.Boolean),
  kind: Schema.optionalKey(GameAssetKind),
  query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  review: Schema.optionalKey(GameReviewFilter),
  showHidden: Schema.optionalKey(Schema.Boolean),
  sort: Schema.optionalKey(GameAssetSort),
  offset: Schema.optionalKey(NonNegativeInt),
  limit: Schema.optionalKey(NonNegativeInt.check(Schema.isLessThanOrEqualTo(200))),
  /** Also list the subfolders, newest first, each with this many of its newest files. */
  folderAssets: Schema.optionalKey(NonNegativeInt.check(Schema.isLessThanOrEqualTo(24))),
});
export type GameStudioAssetsListInput = typeof GameStudioAssetsListInput.Type;

export const GameStudioAssetsListResult = Schema.Struct({
  cwd: GameStudioPath,
  assets: Schema.Array(GameAssetEntry),
  /** How many files match, on every page. */
  total: NonNegativeInt,
  /** How many files of each kind the folder and search match. */
  counts: GameAssetKindCounts,
  folders: Schema.optionalKey(Schema.Array(GameAssetFolderSummary)),
  /** The first scan is still running, or it stopped at its limit. */
  incomplete: Schema.optionalKey(Schema.Boolean),
});
export type GameStudioAssetsListResult = typeof GameStudioAssetsListResult.Type;

export const GameStudioAssetsResolveInput = Schema.Struct({
  cwd: GameStudioPath,
  /** Workspace paths, relative or absolute. Paths that are not media here are left out. */
  paths: Schema.Array(GameStudioPath).check(Schema.isMaxLength(500)),
});
export type GameStudioAssetsResolveInput = typeof GameStudioAssetsResolveInput.Type;

export const GameStudioAssetsResolveResult = Schema.Struct({
  assets: Schema.Array(GameAssetEntry),
});
export type GameStudioAssetsResolveResult = typeof GameStudioAssetsResolveResult.Type;

export const GameStudioAssetDetailsInput = Schema.Struct({
  cwd: GameStudioPath,
  relativePath: GameStudioPath,
});
export type GameStudioAssetDetailsInput = typeof GameStudioAssetDetailsInput.Type;

export const GameAssetText = Schema.Struct({
  relativePath: GameStudioPath,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  text: Schema.String.check(Schema.isMaxLength(20_000)),
});
export type GameAssetText = typeof GameAssetText.Type;

/** How a sprite file plays. Its preview address draws one frame with `&frame=<index>`. */
export const GameSpriteMotion = Schema.Struct({
  durationsMs: Schema.Array(NonNegativeInt),
  /** The animations its artist named, each with its frames in the order they play. */
  tags: Schema.Array(Schema.Struct({ name: Schema.String, frames: Schema.Array(NonNegativeInt) })),
});
export type GameSpriteMotion = typeof GameSpriteMotion.Type;

export const GameStudioAssetDetailsResult = Schema.Struct({
  asset: GameAssetEntry,
  /** Every frame of a sequence, in order. */
  frames: Schema.optionalKey(Schema.Array(GameStudioPath).check(Schema.isMaxLength(20_000))),
  /** Set for a sprite file with more than one frame. */
  motion: Schema.optionalKey(GameSpriteMotion),
  /** This file and the ones named like it but for a version number, oldest first. */
  versions: Schema.Array(GameAssetEntry),
  /** Short text files kept with it, such as a caption. */
  texts: Schema.Array(GameAssetText),
});
export type GameStudioAssetDetailsResult = typeof GameStudioAssetDetailsResult.Type;

export const GameStudioLibrarySubscribeInput = Schema.Struct({
  cwd: GameStudioPath,
});
export type GameStudioLibrarySubscribeInput = typeof GameStudioLibrarySubscribeInput.Type;

export const GameStudioLibraryEvent = Schema.Union([
  Schema.TaggedStruct("Library", {
    /** Moves whenever a listing could read differently. */
    revision: NonNegativeInt,
    scanning: Schema.Boolean,
    config: GameAssetConfig,
  }),
  Schema.TaggedStruct("Media", {
    /** Prefix of every file and preview URL, signed for this workspace. */
    relativeUrl: Schema.String.check(Schema.isMaxLength(8_192)),
    expiresAt: NonNegativeInt,
    /** ffmpeg makes the small previews; without it the client shows the files themselves. */
    previews: Schema.Boolean,
  }),
  Schema.TaggedStruct("Reviews", {
    reviews: Schema.Array(GameReview),
  }),
]);
export type GameStudioLibraryEvent = typeof GameStudioLibraryEvent.Type;

export const GameStudioSceneSubscribeInput = GameStudioLibrarySubscribeInput;
export type GameStudioSceneSubscribeInput = typeof GameStudioSceneSubscribeInput.Type;

const HexColor = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/u));

/** What the app shows behind a project's chats. */
export const GameStudioScene = Schema.Struct({
  /** Null when nothing in the project is good enough. */
  picture: Schema.NullOr(
    Schema.Struct({
      relativePath: GameStudioPath,
      kind: Schema.Literals(["image", "video"]),
      modifiedAt: IsoDateTime,
      width: PositiveInt,
      height: PositiveInt,
      /** Whether the server has its loop, which takes a while to make. */
      moves: Schema.Boolean,
    }),
  ),
  /** Taken from the picture, or from the project when it has none. */
  colors: Schema.Struct({ shade: HexColor, lamp: HexColor, glow: HexColor }),
  /** How far the picture is turned down so text stays readable. */
  dim: Fraction,
  /** Whether someone chose it, so the app does not choose another. */
  pinned: Schema.Boolean,
  /** Prefix of its picture and loop URLs, signed for this workspace. */
  relativeUrl: Schema.String.check(Schema.isMaxLength(8_192)),
});
export type GameStudioScene = typeof GameStudioScene.Type;

export const GameStudioSceneChooseInput = Schema.Struct({
  cwd: GameStudioPath,
  /** The file to keep behind the chats, or null to let the app choose. */
  pin: Schema.optionalKey(Schema.NullOr(GameStudioPath)),
  /** A file the app should not choose again. */
  skip: Schema.optionalKey(GameStudioPath),
});
export type GameStudioSceneChooseInput = typeof GameStudioSceneChooseInput.Type;

export const GameStudioSceneChooseResult = Schema.Struct({ pinned: Schema.Boolean });
export type GameStudioSceneChooseResult = typeof GameStudioSceneChooseResult.Type;

export const GameStudioReviewUpdateInput = Schema.Struct({
  cwd: GameStudioPath,
  relativePath: GameStudioPath,
  verdict: Schema.optionalKey(Schema.NullOr(GameReviewVerdict)),
  addNote: Schema.optionalKey(
    Schema.Struct({
      id: GameStudioEntityId,
      text: GameReviewNote.fields.text,
      atSeconds: GameReviewNote.fields.atSeconds,
      point: GameReviewNote.fields.point,
    }),
  ),
  resolveNotes: Schema.optionalKey(
    Schema.Struct({
      ids: Schema.Array(GameStudioEntityId).check(Schema.isMaxLength(200)),
      resolved: Schema.Boolean,
    }),
  ),
  removeNoteId: Schema.optionalKey(GameStudioEntityId),
});
export type GameStudioReviewUpdateInput = typeof GameStudioReviewUpdateInput.Type;

export const GameStudioReviewUpdateResult = Schema.Struct({
  /** Null once nothing is recorded about the file. */
  review: Schema.NullOr(GameReview),
});
export type GameStudioReviewUpdateResult = typeof GameStudioReviewUpdateResult.Type;

export const GameStudioAssetsSaveConfigInput = Schema.Struct({
  cwd: GameStudioPath,
  config: GameAssetConfig,
});
export type GameStudioAssetsSaveConfigInput = typeof GameStudioAssetsSaveConfigInput.Type;

export const GameStudioAssetsSaveConfigResult = GameStudioAssetsSaveConfigInput;
export type GameStudioAssetsSaveConfigResult = typeof GameStudioAssetsSaveConfigResult.Type;

export const GameStudioAssetCropInput = Schema.Struct({
  cwd: GameStudioPath,
  relativePath: GameStudioPath,
  x: NonNegativeInt,
  y: NonNegativeInt,
  width: PositiveInt,
  height: PositiveInt,
  outputPath: Schema.optionalKey(GameStudioPath),
});
export type GameStudioAssetCropInput = typeof GameStudioAssetCropInput.Type;

export const GameStudioAssetCropResult = Schema.Struct({
  asset: GameAssetEntry,
});
export type GameStudioAssetCropResult = typeof GameStudioAssetCropResult.Type;

export const GameStudioAssetSplitSpritesheetInput = Schema.Struct({
  cwd: GameStudioPath,
  relativePath: GameStudioPath,
  cols: PositiveInt.check(Schema.isLessThanOrEqualTo(32)),
  rows: PositiveInt.check(Schema.isLessThanOrEqualTo(32)),
  outputDir: Schema.optionalKey(GameStudioPath),
  prefix: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  writeAtlasJson: Schema.optionalKey(Schema.Boolean),
});
export type GameStudioAssetSplitSpritesheetInput = typeof GameStudioAssetSplitSpritesheetInput.Type;

export const GameStudioAssetSplitSpritesheetResult = Schema.Struct({
  assets: Schema.Array(GameAssetEntry),
  atlasRelativePath: Schema.optionalKey(GameStudioPath),
});
export type GameStudioAssetSplitSpritesheetResult =
  typeof GameStudioAssetSplitSpritesheetResult.Type;

export const GameStudioAssetWriteInput = Schema.Struct({
  cwd: GameStudioPath,
  relativePath: GameStudioPath,
  base64Data: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32 * 1024 * 1024)),
  /**
   * What happens when the name is taken, which is refused by default. "rename" takes a free name
   * for the file, or the one that is there when both are the same.
   */
  whenTaken: Schema.optionalKey(Schema.Literals(["replace", "rename"])),
});
export type GameStudioAssetWriteInput = typeof GameStudioAssetWriteInput.Type;

export const GameStudioAssetWriteResult = Schema.Struct({
  asset: GameAssetEntry,
});
export type GameStudioAssetWriteResult = typeof GameStudioAssetWriteResult.Type;

export const GameStudioAssetDeleteInput = Schema.Struct({
  cwd: GameStudioPath,
  relativePath: GameStudioPath,
});
export type GameStudioAssetDeleteInput = typeof GameStudioAssetDeleteInput.Type;

export const GameStudioAssetDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
});
export type GameStudioAssetDeleteResult = typeof GameStudioAssetDeleteResult.Type;

export const GameCanvasAuthor = Schema.Literals(["user", "agent"]);
export type GameCanvasAuthor = typeof GameCanvasAuthor.Type;

/** A turn or a message of a chat. */
export const GameStoryId = TrimmedNonEmptyString.check(Schema.isMaxLength(512));
export type GameStoryId = typeof GameStoryId.Type;

/** A message that asked for something. The chat has all of it; this is how it begins. */
export const GameStoryMessage = Schema.Struct({
  messageId: GameStoryId,
  text: Schema.String.check(Schema.isMaxLength(2_000)),
  at: IsoDateTime,
  by: GameCanvasAuthor,
  attachments: Schema.Array(
    Schema.Struct({
      id: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
      name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
      mimeType: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
    }),
  ).check(Schema.isMaxLength(12)),
});
export type GameStoryMessage = typeof GameStoryMessage.Type;

export const GameStoryResult = Schema.Struct({
  asset: GameAssetEntry,
  /** `seen` is a picture the agent took to check its work. */
  role: Schema.Literals(["made", "seen"]),
  /** The same result in other sizes or qualities. */
  variants: Schema.Array(GameAssetEntry),
  /** Where a file outside the workspace is served. Its `relativePath` is then its name alone. */
  mediaUrl: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8_192))),
});
export type GameStoryResult = typeof GameStoryResult.Type;

/** One request of a chat, and what came of it. */
export const GameStoryStep = Schema.Struct({
  id: GameStoryId,
  ordinal: NonNegativeInt,
  /** Null when what asked for it is no longer in the chat. */
  ask: Schema.NullOr(GameStoryMessage),
  /** What was said between the last step and this one, and what was added while it worked. */
  talk: Schema.Array(GameStoryMessage).check(Schema.isMaxLength(20)),
  state: Schema.Literals(["live", "done", "failed", "stopped"]),
  startedAt: IsoDateTime,
  endedAt: Schema.optionalKey(IsoDateTime),
  results: Schema.Array(GameStoryResult).check(Schema.isMaxLength(24)),
  /** How many more media files it wrote where its results are. */
  others: NonNegativeInt,
  changedFiles: NonNegativeInt,
  /** How its last reply begins, as Markdown. */
  reply: Schema.String.check(Schema.isMaxLength(2_000)),
  /** The steps it goes on from, the main one first. None when it starts something new. */
  sources: Schema.Array(
    Schema.Struct({
      stepId: GameStoryId,
      /** The one of that step's results it was made from, when it is known. */
      result: Schema.NullOr(NonNegativeInt),
    }),
  ).check(Schema.isMaxLength(3)),
});
export type GameStoryStep = typeof GameStoryStep.Type;

export const GameStudioStorySubscribeInput = Schema.Struct({
  cwd: GameStudioPath,
  threadId: ThreadId,
  /** How many of the chat's newest turns to tell. */
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(2_000))),
});
export type GameStudioStorySubscribeInput = typeof GameStudioStorySubscribeInput.Type;

export const GameStoryEvent = Schema.Struct({
  /** Whether these steps replace all that came before, as the first ones do. */
  whole: Schema.Boolean,
  /** The steps that are new or read differently now. */
  steps: Schema.Array(GameStoryStep),
  removed: Schema.Array(GameStoryId),
  /** Whether the chat has turns from before the first step. */
  earlier: Schema.Boolean,
});
export type GameStoryEvent = typeof GameStoryEvent.Type;

export const GameCanvasFrameGrid = Schema.Struct({
  cols: PositiveInt.check(Schema.isLessThanOrEqualTo(32)),
  rows: PositiveInt.check(Schema.isLessThanOrEqualTo(32)),
  fps: PositiveInt.check(Schema.isLessThanOrEqualTo(60)),
});
export type GameCanvasFrameGrid = typeof GameCanvasFrameGrid.Type;

const GameCanvasNodeBaseFields = {
  id: GameStudioEntityId,
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(48)),
  height: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(48)),
  title: Schema.String.check(Schema.isMaxLength(STUDIO_TITLE_MAX_LENGTH)),
  zIndex: Schema.optionalKey(Schema.Int),
  createdBy: Schema.optionalKey(GameCanvasAuthor),
  /** The step of a chat's story it was put beside. `x` and `y` then count from that step. */
  anchorId: Schema.optionalKey(GameStoryId),
};

export const GameCanvasNoteNode = Schema.Struct({
  ...GameCanvasNodeBaseFields,
  kind: Schema.Literal("note"),
  body: Schema.String.check(Schema.isMaxLength(STUDIO_BODY_MAX_LENGTH)),
  filePath: Schema.optionalKey(GameStudioPath),
  color: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(32))),
});
export type GameCanvasNoteNode = typeof GameCanvasNoteNode.Type;

export const GameCanvasAssetNode = Schema.Struct({
  ...GameCanvasNodeBaseFields,
  kind: Schema.Literal("asset"),
  relativePath: GameStudioPath,
  assetKind: GameAssetKind,
  pixelated: Schema.optionalKey(Schema.Boolean),
  loop: Schema.optionalKey(Schema.Boolean),
  muted: Schema.optionalKey(Schema.Boolean),
  frameGrid: Schema.optionalKey(GameCanvasFrameGrid),
});
export type GameCanvasAssetNode = typeof GameCanvasAssetNode.Type;

export const GameCanvasFrameNode = Schema.Struct({
  ...GameCanvasNodeBaseFields,
  kind: Schema.Literal("frame"),
  color: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(32))),
});
export type GameCanvasFrameNode = typeof GameCanvasFrameNode.Type;

export const GameCanvasGameNode = Schema.Struct({
  ...GameCanvasNodeBaseFields,
  kind: Schema.Literal("game"),
});
export type GameCanvasGameNode = typeof GameCanvasGameNode.Type;

export const GameCanvasNode = Schema.Union([
  GameCanvasNoteNode,
  GameCanvasAssetNode,
  GameCanvasFrameNode,
  GameCanvasGameNode,
]);
export type GameCanvasNode = typeof GameCanvasNode.Type;

export const GameCanvasNodePatch = Schema.Struct({
  x: Schema.optionalKey(Schema.Finite),
  y: Schema.optionalKey(Schema.Finite),
  width: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(48))),
  height: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(48))),
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(STUDIO_TITLE_MAX_LENGTH))),
  zIndex: Schema.optionalKey(Schema.Int),
  anchorId: Schema.optionalKey(Schema.NullOr(GameStoryId)),
  body: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(STUDIO_BODY_MAX_LENGTH))),
  filePath: Schema.optionalKey(Schema.NullOr(GameStudioPath)),
  color: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(32)))),
  relativePath: Schema.optionalKey(GameStudioPath),
  assetKind: Schema.optionalKey(GameAssetKind),
  pixelated: Schema.optionalKey(Schema.Boolean),
  loop: Schema.optionalKey(Schema.Boolean),
  muted: Schema.optionalKey(Schema.Boolean),
  frameGrid: Schema.optionalKey(Schema.NullOr(GameCanvasFrameGrid)),
});
export type GameCanvasNodePatch = typeof GameCanvasNodePatch.Type;

export const GameCanvasEdge = Schema.Struct({
  id: GameStudioEntityId,
  fromNodeId: GameStudioEntityId,
  toNodeId: GameStudioEntityId,
  label: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
});
export type GameCanvasEdge = typeof GameCanvasEdge.Type;

export const GameCanvasBoard = Schema.Struct({
  id: GameCanvasBoardId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(STUDIO_TITLE_MAX_LENGTH)),
  revision: NonNegativeInt,
  updatedAt: IsoDateTime,
  nodes: Schema.Array(GameCanvasNode),
  edges: Schema.Array(GameCanvasEdge),
});
export type GameCanvasBoard = typeof GameCanvasBoard.Type;

export const GameCanvasBoardSummary = Schema.Struct({
  id: GameCanvasBoardId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(STUDIO_TITLE_MAX_LENGTH)),
  revision: NonNegativeInt,
  updatedAt: IsoDateTime,
  nodeCount: NonNegativeInt,
  edgeCount: NonNegativeInt,
});
export type GameCanvasBoardSummary = typeof GameCanvasBoardSummary.Type;

export const GameCanvasOp = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("add-node"),
    node: GameCanvasNode,
  }),
  Schema.Struct({
    op: Schema.Literal("update-node"),
    nodeId: GameStudioEntityId,
    patch: GameCanvasNodePatch,
  }),
  Schema.Struct({
    op: Schema.Literal("remove-node"),
    nodeId: GameStudioEntityId,
  }),
  Schema.Struct({
    op: Schema.Literal("add-edge"),
    edge: GameCanvasEdge,
  }),
  Schema.Struct({
    op: Schema.Literal("remove-edge"),
    edgeId: GameStudioEntityId,
  }),
  Schema.Struct({
    op: Schema.Literal("rename-board"),
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(STUDIO_TITLE_MAX_LENGTH)),
  }),
]);
export type GameCanvasOp = typeof GameCanvasOp.Type;

export const GameStudioCanvasListBoardsInput = Schema.Struct({
  cwd: GameStudioPath,
});
export type GameStudioCanvasListBoardsInput = typeof GameStudioCanvasListBoardsInput.Type;

export const GameStudioCanvasListBoardsResult = Schema.Struct({
  boards: Schema.Array(GameCanvasBoardSummary),
});
export type GameStudioCanvasListBoardsResult = typeof GameStudioCanvasListBoardsResult.Type;

export const GameStudioCanvasReadBoardInput = Schema.Struct({
  cwd: GameStudioPath,
  boardId: Schema.optionalKey(GameCanvasBoardId),
});
export type GameStudioCanvasReadBoardInput = typeof GameStudioCanvasReadBoardInput.Type;

export const GameStudioCanvasReadBoardResult = Schema.Struct({
  board: GameCanvasBoard,
});
export type GameStudioCanvasReadBoardResult = typeof GameStudioCanvasReadBoardResult.Type;

export const GameStudioCanvasCreateBoardInput = Schema.Struct({
  cwd: GameStudioPath,
  boardId: Schema.optionalKey(GameCanvasBoardId),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(STUDIO_TITLE_MAX_LENGTH)),
});
export type GameStudioCanvasCreateBoardInput = typeof GameStudioCanvasCreateBoardInput.Type;

export const GameStudioCanvasDeleteBoardInput = Schema.Struct({
  cwd: GameStudioPath,
  boardId: GameCanvasBoardId,
});
export type GameStudioCanvasDeleteBoardInput = typeof GameStudioCanvasDeleteBoardInput.Type;

export const GameStudioCanvasDeleteBoardResult = Schema.Struct({
  deleted: Schema.Boolean,
});
export type GameStudioCanvasDeleteBoardResult = typeof GameStudioCanvasDeleteBoardResult.Type;

export const GameStudioCanvasApplyOpsInput = Schema.Struct({
  cwd: GameStudioPath,
  boardId: Schema.optionalKey(GameCanvasBoardId),
  expectedRevision: Schema.optionalKey(NonNegativeInt),
  ops: Schema.Array(GameCanvasOp).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});
export type GameStudioCanvasApplyOpsInput = typeof GameStudioCanvasApplyOpsInput.Type;

/**
 * `script` and `page` are served over HTTP; the rest open their own window on the computer that
 * runs the server.
 */
export const GamePlayKind = Schema.Literals([
  "script",
  "page",
  "godot",
  "program",
  "launcher",
  "command",
]);
export type GamePlayKind = typeof GamePlayKind.Type;

/** Something in the workspace that one click can run. */
export const GamePlayTarget = Schema.Struct({
  /** The same every time the workspace is searched. */
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(STUDIO_PATH_MAX_LENGTH + 160)),
  kind: GamePlayKind,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(STUDIO_TITLE_MAX_LENGTH)),
  /** Relative to the workspace, and empty at its root. */
  directory: Schema.String.check(Schema.isMaxLength(STUDIO_PATH_MAX_LENGTH)),
  /** What runs, or the page that opens. */
  command: TrimmedNonEmptyString.check(Schema.isMaxLength(STUDIO_COMMAND_MAX_LENGTH)),
  iconPath: Schema.optionalKey(GameStudioPath),
  /** Epoch milliseconds of the newest file that says when this last changed. */
  modifiedAt: Schema.optionalKey(NonNegativeInt),
});
export type GamePlayTarget = typeof GamePlayTarget.Type;

/** A command the user added because nothing in the workspace says how to run it. */
export const GamePlayCommand = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  command: TrimmedNonEmptyString.check(Schema.isMaxLength(STUDIO_COMMAND_MAX_LENGTH)),
  directory: Schema.optionalKey(GameStudioPath),
});
export type GamePlayCommand = typeof GamePlayCommand.Type;

export const GamePlayConfig = Schema.Struct({
  commands: Schema.optionalKey(Schema.Array(GamePlayCommand).check(Schema.isMaxLength(50))),
});
export type GamePlayConfig = typeof GamePlayConfig.Type;

export const GamePlayState = Schema.Literals(["stopped", "starting", "running", "error"]);
export type GamePlayState = typeof GamePlayState.Type;

export const GamePlaySession = Schema.Struct({
  state: GamePlayState,
  /** What runs now, or what ran last. */
  target: Schema.optionalKey(GamePlayTarget),
  /** Present once something answers there. */
  url: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512))),
  /** Also tells one run from the next. */
  startedAt: Schema.optionalKey(IsoDateTime),
  /** What it is doing before it runs; a Godot project reads new pictures and sounds first. */
  step: Schema.optionalKey(Schema.Literals(["importing"])),
  /** Why the state is `error`. */
  problem: Schema.optionalKey(Schema.Literals(["exited", "godot_missing", "failed"])),
  exitCode: Schema.optionalKey(Schema.Int),
});
export type GamePlaySession = typeof GamePlaySession.Type;

export const GamePlayLogLine = Schema.Struct({
  id: NonNegativeInt,
  text: Schema.String.check(Schema.isMaxLength(4_000)),
  level: Schema.optionalKey(Schema.Literals(["warning", "error"])),
});
export type GamePlayLogLine = typeof GamePlayLogLine.Type;

export const GamePlayEvent = Schema.Struct({
  session: GamePlaySession,
  /** Only the lines written since the previous event. */
  lines: Schema.Array(GamePlayLogLine),
});
export type GamePlayEvent = typeof GamePlayEvent.Type;

export const GameStudioPlayListInput = Schema.Struct({ cwd: GameStudioPath });
export type GameStudioPlayListInput = typeof GameStudioPlayListInput.Type;

export const GameStudioPlayListResult = Schema.Struct({
  /** Saved commands, then what the search found, newest first. */
  targets: Schema.Array(GamePlayTarget),
  config: GamePlayConfig,
  /** Where the targets' icons are served, relative to the server. */
  mediaUrl: Schema.String,
});
export type GameStudioPlayListResult = typeof GameStudioPlayListResult.Type;

export const GameStudioPlayStartInput = Schema.Struct({
  cwd: GameStudioPath,
  targetId: GamePlayTarget.fields.id,
  /** Without this, a target that already runs is left alone. */
  restart: Schema.optionalKey(Schema.Boolean),
});
export type GameStudioPlayStartInput = typeof GameStudioPlayStartInput.Type;

export const GameStudioPlayStopInput = Schema.Struct({ cwd: GameStudioPath });
export type GameStudioPlayStopInput = typeof GameStudioPlayStopInput.Type;

export const GameStudioPlaySaveConfigInput = Schema.Struct({
  cwd: GameStudioPath,
  config: GamePlayConfig,
});
export type GameStudioPlaySaveConfigInput = typeof GameStudioPlaySaveConfigInput.Type;

export const GameStudioPlaySubscribeInput = Schema.Struct({ cwd: GameStudioPath });
export type GameStudioPlaySubscribeInput = typeof GameStudioPlaySubscribeInput.Type;
