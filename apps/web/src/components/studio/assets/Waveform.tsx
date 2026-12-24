import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { studioMediaUrl } from "~/state/gameStudio";
import { useStudio } from "./studioContext";

const MAX_KEPT = 400;
/** From one bar to the next, in pixels. */
const BAR_STEP = 4;
const kept = new Map<string, ReadonlyArray<number>>();

async function fetchPeaks(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) return null;
  const peaks: unknown = await response.json();
  return Array.isArray(peaks) ? (peaks as ReadonlyArray<number>) : null;
}

/** The loudness of a sound over time, 0 to 100. Null until known, or without ffmpeg. */
export function usePeaks(asset: GameAssetEntry): ReadonlyArray<number> | null {
  const { media, cwd } = useStudio();
  const key = `${cwd}\0${asset.relativePath}\0${asset.modifiedAt}`;
  const url = media?.previews
    ? studioMediaUrl(media, "peaks", asset.relativePath, asset.modifiedAt)
    : null;
  const [loaded, setLoaded] = useState<{ key: string; peaks: ReadonlyArray<number> } | null>(null);
  const peaks = kept.get(key) ?? (loaded?.key === key ? loaded.peaks : null);
  const missing = peaks === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reads the waveform over HTTP, and stops when its row scrolls away.
  useEffect(() => {
    if (!missing || !url) return;
    const abort = new AbortController();
    void fetchPeaks(url, abort.signal).then(
      (next) => {
        if (!next || abort.signal.aborted) return;
        if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value!);
        kept.set(key, next);
        setLoaded({ key, peaks: next });
      },
      () => {},
    );
    return () => abort.abort();
  }, [key, missing, url]);
  return peaks;
}

function barsPath(peaks: ReadonlyArray<number>, bars: number) {
  const count = Math.max(1, Math.min(bars, peaks.length));
  // Loud music peaks everywhere; only the average shows where it builds up and drops.
  const levels = Array.from({ length: count }, (_, bar) => {
    const start = Math.floor((bar * peaks.length) / count);
    const end = Math.max(start + 1, Math.floor(((bar + 1) * peaks.length) / count));
    let sum = 0;
    for (let index = start; index < end; index++) sum += peaks[index]!;
    return sum / (end - start);
  });
  const loudest = Math.max(1, ...levels);
  const path = levels
    .map((level, bar) => {
      const half = Math.max(1.5, (level / loudest) * 48);
      return `M${bar + 0.5} ${(50 - half).toFixed(1)}V${(50 + half).toFixed(1)}`;
    })
    .join("");
  return { path, count };
}

export function Waveform({
  peaks,
  width,
  progress,
  className,
}: {
  peaks: ReadonlyArray<number> | null;
  /** About how wide it is drawn, for as many bars as fit. */
  width: number;
  /** How much has been played, 0 to 1. */
  progress: number | null;
  className?: string;
}) {
  const { path, count } = barsPath(peaks ?? [0], Math.floor(width / BAR_STEP));
  const drawing = (played: boolean) => (
    <svg
      viewBox={`0 0 ${peaks ? count : 1} 100`}
      preserveAspectRatio="none"
      aria-hidden
      className={cn(
        "absolute inset-0 size-full",
        played ? "text-foreground" : "text-muted-foreground/45",
      )}
      style={
        played ? { clipPath: `inset(0 ${((1 - (progress ?? 0)) * 100).toFixed(2)}% 0 0)` } : {}
      }
    >
      <path
        d={peaks ? path : "M0 50H1"}
        stroke="currentColor"
        strokeWidth={peaks ? 2 : 1}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        fill="none"
      />
    </svg>
  );
  return (
    <span className={cn("relative block", className)}>
      {drawing(false)}
      {progress !== null && progress > 0 && drawing(true)}
    </span>
  );
}
