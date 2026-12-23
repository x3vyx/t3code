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
  GameStudioAssetSplitSpritesheetResult,
  GameStudioCanvasListBoardsResult,
  GameStudioCanvasReadBoardResult,
  GameStudioEntityId,
  GameStudioPath,
  GameStudioReviewUpdateResult,
} from "@t3tools/contracts/gameStudio";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { StudioPlanEdit } from "@t3tools/contracts/studioPlan";
import {
  StudioComputer,
  StudioFind,
  StudioJob,
  StudioJobCheck,
  StudioJobId,
  StudioToolGroup,
  StudioToolId,
  StudioToolMethod,
} from "@t3tools/contracts/studioTools";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ServerConfig from "../../../config.ts";
import * as GameAssetsService from "../../../gameStudio/GameAssetsService.ts";
import * as GameCanvasService from "../../../gameStudio/GameCanvasService.ts";
import * as GamePlayService from "../../../gameStudio/GamePlayService.ts";
import * as StudioPieces from "../../../gameStudio/pieces/StudioPieces.ts";
import * as StudioPlans from "../../../gameStudio/plan/StudioPlans.ts";
import * as StudioTools from "../../../gameStudio/tools/StudioTools.ts";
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
    FileSystem.FileSystem,
    Path.Path,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    ServerConfig.ServerConfig,
    GameCanvasService.GameCanvasService,
    GameAssetsService.GameAssetsService,
    GamePlayService.GamePlayService,
    StudioPieces.StudioPieces,
    StudioPlans.StudioPlans,
    StudioTools.StudioTools,
  ],
};

const Worked = Schema.Struct({
  how: Schema.String,
  path: Schema.optionalKey(Schema.String),
  project: Schema.optionalKey(Schema.String),
  savedAt: Schema.String,
});

const StudioGuideTool = Tool.make("studio_guide", {
  ...shared,
  description:
    "See what this computer has for making images, video, sound, 3D and games, and which one is best for the job. Call it before you make something, recommend a tool, judge a link to one, or install or download anything. `jobs` says which one to `use`: the best, not the quickest to set up. Follow the `next` of the job you have. `tools` has where each one is, how it worked before (`worked`), scripts that use it, and the user's `note`, which you follow. `finds` are tools on the web that someone already judged. `servers` are MCP servers no chat loads: run their tools with studio_mcp_call, and ask again with a tool's name for `parameters` it came without. Never use one in `turnedOff`.",
  parameters: Schema.Struct({
    need: Schema.optionalKey(
      TrimmedNonEmptyString.check(Schema.isMaxLength(200)).annotate({
        description:
          "The job in a few English words, such as 'remove video background', 'text to speech' or 'search notion', and the link if the user sent one. Omit it for a short list of everything.",
      }),
    ),
  }),
  success: Schema.Struct({
    computer: StudioComputer,
    /** The ones that `need` can be. */
    jobs: Schema.Array(
      Schema.Struct({
        id: StudioJobId,
        name: Schema.String,
        does: Schema.optionalKey(Schema.String),
        use: Schema.optionalKey(Schema.String),
        chosenByUser: Schema.optionalKey(Schema.Literal(true)),
        why: Schema.optionalKey(Schema.String),
        checkedAt: Schema.optionalKey(Schema.String),
        next: Schema.optionalKey(Schema.String),
      }),
    ),
    finds: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        does: Schema.String,
        verdict: StudioFind.fields.verdict,
        why: Schema.String,
        url: Schema.optionalKey(Schema.String),
        needsCloud: Schema.optionalKey(Schema.Boolean),
        foundAt: Schema.String,
      }),
    ),
    tools: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        does: Schema.String,
        version: Schema.optionalKey(Schema.String),
        command: Schema.optionalKey(Schema.String),
        note: Schema.optionalKey(Schema.String),
        needsModel: Schema.optionalKey(Schema.Literal(true)),
        places: Schema.Array(
          Schema.Struct({
            path: Schema.String,
            files: Schema.optionalKey(Schema.Array(Schema.String)),
          }),
        ),
        worked: Schema.Array(Worked),
        scripts: Schema.Array(Schema.String),
      }),
    ),
    servers: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        tools: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            does: Schema.String,
            parameters: Schema.optionalKey(Schema.Unknown),
          }),
        ),
        note: Schema.optionalKey(Schema.String),
        worked: Schema.optionalKey(Schema.Array(Worked)),
        others: Schema.optionalKey(Schema.Array(Schema.String)),
        problem: Schema.optionalKey(Schema.String),
      }),
    ),
    /** The rest that is here, by name. */
    others: Schema.Array(Schema.String),
    moreOthers: Schema.optionalKey(Schema.Number),
    turnedOff: Schema.Array(Schema.String),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const StudioMcpCallTool = Tool.make("studio_mcp_call", {
  ...shared,
  description:
    "Run a tool of an MCP server that no chat loads. studio_guide finds the tool and its parameters. The server starts by itself. Pictures, other files and very long text come back as paths in `files`.",
  parameters: Schema.Struct({
    server: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
    tool: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
    arguments: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    cwd: OptionalCwd,
  }),
  success: Schema.Struct({
    text: Schema.optionalKey(Schema.String),
    files: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const StudioSaveMethodTool = Tool.make("studio_save_method", {
  ...shared,
  description:
    "Save how you got a program, AI model or service to work, so nobody has to work it out again. Do it after you install or download one, and when you find what gives a good result. A new one is added to the user's Tools.",
  parameters: Schema.Struct({
    tool: StudioToolId.annotate({
      description: "Its id or name in studio_guide, or the name of a new one.",
    }),
    how: StudioToolMethod.fields.how.annotate({
      description: "The exact command or steps, the settings that worked, and what to avoid.",
    }),
    path: Schema.optionalKey(
      GameStudioPath.annotate({ description: "The script that does it, or where a new one is." }),
    ),
    does: Schema.optionalKey(
      TrimmedNonEmptyString.check(Schema.isMaxLength(200)).annotate({
        description: "Only for a new one: what it does, in a few words.",
      }),
    ),
    group: Schema.optionalKey(StudioToolGroup),
    cwd: OptionalCwd,
  }),
  success: Schema.Struct({ toolId: Schema.String, name: Schema.String }),
}).annotate(Tool.Destructive, false);

const newFind = {
  name: StudioFind.fields.name,
  does: StudioFind.fields.does.annotate({ description: "What it does, in a few words." }),
  url: StudioFind.fields.url,
  needsCloud: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "It is too heavy for this computer." }),
  ),
};

const StudioSaveBestTool = Tool.make("studio_save_best", {
  ...shared,
  description:
    "Save which tool is the best for a job, so every chat uses it and the user sees it in Tools. Do it after you compared on the web what is best now, never from memory. The user's own choice stays: put one you think is better in `better`.",
  parameters: Schema.Struct({
    job: StudioJob.fields.name.annotate({
      description: "Its id in studio_guide, or a new one in a few words, such as 'Lip sync'.",
    }),
    tool: Schema.optionalKey(
      StudioToolId.annotate({ description: "The best one that is already here: its id or name." }),
    ),
    why: Schema.optionalKey(
      StudioFind.fields.why.annotate({
        description: "For the user, in a line or two: which of its models is best, and why.",
      }),
    ),
    better: Schema.optionalKey(
      Schema.Struct({
        ...newFind,
        why: StudioFind.fields.why.annotate({ description: "For the user, in a line or two." }),
      }).annotate({
        description:
          "One that is not here yet and does the job better. Ask the user before you get it.",
      }),
    ),
    sources: Schema.optionalKey(
      StudioJobCheck.fields.sources.annotate({ description: "The pages that say so." }),
    ),
  }),
  success: Schema.Struct({
    job: Schema.String,
    best: Schema.optionalKey(Schema.String),
    chosenByUser: Schema.optionalKey(Schema.String),
  }),
}).annotate(Tool.Destructive, false);

const StudioSaveFindTool = Tool.make("studio_save_find", {
  ...shared,
  description:
    "Save what you think of a tool on the web that is not here, such as a repository or a post the user sent. First read it, compare it with what studio_guide lists for the same job, and check that it is safe to run. The user sees your verdict in Tools, and nobody has to look at it again.",
  parameters: Schema.Struct({
    ...newFind,
    verdict: StudioFind.fields.verdict.annotate({
      description:
        "add: worth having. have-better: something here already does it better. skip: not worth it.",
    }),
    why: StudioFind.fields.why.annotate({
      description: "For the user, in a line or two. With have-better, name the one here.",
    }),
    job: Schema.optionalKey(
      StudioJobId.annotate({
        description: "The job it does better than what is here: its id in studio_guide.",
      }),
    ),
  }),
  success: Schema.Struct({ findId: Schema.String }),
}).annotate(Tool.Destructive, false);

const StudioPlanReadTool = Tool.make("studio_plan_read", {
  ...shared,
  description:
    "The project's plan: what it takes, what is made and what is missing. The app keeps it. For when the user asks about the plan.",
  parameters: Schema.Struct({
    show: Schema.optionalKey(
      Schema.Literals(["now", "missing", "all"]).annotate({
        description:
          "now (default): the phase the project is in. missing: what was left behind in earlier ones. all: every step.",
      }),
    ),
    find: Schema.optionalKey(
      Schema.String.annotate({
        description: "One phase, table or step by its name, with all there is to know about it.",
      }),
    ),
    cwd: OptionalCwd,
  }),
  success: Schema.Struct({ plan: Schema.String }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const { done, todo, review: toReview } = StudioPlanEdit.fields;

const StudioPlanEditTool = Tool.make("studio_plan_edit", {
  ...shared,
  description:
    "Change the project's plan when the user asks for that. The app itself marks what chats make. Each name is a step as studio_plan_read shows it, or some of its parts as `Step: Part, Part`.",
  parameters: Schema.Struct({
    done,
    todo,
    review: toReview.annotate({ description: "What waits for the user to look at it." }),
    out: done.annotate({ description: "What this project does not need." }),
    add: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
          milestone: Schema.optionalKey(Schema.String),
          table: Schema.optionalKey(
            Schema.String.annotate({ description: "For a new row, such as a character." }),
          ),
          why: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(400))),
        }),
      ).check(Schema.isMaxLength(60)),
    ),
    cwd: OptionalCwd,
  }),
  success: Schema.Struct({
    /** What was finished, for the user who reads the chat. */
    did: Schema.optionalKey(Schema.String),
    problems: Schema.optionalKey(Schema.Array(Schema.String)),
    now: Schema.String,
  }),
}).annotate(Tool.Destructive, false);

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
    "Say what the folders of a project hold, so the user finds everything in the Assets tab. It moves nothing, and what you leave out stays as it is. In `folders`, `holds` is `pieces` for a folder with the finished videos, songs, characters or pictures, `source` for what they are made from, and `drafts` for tries and test renders, which the user can clear away. The app already knows usual names such as `out`, `raw` and `work`. For a folder of drafts you looked through, `note` says in a few words what is in it and why it can go or has to stay, and `canGo` whether the project does without it. hiddenDirs are left out of listings, importDir receives added files, and scene is the picture or video behind the project's chats. `now` is what the user sees after it.",
  parameters: Schema.Struct({ cwd: OptionalCwd, config: GameAssetConfig }),
  success: Schema.Struct({ now: Schema.String }),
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
  StudioGuideTool,
  StudioMcpCallTool,
  StudioSaveMethodTool,
  StudioSaveBestTool,
  StudioSaveFindTool,
  StudioPlanReadTool,
  StudioPlanEditTool,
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
