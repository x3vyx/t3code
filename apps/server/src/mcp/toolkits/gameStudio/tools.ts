import { NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  GameAssetConfig,
  GameCanvasBoardId,
  GameCanvasOp,
  GamePlayLogLine,
  GamePlaySession,
  GamePlayTarget,
  GameStudioAssetCropResult,
  GameReview,
  GameStudioAssetsListInput,
  GameStudioAssetsListResult,
  GameStudioAssetsSaveConfigResult,
  GameStudioAssetSplitSpritesheetResult,
  GameStudioCanvasListBoardsResult,
  GameStudioCanvasReadBoardResult,
  GameStudioEntityId,
  GameStudioPath,
  GameStudioReviewUpdateResult,
} from "@t3tools/contracts/gameStudio";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as GameAssetsService from "../../../gameStudio/GameAssetsService.ts";
import * as GameCanvasService from "../../../gameStudio/GameCanvasService.ts";
import * as GamePlayService from "../../../gameStudio/GamePlayService.ts";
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
    GamePlayService.GamePlayService,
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
  description: "Read a Game Studio canvas board. The default one, 'main', starts out empty.",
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
    "Edit a Game Studio canvas board, which the user watches live. The ops apply together or not at all. Leave about 40 px between nodes, and connect related ones with labeled edges.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
    boardId: Schema.optionalKey(GameCanvasBoardId),
    expectedRevision: Schema.optionalKey(NonNegativeInt),
    ops: Schema.Array(GameCanvasOp).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  }),
  success: Schema.Struct({
    boardId: GameCanvasBoardId,
    revision: NonNegativeInt,
    nodeCount: NonNegativeInt,
    edgeCount: NonNegativeInt,
  }),
}).annotate(Tool.Destructive, false);

const { directory, kind, query, review, sort, offset, limit } = GameStudioAssetsListInput.fields;
const { cwd: listedCwd, assets, total, incomplete } = GameStudioAssetsListResult.fields;

const StudioAssetsListTool = Tool.make("studio_assets_list", {
  ...shared,
  description:
    "List the workspace's images, videos, sounds and 3D models, newest first, with what the user decided about them in the Assets panel. review:'changes' returns the files the user wants changed, with their notes.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
    directory,
    kind,
    query,
    review,
    sort,
    offset,
    limit,
  }),
  success: Schema.Struct({
    cwd: listedCwd,
    assets,
    total,
    incomplete,
    /** Only for the files listed. */
    reviews: Schema.Array(GameReview),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const StudioNotesResolveTool = Tool.make("studio_notes_resolve", {
  ...shared,
  description:
    "Mark the user's notes on a file as handled, after changing what they asked for. The user still approves the file.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
    relativePath: GameStudioPath,
    noteIds: Schema.Array(GameStudioEntityId).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  }),
  success: GameStudioReviewUpdateResult,
}).annotate(Tool.Destructive, false);

const StudioAssetsConfigureTool = Tool.make("studio_assets_configure", {
  ...shared,
  description:
    "Replace the Assets panel settings: hiddenDirs are left out of listings, importDir receives added files, scene is the picture or video kept behind the project's chats. Pass an empty config to reset.",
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

const StudioPlayListTool = Tool.make("studio_play_list", {
  ...shared,
  description:
    "List what the user can run from the Games panel: dev scripts, web pages and builds, Godot projects, exported games, and launcher scripts at the workspace root.",
  parameters: Schema.Struct({ cwd: OptionalCwd }),
  success: Schema.Struct({ targets: Schema.Array(GamePlayTarget) }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const PlayReport = Schema.Struct({
  session: GamePlaySession,
  /** The newest lines it wrote. */
  lines: Schema.Array(GamePlayLogLine),
});

const StudioPlayStatusTool = Tool.make("studio_play_status", {
  ...shared,
  description:
    "Read what the user is playing, or played last, with its output and errors. Use it when they report a problem in a game they ran from the Games panel.",
  parameters: Schema.Struct({ cwd: OptionalCwd }),
  success: PlayReport,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const StudioPlayStartTool = Tool.make("studio_play_start", {
  ...shared,
  description:
    "Run a target from studio_play_list on the user's computer, instead of the one that runs now. Web targets return a URL for the preview_* tools; the others open their own window in front of the user.",
  parameters: Schema.Struct({
    cwd: OptionalCwd,
    targetId: GamePlayTarget.fields.id,
    restart: Schema.optionalKey(Schema.Boolean),
  }),
  success: PlayReport,
}).annotate(Tool.Destructive, false);

const StudioPlayStopTool = Tool.make("studio_play_stop", {
  ...shared,
  description: "Stop what the Games panel runs.",
  parameters: Schema.Struct({ cwd: OptionalCwd }),
  success: PlayReport,
}).annotate(Tool.Destructive, true);

export const GameStudioToolkit = Toolkit.make(
  StudioCanvasListTool,
  StudioCanvasReadTool,
  StudioCanvasEditTool,
  StudioAssetsListTool,
  StudioNotesResolveTool,
  StudioAssetsConfigureTool,
  StudioAssetsCropTool,
  StudioAssetsSplitSpritesheetTool,
  StudioPlayListTool,
  StudioPlayStatusTool,
  StudioPlayStartTool,
  StudioPlayStopTool,
);
