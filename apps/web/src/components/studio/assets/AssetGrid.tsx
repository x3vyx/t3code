import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { Skeleton } from "~/components/ui/skeleton";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { useStudioListing } from "~/state/gameStudio";
import { typicalRatio } from "./assetModel";
import { AssetTile } from "./AssetTile";
import { GAP, gridGeometry, soundGeometry, type GridGeometry } from "./layout";
import { SOUND_ROW_HEIGHT, SoundRow } from "./SoundRow";
import { usePlayNext, useSelection, useStudio } from "./studioContext";
import { PAGE_SIZE, type AssetListing, type TileSize } from "./viewState";

const OVERSCAN_ROWS = 2;

/** The rows on screen, as the grid scrolls inside `scroller` below whatever comes before it. */
function useVisibleRows(
  scroller: HTMLElement | null,
  content: HTMLElement | null,
  stride: number,
  rows: number,
) {
  const [visible, setVisible] = useState({ first: 0, last: -1 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Follows the scroll position, and mounts only the rows near it.
  useEffect(() => {
    if (!scroller || !content || rows === 0) return;
    const update = () => {
      const top = scroller.getBoundingClientRect().top - content.getBoundingClientRect().top;
      const first = Math.max(0, Math.floor(top / stride) - OVERSCAN_ROWS);
      const last = Math.min(
        rows - 1,
        Math.floor((top + scroller.clientHeight) / stride) + OVERSCAN_ROWS,
      );
      setVisible((previous) =>
        previous.first === first && previous.last === last ? previous : { first, last },
      );
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    // What comes before the grid can grow or shrink without a scroll.
    const stopObserving = observeResize([scroller, content.parentElement ?? content], update);
    return () => {
      scroller.removeEventListener("scroll", update);
      stopObserving();
    };
  }, [content, rows, scroller, stride]);
  return visible;
}

export function AssetGrid({
  listing,
  firstPage,
  total,
  revision,
  sound,
  width,
  tileSize,
  scroller,
  onOpen,
}: {
  listing: AssetListing;
  firstPage: ReadonlyArray<GameAssetEntry>;
  total: number;
  revision: string | null;
  sound: boolean;
  width: number;
  tileSize: TileSize;
  scroller: HTMLElement | null;
  onOpen: (asset: GameAssetEntry, index: number) => void;
}) {
  const [content, setContent] = useState<HTMLElement | null>(null);
  // Pages put their files here as they load, for work that reaches across pages.
  const loaded = useRef(new Map<number, ReadonlyArray<GameAssetEntry>>());
  const onLoaded = useStableCallback((page: number, assets: ReadonlyArray<GameAssetEntry>) => {
    loaded.current.set(page, assets);
  });
  const assetAt = (index: number) =>
    loaded.current.get(Math.floor(index / PAGE_SIZE))?.[index % PAGE_SIZE];
  const onSelect = useSelection(assetAt);
  const playNext = usePlayNext(assetAt);

  const geometry = sound
    ? soundGeometry(width, SOUND_ROW_HEIGHT)
    : gridGeometry(width, tileSize, typicalRatio(firstPage));
  const { columns, cellHeight } = geometry;
  const stride = cellHeight + (sound ? 0 : GAP);
  const rows = Math.ceil(total / columns);
  const visible = useVisibleRows(scroller, content, stride, rows);
  const firstIndex = visible.first * columns;
  const lastIndex = Math.min(total, (visible.last + 1) * columns) - 1;
  const pages: number[] = [];
  for (let page = Math.floor(firstIndex / PAGE_SIZE); page * PAGE_SIZE <= lastIndex; page++) {
    pages.push(page);
  }

  const moveFocus = (event: KeyboardEvent<HTMLElement>) => {
    const step = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      ArrowDown: columns,
    }[event.key];
    const from = (event.target as HTMLElement).closest<HTMLElement>("[data-index]");
    if (step === undefined || !from || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.currentTarget.querySelector<HTMLElement>(
      `[data-index="${Number(from.dataset["index"]) + step}"] [data-asset-tile]`,
    );
    if (!target) return;
    event.preventDefault();
    target.focus();
  };

  return (
    <div
      ref={setContent}
      className="relative"
      style={{ height: Math.max(0, rows * stride - (sound ? 0 : GAP)) }}
      onKeyDown={moveFocus}
    >
      {width > 0 &&
        pages.map((page) => (
          <GridPage
            key={page}
            page={page}
            listing={listing}
            firstPage={firstPage}
            revision={revision}
            geometry={geometry}
            stride={stride}
            firstIndex={firstIndex}
            lastIndex={lastIndex}
            sound={sound}
            onLoaded={onLoaded}
            onOpen={onOpen}
            onSelect={onSelect}
            onEnded={playNext}
          />
        ))}
    </div>
  );
}

function GridPage({
  page,
  listing,
  firstPage,
  revision,
  geometry,
  stride,
  firstIndex,
  lastIndex,
  sound,
  onLoaded,
  onOpen,
  onSelect,
  onEnded,
}: {
  page: number;
  listing: AssetListing;
  firstPage: ReadonlyArray<GameAssetEntry>;
  revision: string | null;
  geometry: GridGeometry;
  stride: number;
  firstIndex: number;
  lastIndex: number;
  sound: boolean;
  onLoaded: (page: number, assets: ReadonlyArray<GameAssetEntry>) => void;
  onOpen: (asset: GameAssetEntry, index: number) => void;
  onSelect: (index: number, through: boolean) => void;
  onEnded: (index: number) => void;
}) {
  const { environmentId, cwd } = useStudio();
  const start = page * PAGE_SIZE;
  const { data } = useStudioListing(
    environmentId,
    page === 0 ? null : { cwd, ...listing, offset: start, limit: PAGE_SIZE },
    revision,
  );
  const assets = page === 0 ? firstPage : data?.assets;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Hands this page's files to the grid, which selects and plays across pages.
  useEffect(() => {
    if (assets) onLoaded(page, assets);
  }, [assets, onLoaded, page]);

  const { columns, cellWidth, cellHeight } = geometry;
  const first = Math.max(firstIndex, start);
  const last = Math.min(lastIndex, start + PAGE_SIZE - 1);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, offset) => {
    const index = first + offset;
    const asset = assets?.[index - start];
    return (
      <div
        key={asset?.relativePath ?? index}
        data-index={index}
        className="absolute"
        style={{
          insetInlineStart: (index % columns) * (cellWidth + GAP),
          top: Math.floor(index / columns) * stride,
          width: cellWidth,
          height: cellHeight,
        }}
      >
        {!asset ? (
          <Skeleton shape="card" className="size-full" />
        ) : sound ? (
          <SoundRow
            asset={asset}
            width={cellWidth}
            onOpen={() => onOpen(asset, index)}
            onSelect={(through) => onSelect(index, through)}
            onEnded={() => onEnded(index)}
          />
        ) : (
          <AssetTile
            asset={asset}
            width={cellWidth}
            fit="contain"
            onOpen={() => onOpen(asset, index)}
            onSelect={(through) => onSelect(index, through)}
          />
        )}
      </div>
    );
  });
}
