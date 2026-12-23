import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useRef, useState, type PointerEvent } from "react";

import { isMoving } from "./assetModel";

const DELAY_MS = 150;

/** Plays a video in its tile while the mouse rests on it. */
export function useHoverPlay(asset: GameAssetEntry) {
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopPlaying = () => {
    clearTimeout(timer.current);
    setPlaying(false);
  };
  return {
    playing,
    stopPlaying,
    hoverHandlers: {
      onPointerEnter: (event: PointerEvent) => {
        if (!isMoving(asset) || event.pointerType !== "mouse") return;
        timer.current = setTimeout(() => setPlaying(true), DELAY_MS);
      },
      onPointerLeave: stopPlaying,
    },
  };
}
