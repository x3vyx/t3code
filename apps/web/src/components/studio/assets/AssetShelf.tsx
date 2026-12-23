import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { observeIntersection } from "~/lib/observeIntersection";
import { isMostlySound } from "./assetModel";
import { AssetTile } from "./AssetTile";
import { CAPTION_HEIGHT, GAP, shelfRows, soundGeometry, type GridGeometry } from "./layout";
import { SOUND_ROW_HEIGHT, SoundRow } from "./SoundRow";
import { usePlayNext, useSelection } from "./studioContext";
import type { TileSize } from "./viewState";

const MAX_SOUND_ROWS = 3;

/** One row of a folder's newest files, or more of them, and a few rows when it holds sounds. */
export function AssetShelf({
  title,
  detail,
  count,
  assets,
  width,
  tileSize,
  rows: mostRows = 1,
  actions,
  onOpen,
  onOpenAll,
}: {
  title: ReactNode;
  detail?: ReactNode;
  /** How many files there are in all, for the button that shows the rest. */
  count: number;
  assets: ReadonlyArray<GameAssetEntry>;
  width: number;
  tileSize: TileSize;
  rows?: number;
  actions?: ReactNode;
  onOpen: (asset: GameAssetEntry) => void;
  onOpenAll?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [near, setNear] = useState(false);
  const sounds = soundGeometry(width, SOUND_ROW_HEIGHT);
  const firstRows = assets.slice(0, sounds.columns * MAX_SOUND_ROWS * mostRows);
  const rows = isMostlySound(firstRows) ? null : shelfRows(assets, width, tileSize, mostRows);
  const shown = rows ? rows.reduce((sum, { widths }) => sum + widths.length, 0) : firstRows.length;
  const height = rows
    ? rows.reduce((sum, row) => sum + row.height + CAPTION_HEIGHT, 0) + GAP * (rows.length - 1)
    : Math.ceil(shown / sounds.columns) * SOUND_ROW_HEIGHT;
  const heading = (
    <>
      <h3 className="min-w-0 truncate text-sm font-medium text-foreground">{title}</h3>
      {detail && <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>}
    </>
  );
  return (
    <section
      ref={(element) => {
        if (!element) return;
        return observeIntersection(element, (entry) => entry.isIntersecting && setNear(true), {
          rootMargin: "600px",
        });
      }}
      className="group/shelf flex min-w-0 flex-col gap-1.5"
    >
      <header className="flex h-7 min-w-0 items-center gap-1">
        {onOpenAll ? (
          <button
            type="button"
            className="-ms-1.5 flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={onOpenAll}
          >
            {heading}
          </button>
        ) : (
          <div className="flex min-w-0 items-center gap-2">{heading}</div>
        )}
        <span className="flex-1" />
        {actions}
        {onOpenAll && assets.length > 0 && count > shown && (
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={gt`Show all ${{ count }} files`}
            onClick={onOpenAll}
          >
            <T>Show all</T>
          </Button>
        )}
      </header>
      {assets.length > 0 && (
        <div className="relative" style={{ height }}>
          {near && width > 0 && (
            <ShelfItems
              assets={assets.slice(0, shown)}
              rows={rows}
              sounds={sounds}
              onOpen={onOpen}
            />
          )}
        </div>
      )}
    </section>
  );
}

function ShelfItems({
  assets,
  rows,
  sounds,
  onOpen,
}: {
  assets: ReadonlyArray<GameAssetEntry>;
  rows: ReturnType<typeof shelfRows> | null;
  sounds: GridGeometry;
  onOpen: (asset: GameAssetEntry) => void;
}) {
  const onSelect = useSelection((index) => assets[index]);
  const playNext = usePlayNext((index) => assets[index]);
  if (rows) {
    return (
      <div className="flex size-full flex-col" style={{ gap: GAP }}>
        {rows.map(({ height, start, widths }) => (
          <div
            key={start}
            className="flex shrink-0"
            style={{ gap: GAP, height: height + CAPTION_HEIGHT }}
          >
            {assets.slice(start, start + widths.length).map((asset, index) => (
              <div
                key={asset.relativePath}
                className="h-full shrink-0"
                style={{ width: widths[index] }}
              >
                <AssetTile
                  asset={asset}
                  width={widths[index]!}
                  fit="cover"
                  onOpen={() => onOpen(asset)}
                  onSelect={(through) => onSelect(start + index, through)}
                />
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div
      className="grid"
      style={{
        columnGap: GAP,
        gridAutoRows: SOUND_ROW_HEIGHT,
        gridTemplateColumns: `repeat(${sounds.columns}, minmax(0, 1fr))`,
      }}
    >
      {assets.map((asset, index) => (
        <SoundRow
          key={asset.relativePath}
          asset={asset}
          width={sounds.cellWidth}
          onOpen={() => onOpen(asset)}
          onSelect={(through) => onSelect(index, through)}
          onEnded={() => playNext(index)}
        />
      ))}
    </div>
  );
}
