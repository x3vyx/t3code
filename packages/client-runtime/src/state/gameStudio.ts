import { WS_METHODS } from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createGameStudioEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const canvasScheduler = createAtomCommandScheduler();
  const serverScheduler = createAtomCommandScheduler();

  return {
    listAssets: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:assets:list",
      tag: WS_METHODS.gameStudioAssetsList,
      staleTimeMs: 3_000,
    }),
    saveAssetsConfig: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:assets:save-config",
      tag: WS_METHODS.gameStudioAssetsSaveConfig,
    }),
    cropAsset: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:assets:crop",
      tag: WS_METHODS.gameStudioAssetsCropImage,
    }),
    splitSpritesheet: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:assets:split-spritesheet",
      tag: WS_METHODS.gameStudioAssetsSplitSpritesheet,
    }),
    writeAsset: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:assets:write",
      tag: WS_METHODS.gameStudioAssetsWriteAsset,
    }),
    deleteAsset: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:assets:delete",
      tag: WS_METHODS.gameStudioAssetsDeleteAsset,
    }),

    listCanvasBoards: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:canvas:list-boards",
      tag: WS_METHODS.gameStudioCanvasListBoards,
      staleTimeMs: 3_000,
    }),
    readCanvasBoard: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:canvas:read-board",
      tag: WS_METHODS.gameStudioCanvasReadBoard,
      staleTimeMs: 2_000,
    }),
    createCanvasBoard: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:canvas:create-board",
      tag: WS_METHODS.gameStudioCanvasCreateBoard,
    }),
    deleteCanvasBoard: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:canvas:delete-board",
      tag: WS_METHODS.gameStudioCanvasDeleteBoard,
    }),
    applyCanvasOps: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:canvas:apply-ops",
      tag: WS_METHODS.gameStudioCanvasApplyOps,
      scheduler: canvasScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) =>
          JSON.stringify([environmentId, input.cwd, input.boardId ?? "main"]),
      },
    }),
    canvasEvents: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:canvas:events",
      tag: WS_METHODS.gameStudioCanvasSubscribe,
      transform: (stream) => stream.pipe(Stream.rechunk(1)),
      idleTtlMs: 0,
    }),

    inspectServer: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:server:inspect",
      tag: WS_METHODS.gameStudioServerInspect,
      staleTimeMs: 5_000,
    }),
    serverStatus: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:server:status",
      tag: WS_METHODS.gameStudioServerStatus,
      staleTimeMs: 2_000,
    }),
    serverEvents: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:server:events",
      tag: WS_METHODS.gameStudioServerSubscribe,
      transform: (stream) => stream.pipe(Stream.rechunk(1)),
      idleTtlMs: 0,
    }),
    startServer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:server:start",
      tag: WS_METHODS.gameStudioServerStart,
      scheduler: serverScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => JSON.stringify([environmentId, input.cwd]),
      },
    }),
    stopServer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:server:stop",
      tag: WS_METHODS.gameStudioServerStop,
      scheduler: serverScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => JSON.stringify([environmentId, input.cwd]),
      },
    }),
    restartServer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:server:restart",
      tag: WS_METHODS.gameStudioServerRestart,
      scheduler: serverScheduler,
      concurrency: {
        mode: "serial",
        key: ({ environmentId, input }) => JSON.stringify([environmentId, input.cwd]),
      },
    }),
    saveServerConfig: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:server:save-config",
      tag: WS_METHODS.gameStudioServerSaveConfig,
    }),
  };
}
