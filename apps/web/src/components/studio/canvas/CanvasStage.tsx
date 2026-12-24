import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { isFar, worldPoint, zoomAround, type Camera } from "./camera";
import type { Point, Size } from "./geometry";

/** A finger is less steady than a mouse. */
const DRAG_START_PX = { mouse: 4, touch: 9 };
const DOTS = 24;
const ZOOM_STEP = 1.25;
/** Buttons on the canvas keep their size on screen until they would be this much larger than it. */
const LARGEST_BUTTONS = 2;

export interface StageView extends Size {
  /** Pixels per unit of length where the interface has its usual size. */
  readonly unit: number;
  readonly fontFamily: string;
}

/** Moves something of the canvas instead of the canvas itself. Lengths are the canvas's own. */
export interface StageDrag {
  readonly move: (by: Point) => void;
  readonly drop: (by: Point, over: Element | null) => void;
  readonly cancel: () => void;
}

interface Press {
  readonly startX: number;
  readonly startY: number;
  x: number;
  y: number;
  moved: boolean;
  drag: StageDrag | null;
}

const zoomIn = (camera: Camera, factor: number, at: Point) =>
  zoomAround(camera, at, camera.zoom * factor);

/** A note longer than its card scrolls, and the canvas stays. */
function scrollsItself(target: EventTarget | null) {
  const box = target instanceof Element ? target.closest("textarea,[data-scroll]") : null;
  return box !== null && box.scrollHeight > box.clientHeight + 1;
}

/** Everything that can be panned, zoomed, pinched, pressed and dragged. */
export function CanvasStage({
  hostRef,
  label,
  camera,
  gliding,
  view,
  onView,
  onCamera,
  onGlided,
  onPress,
  onGrab,
  onKey,
  onFiles,
  overlay,
  children,
}: {
  /** What has the focus while the keys work on the canvas. */
  hostRef: RefObject<HTMLDivElement | null>;
  label: string;
  camera: Camera;
  /** Whether the camera is on its way to where it was sent. */
  gliding: boolean;
  /** Null until it is measured. Nothing is drawn before. */
  view: StageView | null;
  onView: (view: StageView) => void;
  onCamera: (change: (camera: Camera) => Camera) => void;
  onGlided: () => void;
  /** A click that dragged nothing. Returns whether it is dealt with, and no button should get it. */
  onPress: (target: Element) => boolean;
  onGrab: (target: Element, at: Point) => StageDrag | null;
  onKey: (event: KeyboardEvent) => void;
  onFiles: ((files: File[], at: Point) => void) | null;
  /** Stays in place over the canvas. */
  overlay: ReactNode;
  children: ReactNode;
}) {
  const presses = useRef(new Map<number, Press>());
  const isClickTaken = useRef(false);
  const [dragging, setDragging] = useState(false);

  const local = (event: Pick<MouseEvent, "clientX" | "clientY">, host: Element) => {
    const bounds = host.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };
  const wheel = useStableCallback((event: WheelEvent, host: Element) => {
    if (!event.ctrlKey && !event.metaKey && scrollsItself(event.target)) return;
    // Otherwise the page would zoom or go back.
    event.preventDefault();
    const lines = event.deltaMode === 1 ? 16 : 1;
    const down = event.deltaY * lines;
    if (event.ctrlKey || event.metaKey) {
      // A pinch on a trackpad comes in small steps, and a notch of a mouse wheel in one large one.
      const speed = Math.abs(down) < 50 ? 0.01 : 0.0018;
      const at = local(event, host);
      onCamera((from) => zoomIn(from, Math.exp(-down * speed), at));
      return;
    }
    const across = event.deltaX * lines;
    const [x, y] = event.shiftKey && across === 0 ? [down, 0] : [across, down];
    onCamera((from) => ({ ...from, x: from.x - x, y: from.y - y }));
  });
  const attach = useStableCallback((host: HTMLDivElement) => {
    const measure = () => {
      const page = host.ownerDocument.documentElement;
      const { fontSize } = getComputedStyle(page);
      onView({
        width: host.clientWidth,
        height: host.clientHeight,
        unit: Number.parseFloat(fontSize) / 16,
        fontFamily: getComputedStyle(host).fontFamily,
      });
    };
    measure();
    hostRef.current = host;
    // React listens to the wheel passively, which cannot keep the page still.
    const onWheel = (event: WheelEvent) => wheel(event, host);
    host.addEventListener("wheel", onWheel, { passive: false });
    const stop = observeResize(host, measure);
    return () => {
      host.removeEventListener("wheel", onWheel);
      hostRef.current = null;
      stop();
    };
  });

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (event.button > 1 || target.closest("input,textarea,[data-interactive]")) return;
    const host = event.currentTarget;
    if (!target.closest("button")) host.focus({ preventScroll: true });
    const { clientX: x, clientY: y } = event;
    isClickTaken.current = false;
    const others = [...presses.current.values()];
    // A second finger zooms, so what the first one took goes back to its place.
    for (const other of others) {
      other.drag?.cancel();
      other.drag = null;
      other.moved = true;
    }
    const drag =
      event.button === 0 && others.length === 0
        ? onGrab(target, worldPoint(camera, local(event, host)))
        : null;
    presses.current.set(event.pointerId, {
      startX: x,
      startY: y,
      x,
      y,
      moved: others.length > 0,
      drag,
    });
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const press = presses.current.get(event.pointerId);
    if (!press) return;
    const host = event.currentTarget;
    const { clientX: x, clientY: y } = event;
    const start = DRAG_START_PX[event.pointerType === "touch" ? "touch" : "mouse"];
    if (!press.moved && Math.hypot(x - press.startX, y - press.startY) < start) return;
    if (!host.hasPointerCapture(event.pointerId)) {
      host.setPointerCapture(event.pointerId);
      setDragging(true);
    }
    press.moved = true;
    const [dx, dy] = [x - press.x, y - press.y];
    const other = [...presses.current].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const before = Math.hypot(press.x - other.x, press.y - other.y);
      const after = Math.hypot(x - other.x, y - other.y);
      const middle = local({ clientX: (x + other.x) / 2, clientY: (y + other.y) / 2 }, host);
      onCamera((from) =>
        zoomIn(
          { ...from, x: from.x + dx / 2, y: from.y + dy / 2 },
          before > 0 ? after / before : 1,
          middle,
        ),
      );
    } else if (press.drag) {
      press.drag.move({
        x: (x - press.startX) / camera.zoom,
        y: (y - press.startY) / camera.zoom,
      });
    } else onCamera((from) => ({ ...from, x: from.x + dx, y: from.y + dy }));
    press.x = x;
    press.y = y;
  };
  const release = (event: PointerEvent<HTMLDivElement>) => {
    const press = presses.current.get(event.pointerId);
    presses.current.delete(event.pointerId);
    if (presses.current.size === 0) setDragging(false);
    return press;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const press = release(event);
    if (!press) return;
    const { clientX, clientY } = event;
    if (press.moved) {
      isClickTaken.current = true;
      press.drag?.drop(
        {
          x: (clientX - press.startX) / camera.zoom,
          y: (clientY - press.startY) / camera.zoom,
        },
        event.currentTarget.ownerDocument.elementFromPoint(clientX, clientY),
      );
      return;
    }
    press.drag?.cancel();
    if (event.button === 0) isClickTaken.current = onPress(event.target as Element);
  };

  const zoomBy = (factor: number) => {
    if (!view) return;
    const middle = { x: view.width / 2, y: view.height / 2 };
    onCamera((from) => zoomIn(from, factor, middle));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const field = event.target instanceof Element && event.target.closest("input,textarea");
    if (field) {
      const isLast = event.key === "Escape" || (event.key === "Enter" && field.matches("input"));
      if (!isLast || event.nativeEvent.isComposing) return;
      event.stopPropagation();
      // A text ends when it loses the focus, and then the keys work on the canvas again.
      event.currentTarget.focus({ preventScroll: true });
      return;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === "+" || event.key === "=") return zoomBy(ZOOM_STEP);
      if (event.key === "-") return zoomBy(1 / ZOOM_STEP);
    }
    onKey(event);
  };

  const unit = view?.unit ?? 1;
  const scale = camera.zoom / unit;
  // The dots thin out by half whenever they come too close together.
  const spacing = DOTS * camera.zoom * 2 ** Math.max(0, Math.ceil(Math.log2(0.6 / camera.zoom)));
  return (
    <div
      className="relative min-h-0 flex-1 overflow-hidden"
      onDragOver={(event) => {
        if (onFiles && event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!onFiles || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        onFiles(
          [...event.dataTransfer.files],
          worldPoint(camera, local(event, event.currentTarget)),
        );
      }}
    >
      <div
        ref={attach}
        role="group"
        tabIndex={0}
        aria-label={label}
        aria-keyshortcuts="+ Shift++ = - ArrowUp ArrowDown ArrowLeft ArrowRight Enter Delete Backspace Escape"
        data-workspace-focus-default
        className={cn(
          "absolute inset-0 touch-none overflow-hidden outline-none select-none",
          dragging ? "cursor-grabbing" : "cursor-grab",
        )}
        style={{
          backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1px)",
          backgroundSize: `${spacing}px ${spacing}px`,
          backgroundPosition: `${camera.x}px ${camera.y}px`,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(event) => release(event)?.drag?.cancel()}
        onClickCapture={(event) => {
          // Letting go of what was dragged is no click on the button it was dragged by.
          if (isClickTaken.current) event.stopPropagation();
          isClickTaken.current = false;
        }}
        onMouseDown={(event) => {
          // The middle button drags the canvas here and does not scroll by itself.
          if (event.button === 1) event.preventDefault();
        }}
        onKeyDown={onKeyDown}
      >
        {view && view.width > 0 && (
          <div
            data-far={isFar(camera, unit) || undefined}
            className={cn(
              "group/world absolute top-0 left-0 origin-top-left",
              gliding && "transition-transform duration-300 ease-out motion-reduce:transition-none",
            )}
            style={
              {
                transform: `translate3d(${camera.x}px,${camera.y}px,0) scale(${scale})`,
                "--zoom": scale,
                "--steady": Math.min(LARGEST_BUTTONS, 1 / scale),
              } as CSSProperties
            }
            onTransitionEnd={(event) => {
              if (event.target === event.currentTarget) onGlided();
            }}
          >
            {children}
          </div>
        )}
      </div>
      {overlay}
    </div>
  );
}
