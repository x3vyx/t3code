import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GameAssetEntry, GameReview } from "@t3tools/contracts/gameStudio";
import { createContext, use, useRef } from "react";

import { studioMediaUrl, type StudioMedia } from "~/state/gameStudio";
import type { SoundPlayer } from "./soundPlayer";

export interface StudioContextValue {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly media: StudioMedia | null;
  readonly reviews: ReadonlyMap<string, GameReview>;
  readonly sounds: SoundPlayer;
  /** Files written after this moment are marked as new. */
  readonly seenAt: number;
  readonly opened: ReadonlySet<string>;
  readonly pixelated: boolean;
  readonly selected: ReadonlyMap<string, GameAssetEntry>;
  readonly onSelect: (assets: ReadonlyArray<GameAssetEntry>, selected: boolean) => void;
  readonly onContextMenu: (asset: GameAssetEntry, event: AssetMenuEvent) => void;
}

export type AssetMenuEvent = Pick<
  MouseEvent,
  "type" | "button" | "detail" | "clientX" | "clientY" | "preventDefault"
>;

export const StudioContext = createContext<StudioContextValue | null>(null);

export function useStudio(): StudioContextValue {
  const value = use(StudioContext);
  if (!value) throw new Error("Studio components need a StudioContext.");
  return value;
}

/** Picks files out of one list; `through` also takes everything since the last one picked. */
export function useSelection(assetAt: (index: number) => GameAssetEntry | undefined) {
  const { selected, onSelect } = useStudio();
  const last = useRef<number | null>(null);
  return (index: number, through: boolean) => {
    const from = through && last.current !== null ? last.current : index;
    const picked: GameAssetEntry[] = [];
    for (let at = Math.min(from, index); at <= Math.max(from, index); at++) {
      const asset = assetAt(at);
      if (asset) picked.push(asset);
    }
    const target = assetAt(index);
    last.current = index;
    onSelect(picked, from !== index || !target || !selected.has(target.relativePath));
  };
}

/** Listens on through one list, past pictures and sounds the browser does not play. */
export function usePlayNext(assetAt: (index: number) => GameAssetEntry | undefined) {
  const { media, sounds } = useStudio();
  const playNext = (after: number) => {
    const index = after + 1;
    const next = assetAt(index);
    if (!next || !media) return;
    const goOn = () => playNext(index);
    if (next.kind !== "audio") goOn();
    else {
      const url = studioMediaUrl(media, "file", next.relativePath, next.modifiedAt);
      sounds.play(next, url, { onEnded: goOn, onUnsupported: goOn });
    }
  };
  return playNext;
}
