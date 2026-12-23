import type {
  GameAssetConfig,
  GamePlayEvent,
  GamePlayLogLine,
  GamePlaySession,
  GameReview,
  GameStoryEvent,
  GameStoryStep,
  GameStudioLibraryEvent,
} from "@t3tools/contracts/gameStudio";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Stream from "effect/Stream";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** What the server keeps telling a client about one workspace's media. */
export interface StudioLibraryState {
  /** Null until the first answer. A listing is read again whenever it moves. */
  readonly revision: string | null;
  readonly scanning: boolean;
  readonly config: GameAssetConfig;
  readonly media: { readonly relativeUrl: string; readonly previews: boolean } | null;
  readonly reviews: ReadonlyMap<string, GameReview>;
}

const EMPTY_LIBRARY: StudioLibraryState = {
  revision: null,
  scanning: true,
  config: {},
  media: null,
  reviews: new Map(),
};

function reduceLibrary(
  state: StudioLibraryState,
  event: GameStudioLibraryEvent,
): StudioLibraryState {
  switch (event._tag) {
    case "Library":
      return {
        ...state,
        revision: String(event.revision),
        scanning: event.scanning,
        config: event.config,
      };
    case "Media":
      return {
        ...state,
        media: { relativeUrl: event.relativeUrl, previews: event.previews },
      };
    case "Reviews":
      return {
        ...state,
        reviews: new Map(event.reviews.map((review) => [review.relativePath, review])),
      };
  }
}

/** What runs in one workspace, or ran last, with the newest lines it wrote. */
export interface StudioPlayState {
  /** Null until the first answer. */
  readonly session: GamePlaySession | null;
  readonly lines: ReadonlyArray<GamePlayLogLine>;
}

const MAX_PLAY_LINES = 400;
const NOTHING_PLAYED: StudioPlayState = { session: null, lines: [] };

function reducePlay(state: StudioPlayState, { session, lines }: GamePlayEvent): StudioPlayState {
  const sameRun = session.startedAt === state.session?.startedAt;
  return {
    session,
    lines: sameRun ? [...state.lines, ...lines].slice(-MAX_PLAY_LINES) : lines,
  };
}

/** What a chat asked for, request by request, and what came of each. */
export interface StudioStoryState {
  /** Null until the first answer. Oldest first. */
  readonly steps: ReadonlyArray<GameStoryStep> | null;
  /** Whether the chat goes back further than the first step. */
  readonly earlier: boolean;
}

const UNTOLD: StudioStoryState = { steps: null, earlier: false };

function reduceStory({ steps }: StudioStoryState, event: GameStoryEvent): StudioStoryState {
  const known = new Map((event.whole ? [] : (steps ?? [])).map((step) => [step.id, step]));
  for (const step of event.steps) known.set(step.id, step);
  for (const id of event.removed) known.delete(id);
  return {
    steps: [...known.values()].sort((a, b) => a.ordinal - b.ordinal),
    earlier: event.earlier,
  };
}

export function createGameStudioEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const canvasScheduler = createAtomCommandScheduler();

  return {
    library: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:library",
      tag: WS_METHODS.gameStudioLibrarySubscribe,
      transform: (stream) => stream.pipe(Stream.scan(() => EMPTY_LIBRARY, reduceLibrary)),
      idleTtlMs: 30_000,
    }),
    // The library's revision says when these are out of date, so time alone never refetches them.
    listAssets: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:assets:list",
      tag: WS_METHODS.gameStudioAssetsList,
      staleTimeMs: Number.POSITIVE_INFINITY,
      idleTtlMs: 60_000,
    }),
    resolveAssets: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:assets:resolve",
      tag: WS_METHODS.gameStudioAssetsResolve,
      staleTimeMs: Number.POSITIVE_INFINITY,
      idleTtlMs: 60_000,
    }),
    assetDetails: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:assets:details",
      tag: WS_METHODS.gameStudioAssetsDetails,
      staleTimeMs: Number.POSITIVE_INFINITY,
      idleTtlMs: 60_000,
    }),
    scene: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:scene",
      tag: WS_METHODS.gameStudioSceneSubscribe,
      idleTtlMs: 30_000,
    }),
    chooseScene: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:scene:choose",
      tag: WS_METHODS.gameStudioSceneChoose,
    }),
    updateReview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:reviews:update",
      tag: WS_METHODS.gameStudioReviewsUpdate,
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
    canvasBoard: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:canvas:board",
      tag: WS_METHODS.gameStudioCanvasSubscribe,
      idleTtlMs: 0,
    }),
    story: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:story",
      tag: WS_METHODS.gameStudioStorySubscribe,
      transform: (stream) => stream.pipe(Stream.scan(() => UNTOLD, reduceStory)),
      idleTtlMs: 30_000,
    }),

    listPlay: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:play:list",
      tag: WS_METHODS.gameStudioPlayList,
      staleTimeMs: 5_000,
    }),
    play: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:play",
      tag: WS_METHODS.gameStudioPlaySubscribe,
      transform: (stream) => stream.pipe(Stream.scan(() => NOTHING_PLAYED, reducePlay)),
      idleTtlMs: 30_000,
    }),
    startPlay: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:play:start",
      tag: WS_METHODS.gameStudioPlayStart,
    }),
    stopPlay: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:play:stop",
      tag: WS_METHODS.gameStudioPlayStop,
    }),
    savePlayConfig: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:play:save-config",
      tag: WS_METHODS.gameStudioPlaySaveConfig,
    }),

    // The library's revision says when these are out of date.
    listPieces: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:pieces:list",
      tag: WS_METHODS.gameStudioPiecesList,
      staleTimeMs: Number.POSITIVE_INFINITY,
      idleTtlMs: 60_000,
    }),
    readPiece: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:pieces:read",
      tag: WS_METHODS.gameStudioPiecesRead,
      staleTimeMs: Number.POSITIVE_INFINITY,
      idleTtlMs: 60_000,
    }),
    pieceStory: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:game-studio:pieces:story",
      tag: WS_METHODS.gameStudioPiecesStory,
      staleTimeMs: 30_000,
      idleTtlMs: 5 * 60_000,
    }),
    storage: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:storage",
      tag: WS_METHODS.gameStudioStorageSubscribe,
      idleTtlMs: 60_000,
    }),
    cleanUp: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:storage:clean-up",
      tag: WS_METHODS.gameStudioStorageCleanUp,
    }),

    plan: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:plan",
      tag: WS_METHODS.gameStudioPlanSubscribe,
      idleTtlMs: 60_000,
    }),
    planProgress: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:plan:progress",
      tag: WS_METHODS.gameStudioPlanProgressSubscribe,
      idleTtlMs: 60_000,
    }),
    updatePlan: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:plan:update",
      tag: WS_METHODS.gameStudioPlanUpdate,
    }),

    tools: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:game-studio:tools",
      tag: WS_METHODS.gameStudioToolsSubscribe,
      idleTtlMs: 60_000,
    }),
    updateTools: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:tools:update",
      tag: WS_METHODS.gameStudioToolsUpdate,
    }),
    signInToServer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:game-studio:tools:sign-in",
      tag: WS_METHODS.gameStudioToolsSignIn,
    }),
  };
}
