import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, GameAssetEntry, GameCanvasFrameGrid } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { Minus, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { Button } from "~/components/ui/button";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { formatEnvironmentQueryError } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Notice, NumberField, Tool } from "./StudioControls";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function cropBytes(image: HTMLImageElement, rect: Rect, type: string) {
  const canvas = document.createElement("canvas");
  canvas.width = rect.width;
  canvas.height = rect.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
  const uri = canvas.toDataURL(type, 0.95);
  if (!uri.startsWith("data:" + type)) throw new Error("Unsupported output format");
  return uri.split(",")[1]!;
}

export function SpritePreview({
  url,
  grid,
  pixelated,
}: {
  url: string;
  grid: GameCanvasFrameGrid;
  pixelated: boolean;
}) {
  const { cols, rows, fps } = grid;
  const [playing, setPlaying] = useState(false);
  const [frame, setFrame] = useState(0);
  const [aspect, setAspect] = useState(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Advance the active sprite on a timer and release it when playback stops.
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(
      () => setFrame((current) => (current + 1) % (cols * rows)),
      1000 / fps,
    );
    return () => window.clearInterval(timer);
  }, [playing, fps, cols, rows]);
  const current = frame % (cols * rows);
  const ratio = (aspect * rows) / cols;
  return (
    <div className="flex items-center justify-center gap-2">
      <div
        className="overflow-hidden"
        style={{ width: Math.min(96, 96 * ratio), aspectRatio: ratio }}
      >
        <img
          src={url}
          alt=""
          draggable={false}
          className="max-w-none"
          onLoad={(e) => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          style={{
            width: cols * 100 + "%",
            transform:
              "translate(" +
              (-(current % cols) * 100) / cols +
              "%," +
              (-Math.floor(current / cols) * 100) / rows +
              "%)",
            imageRendering: pixelated ? "pixelated" : "auto",
          }}
        />
      </div>
      <Button size="xs" variant="outline" onClick={() => setPlaying(!playing)}>
        {playing ? <T>Pause</T> : <T>Play</T>}
      </Button>
      <span className="tabular-nums">
        {current + 1}/{cols * rows}
      </span>
    </div>
  );
}

export function ImageInspector({
  environmentId,
  cwd,
  asset,
  url,
  pixelated,
  togglePixels,
  onSaved,
}: {
  environmentId: EnvironmentId;
  cwd: string;
  asset: GameAssetEntry;
  url: string;
  pixelated: boolean;
  togglePixels: () => void;
  onSaved: (asset: GameAssetEntry) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [mode, setMode] = useState<"view" | "crop" | "split">("view");
  const [zoom, setZoom] = useState(1);
  const [dimensions, setDimensions] = useState(asset.dimensions);
  const [rect, setRect] = useState<Rect>();
  const [grid, setGrid] = useState({ cols: 2, rows: 2, fps: 8 });
  const pattern = useId();
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const crop = useAtomCommand(studio.cropAsset);
  const split = useAtomCommand(studio.splitSpritesheet);
  const write = useAtomCommand(studio.writeAsset);
  const allowed = useAtomValue(studio.cropAsset.permissionAtom(environmentId));
  const { relativePath } = asset;
  const png = /\.png$/i.test(relativePath);
  const { width, height } = dimensions ?? { width: 1, height: 1 };
  const box = rect ?? { x: 0, y: 0, width, height };
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(
        0,
        Math.min(width, Math.round(((e.clientX - bounds.left) * width) / bounds.width)),
      ),
      y: Math.max(
        0,
        Math.min(height, Math.round(((e.clientY - bounds.top) * height) / bounds.height)),
      ),
    };
  };
  async function saveCrop() {
    if (!image.current) return;
    setBusy(true);
    const outputPath = relativePath.replace(/(\.[^.]+)$/, "-crop$1");
    const result = png
      ? await crop({ environmentId, input: { cwd, relativePath, ...box, outputPath } })
      : await Promise.resolve()
          .then(() =>
            write({
              environmentId,
              input: {
                cwd,
                relativePath: outputPath,
                overwrite: false,
                base64Data: cropBytes(
                  image.current!,
                  box,
                  /\.webp$/i.test(relativePath) ? "image/webp" : "image/jpeg",
                ),
              },
            }),
          )
          .catch(() => null);
    setBusy(false);
    if (result?._tag === "Success") onSaved(result.value.asset);
    else
      setError(
        result
          ? formatEnvironmentQueryError(result.cause, m)
          : gt`The browser could not export this crop.`,
      );
  }
  async function saveSplit() {
    setBusy(true);
    const result = await split({
      environmentId,
      input: { cwd, relativePath, cols: grid.cols, rows: grid.rows, writeAtlasJson: true },
    });
    setBusy(false);
    if (result._tag === "Failure") setError(formatEnvironmentQueryError(result.cause, m));
    else onSaved(result.value.assets[0] ?? asset);
  }
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center gap-1">
        <Tool label={gt`Zoom out`} disabled={zoom <= 0.25} onClick={() => setZoom(zoom / 2)}>
          <Minus />
        </Tool>
        <Button size="xs" variant="ghost" onClick={() => setZoom(1)}>
          {zoom * 100}%
        </Button>
        <Tool label={gt`Zoom in`} disabled={zoom >= 8} onClick={() => setZoom(zoom * 2)}>
          <Plus />
        </Tool>
        <Button
          size="xs"
          variant={pixelated ? "secondary" : "ghost"}
          aria-pressed={pixelated}
          onClick={togglePixels}
        >
          <T>Pixelated</T>
        </Button>
        {allowed && /\.(png|jpe?g|webp)$/i.test(relativePath) && (
          <Button
            size="xs"
            variant={mode === "crop" ? "secondary" : "outline"}
            onClick={() => setMode(mode === "crop" ? "view" : "crop")}
          >
            <T>Crop</T>
          </Button>
        )}
        {png && (
          <Button
            size="xs"
            variant={mode === "split" ? "secondary" : "outline"}
            onClick={() => setMode(mode === "split" ? "view" : "split")}
          >
            <T>Grid split</T>
          </Button>
        )}
      </div>
      <div className="max-h-64 overflow-auto scrollbar-gutter-both rounded-md">
        <div className="relative mx-auto overflow-hidden" style={{ width: zoom * 100 + "%" }}>
          <svg aria-hidden className="absolute inset-0 size-full text-muted-foreground/15">
            <defs>
              <pattern id={pattern} patternUnits="userSpaceOnUse" width="16" height="16">
                <path d="M0 0h8v8H0zM8 8h8v8H8z" fill="currentColor" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={"url(#" + pattern + ")"} />
          </svg>
          <img
            ref={image}
            src={url}
            crossOrigin="anonymous"
            className="relative block w-full"
            style={{ imageRendering: pixelated ? "pixelated" : "auto" }}
            draggable={false}
            alt={asset.name}
            onLoad={(e) =>
              setDimensions({
                width: e.currentTarget.naturalWidth,
                height: e.currentTarget.naturalHeight,
              })
            }
            onError={() => setError(gt`Unable to load image.`)}
          />
          {mode === "crop" && (
            <div
              className="absolute inset-0 cursor-crosshair touch-none"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = point(e);
              }}
              onPointerMove={(e) => {
                const a = drag.current;
                if (!a || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const b = point(e);
                setRect({
                  x: Math.min(width - 1, a.x, b.x),
                  y: Math.min(height - 1, a.y, b.y),
                  width: Math.max(1, Math.abs(a.x - b.x)),
                  height: Math.max(1, Math.abs(a.y - b.y)),
                });
              }}
              onLostPointerCapture={() => {
                drag.current = null;
              }}
            >
              <div
                className="pointer-events-none absolute border border-white outline-solid outline-black/45  ring-1 ring-black/50"
                style={{
                  outlineWidth: Math.max(width, height, 1024) * zoom,
                  left: (box.x * 100) / width + "%",
                  top: (box.y * 100) / height + "%",
                  width: (box.width * 100) / width + "%",
                  height: (box.height * 100) / height + "%",
                }}
              />
            </div>
          )}
          {mode === "split" && (
            <svg
              aria-hidden
              className="pointer-events-none absolute inset-0 size-full stroke-white/80 drop-shadow-sm"
            >
              {Array.from({ length: grid.cols - 1 }, (_, i) => (
                <line
                  key={"col" + i}
                  x1={((i + 1) * 100) / grid.cols + "%"}
                  x2={((i + 1) * 100) / grid.cols + "%"}
                  y2="100%"
                />
              ))}
              {Array.from({ length: grid.rows - 1 }, (_, i) => (
                <line
                  key={"row" + i}
                  y1={((i + 1) * 100) / grid.rows + "%"}
                  y2={((i + 1) * 100) / grid.rows + "%"}
                  x2="100%"
                />
              ))}
            </svg>
          )}
        </div>
      </div>
      {mode === "crop" && (
        <>
          <div className="flex flex-wrap gap-2">
            <NumberField
              label="X"
              value={box.x}
              min={0}
              max={width - 1}
              onChange={(x) => setRect({ ...box, x, width: Math.min(box.width, width - x) })}
            />
            <NumberField
              label="Y"
              value={box.y}
              min={0}
              max={height - 1}
              onChange={(y) => setRect({ ...box, y, height: Math.min(box.height, height - y) })}
            />
            <NumberField
              label={gt`Width`}
              value={box.width}
              max={width - box.x}
              onChange={(w) => setRect({ ...box, width: w })}
            />
            <NumberField
              label={gt`Height`}
              value={box.height}
              max={height - box.y}
              onChange={(h) => setRect({ ...box, height: h })}
            />
          </div>
          <Button size="compact" disabled={busy || !dimensions} onClick={() => void saveCrop()}>
            <T>Save Crop</T>
          </Button>
        </>
      )}
      {mode === "split" && (
        <>
          <div className="flex items-end gap-2">
            <NumberField
              label={gt`Cols`}
              value={grid.cols}
              max={32}
              onChange={(cols) => setGrid({ ...grid, cols })}
            />
            <NumberField
              label={gt`Rows`}
              value={grid.rows}
              max={32}
              onChange={(rows) => setGrid({ ...grid, rows })}
            />
            <NumberField
              label="FPS"
              value={grid.fps}
              max={60}
              onChange={(fps) => setGrid({ ...grid, fps })}
            />
          </div>
          <div className="flex gap-1">
            {[2, 3, 4].map((n) => (
              <Button
                key={n}
                size="xs"
                variant="outline"
                onClick={() => setGrid({ ...grid, cols: n, rows: n })}
              >
                {n}×{n}
              </Button>
            ))}
          </div>
          <SpritePreview url={url} grid={grid} pixelated={pixelated} />
          <Button
            size="compact"
            disabled={busy || !allowed || !dimensions}
            onClick={() => void saveSplit()}
          >
            <T>Split Spritesheet</T>
          </Button>
        </>
      )}
      <Notice message={error} />
    </div>
  );
}
