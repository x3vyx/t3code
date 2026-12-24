import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { Check, Images, MessageSquareDot, RefreshCw } from "lucide-react";
import { useRef, useState, type PointerEvent } from "react";

import { openContextMenuFromKeyboard } from "~/contextMenuSource";
import { Checkbox } from "~/components/ui/checkbox";
import { MiddleTruncate } from "~/components/ui/middle-truncate";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { assetStatus, formatDuration, isMoving, type AssetStatus } from "./assetModel";
import { AssetThumbnail, type ThumbnailFit } from "./AssetThumbnail";
import { useStudio } from "./studioContext";

const HOVER_PLAY_DELAY_MS = 150;
const LETTER_WIDTH = 6.2;

/** A narrow tile spends its few letters on both ends of the name, and none on ".png". */
function captionOf({ name, extension }: GameAssetEntry, width: number) {
  const letters = Math.floor(width / LETTER_WIDTH);
  if (letters >= 20) return { value: name };
  return {
    value: name.slice(0, name.length - extension.length),
    tail: Math.floor(letters * 0.4),
  };
}

const STATUS = {
  approved: { icon: Check, className: "bg-success text-white" },
  changes: { icon: MessageSquareDot, className: "bg-warning text-black" },
  updated: { icon: RefreshCw, className: "bg-info text-white" },
};

export function StatusIcon({ status, className }: { status: AssetStatus; className?: string }) {
  const gt = useGT();
  const { icon: Icon, className: tone } = STATUS[status];
  const label = {
    approved: gt`Approved`,
    changes: gt`Needs changes`,
    updated: gt`Changed since your review`,
  }[status];
  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={label}
          className={cn("grid size-5 shrink-0 place-items-center rounded-full", tone, className)}
        />
      }
      label={label}
    >
      <Icon className="size-3" strokeWidth={2.5} />
    </SharedTooltipTrigger>
  );
}

/** Whether the file appeared since the user last looked, and they have not opened it yet. */
export function useIsNew(asset: GameAssetEntry) {
  const { seenAt, opened } = useStudio();
  return Date.parse(asset.modifiedAt) > seenAt && !opened.has(asset.relativePath);
}

export function NewDot({ className }: { className?: string }) {
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt({ context: "marks a file that just appeared" })`New`}
      className={cn("size-2 shrink-0 rounded-full bg-info", className)}
    />
  );
}

export function AssetTile({
  asset,
  width,
  fit,
  onOpen,
  onSelect,
}: {
  asset: GameAssetEntry;
  width: number;
  fit: ThumbnailFit;
  onOpen: () => void;
  onSelect: (through: boolean) => void;
}) {
  const gt = useGT();
  const { reviews, selected, onContextMenu } = useStudio();
  const [playing, setPlaying] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const isNew = useIsNew(asset);
  const status = assetStatus(asset, reviews.get(asset.relativePath));
  const isSelected = selected.has(asset.relativePath);
  const { durationSeconds, name, sequence } = asset;

  const stopPlaying = () => {
    clearTimeout(hoverTimer.current);
    setPlaying(false);
  };
  const startPlaying = (event: PointerEvent) => {
    if (!isMoving(asset) || event.pointerType !== "mouse") return;
    hoverTimer.current = setTimeout(() => setPlaying(true), HOVER_PLAY_DELAY_MS);
  };

  return (
    <div
      className="group/tile relative flex size-full min-w-0 flex-col gap-1"
      onPointerEnter={startPlaying}
      onPointerLeave={stopPlaying}
      onContextMenu={(event) => onContextMenu(asset, event)}
    >
      <button
        type="button"
        data-asset-tile
        aria-label={name}
        aria-pressed={selected.size > 0 ? isSelected : undefined}
        className="relative min-h-0 w-full flex-1 cursor-pointer overflow-hidden rounded-lg bg-foreground/5 outline-none -outline-offset-2 outline-ring focus-visible:outline-2"
        onClick={(event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || selected.size > 0) {
            onSelect(event.shiftKey);
            return;
          }
          stopPlaying();
          onOpen();
        }}
        onKeyDown={openContextMenuFromKeyboard}
      >
        <AssetThumbnail asset={asset} fit={fit} width={width} playing={playing} />
        {(sequence || durationSeconds !== undefined) && (
          <span className="absolute end-1.5 bottom-1.5 flex items-center gap-1 rounded bg-black/65 px-1 py-0.5 text-2xs leading-none text-white tabular-nums">
            {sequence && <Images className="size-3" />}
            {sequence ? sequence.count : formatDuration(durationSeconds!)}
          </span>
        )}
        {isSelected && (
          <span className="absolute inset-0 rounded-lg inset-ring-3 inset-ring-primary" />
        )}
      </button>
      <span
        className={cn(
          "absolute start-1.5 top-1.5",
          !isSelected &&
            selected.size === 0 &&
            "opacity-0 group-hover/tile:opacity-100 has-focus-visible:opacity-100 pointer-coarse:hidden",
        )}
      >
        <Checkbox
          checked={isSelected}
          aria-label={gt`Select ${{ name }}`}
          onCheckedChange={() => onSelect(false)}
        />
      </span>
      {status && <StatusIcon status={status} className="absolute end-1.5 top-1.5" />}
      <span className="flex h-4 min-w-0 shrink-0 items-center gap-1.5 px-0.5 text-xs text-muted-foreground group-hover/tile:text-foreground">
        {isNew && <NewDot />}
        <MiddleTruncate dir="ltr" {...captionOf(asset, width)} title={name} className="flex-1" />
      </span>
    </div>
  );
}
