import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { Pause, Play } from "lucide-react";

import { openContextMenuFromKeyboard } from "~/contextMenuSource";
import { Button } from "~/components/ui/button";
import { MiddleTruncate } from "~/components/ui/middle-truncate";
import { cn } from "~/lib/utils";
import { studioMediaUrl } from "~/state/gameStudio";
import { assetStatus, formatDuration } from "./assetModel";
import { AssetThumbnail } from "./AssetThumbnail";
import { NewDot, StatusIcon, useIsNew } from "./AssetTile";
import { useSoundState } from "./soundPlayer";
import { useStudio } from "./studioContext";
import { usePeaks, Waveform } from "./Waveform";

export const SOUND_ROW_HEIGHT = 52;
const BESIDE_WAVEFORM = 54;

/**
 * A sound to listen to in place. When it ends, `onEnded` lets the list go on to the next one.
 * Another file that lies among the sounds gets a row with its picture.
 */
export function SoundRow({
  asset,
  width,
  onOpen,
  onSelect,
  onEnded,
}: {
  asset: GameAssetEntry;
  width: number;
  onOpen: () => void;
  onSelect: (through: boolean) => void;
  onEnded?: (() => void) | undefined;
}) {
  const gt = useGT();
  const { media, reviews, selected, sounds, onContextMenu } = useStudio();
  const { playing, progress } = useSoundState(sounds, asset.relativePath);
  const isNew = useIsNew(asset);
  const status = assetStatus(asset, reviews.get(asset.relativePath));
  const isSelected = selected.has(asset.relativePath);
  const { durationSeconds, kind, modifiedAt, name, relativePath } = asset;

  const play = (from?: number) => {
    if (media) {
      sounds.play(asset, studioMediaUrl(media, "file", relativePath, modifiedAt), {
        from,
        onEnded,
        onUnsupported: onOpen,
      });
    }
  };
  return (
    <div
      className={cn(
        "group/row flex size-full min-w-0 items-center gap-2.5 rounded-lg px-1.5",
        isSelected ? "bg-accent" : "hover:bg-accent/50",
      )}
      onContextMenu={(event) => onContextMenu(asset, event)}
    >
      {kind === "audio" ? (
        <Button
          size="icon-sm-pill"
          variant={playing ? "default" : "outline"}
          aria-label={playing ? gt`Pause ${{ name }}` : gt`Play ${{ name }}`}
          disabled={!media}
          onClick={() => (playing ? sounds.pause() : play())}
        >
          {playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
        </Button>
      ) : (
        <span
          data-small
          className="group/thumb relative -mx-1 size-9 shrink-0 overflow-hidden rounded-md bg-foreground/5"
        >
          <AssetThumbnail asset={asset} fit="cover" />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          {isNew && <NewDot />}
          <button
            type="button"
            data-asset-tile
            aria-label={name}
            aria-pressed={selected.size > 0 ? isSelected : undefined}
            className="flex min-w-0 flex-1 cursor-pointer rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={(event) => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || selected.size > 0) {
                onSelect(event.shiftKey);
              } else onOpen();
            }}
            onKeyDown={openContextMenuFromKeyboard}
          >
            <MiddleTruncate dir="ltr" value={name} />
          </button>
          {status && <StatusIcon status={status} className="size-4" />}
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {durationSeconds !== undefined &&
              formatDuration(
                progress ? Math.max(0, durationSeconds * (1 - progress)) : durationSeconds,
              )}
          </span>
        </div>
        {kind === "audio" && (
          <SeekBar
            asset={asset}
            width={width - BESIDE_WAVEFORM}
            progress={progress}
            onSeek={play}
          />
        )}
      </div>
    </div>
  );
}

/** For the mouse only: the play button and the viewer do the same from the keyboard. */
function SeekBar({
  asset,
  width,
  progress,
  onSeek,
}: {
  asset: GameAssetEntry;
  width: number;
  progress: number | null;
  onSeek: (from: number) => void;
}) {
  const peaks = usePeaks(asset);
  return (
    <div
      className="cursor-pointer"
      onClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        onSeek((event.clientX - bounds.left) / bounds.width);
      }}
    >
      <Waveform peaks={peaks} width={width} progress={progress} className="h-5 w-full" />
    </div>
  );
}
