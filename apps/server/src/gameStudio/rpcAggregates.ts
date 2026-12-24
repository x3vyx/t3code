import { GAME_STUDIO_WS_METHODS } from "@t3tools/contracts/gameStudioRpc";

type GameStudioRpcMethod = (typeof GAME_STUDIO_WS_METHODS)[keyof typeof GAME_STUDIO_WS_METHODS];

export const GAME_STUDIO_RPC_AGGREGATES = Object.fromEntries(
  Object.values(GAME_STUDIO_WS_METHODS).map((method) => [method, "gameStudio"]),
) as Readonly<Record<GameStudioRpcMethod, "gameStudio">>;
