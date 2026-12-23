import { GAME_STUDIO_WS_METHODS as M } from "@t3tools/contracts/gameStudioRpc";
import * as Effect from "effect/Effect";

import * as GameAssetsService from "./GameAssetsService.ts";
import * as GameCanvasService from "./GameCanvasService.ts";
import * as GamePlayService from "./GamePlayService.ts";
import * as GameSceneService from "./GameSceneService.ts";
import * as GameStoryService from "./GameStoryService.ts";
import * as PieceStories from "./pieces/PieceStories.ts";
import * as StudioPieces from "./pieces/StudioPieces.ts";
import * as StudioStorage from "./pieces/StudioStorage.ts";
import * as StudioPlans from "./plan/StudioPlans.ts";
import * as StudioTools from "./tools/StudioTools.ts";

/** The Studio's part of the WebSocket handlers, kept here so `ws.ts` changes by two lines. */
export const makeGameStudioRpcHandlers = Effect.gen(function* () {
  const assets = yield* GameAssetsService.GameAssetsService;
  const canvas = yield* GameCanvasService.GameCanvasService;
  const play = yield* GamePlayService.GamePlayService;
  const scene = yield* GameSceneService.GameSceneService;
  const story = yield* GameStoryService.GameStoryService;
  const pieces = yield* StudioPieces.StudioPieces;
  const pieceStories = yield* PieceStories.PieceStories;
  const storage = yield* StudioStorage.StudioStorage;
  const plans = yield* StudioPlans.StudioPlans;
  const tools = yield* StudioTools.StudioTools;
  return {
    [M.gameStudioAssetsList]: assets.list,
    [M.gameStudioAssetsResolve]: assets.resolve,
    [M.gameStudioAssetsDetails]: assets.details,
    [M.gameStudioAssetsSaveConfig]: assets.saveConfig,
    [M.gameStudioAssetsCropImage]: assets.cropImage,
    [M.gameStudioAssetsSplitSpritesheet]: assets.splitSpritesheet,
    [M.gameStudioAssetsWriteAsset]: assets.writeAsset,
    [M.gameStudioAssetsDeleteAsset]: assets.deleteAsset,
    [M.gameStudioLibrarySubscribe]: assets.subscribe,
    [M.gameStudioReviewsUpdate]: assets.updateReview,
    [M.gameStudioCanvasListBoards]: canvas.listBoards,
    [M.gameStudioCanvasCreateBoard]: canvas.createBoard,
    [M.gameStudioCanvasDeleteBoard]: canvas.deleteBoard,
    [M.gameStudioCanvasApplyOps]: canvas.applyOps,
    [M.gameStudioCanvasSubscribe]: canvas.subscribe,
    [M.gameStudioSceneSubscribe]: scene.subscribe,
    [M.gameStudioSceneChoose]: scene.choose,
    [M.gameStudioStorySubscribe]: story.subscribe,
    [M.gameStudioPlayList]: play.list,
    [M.gameStudioPlayStart]: play.start,
    [M.gameStudioPlayStop]: play.stop,
    [M.gameStudioPlaySaveConfig]: play.saveConfig,
    [M.gameStudioPlaySubscribe]: play.subscribe,
    [M.gameStudioPiecesList]: pieces.list,
    [M.gameStudioPiecesRead]: pieces.read,
    [M.gameStudioPiecesStory]: pieceStories.read,
    [M.gameStudioStorageSubscribe]: storage.subscribe,
    [M.gameStudioStorageCleanUp]: storage.cleanUp,
    [M.gameStudioPlanSubscribe]: plans.subscribe,
    [M.gameStudioPlanProgressSubscribe]: plans.progress,
    [M.gameStudioPlanUpdate]: plans.update,
    [M.gameStudioToolsSubscribe]: tools.subscribe,
    [M.gameStudioToolsUpdate]: tools.update,
    [M.gameStudioToolsSignIn]: tools.signIn,
  };
});
