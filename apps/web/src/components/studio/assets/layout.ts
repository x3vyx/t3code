import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { typicalRatio } from "./assetModel";
import type { TileSize } from "./viewState";

export const GAP = 10;
export const CAPTION_HEIGHT = 20;

const GRID_WIDTH: Record<TileSize, number> = { small: 104, medium: 160, large: 250 };
const SHELF_HEIGHT: Record<TileSize, number> = { small: 84, medium: 116, large: 170 };
const SOUND_COLUMN_WIDTH = 260;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The width of an element, measured before it is painted. Zero until then. */
export function useWidth() {
  const [width, setWidth] = useState(0);
  const ref = (element: HTMLElement | null) => {
    if (!element) return;
    setWidth(element.clientWidth);
    return observeResize(element, ([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
  };
  return { width, ref };
}

export interface GridGeometry {
  readonly columns: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
}

/** Tall pictures get narrower cells and wide ones wider, so every shape gets a like area. */
export function gridGeometry(width: number, size: TileSize, ratio: number): GridGeometry {
  const wanted = GRID_WIDTH[size] * clamp(Math.sqrt(ratio), 0.72, 1.3);
  const columns = Math.max(width > 320 ? 2 : 1, Math.floor((width + GAP) / (wanted + GAP)));
  const cellWidth = (width - GAP * (columns - 1)) / columns;
  return { columns, cellWidth, cellHeight: cellWidth / ratio + CAPTION_HEIGHT };
}

export function soundGeometry(width: number, rowHeight: number): GridGeometry {
  const columns = Math.max(1, Math.floor((width + GAP) / (SOUND_COLUMN_WIDTH + GAP)));
  return { columns, cellWidth: (width - GAP * (columns - 1)) / columns, cellHeight: rowHeight };
}

function shelfRatio(asset: GameAssetEntry, typical: number) {
  if (asset.kind === "audio") return clamp(typical, 0.75, 1.2);
  if (!asset.dimensions) return asset.kind === "video" ? 16 / 9 : 1;
  return clamp(asset.dimensions.width / asset.dimensions.height, 0.56, 2.2);
}

export interface ShelfRow {
  readonly height: number;
  readonly widths: ReadonlyArray<number>;
}

/** One row of whole pictures that ends at the edge, as near the usual height as it gets. */
function shelfRow(assets: ReadonlyArray<GameAssetEntry>, width: number, size: TileSize): ShelfRow {
  // Phone videos in a row made for wide pictures would be slivers.
  const typical = typicalRatio(assets);
  const base = SHELF_HEIGHT[size] / clamp(Math.sqrt(typical), 0.75, 1);
  const filledBy = (count: number, ratio: number) => (width - GAP * (count - 1)) / ratio;
  const ratios: number[] = [];
  let total = 0;
  for (const asset of assets) {
    const ratio = shelfRatio(asset, typical);
    const next = filledBy(ratios.length + 1, total + ratio);
    const isFull = ratios.length > 0 && next < base;
    if (isFull && base / next > filledBy(ratios.length, total) / base) break;
    ratios.push(ratio);
    total += ratio;
  }
  const filled = filledBy(ratios.length, total);
  // A row that everything fits in stays small instead of blowing two pictures up.
  const height =
    ratios.length < assets.length ? Math.min(filled, base * 1.5) : Math.min(filled, base);
  return { height, widths: ratios.map((ratio) => ratio * height) };
}

/** Rows like that one below each other, until everything is in one or there are `most`. */
export function shelfRows(
  assets: ReadonlyArray<GameAssetEntry>,
  width: number,
  size: TileSize,
  most: number,
) {
  const rows: Array<ShelfRow & { readonly start: number }> = [];
  for (let start = 0; start < assets.length && rows.length < most;) {
    const row = shelfRow(assets.slice(start), width, size);
    rows.push({ ...row, start });
    start += row.widths.length;
  }
  return rows;
}
