import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  GameAssetConfig,
  GameAssetEntry,
  GameStoryMessage,
  StudioFolderHolds,
} from "@t3tools/contracts/gameStudio";
import type {
  GameStudioPiecesListResult,
  GameStudioStorage,
} from "@t3tools/contracts/studioPieces";
import { createContext, use } from "react";

import type { AssetActions } from "../assets/useAssetActions";
import type { AssetSource, StudioPage, TileSize } from "../assets/viewState";

export interface PiecesContextValue {
  readonly threadRef: ScopedThreadRef;
  /** Moves when a list of pieces is out of date. */
  readonly revision: string | null;
  /** Moves when the user approved another file, which can be the final one of its piece. */
  readonly verdicts: string;
  readonly config: GameAssetConfig;
  /** The newest pieces, all shelves and what the folders hold. Null until the first answer. */
  readonly home: GameStudioPiecesListResult | null;
  /** Null until the first answer. */
  readonly storage: GameStudioStorage | null;
  readonly actions: AssetActions;
  readonly tileSize: TileSize;
  /** Writes in the chat beside the panel. Missing where nobody can write. */
  readonly onAsk: ((text: string) => void) | undefined;
  readonly onOpen: (asset: GameAssetEntry, source: AssetSource) => void;
  readonly onCompare: (assets: ReadonlyArray<GameAssetEntry>) => void;
  /** Goes to the message when there is one. */
  readonly onOpenChat: (threadId: ThreadId, message?: GameStoryMessage) => void;
  readonly onShow: (page: StudioPage) => void;
  readonly onBack: () => void;
  /** Missing where nobody can write. */
  readonly onSetHolds: ((path: string, holds: StudioFolderHolds) => void) | undefined;
  /** The drafts picked to be cleared away, by `draftKey`. Kept while a file is open. */
  readonly pickedDrafts: ReadonlySet<string>;
  readonly onPickDrafts: (keys: ReadonlySet<string>) => void;
}

export const PiecesContext = createContext<PiecesContextValue | null>(null);

export function usePieces(): PiecesContextValue {
  const value = use(PiecesContext);
  if (!value) throw new Error("Pieces components need a PiecesContext.");
  return value;
}
