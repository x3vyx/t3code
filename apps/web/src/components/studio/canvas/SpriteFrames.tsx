import type { GameAssetEntry, GameCanvasFrameGrid } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { studioMediaUrl } from "~/state/gameStudio";
import { useStudio } from "../assets/studioContext";

/** Plays a sheet cut into frames the way a board says. */
export function SpriteFrames({
  asset,
  grid: { cols, rows, fps },
  pixelated,
}: {
  asset: GameAssetEntry;
  grid: GameCanvasFrameGrid;
  pixelated: boolean;
}) {
  const gt = useGT();
  const { media } = useStudio();
  const [playing, setPlaying] = useState(false);
  const [frame, setFrame] = useState(0);
  const [aspect, setAspect] = useState(1);
  const count = cols * rows;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Advances the sprite on a timer, and releases it when playback stops.
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(
      () => setFrame((current) => (current + 1) % count),
      1000 / fps,
    );
    return () => window.clearInterval(timer);
  }, [playing, fps, count]);
  if (!media) return null;
  const current = frame % count;
  const ratio = (aspect * rows) / cols;
  return (
    <div className="flex size-full flex-col items-center justify-center gap-2 p-2">
      <div className="min-h-0 max-w-full flex-1 overflow-hidden" style={{ aspectRatio: ratio }}>
        <img
          src={studioMediaUrl(media, "file", asset.relativePath, asset.modifiedAt)}
          alt=""
          draggable={false}
          className={cn("max-w-none", pixelated && "[image-rendering:pixelated]")}
          onLoad={({ currentTarget: sheet }) => setAspect(sheet.naturalWidth / sheet.naturalHeight)}
          style={{
            width: `${cols * 100}%`,
            transform: `translate(${(-(current % cols) * 100) / cols}%, ${(-Math.floor(current / cols) * 100) / rows}%)`,
          }}
        />
      </div>
      <div className="flex items-center gap-2 text-xs">
        <Button size="xs" variant="outline" onClick={() => setPlaying(!playing)}>
          {playing ? gt`Pause` : gt({ context: "verb, play a sound or video" })`Play`}
        </Button>
        <span className="tabular-nums">
          {current + 1}/{count}
        </span>
      </div>
    </div>
  );
}
