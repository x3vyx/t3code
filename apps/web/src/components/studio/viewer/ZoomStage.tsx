import { useGT } from "gt-react";
import { Maximize, Minus, Plus } from "lucide-react";
import { useRef, useState, type PointerEvent, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import {
  closerZoom,
  fitScale,
  FITTED,
  panBy,
  shownSize,
  zoomTo,
  type Size,
  type ZoomView,
} from "./zoom";

const DRAG_START_PX = 4;
const SWIPE_PX = 60;

interface Press {
  readonly startX: number;
  readonly startY: number;
  x: number;
  y: number;
  moved: boolean;
}

export interface ZoomControl {
  readonly view: ZoomView;
  readonly onChange: (view: ZoomView) => void;
}

export function useZoom(): ZoomControl {
  const [view, setView] = useState(FITTED);
  return { view, onChange: setView };
}

/** A picture of any kind that can be zoomed at the cursor, dragged, pinched and pointed at. */
export function ZoomStage({
  picture,
  control,
  children,
  overlay,
  className,
  onPick,
  onPress,
  onSwipe,
}: {
  /** The picture's own size in pixels. */
  picture: Size;
  control: ZoomControl;
  /** Fills the picture's box, which has its shape at any zoom. */
  children: ReactNode;
  overlay?: ReactNode;
  className?: string;
  /** Takes the next click as a point on the picture, in fractions of its size. */
  onPick?: ((point: { x: number; y: number }) => void) | undefined;
  /** What a plain click does instead of zooming. */
  onPress?: (() => void) | undefined;
  /** A swipe across a picture that is not zoomed in. */
  onSwipe?: ((direction: -1 | 1) => void) | undefined;
}) {
  const { view, onChange } = control;
  const [stage, setStage] = useState<Size | null>(null);
  const element = useRef<HTMLDivElement | null>(null);
  const presses = useRef(new Map<number, Press>());
  const [dragging, setDragging] = useState(false);

  const fromMiddle = (clientX: number, clientY: number) => {
    const bounds = element.current!.getBoundingClientRect();
    return {
      x: clientX - bounds.left - bounds.width / 2,
      y: clientY - bounds.top - bounds.height / 2,
    };
  };
  const zoomAt = useStableCallback((factor: number, clientX: number, clientY: number) => {
    if (!stage) return;
    onChange(zoomTo(view, view.zoom * factor, fromMiddle(clientX, clientY), stage, picture));
  });
  const attach = useStableCallback((node: HTMLDivElement) => {
    element.current = node;
    setStage({ width: node.clientWidth, height: node.clientHeight });
    // React listens to wheel passively, and then the panel behind would scroll too.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const lines = event.deltaMode === 1 ? 16 : 1;
      const speed = event.ctrlKey ? 0.01 : 0.0015;
      zoomAt(Math.exp(-event.deltaY * lines * speed), event.clientX, event.clientY);
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    const stop = observeResize(node, ([entry]) => {
      const { width, height } = entry!.contentRect;
      setStage({ width, height });
    });
    return () => {
      node.removeEventListener("wheel", onWheel);
      stop();
    };
  });

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest("button,[data-interactive]"))
      return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const { clientX: x, clientY: y } = event;
    presses.current.set(event.pointerId, { startX: x, startY: y, x, y, moved: false });
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const press = presses.current.get(event.pointerId);
    if (!press || !stage) return;
    const { clientX: x, clientY: y } = event;
    if (!press.moved && Math.hypot(x - press.startX, y - press.startY) < DRAG_START_PX) return;
    press.moved = true;
    const other = [...presses.current].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const before = Math.hypot(press.x - other.x, press.y - other.y);
      const after = Math.hypot(x - other.x, y - other.y);
      if (before > 0) zoomAt(after / before, (x + other.x) / 2, (y + other.y) / 2);
    } else if (view.zoom > 1) {
      setDragging(true);
      onChange(panBy(view, { x: x - press.x, y: y - press.y }, stage, picture));
    }
    press.x = x;
    press.y = y;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const press = presses.current.get(event.pointerId);
    presses.current.delete(event.pointerId);
    setDragging(false);
    if (!press || !stage || presses.current.size > 0) return;
    const { clientX, clientY } = event;
    if (press.moved) {
      const across = clientX - press.startX;
      const swiped =
        event.pointerType === "touch" &&
        view.zoom === 1 &&
        Math.abs(across) > Math.max(SWIPE_PX, 2 * Math.abs(clientY - press.startY));
      if (swiped) onSwipe?.(across < 0 ? 1 : -1);
      return;
    }
    const at = fromMiddle(clientX, clientY);
    if (onPick) {
      const shown = shownSize(view, stage, picture);
      const point = { x: view.x + at.x / shown.width, y: view.y + at.y / shown.height };
      if (point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1) onPick(point);
      return;
    }
    if (onPress) onPress();
    else if (view.zoom > 1) onChange(FITTED);
    else onChange(zoomTo(view, closerZoom(stage, picture), at, stage, picture));
  };
  const onPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    presses.current.delete(event.pointerId);
    setDragging(false);
  };

  const shown =
    stage && stage.width > 0 && stage.height > 0 ? shownSize(view, stage, picture) : null;
  return (
    <div
      ref={attach}
      className={cn(
        "relative size-full touch-none overflow-hidden select-none",
        onPick
          ? "cursor-crosshair"
          : dragging
            ? "cursor-grabbing"
            : view.zoom > 1
              ? "cursor-grab"
              : onPress
                ? "cursor-pointer"
                : "cursor-zoom-in",
        className,
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {shown && (
        <div
          className="absolute top-1/2 left-1/2"
          style={{
            width: shown.width,
            height: shown.height,
            transform: `translate(${-view.x * shown.width}px, ${-view.y * shown.height}px)`,
          }}
        >
          {children}
          {overlay}
        </div>
      )}
    </div>
  );
}

export function ZoomButtons({
  control,
  picture,
  stage,
}: {
  control: ZoomControl;
  picture: Size;
  /** The element the picture is shown in, for its size. */
  stage: () => HTMLElement | null;
}) {
  const gt = useGT();
  const { view, onChange } = control;
  const zoomBy = (factor: number) => {
    const node = stage();
    if (!node) return;
    const size = { width: node.clientWidth, height: node.clientHeight };
    onChange(zoomTo(view, view.zoom * factor, { x: 0, y: 0 }, size, picture));
  };
  const showActualSize = () => {
    const node = stage();
    if (!node) return;
    const size = { width: node.clientWidth, height: node.clientHeight };
    onChange(zoomTo(FITTED, 1 / fitScale(size, picture), { x: 0, y: 0 }, size, picture));
  };
  return (
    <div className="flex items-center">
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Zoom out`}
        disabled={view.zoom <= 1}
        onClick={() => zoomBy(1 / 1.5)}
      >
        <Minus />
      </Button>
      <Button size="xs" variant="ghost-muted" title={gt`Real size`} onClick={showActualSize}>
        1:1
      </Button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Zoom in`}
        onClick={() => zoomBy(1.5)}
      >
        <Plus />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt({ context: "verb, zoom out to see everything" })`Fit`}
        disabled={view.zoom <= 1}
        onClick={() => onChange(FITTED)}
      >
        <Maximize />
      </Button>
    </div>
  );
}
