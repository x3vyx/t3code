/** Longest side of the copy a picture's edges and its small text are read from. */
export const CROP_READ_SIZE = 640;

const CELL = { width: 16, height: 10 };
/** How far into the picture a game's menus and counters reach. */
const MENU_DEPTH = 0.22;
const MENU_SIDE = 0.1;
const BAR_DEPTH = 0.35;

/** What to leave out at each side, as a part of the whole. */
export interface Crop {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export const WHOLE: Crop = { top: 0, right: 0, bottom: 0, left: 0 };

export function lumaOf(rgba: Uint8Array) {
  const luma = new Float64Array(rgba.length / 4);
  for (let index = 0; index < luma.length; index++) {
    const at = index * 4;
    luma[index] = 0.299 * rgba[at]! + 0.587 * rgba[at + 1]! + 0.114 * rgba[at + 2]!;
  }
  return luma;
}

/** How deep the plain border at one side is, when the picture inside starts at a straight line. */
function barDepth(lines: number, length: number, at: (line: number, step: number) => number) {
  const read = (line: number) => {
    let [low, high] = [255, 0];
    for (let step = 0; step < length; step++) {
      const value = at(line, step);
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
    return { middle: (low + high) / 2, plain: high - low < 9 };
  };
  const color = read(0).middle;
  let depth = 0;
  for (; depth < lines * BAR_DEPTH; depth++) {
    const { middle, plain } = read(depth);
    if (!plain || Math.abs(middle - color) > 5) break;
  }
  if (depth < 4 || depth >= lines * BAR_DEPTH) return 0;
  // Scaling blurs the line itself.
  let inside = 0;
  for (let step = 0; step < length; step++) {
    if (Math.abs(at(depth + 2, step) - color) > 20) inside++;
  }
  return inside > length * 0.25 ? (depth + 2) / lines : 0;
}

/** Borders are as deep at both ends. A plain part at only one belongs to the picture. */
function pairOf(depthAt: (far: boolean) => number): [number, number] {
  const [near, far] = [depthAt(false), depthAt(true)];
  return Math.abs(near - far) < 0.03 ? [near, far] : [0, 0];
}

/** Where small letters stand on one even color, as in menus, captions and tables. */
function textCells(luma: Float64Array, width: number, height: number) {
  const columns = Math.floor(width / CELL.width);
  return Array.from({ length: Math.floor(height / CELL.height) }, (_, row) =>
    Array.from({ length: columns }, (__, column) => {
      const values: number[] = [];
      let lettered = 0;
      for (let y = row * CELL.height; y < (row + 1) * CELL.height; y++) {
        let [turns, direction] = [0, 0];
        for (let x = column * CELL.width; x < (column + 1) * CELL.width; x++) {
          const value = luma[y * width + x]!;
          values.push(value);
          const change = (luma[y * width + Math.min(width - 1, x + 1)] ?? value) - value;
          if (Math.abs(change) <= 34 || Math.sign(change) === direction) continue;
          direction = Math.sign(change);
          turns++;
        }
        if (turns >= 3) lettered++;
      }
      if (lettered < 3) return false;
      values.sort((a, b) => a - b);
      let [even, from] = [0, 0];
      for (let to = 0; to < values.length; to++) {
        while (values[to]! - values[from]! > 20) from++;
        even = Math.max(even, to - from + 1);
      }
      const ink =
        values[Math.floor(values.length * 0.97)]! - values[Math.floor(values.length * 0.3)]!;
      return even > values.length * 0.42 && ink > 70;
    }),
  );
}

/** The part of the rows with several even bright strokes of one tone, as big letters have. */
function titleShare(luma: Float64Array, width: number, height: number) {
  let titled = 0;
  for (let y = 0; y < height; y++) {
    const row = luma.subarray(y * width, (y + 1) * width);
    const strokes: number[] = [];
    let from = 0;
    for (let x = 1; x <= width; x++) {
      if (x < width && Math.abs(row[x]! - row[x - 1]!) < 14) continue;
      const tone = row[(from + x) >> 1]!;
      const beside = Math.max(row[from - 3] ?? tone, row[x + 2] ?? tone);
      if (x - from >= 5 && x - from <= 90 && tone - beside > 55) strokes.push(tone);
      from = x;
    }
    const alike = strokes.some(
      (tone) => strokes.filter((other) => Math.abs(other - tone) < 16).length >= 4,
    );
    if (alike) titled++;
  }
  return titled / height;
}

export interface CropFacts {
  /** Someone made it to be looked at, so the words on it belong there. */
  readonly isDesigned: boolean;
  /** It has the size of a screen, so a game may have drawn its menus around it. */
  readonly isScreen: boolean;
}

/** What to cut from a picture, and from 0 to 1 how well text can stand on what is left. */
export function findCrop(
  luma: Float64Array,
  width: number,
  height: number,
  { isDesigned, isScreen }: CropFacts,
) {
  const [top, bottom] = pairOf((far) =>
    barDepth(height, width, (line, step) => luma[(far ? height - 1 - line : line) * width + step]!),
  );
  const [left, right] = pairOf((far) =>
    barDepth(width, height, (line, step) => luma[step * width + (far ? width - 1 - line : line)]!),
  );
  const borders: Crop = { top, right, bottom, left };
  // A tall one stands beside the text, like a poster.
  if (width < height * 1.2) return { crop: borders, calm: 1 };
  const titled = titleShare(luma, width, height) > 0.05 ? 0.6 : 1;
  if (isDesigned) return { crop: borders, calm: titled };

  const cells = textCells(luma, width, height);
  const rows = cells.length;
  const columns = cells[0]?.length ?? 0;
  const isLine = cells.map((row) => row.filter(Boolean).length >= 3);
  const readable = (lines: ReadonlyArray<boolean>) =>
    titled * Math.min(1, Math.max(0, 1.25 - (lines.filter(Boolean).length / rows) * 5));
  if (!isScreen) return { crop: borders, calm: readable(isLine) };

  const lastTop = isLine.findLastIndex((line, row) => line && row < rows * MENU_DEPTH);
  const firstBottom = isLine.findIndex((line, row) => line && row >= rows * (1 - MENU_DEPTH));
  const from = lastTop + 1;
  const to = firstBottom < 0 ? rows : firstBottom;
  const side = Array.from({ length: Math.ceil(columns * MENU_SIDE) }, (_, column) => column);
  const depthOf = (wanted: ReadonlyArray<number>) => {
    const beyond = wanted.at(-1)! + (wanted[1]! - wanted[0]!);
    // A line that goes on past the side is not a label at it.
    const labels = cells.slice(from, to).filter((row) => !row[beyond]);
    const depths = labels.flatMap((row) =>
      wanted.flatMap((column, depth) => (row[column] ? [depth + 1] : [])),
    );
    return depths.length >= 2 ? Math.max(...depths) : 0;
  };
  const cut = (border: number, depth: number, of: number) =>
    Math.max(border, depth > 0 ? depth / of + 0.015 : 0);
  const crop = {
    top: cut(top, from, rows),
    right: cut(right, depthOf(side.map((column) => columns - 1 - column)), columns),
    bottom: cut(bottom, rows - to, rows),
    left: cut(left, depthOf(side), columns),
  };
  const hasMenus = crop.top > top || crop.right > right || crop.bottom > bottom || crop.left > left;
  return { crop, calm: readable(isLine.slice(from, to)) * (hasMenus ? 0.85 : 1) };
}

/** A smaller copy of what the crop leaves, each pixel the mean of those it stands for. */
export function shrink(
  rgba: Uint8Array,
  { width, height }: { width: number; height: number },
  { top, right, bottom, left }: Crop,
  longest: number,
) {
  const [x0, y0] = [Math.floor(left * width), Math.floor(top * height)];
  const [w, h] = [Math.ceil((1 - right) * width) - x0, Math.ceil((1 - bottom) * height) - y0];
  const ratio = longest / Math.max(w, h);
  const small = {
    width: Math.max(24, Math.round(w * ratio)),
    height: Math.max(24, Math.round(h * ratio)),
  };
  const out = new Uint8Array(small.width * small.height * 4);
  for (let y = 0; y < small.height; y++) {
    const [fromY, toY] = [y, y + 1].map((line) => y0 + Math.floor((line * h) / small.height)) as [
      number,
      number,
    ];
    for (let x = 0; x < small.width; x++) {
      const [fromX, toX] = [x, x + 1].map((step) => x0 + Math.floor((step * w) / small.width)) as [
        number,
        number,
      ];
      const sum = [0, 0, 0, 0];
      let count = 0;
      for (let line = fromY; line < Math.max(toY, fromY + 1); line++) {
        for (let step = fromX; step < Math.max(toX, fromX + 1); step++) {
          const at = (line * width + step) * 4;
          for (let part = 0; part < 4; part++) sum[part]! += rgba[at + part]!;
          count++;
        }
      }
      const at = (y * small.width + x) * 4;
      for (let part = 0; part < 4; part++) out[at + part] = Math.round(sum[part]! / count);
    }
  }
  return { ...small, rgba: out };
}
