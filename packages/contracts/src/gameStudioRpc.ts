import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import {
  GameCanvasBoard,
  GamePlayEvent,
  GamePlaySession,
  GameStudioAssetCropInput,
  GameStudioAssetCropResult,
  GameStudioAssetDeleteInput,
  GameStudioAssetDeleteResult,
  GameStudioAssetDetailsInput,
  GameStudioAssetDetailsResult,
  GameStudioAssetsListInput,
  GameStudioAssetsListResult,
  GameStudioAssetSplitSpritesheetInput,
  GameStudioAssetSplitSpritesheetResult,
  GameStudioAssetsResolveInput,
  GameStudioAssetsResolveResult,
  GameStudioAssetsSaveConfigInput,
  GameStudioAssetsSaveConfigResult,
  GameStudioAssetWriteInput,
  GameStudioAssetWriteResult,
  GameStudioCanvasApplyOpsInput,
  GameStudioCanvasCreateBoardInput,
  GameStudioCanvasDeleteBoardInput,
  GameStudioCanvasDeleteBoardResult,
  GameStudioCanvasListBoardsInput,
  GameStudioCanvasListBoardsResult,
  GameStudioCanvasReadBoardInput,
  GameStudioCanvasReadBoardResult,
  GameStudioError,
  GameStudioLibraryEvent,
  GameStudioLibrarySubscribeInput,
  GameStudioPlayListInput,
  GameStudioPlayListResult,
  GameStudioPlaySaveConfigInput,
  GameStudioPlayStartInput,
  GameStudioPlayStopInput,
  GameStudioPlaySubscribeInput,
  GameStudioReviewUpdateInput,
  GameStudioReviewUpdateResult,
  GameStudioScene,
  GameStudioSceneChooseInput,
  GameStudioSceneChooseResult,
  GameStudioSceneSubscribeInput,
  GameStudioStorySubscribeInput,
  GameStoryEvent,
} from "./gameStudio.ts";
import {
  GameStudioToolsSignInInput,
  GameStudioToolsSignInResult,
  GameStudioToolsSubscribeInput,
  GameStudioToolsUpdateInput,
  GameStudioToolsUpdateResult,
  StudioTools,
} from "./studioTools.ts";

export const GAME_STUDIO_WS_METHODS = {
  gameStudioAssetsList: "gameStudio.assets.list",
  gameStudioAssetsResolve: "gameStudio.assets.resolve",
  gameStudioAssetsDetails: "gameStudio.assets.details",
  gameStudioAssetsSaveConfig: "gameStudio.assets.saveConfig",
  gameStudioAssetsCropImage: "gameStudio.assets.cropImage",
  gameStudioAssetsSplitSpritesheet: "gameStudio.assets.splitSpritesheet",
  gameStudioAssetsWriteAsset: "gameStudio.assets.writeAsset",
  gameStudioAssetsDeleteAsset: "gameStudio.assets.deleteAsset",
  gameStudioLibrarySubscribe: "gameStudio.library.subscribe",
  gameStudioReviewsUpdate: "gameStudio.reviews.update",
  gameStudioCanvasListBoards: "gameStudio.canvas.listBoards",
  gameStudioCanvasCreateBoard: "gameStudio.canvas.createBoard",
  gameStudioCanvasDeleteBoard: "gameStudio.canvas.deleteBoard",
  gameStudioCanvasApplyOps: "gameStudio.canvas.applyOps",
  gameStudioCanvasSubscribe: "gameStudio.canvas.subscribe",
  gameStudioSceneSubscribe: "gameStudio.scene.subscribe",
  gameStudioSceneChoose: "gameStudio.scene.choose",
  gameStudioStorySubscribe: "gameStudio.story.subscribe",
  gameStudioPlayList: "gameStudio.play.list",
  gameStudioPlayStart: "gameStudio.play.start",
  gameStudioPlayStop: "gameStudio.play.stop",
  gameStudioPlaySaveConfig: "gameStudio.play.saveConfig",
  gameStudioPlaySubscribe: "gameStudio.play.subscribe",
  gameStudioToolsSubscribe: "gameStudio.tools.subscribe",
  gameStudioToolsUpdate: "gameStudio.tools.update",
  gameStudioToolsSignIn: "gameStudio.tools.signIn",
} as const;

const M = GAME_STUDIO_WS_METHODS;

/** Scopes the client checks before it calls; the server requires them too. */
export const GAME_STUDIO_GUARDED_RPC_SCOPES = {
  [M.gameStudioAssetsSaveConfig]: AuthFilesystemWriteScope,
  [M.gameStudioAssetsCropImage]: AuthFilesystemWriteScope,
  [M.gameStudioAssetsSplitSpritesheet]: AuthFilesystemWriteScope,
  [M.gameStudioAssetsWriteAsset]: AuthFilesystemWriteScope,
  [M.gameStudioAssetsDeleteAsset]: AuthFilesystemWriteScope,
  [M.gameStudioReviewsUpdate]: AuthFilesystemWriteScope,
  [M.gameStudioSceneChoose]: AuthFilesystemWriteScope,
  [M.gameStudioCanvasCreateBoard]: AuthFilesystemWriteScope,
  [M.gameStudioCanvasDeleteBoard]: AuthFilesystemWriteScope,
  [M.gameStudioCanvasApplyOps]: AuthFilesystemWriteScope,
  // Running a game executes workspace processes, as terminals do, and a saved command is one more.
  [M.gameStudioPlayStart]: AuthTerminalOperateScope,
  [M.gameStudioPlayStop]: AuthTerminalOperateScope,
  [M.gameStudioPlaySaveConfig]: AuthTerminalOperateScope,
  [M.gameStudioToolsUpdate]: AuthFilesystemWriteScope,
  [M.gameStudioToolsSignIn]: AuthProvidersManageScope,
} as const;

export const GAME_STUDIO_READ_RPC_SCOPES = {
  [M.gameStudioAssetsList]: AuthFilesystemReadScope,
  [M.gameStudioAssetsResolve]: AuthFilesystemReadScope,
  [M.gameStudioAssetsDetails]: AuthFilesystemReadScope,
  [M.gameStudioLibrarySubscribe]: AuthFilesystemReadScope,
  [M.gameStudioCanvasListBoards]: AuthFilesystemReadScope,
  [M.gameStudioCanvasSubscribe]: AuthFilesystemReadScope,
  [M.gameStudioSceneSubscribe]: AuthFilesystemReadScope,
  // It has what the chat says, and the media a chat shows is served to whoever can read it.
  [M.gameStudioStorySubscribe]: AuthOrchestrationReadScope,
  [M.gameStudioPlayList]: AuthFilesystemReadScope,
  [M.gameStudioPlaySubscribe]: AuthTerminalReadScope,
  [M.gameStudioToolsSubscribe]: AuthFilesystemReadScope,
} as const;

const error = Schema.Union([GameStudioError, EnvironmentAuthorizationError]);

export const GAME_STUDIO_RPCS = [
  Rpc.make(M.gameStudioAssetsList, {
    payload: GameStudioAssetsListInput,
    success: GameStudioAssetsListResult,
    error,
  }),
  Rpc.make(M.gameStudioAssetsResolve, {
    payload: GameStudioAssetsResolveInput,
    success: GameStudioAssetsResolveResult,
    error,
  }),
  Rpc.make(M.gameStudioAssetsDetails, {
    payload: GameStudioAssetDetailsInput,
    success: GameStudioAssetDetailsResult,
    error,
  }),
  Rpc.make(M.gameStudioAssetsSaveConfig, {
    payload: GameStudioAssetsSaveConfigInput,
    success: GameStudioAssetsSaveConfigResult,
    error,
  }),
  Rpc.make(M.gameStudioAssetsCropImage, {
    payload: GameStudioAssetCropInput,
    success: GameStudioAssetCropResult,
    error,
  }),
  Rpc.make(M.gameStudioAssetsSplitSpritesheet, {
    payload: GameStudioAssetSplitSpritesheetInput,
    success: GameStudioAssetSplitSpritesheetResult,
    error,
  }),
  Rpc.make(M.gameStudioAssetsWriteAsset, {
    payload: GameStudioAssetWriteInput,
    success: GameStudioAssetWriteResult,
    error,
  }),
  Rpc.make(M.gameStudioAssetsDeleteAsset, {
    payload: GameStudioAssetDeleteInput,
    success: GameStudioAssetDeleteResult,
    error,
  }),
  Rpc.make(M.gameStudioLibrarySubscribe, {
    payload: GameStudioLibrarySubscribeInput,
    success: GameStudioLibraryEvent,
    error,
    stream: true,
  }),
  Rpc.make(M.gameStudioReviewsUpdate, {
    payload: GameStudioReviewUpdateInput,
    success: GameStudioReviewUpdateResult,
    error,
  }),
  Rpc.make(M.gameStudioCanvasListBoards, {
    payload: GameStudioCanvasListBoardsInput,
    success: GameStudioCanvasListBoardsResult,
    error,
  }),
  Rpc.make(M.gameStudioCanvasCreateBoard, {
    payload: GameStudioCanvasCreateBoardInput,
    success: GameStudioCanvasReadBoardResult,
    error,
  }),
  Rpc.make(M.gameStudioCanvasDeleteBoard, {
    payload: GameStudioCanvasDeleteBoardInput,
    success: GameStudioCanvasDeleteBoardResult,
    error,
  }),
  Rpc.make(M.gameStudioCanvasApplyOps, {
    payload: GameStudioCanvasApplyOpsInput,
    success: GameStudioCanvasReadBoardResult,
    error,
  }),
  Rpc.make(M.gameStudioCanvasSubscribe, {
    payload: GameStudioCanvasReadBoardInput,
    success: GameCanvasBoard,
    error,
    stream: true,
  }),
  Rpc.make(M.gameStudioSceneSubscribe, {
    payload: GameStudioSceneSubscribeInput,
    success: GameStudioScene,
    error,
    stream: true,
  }),
  Rpc.make(M.gameStudioSceneChoose, {
    payload: GameStudioSceneChooseInput,
    success: GameStudioSceneChooseResult,
    error,
  }),
  Rpc.make(M.gameStudioStorySubscribe, {
    payload: GameStudioStorySubscribeInput,
    success: GameStoryEvent,
    error,
    stream: true,
  }),
  Rpc.make(M.gameStudioPlayList, {
    payload: GameStudioPlayListInput,
    success: GameStudioPlayListResult,
    error,
  }),
  Rpc.make(M.gameStudioPlayStart, {
    payload: GameStudioPlayStartInput,
    success: GamePlaySession,
    error,
  }),
  Rpc.make(M.gameStudioPlayStop, {
    payload: GameStudioPlayStopInput,
    success: GamePlaySession,
    error,
  }),
  Rpc.make(M.gameStudioPlaySaveConfig, {
    payload: GameStudioPlaySaveConfigInput,
    success: GameStudioPlayListResult,
    error,
  }),
  Rpc.make(M.gameStudioPlaySubscribe, {
    payload: GameStudioPlaySubscribeInput,
    success: GamePlayEvent,
    error,
    stream: true,
  }),
  Rpc.make(M.gameStudioToolsSubscribe, {
    payload: GameStudioToolsSubscribeInput,
    success: StudioTools,
    error,
    stream: true,
  }),
  Rpc.make(M.gameStudioToolsUpdate, {
    payload: GameStudioToolsUpdateInput,
    success: GameStudioToolsUpdateResult,
    error,
  }),
  Rpc.make(M.gameStudioToolsSignIn, {
    payload: GameStudioToolsSignInInput,
    success: GameStudioToolsSignInResult,
    error,
  }),
] as const;
