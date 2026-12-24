import { useRef, type PointerEvent } from "react";

import { cn } from "~/lib/utils";
import type { Size } from "./zoom";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

const CORNERS = {
  nw: "top-0 left-0 cursor-nwse-resize",
  ne: "top-0 right-0 rotate-90 cursor-nesw-resize",
  se: "right-0 bottom-0 rotate-180 cursor-nwse-resize",
  sw: "bottom-0 left-0 -rotate-90 cursor-nesw-resize",
};
const SIDES = {
  n: "inset-x-0 top-0 h-2.5 cursor-ns-resize",
  e: "inset-y-0 right-0 w-2.5 cursor-ew-resize",
  s: "inset-x-0 bottom-0 h-2.5 cursor-ns-resize",
  w: "inset-y-0 left-0 w-2.5 cursor-ew-resize",
};

interface Drag {
  /** What was grabbed: a corner, a side, or the box itself. Null draws a new box. */
  readonly grip: string | null;
  readonly from: Point;
  readonly box: Rect;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The box between two corners, kept inside the picture and, when asked, in one shape. */
function boxBetween(from: Point, to: Point, size: Size, ratio: number | null): Rect {
  const right = to.x >= from.x;
  const down = to.y >= from.y;
  let width = Math.max(1, Math.abs(to.x - from.x));
  let height = Math.max(1, Math.abs(to.y - from.y));
  if (ratio) {
    width = Math.max(width, height * ratio);
    const widest = right ? size.width - from.x : from.x;
    const tallest = down ? size.height - from.y : from.y;
    width = Math.max(1, Math.min(width, widest, tallest * ratio));
    height = width / ratio;
  }
  const x = clamp(Math.round(right ? from.x : from.x - width), 0, size.width - 1);
  const y = clamp(Math.round(down ? from.y : from.y - height), 0, size.height - 1);
  return {
    x,
    y,
    width: clamp(Math.round(width), 1, size.width - x),
    height: clamp(Math.round(height), 1, size.height - y),
  };
}

function dragged({ grip, from, box }: Drag, to: Point, size: Size, ratio: number | null): Rect {
  if (grip === null) return boxBetween(from, to, size, ratio);
  const across = to.x - from.x;
  const down = to.y - from.y;
  if (grip === "move") {
    return {
      ...box,
      x: Math.round(clamp(box.x + across, 0, size.width - box.width)),
      y: Math.round(clamp(box.y + down, 0, size.height - box.height)),
    };
  }
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const west = grip.includes("w");
  const north = grip.includes("n");
  const opposite = { x: west ? right : box.x, y: north ? bottom : box.y };
  const grabbed = {
    x: west ? box.x + across : grip.includes("e") ? right + across : right,
    y: north ? box.y + down : grip.includes("s") ? bottom + down : bottom,
  };
  return boxBetween(
    opposite,
    { x: clamp(grabbed.x, 0, size.width), y: clamp(grabbed.y, 0, size.height) },
    size,
    ratio,
  );
}

function CornerMark() {
  return (
    <svg viewBox="0 0 18 18" aria-hidden className="pointer-events-none size-4.5" fill="none">
      <path d="M2.5 17V2.5H17" className="stroke-black/55" strokeWidth={5} />
      <path d="M2.5 16V2.5H16" className="stroke-white" strokeWidth={3} />
    </svg>
  );
}

/** The part of a picture to keep. It is drawn, moved, and pulled by its corners and sides. */
export function CropBox({
  box,
  size,
  ratio,
  onChange,
}: {
  box: Rect;
  /** The whole picture, in the pixels `box` counts in. */
  size: Size;
  /** Width to height, when the box keeps one shape. */
  ratio: number | null;
  onChange: (box: Rect) => void;
}) {
  const drag = useRef<Drag | null>(null);
  const whole = box.width === size.width && box.height === size.height;
  const pointAt = (event: PointerEvent<HTMLElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp(((event.clientX - bounds.left) / bounds.width) * size.width, 0, size.width),
      y: clamp(((event.clientY - bounds.top) / bounds.height) * size.height, 0, size.height),
    };
  };
  const percent = (value: number, side: number) => `${(value / side) * 100}%`;
  return (
    <div
      data-interactive
      className="absolute inset-0 cursor-crosshair touch-none overflow-hidden"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const grip = (event.target as Element).closest<HTMLElement>("[data-grip]");
        // The one that holds the pointer also decides how it looks during the drag.
        (grip ?? event.currentTarget).setPointerCapture(event.pointerId);
        drag.current = { grip: grip?.dataset["grip"] ?? null, from: pointAt(event), box };
      }}
      onPointerMove={(event) => {
        if (drag.current) onChange(dragged(drag.current, pointAt(event), size, ratio));
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
    >
      <div
        data-grip={whole ? undefined : "move"}
        className={cn("absolute border border-white", !whole && "cursor-move")}
        style={{
          left: percent(box.x, size.width),
          top: percent(box.y, size.height),
          width: percent(box.width, size.width),
          height: percent(box.height, size.height),
          boxShadow: "0 0 0 200vmax rgb(0 0 0 / 55%)",
        }}
      >
        {ratio === null &&
          Object.entries(SIDES).map(([grip, className]) => (
            <span key={grip} data-grip={grip} className={cn("absolute", className)} />
          ))}
        {Object.entries(CORNERS).map(([grip, className]) => (
          <span
            key={grip}
            data-grip={grip}
            className={cn("absolute size-8 max-h-1/2 max-w-1/2", className)}
          >
            <CornerMark />
          </span>
        ))}
      </div>
    </div>
  );
}
