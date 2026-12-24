import type { Size } from "./zoom";

export interface SpriteGrid {
  readonly cols: number;
  readonly rows: number;
}

/** The cells from one corner to the other, both included. */
export interface CellRange {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** One byte per pixel: whether something is drawn there. */
export interface SheetInk extends Size {
  readonly ink: Uint8Array;
}

export const MAX_CELLS = 64;
const SMALLEST_CELL = 8;
/** Sparks and smoke may cross into the next cell, but far less than a body would. */
const CROSSING = 0.15;

/** The likely grid without looking inside: a name like `walk_8x2.png`, or square frames in one line. */
export function guessGrid(name: string, { width, height }: Size): SpriteGrid {
  const [, cols, rows] = /(?:^|[^\d])(\d{1,2})x(\d{1,2})(?:[^\d]|$)/iu.exec(name) ?? [];
  if (cols && rows && +cols > 0 && +rows > 0 && +cols <= MAX_CELLS && +rows <= MAX_CELLS) {
    return { cols: +cols, rows: +rows };
  }
  if (width > height && width % height === 0 && width / height <= MAX_CELLS) {
    return { cols: width / height, rows: 1 };
  }
  if (height > width && height % width === 0 && height / width <= MAX_CELLS) {
    return { cols: 1, rows: height / width };
  }
  return { cols: 4, rows: 4 };
}

/** Whatever differs from the top left corner is drawn, so plain backgrounds count as empty. */
export function sheetInk({ data, width, height }: ImageData): SheetInk {
  const ink = new Uint8Array(width * height);
  const [red = 0, green = 0, blue = 0, alpha = 0] = data;
  for (let index = 0, at = 0; index < ink.length; index++, at += 4) {
    const visible = data[at + 3]! > 24;
    if (alpha <= 24) ink[index] = visible ? 1 : 0;
    else {
      const distance =
        Math.abs(data[at]! - red) +
        Math.abs(data[at + 1]! - green) +
        Math.abs(data[at + 2]! - blue);
      ink[index] = !visible || distance > 60 ? 1 : 0;
    }
  }
  return { ink, width, height };
}

/** The most equal parts a side splits into with next to nothing on the lines between them. */
function countParts(drawn: Uint32Array) {
  const mean = drawn.reduce((sum, value) => sum + value, 0) / drawn.length;
  let found = 1;
  if (mean === 0) return found;
  for (let parts = 2; parts <= MAX_CELLS && drawn.length / parts >= SMALLEST_CELL; parts++) {
    if (drawn.length % parts !== 0) continue;
    const step = drawn.length / parts;
    let crossing = 0;
    let gap = false;
    let empty = false;
    for (let part = 0; part < parts; part++) {
      const start = part * step;
      if (part > 0) crossing += Math.min(drawn[start - 1]!, drawn[start]!);
      const filled = drawn.subarray(start, start + step).some((value) => value > 0);
      // Unused cells come last. One before a used cell means the parts are too thin.
      if (filled && empty) gap = true;
      empty = !filled;
    }
    if (!gap && crossing / (parts - 1) <= mean * CROSSING) found = parts;
  }
  return found;
}

/** Finds the grid of a sheet by the empty lines between its frames. */
export function findGrid({ ink, width, height }: SheetInk): SpriteGrid | null {
  const across = new Uint32Array(width);
  const down = new Uint32Array(height);
  for (let y = 0, index = 0; y < height; y++) {
    for (let x = 0; x < width; x++, index++) {
      if (ink[index] === 0) continue;
      across[x]!++;
      down[y]!++;
    }
  }
  const cols = countParts(across);
  const rows = countParts(down);
  return cols * rows > 1 ? { cols, rows } : null;
}

/** The cells of a range in the order they play, without the unused ones that end a row. */
export function framesIn(
  { left, top, right, bottom }: CellRange,
  { cols, rows }: SpriteGrid,
  sheet: SheetInk | null,
): ReadonlyArray<number> {
  const isDrawn = (col: number, row: number) => {
    if (!sheet) return true;
    const { ink, width, height } = sheet;
    const endX = Math.floor(((col + 1) * width) / cols);
    const endY = Math.floor(((row + 1) * height) / rows);
    for (let y = Math.floor((row * height) / rows); y < endY; y++) {
      const start = y * width + Math.floor((col * width) / cols);
      if (ink.subarray(start, y * width + endX).includes(1)) return true;
    }
    return false;
  };
  const frames: number[] = [];
  for (let row = top; row <= bottom; row++) {
    let last = right;
    while (last > left && !isDrawn(last, row)) last--;
    for (let col = left; col <= last; col++) frames.push(row * cols + col);
  }
  return frames;
}
