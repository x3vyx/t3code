import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { gameStudioEnvironment, studioMediaUrl, type StudioMedia } from "~/state/gameStudio";
import { formatEnvironmentQueryError } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { useStudio } from "../assets/studioContext";
import { Notice, NumberField } from "../StudioControls";
import { evenFrames, FramePlayback } from "./playback";
import { PlaybackBar } from "./PlaybackBar";
import { SheetMap } from "./SheetMap";
import {
  findGrid,
  framesIn,
  guessGrid,
  MAX_CELLS,
  sheetInk,
  type CellRange,
  type SheetInk,
  type SpriteGrid,
} from "./spriteGrid";
import { Checkers, StageFrame } from "./StageFrame";
import type { Size } from "./zoom";
import { useZoom, ZoomStage } from "./ZoomStage";

const FRAMES_PER_SECOND = 12;

interface Sheet {
  readonly grid: SpriteGrid;
  readonly range: CellRange;
  readonly fps: number;
}

const wholeSheet = ({ cols, rows }: SpriteGrid): CellRange => ({
  left: 0,
  top: 0,
  right: cols - 1,
  bottom: rows - 1,
});

/** Larger sheets mostly hold one animation per row. */
const firstAnimation = (grid: SpriteGrid): CellRange => ({
  ...wholeSheet(grid),
  bottom: grid.cols > 3 ? 0 : grid.rows - 1,
});

async function readInk(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  const picture = await createImageBitmap(await response.blob());
  const canvas = new OffscreenCanvas(picture.width, picture.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(picture, 0, 0);
  picture.close();
  return sheetInk(context.getImageData(0, 0, canvas.width, canvas.height));
}

/** Plays a sheet of equal frames as the animations it holds, and can save the frames apart. */
export function SpriteTool({
  asset,
  media,
  size,
  onDone,
  onCreated,
}: {
  asset: GameAssetEntry;
  media: StudioMedia;
  size: Size;
  onDone: () => void;
  onCreated: (asset: GameAssetEntry) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, cwd, pixelated } = useStudio();
  const split = useAtomCommand(gameStudioEnvironment.splitSpritesheet, { reportFailure: false });
  const zoom = useZoom();
  const [ink, setInk] = useState<SheetInk | null>(null);
  const [sheet, setSheet] = useState<Sheet>(() => {
    const grid = guessGrid(asset.name, size);
    return { grid, range: firstAnimation(grid), fps: FRAMES_PER_SECOND };
  });
  const [playback] = useState(() => new FramePlayback(evenFrames(1, FRAMES_PER_SECOND)));
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const index = useSyncExternalStore(playback.subscribe, playback.index);
  const [url] = useState(() => studioMediaUrl(media, "file", asset.relativePath, asset.modifiedAt));
  const { grid, range, fps } = sheet;
  const { cols, rows } = grid;
  const frames = framesIn(range, grid, ink);

  const show = (next: Sheet, known = ink) => {
    setSheet(next);
    playback.setFrames(evenFrames(framesIn(next.range, next.grid, known).length, next.fps));
  };
  const setGrid = (next: SpriteGrid) => show({ ...sheet, grid: next, range: firstAnimation(next) });
  const onRead = useStableCallback((next: SheetInk) => {
    setInk(next);
    const found = findGrid(next) ?? grid;
    show({ ...sheet, grid: found, range: firstAnimation(found) }, next);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reads the sheet's pixels once, and stops the animation's clock with the tool.
  useEffect(() => {
    const abort = new AbortController();
    readInk(url, abort.signal).then(
      (next) => {
        if (abort.signal.aborted) return;
        if (next) onRead(next);
        playback.play();
      },
      () => {
        if (!abort.signal.aborted) playback.play();
      },
    );
    return () => {
      abort.abort();
      playback.pause();
    };
  }, [onRead, playback, url]);

  const save = async () => {
    setBusy(true);
    setError(null);
    const result = await split({
      environmentId,
      input: {
        cwd,
        relativePath: asset.relativePath,
        cols,
        rows,
        writeAtlasJson: true,
      },
    });
    setBusy(false);
    if (result._tag === "Failure") setError(formatEnvironmentQueryError(result.cause, m));
    else onCreated(result.value.assets[0] ?? asset);
  };

  const frame = frames[index] ?? 0;
  const whole = range.right - range.left + 1 === cols && range.bottom - range.top + 1 === rows;
  const picture = { width: size.width / cols, height: size.height / rows };
  const small = Math.max(picture.width, picture.height) <= 128;
  return (
    <StageFrame
      controls={
        <>
          <PlaybackBar
            playback={playback}
            rate={rate}
            loop={loop}
            onRate={(next) => {
              setRate(next);
              playback.setRate(next);
            }}
            onLoop={(next) => {
              setLoop(next);
              playback.setLoop(next);
            }}
          />
          <SheetMap
            url={url}
            size={size}
            grid={grid}
            range={range}
            frames={frames}
            playback={playback}
            pixelated={pixelated || small}
            onRange={(next) => show({ ...sheet, range: next })}
          />
          <Notice message={error} />
          <div className="flex shrink-0 flex-wrap items-end gap-2 px-3 pt-2 pb-2">
            <NumberField
              label={gt`Columns`}
              value={cols}
              max={MAX_CELLS}
              onChange={(next) => setGrid({ cols: next, rows })}
            />
            <NumberField
              label={gt`Rows`}
              value={rows}
              max={MAX_CELLS}
              onChange={(next) => setGrid({ cols, rows: next })}
            />
            <NumberField
              label={gt`Per second`}
              value={fps}
              max={60}
              onChange={(next) => show({ ...sheet, fps: next })}
            />
            <Button
              size="compact"
              variant="ghost"
              disabled={whole}
              onClick={() => show({ ...sheet, range: wholeSheet(grid) })}
            >
              <T>Play all</T>
            </Button>
            {/^\.?png$/iu.test(asset.extension) && (
              <Button
                size="compact"
                variant="outline"
                disabled={busy}
                title={gt`Save each frame as its own picture`}
                onClick={() => void save()}
              >
                <T>Save frames</T>
              </Button>
            )}
            <Button size="compact" variant="ghost" onClick={onDone}>
              <T>Close</T>
            </Button>
          </div>
        </>
      }
    >
      <ZoomStage picture={picture} control={zoom}>
        <Checkers />
        <span className="absolute inset-0 overflow-hidden">
          <img
            src={url}
            alt={asset.name}
            draggable={false}
            className={cn(
              "absolute max-w-none",
              (pixelated || small) && "[image-rendering:pixelated]",
            )}
            style={{
              width: `${cols * 100}%`,
              height: `${rows * 100}%`,
              left: `${-(frame % cols) * 100}%`,
              top: `${-Math.floor(frame / cols) * 100}%`,
            }}
          />
        </span>
      </ZoomStage>
    </StageFrame>
  );
}
