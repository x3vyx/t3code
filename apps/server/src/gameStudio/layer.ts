import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as AgentMcpServers from "../mcp/AgentMcpServers.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as GameAssetsService from "./GameAssetsService.ts";
import * as GameCanvasService from "./GameCanvasService.ts";
import * as GamePlayService from "./GamePlayService.ts";
import * as GameSceneService from "./GameSceneService.ts";
import * as GameStoryService from "./GameStoryService.ts";
import * as MediaLibrary from "./MediaLibrary.ts";
import * as MediaPreviews from "./MediaPreviews.ts";
import * as PieceStories from "./pieces/PieceStories.ts";
import * as StudioPieces from "./pieces/StudioPieces.ts";
import * as StudioStorage from "./pieces/StudioStorage.ts";
import * as PlanKeeper from "./plan/PlanKeeper.ts";
import * as StudioPlans from "./plan/StudioPlans.ts";
import * as SceneMedia from "./SceneMedia.ts";
import * as StudioMedia from "./studioMedia.ts";
import * as StudioTools from "./tools/StudioTools.ts";

/** Everything the Studio's RPC handlers, MCP tools and media route need. */
export const layer = Layer.mergeAll(
  GameAssetsService.layer,
  GameCanvasService.layer,
  GamePlayService.layer,
  GameSceneService.layer,
  StudioPieces.layer,
  StudioStorage.layer.pipe(Layer.provide(ProcessRunner.layer)),
  StudioPlans.layer,
  StudioTools.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        AgentMcpServers.layer,
        ProjectStore.layer,
        ProcessRunner.layer,
        FetchHttpClient.layer,
      ),
    ),
  ),
).pipe(
  Layer.provideMerge(SceneMedia.layer),
  Layer.provideMerge(
    Layer.mergeAll(MediaLibrary.layer, MediaPreviews.layer, StudioMedia.layerUrls),
  ),
);

/** These read chats, so they are built over orchestration, which the rest does without. */
export const layerStory = Layer.mergeAll(
  GameStoryService.layer,
  PieceStories.layer,
  PlanKeeper.layer,
);
