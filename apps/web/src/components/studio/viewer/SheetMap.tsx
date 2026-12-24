import { useGT } from "gt-react";
import { useRef, useSyncExternalStore, type PointerEvent } from "react";

import { cn } from "~/lib/utils";
import { useWidth } from "../assets/layout";
import type { FramePlayback } from "./playback";
import type { CellRange, SpriteGrid } from "./spriteGrid";
import { Checkers } from "./StageFrame";
import type { Size } from "./zoom";

const MIN_CELL = 26;
const MAX_CELL = 68;

/** The whole sheet. A click plays that row, and a drag plays the cells it covers. */
export function SheetMap({
  url,
  size,
  grid,
  range,
  frames,
  playback,
  pixelated,
  onRange,
}: {
  url: string;
  size: Size;
  grid: SpriteGrid;
  range: CellRange;
  frames: ReadonlyArray<number>;
  playback: FramePlayback;
  pixelated: boolean;
  onRange: (range: CellRange) => void;
}) {
  const gt = useGT();
  const { width: available, ref } = useWidth();
  const start = useRef<{ readonly col: number; readonly row: number } | null>(null);
  const { cols, rows } = grid;
  const cellWidth = Math.min(MAX_CELL, Math.max(MIN_CELL, available / cols));
  const width = cellWidth * cols;
  const height = (width * size.height) / size.width;
  const box = ({ left, top, right, bottom }: CellRange) => ({
    left: `${(left / cols) * 100}%`,
    top: `${(top / rows) * 100}%`,
    width: `${((right - left + 1) / cols) * 100}%`,
    height: `${((bottom - top + 1) / rows) * 100}%`,
  });
  const cellAt = (event: PointerEvent<HTMLElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const at = (value: number, count: number) =>
      Math.min(count - 1, Math.max(0, Math.floor(value * count)));
    return {
      col: at((event.clientX - bounds.left) / bounds.width, cols),
      row: at((event.clientY - bounds.top) / bounds.height, rows),
    };
  };
  const cover = (event: PointerEvent<HTMLElement>) => {
    const from = start.current;
    if (!from) return;
    const to = cellAt(event);
    if (from.col === to.col && from.row === to.row) return;
    onRange({
      left: Math.min(from.col, to.col),
      top: Math.min(from.row, to.row),
      right: Math.max(from.col, to.col),
      bottom: Math.max(from.row, to.row),
    });
  };
  const lines = [
    ...Array.from({ length: cols - 1 }, (_, index) => `M${index + 1} 0V${rows}`),
    ...Array.from({ length: rows - 1 }, (_, index) => `M0 ${index + 1}H${cols}`),
  ].join("");
  return (
    <div className="max-h-44 shrink-0 overflow-auto overscroll-contain border-t">
      <div ref={ref}>
        {available > 0 && (
          <div
            role="img"
            aria-label={gt`Frames of the sheet`}
            className="relative cursor-pointer touch-pan-y overflow-hidden select-none"
            style={{ width, height }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              const cell = cellAt(event);
              start.current = cell;
              onRange({ left: 0, right: cols - 1, top: cell.row, bottom: cell.row });
            }}
            onPointerMove={cover}
            onLostPointerCapture={() => {
              start.current = null;
            }}
          >
            <Checkers />
            <img
              src={url}
              alt=""
              draggable={false}
              className={cn(
                "absolute inset-0 size-full",
                pixelated && "[image-rendering:pixelated]",
              )}
            />
            <svg
              aria-hidden
              viewBox={`0 0 ${cols} ${rows}`}
              preserveAspectRatio="none"
              className="absolute inset-0 size-full text-foreground/15"
            >
              <path d={lines} stroke="currentColor" vectorEffect="non-scaling-stroke" />
            </svg>
            <span
              className="absolute bg-primary/15 outline-2 -outline-offset-2 outline-primary"
              style={box(range)}
            />
            <CurrentFrame frames={frames} playback={playback} cols={cols} box={box} />
          </div>
        )}
      </div>
    </div>
  );
}

function CurrentFrame({
  frames,
  playback,
  cols,
  box,
}: {
  frames: ReadonlyArray<number>;
  playback: FramePlayback;
  cols: number;
  box: (range: CellRange) => { left: string; top: string; width: string; height: string };
}) {
  const index = useSyncExternalStore(playback.subscribe, playback.index);
  const frame = frames[index] ?? 0;
  const col = frame % cols;
  const row = Math.floor(frame / cols);
  return (
    <span
      className="absolute bg-primary/35"
      style={box({ left: col, top: row, right: col, bottom: row })}
    />
  );
}
