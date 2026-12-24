import { nearest, overlaps, type Box, type Point, type Size } from "./geometry";

/** Where the canvas's origin is on screen, and how many pixels one of its units takes. */
export interface Camera extends Point {
  readonly zoom: number;
}

const FARTHEST = 0.04;
const NEAREST = 4;

/** Whether cards are too small to read, so that a click on one goes there. */
export const isFar = ({ zoom }: Camera, unit: number) => zoom / unit < 0.5;

export const worldPoint = (camera: Camera, point: Point): Point => ({
  x: (point.x - camera.x) / camera.zoom,
  y: (point.y - camera.y) / camera.zoom,
});

export function zoomAround(camera: Camera, point: Point, nextZoom: number): Camera {
  const zoom = Math.max(FARTHEST, Math.min(NEAREST, nextZoom));
  const world = worldPoint(camera, point);
  return { zoom, x: point.x - world.x * zoom, y: point.y - world.y * zoom };
}

/** The part of the canvas that is on screen. */
export const shownBox = (camera: Camera, view: Size): Box => ({
  ...worldPoint(camera, { x: 0, y: 0 }),
  width: view.width / camera.zoom,
  height: view.height / camera.zoom,
});

/** Moves no further than it takes to show a box, from its top left corner. */
export function revealBox(camera: Camera, view: Size, box: Box): Camera {
  const shift = (from: number, length: number, room: number) => {
    const edge = Math.min(32, room / 8);
    if (from < edge) return edge - from;
    return Math.min(0, Math.max(edge - from, room - edge - from - length));
  };
  return {
    ...camera,
    x: camera.x + shift(box.x * camera.zoom + camera.x, box.width * camera.zoom, view.width),
    y: camera.y + shift(box.y * camera.zoom + camera.y, box.height * camera.zoom, view.height),
  };
}

/** Room for a work's name and days above it, and for the buttons over the bottom of the canvas. */
const ABOVE = 104;
const BELOW = 64;
const SIDE = 32;

/** Shows a whole box in the middle, no larger than `most`. */
export function fitBox(box: Box | null, view: Size, most: number): Camera {
  if (!box) return { x: 0, y: 0, zoom: most };
  const height = view.height - ABOVE - BELOW;
  const zoom = Math.max(
    FARTHEST,
    Math.min(most, (view.width - 2 * SIDE) / box.width, height / box.height),
  );
  return {
    zoom,
    x: view.width / 2 - (box.x + box.width / 2) * zoom,
    y: ABOVE + height / 2 - (box.y + box.height / 2) * zoom,
  };
}

/**
 * Shows a step at a size that reads well, with what led to it above and to the left. Works start
 * at zero. No side of the canvas stays empty while there is something to show there.
 */
export function readBox(box: Box, everything: Box, view: Size, size: number): Camera {
  const zoom = Math.max(FARTHEST, Math.min(size, (view.width - SIDE) / box.width));
  const left = everything.x * zoom;
  const right = left + everything.width * zoom;
  const middle = view.width / 2 - (box.x + box.width / 2) * zoom;
  const height = view.height - ABOVE - BELOW;
  const bottom = (box.y + box.height) * zoom;
  return {
    zoom,
    x:
      right - left <= view.width - 2 * SIDE
        ? (view.width - left - right) / 2
        : Math.min(SIDE - left, Math.max(view.width - SIDE - right, middle)),
    y:
      bottom <= height
        ? ABOVE
        : box.height * zoom > height
          ? ABOVE - box.y * zoom
          : ABOVE + height - bottom,
  };
}

/** Where the reader left the canvas. */
export interface HeldCamera {
  readonly camera: Camera;
  /** The size it had then. What was in the middle stays there. */
  readonly view: Size;
  /** The card that stays where it is on screen when the others make room. */
  readonly by: { readonly id: string; readonly at: Point } | null;
  /** The newest step, if it was being read. The next one is then shown as soon as it begins. */
  readonly awaiting: string | null;
}

export function holdCamera(
  camera: Camera,
  view: Size,
  cards: ReadonlyMap<string, Box>,
  newest: string | null,
): HeldCamera {
  const shown = shownBox(camera, view);
  const by = nearest(cards, {
    x: shown.x + shown.width / 2,
    y: shown.y + shown.height / 2,
    width: 0,
    height: 0,
  });
  const last = newest === null ? undefined : cards.get(newest);
  // From far away one looks at the whole, not at the newest step.
  const isRead = last !== undefined && overlaps(last, shown) && last.width * camera.zoom > 200;
  return {
    camera,
    view,
    by: by && { id: by.id, at: by.box },
    awaiting: isRead ? newest : null,
  };
}

export function heldCamera(
  { camera, view: from, by }: HeldCamera,
  view: Size,
  cards: ReadonlyMap<string, Box>,
): Camera {
  const at = by?.at ?? { x: 0, y: 0 };
  const box = (by && cards.get(by.id)) ?? at;
  return {
    zoom: camera.zoom,
    x: camera.x + (view.width - from.width) / 2 - (box.x - at.x) * camera.zoom,
    y: camera.y + (view.height - from.height) / 2 - (box.y - at.y) * camera.zoom,
  };
}
