import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  NonNegativeInt,
  PortSchema,
  PositiveInt,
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

export const GameAssetEntry = Schema.Struct({
  relativePath: GameStudioPath,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  directory: Schema.String.check(Schema.isMaxLength(STUDIO_PATH_MAX_LENGTH)),
  kind: GameAssetKind,
  extension: TrimmedNonEmptyString.check(Schema.isMaxLength(24)),
  sizeBytes: NonNegativeInt,
  modifiedAt: IsoDateTime,
  dimensions: Schema.optionalKey(GameAssetDimensions),
});
export type GameAssetEntry = typeof GameAssetEntry.Type;

export const GameAssetSort = Schema.Literals(["name", "newest", "size"]);
export type GameAssetSort = typeof GameAssetSort.Type;

export const GameAssetConfig = Schema.Struct({
  roots: Schema.optionalKey(Schema.Array(GameStudioPath)),
  excludeDirs: Schema.optionalKey(Schema.Array(GameStudioPath)),
  useDefaultExcludes: Schema.optionalKey(Schema.Boolean),
  importDir: Schema.optionalKey(GameStudioPath),
});
export type GameAssetConfig = typeof GameAssetConfig.Type;

export const GameAssetFolderSummary = Schema.Struct({
  relativePath: GameStudioPath,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  count: NonNegativeInt,
});
export type GameAssetFolderSummary = typeof GameAssetFolderSummary.Type;

const AssetCursor = TrimmedNonEmptyString.check(Schema.isMaxLength(256));

export const GameStudioAssetsListInput = Schema.Struct({
  cwd: GameStudioPath,
  directory: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(STUDIO_PATH_MAX_LENGTH))),
  recursive: Schema.optionalKey(Schema.Boolean),
  kind: Schema.optionalKey(GameAssetKind),
  query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  showExcluded: Schema.optionalKey(Schema.Boolean),
  sort: Schema.optionalKey(GameAssetSort),
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(200))),
  cursor: Schema.optionalKey(AssetCursor),
  includeFolders: Schema.optionalKey(Schema.Boolean),
  refresh: Schema.optionalKey(Schema.Boolean),
});
export type GameStudioAssetsListInput = typeof GameStudioAssetsListInput.Type;

export const GameStudioAssetsListResult = Schema.Struct({
  cwd: GameStudioPath,
  assets: Schema.Array(GameAssetEntry),
  folders: Schema.optionalKey(Schema.Array(GameAssetFolderSummary)),
  foldersTruncated: Schema.optionalKey(Schema.Boolean),
  total: NonNegativeInt,
  truncated: Schema.Boolean,
  nextCursor: Schema.optionalKey(AssetCursor),
  scanIncomplete: Schema.optionalKey(Schema.Boolean),
  config: Schema.optionalKey(GameAssetConfig),
});
export type GameStudioAssetsListResult = typeof GameStudioAssetsListResult.Type;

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
  overwrite: Schema.optionalKey(Schema.Boolean),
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

export const GameViewportPreset = Schema.Literals([
  "free",
  "desktop-16x9",
  "mobile-portrait",
  "mobile-landscape",
  "square",
]);
export type GameViewportPreset = typeof GameViewportPreset.Type;

export const GameCanvasAuthor = Schema.Literals(["user", "agent"]);
export type GameCanvasAuthor = typeof GameCanvasAuthor.Type;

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
  preset: Schema.optionalKey(GameViewportPreset),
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
  body: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(STUDIO_BODY_MAX_LENGTH))),
  filePath: Schema.optionalKey(Schema.NullOr(GameStudioPath)),
  color: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(32)))),
  relativePath: Schema.optionalKey(GameStudioPath),
  assetKind: Schema.optionalKey(GameAssetKind),
  pixelated: Schema.optionalKey(Schema.Boolean),
  loop: Schema.optionalKey(Schema.Boolean),
  muted: Schema.optionalKey(Schema.Boolean),
  frameGrid: Schema.optionalKey(Schema.NullOr(GameCanvasFrameGrid)),
  preset: Schema.optionalKey(GameViewportPreset),
});
export type GameCanvasNodePatch = typeof GameCanvasNodePatch.Type;

export const GameCanvasEdgeKind = Schema.Literals(["reference", "flow", "dependency"]);
export type GameCanvasEdgeKind = typeof GameCanvasEdgeKind.Type;

export const GameCanvasEdge = Schema.Struct({
  id: GameStudioEntityId,
  fromNodeId: GameStudioEntityId,
  toNodeId: GameStudioEntityId,
  label: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
  kind: Schema.optionalKey(GameCanvasEdgeKind),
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

export const GameCanvasEvent = Schema.Struct({
  cwd: GameStudioPath,
  boardId: GameCanvasBoardId,
  previousRevision: NonNegativeInt,
  revision: NonNegativeInt,
  batch: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
  ops: Schema.Array(GameCanvasOp),
  board: GameCanvasBoard,
});
export type GameCanvasEvent = typeof GameCanvasEvent.Type;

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
  batch: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
  ops: Schema.Array(GameCanvasOp).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});
export type GameStudioCanvasApplyOpsInput = typeof GameStudioCanvasApplyOpsInput.Type;

export const GameStudioCanvasApplyOpsResult = Schema.Struct({
  board: GameCanvasBoard,
  previousRevision: NonNegativeInt,
  revision: NonNegativeInt,
});
export type GameStudioCanvasApplyOpsResult = typeof GameStudioCanvasApplyOpsResult.Type;

export const GameStudioCanvasSubscribeInput = Schema.Struct({
  cwd: GameStudioPath,
  boardId: Schema.optionalKey(GameCanvasBoardId),
});
export type GameStudioCanvasSubscribeInput = typeof GameStudioCanvasSubscribeInput.Type;

export const GameServerStartupMode = Schema.Literals([
  "auto",
  "package-script",
  "static",
  "custom",
]);
export type GameServerStartupMode = typeof GameServerStartupMode.Type;

export const GameServerResolvedMode = Schema.Literals(["package-script", "static", "custom"]);
export type GameServerResolvedMode = typeof GameServerResolvedMode.Type;

export const GameServerDetectedMode = Schema.Literals(["package-script", "static", "none"]);
export type GameServerDetectedMode = typeof GameServerDetectedMode.Type;

export const GameServerPackageManager = Schema.Literals(["vp", "pnpm", "bun", "yarn", "npm"]);
export type GameServerPackageManager = typeof GameServerPackageManager.Type;

export const GameServerStatusState = Schema.Literals(["stopped", "starting", "running", "error"]);
export type GameServerStatusState = typeof GameServerStatusState.Type;

export const GameServerConfig = Schema.Struct({
  mode: GameServerStartupMode,
  rootDir: Schema.optionalKey(GameStudioPath),
  script: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  command: Schema.optionalKey(
    TrimmedNonEmptyString.check(Schema.isMaxLength(STUDIO_COMMAND_MAX_LENGTH)),
  ),
  port: Schema.optionalKey(PortSchema),
  autoReloadOnChange: Schema.optionalKey(Schema.Boolean),
});
export type GameServerConfig = typeof GameServerConfig.Type;

export const GameServerInspection = Schema.Struct({
  cwd: GameStudioPath,
  detectedMode: GameServerDetectedMode,
  packageManager: Schema.optionalKey(GameServerPackageManager),
  availableScripts: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  recommendedScript: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  staticRoot: Schema.optionalKey(GameStudioPath),
  entryHtml: Schema.optionalKey(GameStudioPath),
  savedConfig: Schema.optionalKey(GameServerConfig),
});
export type GameServerInspection = typeof GameServerInspection.Type;

export const GameServerLogEntry = Schema.Struct({
  id: NonNegativeInt,
  timestamp: IsoDateTime,
  stream: Schema.Literals(["stdout", "stderr", "system"]),
  text: Schema.String.check(Schema.isMaxLength(4000)),
});
export type GameServerLogEntry = typeof GameServerLogEntry.Type;

export const GameServerSnapshot = Schema.Struct({
  cwd: GameStudioPath,
  state: GameServerStatusState,
  mode: Schema.optionalKey(GameServerResolvedMode),
  commandSummary: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(STUDIO_COMMAND_MAX_LENGTH)),
  ),
  url: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512))),
  port: Schema.optionalKey(PortSchema),
  pid: Schema.optionalKey(PositiveInt),
  startedAt: Schema.optionalKey(IsoDateTime),
  reloadToken: NonNegativeInt,
  lastError: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  logs: Schema.Array(GameServerLogEntry),
});
export type GameServerSnapshot = typeof GameServerSnapshot.Type;

export const GameStudioServerInspectInput = Schema.Struct({
  cwd: GameStudioPath,
});
export type GameStudioServerInspectInput = typeof GameStudioServerInspectInput.Type;

export const GameStudioServerStatusInput = Schema.Struct({
  cwd: GameStudioPath,
});
export type GameStudioServerStatusInput = typeof GameStudioServerStatusInput.Type;

export const GameStudioServerStartInput = Schema.Struct({
  cwd: GameStudioPath,
  config: Schema.optionalKey(GameServerConfig),
});
export type GameStudioServerStartInput = typeof GameStudioServerStartInput.Type;

export const GameStudioServerStopInput = Schema.Struct({
  cwd: GameStudioPath,
});
export type GameStudioServerStopInput = typeof GameStudioServerStopInput.Type;

export const GameStudioServerSaveConfigInput = Schema.Struct({
  cwd: GameStudioPath,
  config: GameServerConfig,
});
export type GameStudioServerSaveConfigInput = typeof GameStudioServerSaveConfigInput.Type;

export const GameStudioServerSubscribeInput = Schema.Struct({
  cwd: GameStudioPath,
});
export type GameStudioServerSubscribeInput = typeof GameStudioServerSubscribeInput.Type;
