import type { GameCanvasOp, GameStudioError } from "@t3tools/contracts/gameStudio";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as GameAssetsService from "../../../gameStudio/GameAssetsService.ts";
import * as GameCanvasService from "../../../gameStudio/GameCanvasService.ts";
import * as GamePlayService from "../../../gameStudio/GamePlayService.ts";
import { describeFolders } from "../../../gameStudio/pieces/folderOrder.ts";
import * as StudioPieces from "../../../gameStudio/pieces/StudioPieces.ts";
import { describeChange, describeNow, describePlan } from "../../../gameStudio/plan/agentPlan.ts";
import { projectCheck } from "../../../gameStudio/plan/projectCheck.ts";
import * as StudioPlans from "../../../gameStudio/plan/StudioPlans.ts";
import { describeGuide } from "../../../gameStudio/tools/agentGuide.ts";
import * as StudioTools from "../../../gameStudio/tools/StudioTools.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller } from "../../threadAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { GameStudioToolkit } from "./tools.ts";

const mapStudioError = (error: GameStudioError) =>
  new OrchestratorMcpFailure({
    code:
      error.code === "outside_workspace"
        ? "capability_denied"
        : error.code === "runtime_error"
          ? "orchestration_error"
          : "invalid_request",
    message: error.message,
  });

const resolveWorkspaceCwd = Effect.fn("GameStudioMcp.resolveWorkspaceCwd")(function* (
  explicitCwd: string | undefined,
  /** Whether every checkout of the project has it in common. */
  options?: { readonly shared: boolean },
) {
  const path = yield* Path.Path;
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const isWhole = explicitCwd !== undefined && path.isAbsolute(explicitCwd);
  if (isWhole && !(options?.shared && scope.thread)) return explicitCwd;
  if (scope.thread === undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Pass `cwd` when calling Game Studio tools outside a thread.",
    });
  }
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const shell = yield* threads
    .getThreadShell(scope.thread.threadId)
    .pipe(Effect.mapError(unavailable));
  if (shell === null) {
    return yield* new OrchestratorMcpFailure({
      code: "thread_not_found",
      message: "The calling thread was not found.",
    });
  }
  const inCheckout = (checkout: string) =>
    explicitCwd === undefined ? checkout : path.resolve(checkout, explicitCwd);
  if (shell.worktreePath && !options?.shared) return inCheckout(shell.worktreePath);
  const projects = yield* ProjectService.ProjectService;
  const project = yield* projects.getById(shell.projectId).pipe(Effect.mapError(unavailable));
  if (Option.isNone(project)) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "The calling thread's project was not found.",
    });
  }
  const { workspaceRoot } = project.value;
  const checkout = shell.worktreePath ?? workspaceRoot;
  const wanted = inCheckout(checkout);
  if (!options?.shared) return wanted;
  // An agent names the checkout it works in, or a folder of it, and means the project.
  const within = path.relative(checkout, wanted);
  if (path.isAbsolute(within) || within.split(path.sep)[0] === "..") return wanted;
  const isProject = yield* projectCheck;
  return (yield* isProject(workspaceRoot)) ? workspaceRoot : checkout;
});

function stampAgentAuthor(ops: ReadonlyArray<GameCanvasOp>): ReadonlyArray<GameCanvasOp> {
  return ops.map((op) =>
    op.op === "add-node" && op.node.createdBy === undefined
      ? { ...op, node: { ...op.node, createdBy: "agent" as const } }
      : op,
  );
}

/** Enough output to see what went wrong without filling the agent's context. */
const playReport = Effect.fn("GameStudioMcp.playReport")(function* (cwd: string) {
  const play = yield* GamePlayService.GamePlayService;
  const { session, lines } = yield* play.status({ cwd }).pipe(Effect.mapError(mapStudioError));
  return {
    session,
    lines: lines.slice(-80).map((line) => ({ ...line, text: line.text.slice(0, 500) })),
  };
});

const handlers = {
  studio_guide: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const studio = yield* StudioTools.StudioTools;
      const now = yield* Clock.currentTimeMillis;
      return describeGuide(yield* studio.guide(input), input.need, now);
    }),
  ),
  studio_mcp_call: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const { limits } = yield* readCaller();
        // An agent asks the user about each call to a server its chat loads. Nobody would ask here.
        if (limits.runtimeMode !== "full-access") {
          return yield* new OrchestratorMcpFailure({
            code: "capability_denied",
            message:
              "Only a chat with full access can use a server that starts when needed. The user can give this one full access, or set the server to load in every chat in Tools.",
          });
        }
        const studio = yield* StudioTools.StudioTools;
        return yield* studio
          .callServer({
            server: input.server,
            tool: input.tool,
            arguments: input.arguments ?? {},
            cwd: yield* resolveWorkspaceCwd(input.cwd),
            onlyReads: limits.interactionMode === "plan",
          })
          .pipe(Effect.mapError(mapStudioError));
      }),
    { linkedCallers: { refused: "use this environment's MCP servers" } },
  ),
  studio_save_method: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const cwd = yield* resolveWorkspaceCwd(input.cwd);
        const studio = yield* StudioTools.StudioTools;
        return yield* studio.saveMethod({ ...input, cwd }).pipe(Effect.mapError(mapStudioError));
      }),
    { linkedCallers: "allowed" },
  ),
  studio_save_best: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const studio = yield* StudioTools.StudioTools;
        return yield* studio.saveBest(input).pipe(Effect.mapError(mapStudioError));
      }),
    { linkedCallers: "allowed" },
  ),
  studio_save_find: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const studio = yield* StudioTools.StudioTools;
        return yield* studio.saveFind(input).pipe(Effect.mapError(mapStudioError));
      }),
    { linkedCallers: "allowed" },
  ),
  studio_plan_read: McpToolAccess.reads(({ cwd: explicitCwd, ...query }) =>
    Effect.gen(function* () {
      const cwd = yield* resolveWorkspaceCwd(explicitCwd, { shared: true });
      const { thread } = yield* McpInvocationContext.McpInvocationContext;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const plans = yield* StudioPlans.StudioPlans;
      const plan = yield* plans.read(cwd).pipe(Effect.mapError(mapStudioError));
      const makers = new Set(
        (plan?.steps ?? []).flatMap(({ status, threadId }) =>
          status === "making" && threadId ? [threadId] : [],
        ),
      );
      const chats = new Map(
        yield* Effect.forEach(makers, (threadId) =>
          threads.getThreadShell(threadId).pipe(
            Effect.orElseSucceed(() => null),
            Effect.map((shell): [string, string] => [
              threadId,
              threadId === thread?.threadId
                ? "in this chat"
                : shell?.activeRunId
                  ? "another chat is on it"
                  : "another chat began it and stopped",
            ]),
          ),
        ),
      );
      return {
        plan: describePlan(plan, query, ({ threadId }) => threadId && chats.get(threadId)),
      };
    }),
  ),
  studio_plan_edit: McpToolAccess.writes(
    ({ cwd: explicitCwd, out = [], add = [], ...marks }) =>
      Effect.gen(function* () {
        const cwd = yield* resolveWorkspaceCwd(explicitCwd, { shared: true });
        const { thread } = yield* McpInvocationContext.McpInvocationContext;
        const plans = yield* StudioPlans.StudioPlans;
        const steps = [
          ...out.map((id) => ({ id, status: "notNeeded" as const })),
          ...add.map(({ milestone, ...step }) => ({
            ...step,
            ...(milestone ? { phase: milestone } : {}),
          })),
        ];
        const { before, plan, problems } = yield* plans
          .editAsAgent({ cwd, edit: { ...marks, steps }, threadId: thread?.threadId })
          .pipe(Effect.mapError(mapStudioError));
        const did = describeChange(before, plan);
        return {
          ...(did ? { did } : {}),
          ...(problems.length > 0 ? { problems } : {}),
          now: describeNow(plan),
        };
      }),
    { linkedCallers: "allowed" },
  ),
  studio_canvas_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const cwd = yield* resolveWorkspaceCwd(input.cwd);
      const canvas = yield* GameCanvasService.GameCanvasService;
      return yield* canvas.listBoards({ cwd }).pipe(Effect.mapError(mapStudioError));
    }),
  ),
  studio_canvas_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const cwd = yield* resolveWorkspaceCwd(input.cwd);
      const canvas = yield* GameCanvasService.GameCanvasService;
      return yield* canvas
        .readBoard({
          cwd,
          ...(input.boardId !== undefined ? { boardId: input.boardId } : {}),
        })
        .pipe(Effect.mapError(mapStudioError));
    }),
  ),
  studio_canvas_edit: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const cwd = yield* resolveWorkspaceCwd(input.cwd);
        const canvas = yield* GameCanvasService.GameCanvasService;
        return yield* canvas
          .applyOps({
            cwd,
            ...(input.boardId !== undefined ? { boardId: input.boardId } : {}),
            ...(input.expectedRevision !== undefined
              ? { expectedRevision: input.expectedRevision }
              : {}),
            ops: stampAgentAuthor(input.ops),
          })
          .pipe(
            Effect.map(({ board: { id, revision, nodes, edges } }) => ({
              boardId: id,
              revision,
              nodeCount: nodes.length,
              edgeCount: edges.length,
            })),
            Effect.mapError(mapStudioError),
          );
      }),
    { linkedCallers: "allowed" },
  ),
  studio_assets_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const cwd = yield* resolveWorkspaceCwd(input.cwd);
      const assets = yield* GameAssetsService.GameAssetsService;
      return yield* assets.listReviewed({ ...input, cwd }).pipe(Effect.mapError(mapStudioError));
    }),
  ),
  studio_notes_resolve: McpToolAccess.writes(
    ({ cwd: explicitCwd, relativePath, noteIds }) =>
      Effect.gen(function* () {
        const cwd = yield* resolveWorkspaceCwd(explicitCwd);
        const assets = yield* GameAssetsService.GameAssetsService;
        return yield* assets
          .updateReview({ cwd, relativePath, resolveNotes: { ids: noteIds, resolved: true } })
          .pipe(Effect.mapError(mapStudioError));
      }),
    { linkedCallers: "allowed" },
  ),
  studio_assets_configure: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const cwd = yield* resolveWorkspaceCwd(input.cwd);
        const assets = yield* GameAssetsService.GameAssetsService;
        const pieces = yield* StudioPieces.StudioPieces;
        yield* assets
          .configure({ cwd, config: input.config })
          .pipe(Effect.mapError(mapStudioError));
        const found = yield* pieces.list({ cwd, limit: 1 }).pipe(Effect.mapError(mapStudioError));
        return { now: describeFolders(found) };
      }),
    { linkedCallers: "allowed" },
  ),
  studio_assets_crop: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const cwd = yield* resolveWorkspaceCwd(input.cwd);
        const assets = yield* GameAssetsService.GameAssetsService;
        return yield* assets
          .cropImage({
            cwd,
            relativePath: input.relativePath,
            x: input.x,
            y: input.y,
            width: input.width,
            height: input.height,
            ...(input.outputPath !== undefined ? { outputPath: input.outputPath } : {}),
          })
          .pipe(Effect.mapError(mapStudioError));
      }),
    { linkedCallers: "allowed" },
  ),
  studio_assets_split_spritesheet: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const cwd = yield* resolveWorkspaceCwd(input.cwd);
        const assets = yield* GameAssetsService.GameAssetsService;
        return yield* assets
          .splitSpritesheet({
            cwd,
            relativePath: input.relativePath,
            cols: input.cols,
            rows: input.rows,
            ...(input.outputDir !== undefined ? { outputDir: input.outputDir } : {}),
            ...(input.prefix !== undefined ? { prefix: input.prefix } : {}),
            ...(input.writeAtlasJson !== undefined ? { writeAtlasJson: input.writeAtlasJson } : {}),
          })
          .pipe(Effect.mapError(mapStudioError));
      }),
    { linkedCallers: "allowed" },
  ),
  studio_play_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const cwd = yield* resolveWorkspaceCwd(input.cwd);
      const play = yield* GamePlayService.GamePlayService;
      const { targets } = yield* play.list({ cwd }).pipe(Effect.mapError(mapStudioError));
      return { targets };
    }),
  ),
  studio_play_status: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      return yield* playReport(yield* resolveWorkspaceCwd(input.cwd));
    }),
  ),
  studio_play_start: McpToolAccess.writes(
    ({ cwd: explicitCwd, targetId, restart }) =>
      Effect.gen(function* () {
        const cwd = yield* resolveWorkspaceCwd(explicitCwd);
        const play = yield* GamePlayService.GamePlayService;
        yield* play
          .start({ cwd, targetId, ...(restart !== undefined && { restart }) })
          .pipe(Effect.mapError(mapStudioError));
        return yield* playReport(cwd);
      }),
    { linkedCallers: "allowed" },
  ),
  studio_play_stop: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const cwd = yield* resolveWorkspaceCwd(input.cwd);
        const play = yield* GamePlayService.GamePlayService;
        yield* play.stop({ cwd }).pipe(Effect.mapError(mapStudioError));
        return yield* playReport(cwd);
      }),
    { linkedCallers: "allowed" },
  ),
} satisfies McpToolAccess.Handlers<typeof GameStudioToolkit.tools>;

export const layer = McpToolAccess.toLayer(GameStudioToolkit, handlers);
