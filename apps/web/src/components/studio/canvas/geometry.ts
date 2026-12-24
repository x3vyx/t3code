export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}
export interface Box extends Point, Size {}

/** Lengths on the canvas are given for a 16 px font and follow the interface's font size. */
export const rem = (length: number) => `${length / 16}rem`;

export const placed = ({ x, y, width, height }: Box) => ({
  left: rem(x),
  top: rem(y),
  width: rem(width),
  height: rem(height),
});

export const moved = <B extends Point>(box: B, { x, y }: Point): B => ({
  ...box,
  x: box.x + x,
  y: box.y + y,
});

export const middleOf = ({ x, y, width, height }: Box): Point => ({
  x: x + width / 2,
  y: y + height / 2,
});

/** Whether two boxes touch, or come nearer than a gap. */
export const overlaps = (a: Box, b: Box, gap = 0) =>
  a.x < b.x + b.width + gap &&
  b.x < a.x + a.width + gap &&
  a.y < b.y + b.height + gap &&
  b.y < a.y + a.height + gap;

/** How far apart the edges of two boxes are. Zero when they overlap. */
export const distance = (a: Box, b: Box) =>
  Math.hypot(
    Math.max(0, b.x - a.x - a.width, a.x - b.x - b.width),
    Math.max(0, b.y - a.y - a.height, a.y - b.y - b.height),
  );

/** The box closest to another, with how far apart they are. */
export function nearest(boxes: ReadonlyMap<string, Box>, to: Box) {
  let found: { readonly id: string; readonly box: Box; readonly away: number } | null = null;
  for (const [id, box] of boxes) {
    const away = distance(box, to);
    if (!found || away < found.away) found = { id, box, away };
  }
  return found;
}

/** The smallest box around all of them. */
export function around(boxes: Iterable<Box>): Box | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y, width, height } of boxes) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
  }
  return left === Infinity ? null : { x: left, y: top, width: right - left, height: bottom - top };
}
