import {
  GameAssetConfig,
  GameCanvasBoardId,
  GameCanvasOp,
  GameServerConfig,
  GameServerInspection,
  GameServerSnapshot,
  GameStudioAssetCropResult,
  GameStudioAssetsListInput,
  GameStudioAssetsListResult,
  GameStudioAssetsSaveConfigResult,
  GameStudioAssetSplitSpritesheetResult,
  GameStudioCanvasApplyOpsResult,
  GameStudioCanvasListBoardsResult,
  GameStudioCanvasReadBoardResult,
  GameStudioPath,
  NonNegativeInt,
  OrchestratorMcpFailure,
  PositiveInt,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as GameAssetsService from "../../../gameStudio/GameAssetsService.ts";
import * as GameCanvasService from "../../../gameStudio/GameCanvasService.ts";
import * as GameServerRuntimeService from "../../../gameStudio/GameServerRuntimeService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const OptionalCwd = Schema.optionalKey(
  GameStudioPath.annotate({
    description: "Workspace path. Omit to use the calling thread's workspace.",
  }),
);

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    GameCanvasService.GameCanvasService,
    GameAssetsService.GameAssetsService,
    GameServerRuntimeService.GameServerRuntimeService,
  ],
};

const StudioCanvasListTool = Tool.make("studio_canvas_list", {
  ...shared,
  description: "List Game Studio canvas boards in the workspace.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
  }),
  success: GameStudioCanvasListBoardsResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const StudioCanvasReadTool = Tool.make("studio_canvas_read", {
  ...shared,
  description: "Read a Game Studio canvas board (defaults to 'main', creating it if absent).",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
    boardId: Schema.optionalKey(GameCanvasBoardId),
  }),
  success: GameStudioCanvasReadBoardResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const StudioCanvasEditTool = Tool.make("studio_canvas_edit", {
  ...shared,
  description:
    "Apply atomic ops (add-node, update-node, remove-node, add-edge, remove-edge, rename-board) to a Game Studio canvas board. Updates open UI panels live.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
    boardId: Schema.optionalKey(GameCanvasBoardId),
    expectedRevision: Schema.optionalKey(NonNegativeInt),
    batch: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
    ops: Schema.Array(GameCanvasOp).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  }),
  success: GameStudioCanvasApplyOpsResult,
}).annotate(Tool.Destructive, false);

const StudioAssetsListTool = Tool.make("studio_assets_list", {
  ...shared,
  description:
    "Browse game assets by relative directory. Recursive by default. Pass nextCursor as cursor for more.",
  parameters: Schema.Struct({ ...GameStudioAssetsListInput.fields, cwd: OptionalCwd }),
  success: GameStudioAssetsListResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const StudioAssetsConfigureTool = Tool.make("studio_assets_configure", {
  ...shared,
  description:
    "Replace workspace asset settings. Use relative directories. Pass an empty config to reset.",
  parameters: Schema.Struct({ cwd: OptionalCwd, config: GameAssetConfig }),
  success: GameStudioAssetsSaveConfigResult,
}).annotate(Tool.Destructive, false);

const StudioAssetsCropTool = Tool.make("studio_assets_crop", {
  ...shared,
  description: "Crop a workspace PNG image into a new PNG asset.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
    relativePath: GameStudioPath,
    x: NonNegativeInt,
    y: NonNegativeInt,
    width: PositiveInt,
    height: PositiveInt,
    outputPath: Schema.optionalKey(GameStudioPath),
  }),
  success: GameStudioAssetCropResult,
}).annotate(Tool.Destructive, false);

const StudioAssetsSplitSpritesheetTool = Tool.make("studio_assets_split_spritesheet", {
  ...shared,
  description: "Split a PNG spritesheet into numbered grid PNG frames and an optional JSON atlas.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
    relativePath: GameStudioPath,
    cols: PositiveInt.check(Schema.isLessThanOrEqualTo(32)),
    rows: PositiveInt.check(Schema.isLessThanOrEqualTo(32)),
    outputDir: Schema.optionalKey(GameStudioPath),
    prefix: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
    writeAtlasJson: Schema.optionalKey(Schema.Boolean),
  }),
  success: GameStudioAssetSplitSpritesheetResult,
}).annotate(Tool.Destructive, false);

const StudioGameServerInspectTool = Tool.make("studio_game_server_inspect", {
  ...shared,
  description:
    "Inspect a workspace for web game dev scripts, package manager, or static HTML entry.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
  }),
  success: GameServerInspection,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const StudioGameServerStatusTool = Tool.make("studio_game_server_status", {
  ...shared,
  description: "Get the Live Game Server status, URL, reload token, and recent stdout/stderr logs.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
  }),
  success: GameServerSnapshot,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const StudioGameServerStartTool = Tool.make("studio_game_server_start", {
  ...shared,
  description:
    "Start or restart the Live Game Server for the workspace. Returns the local URL for live playtesting with preview_* tools.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
    config: Schema.optionalKey(GameServerConfig),
    restart: Schema.optionalKey(Schema.Boolean),
  }),
  success: GameServerSnapshot,
}).annotate(Tool.Destructive, false);

const StudioGameServerStopTool = Tool.make("studio_game_server_stop", {
  ...shared,
  description: "Stop the running Live Game Server for the workspace.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
  }),
  success: GameServerSnapshot,
}).annotate(Tool.Destructive, true);

export const GameStudioToolkit = Toolkit.make(
  StudioCanvasListTool,
  StudioCanvasReadTool,
  StudioCanvasEditTool,
  StudioAssetsListTool,
  StudioAssetsConfigureTool,
  StudioAssetsCropTool,
  StudioAssetsSplitSpritesheetTool,
  StudioGameServerInspectTool,
  StudioGameServerStatusTool,
  StudioGameServerStartTool,
  StudioGameServerStopTool,
);
