import type { GameReviewNote } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { Pause, Play, Repeat, StepBack, StepForward, Volume2, VolumeX } from "lucide-react";
import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { formatTime } from "../assets/assetModel";
import { useWidth } from "../assets/layout";
import { Waveform } from "../assets/Waveform";
import { OptionMenu } from "./OptionMenu";
import { usePlaybackState, usePlaybackTime, type Playback } from "./playback";

const RATES = [0.25, 0.5, 1, 1.5, 2];

export function togglePlayback(playback: Playback) {
  if (playback.paused()) playback.play();
  else playback.pause();
}

export function Scrubber({
  playback,
  peaks,
  notes,
  onNote,
  className,
}: {
  playback: Playback;
  peaks?: ReadonlyArray<number> | null;
  /** Marked on the line where they belong. */
  notes?: ReadonlyArray<GameReviewNote>;
  onNote?: (note: GameReviewNote) => void;
  className?: string;
}) {
  const gt = useGT();
  const time = usePlaybackTime(playback);
  const { duration } = usePlaybackState(playback);
  const { width, ref } = useWidth();
  const [resumes, setResumes] = useState<boolean | null>(null);
  const progress = duration > 0 ? Math.min(1, time / duration) : 0;

  const seekTo = (event: PointerEvent<HTMLElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const at = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    playback.seek(at * duration);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    playback.seek(time + step * (event.shiftKey ? 5 : 1));
  };
  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      dir="ltr"
      aria-label={gt`Position`}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration * 100) / 100}
      aria-valuenow={Math.round(time * 100) / 100}
      aria-valuetext={formatTime(time)}
      className={cn(
        "group/scrub relative flex cursor-pointer touch-none items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        className,
      )}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setResumes(!playback.paused());
        playback.pause();
        seekTo(event);
      }}
      onPointerMove={(event) => {
        if (resumes !== null) seekTo(event);
      }}
      onPointerUp={() => {
        if (resumes) playback.play();
        setResumes(null);
      }}
      onPointerCancel={() => setResumes(null)}
    >
      {peaks ? (
        <Waveform peaks={peaks} width={width} progress={progress} className="h-full w-full" />
      ) : (
        <span className="relative h-1 w-full overflow-hidden rounded-full bg-foreground/15">
          <span
            className="absolute inset-y-0 start-0 bg-foreground"
            style={{ width: `${progress * 100}%` }}
          />
        </span>
      )}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute -translate-x-1/2 bg-foreground",
          peaks
            ? "inset-y-0 w-0.5 rounded-full"
            : "size-3 scale-75 rounded-full transition-transform group-hover/scrub:scale-100",
        )}
        style={{ left: `${progress * 100}%` }}
      />
      {duration > 0 &&
        notes?.map((note) =>
          note.atSeconds === undefined ? null : (
            <button
              key={note.id}
              type="button"
              aria-label={gt`Go to the note at ${{ time: formatTime(note.atSeconds) }}`}
              className={cn(
                "absolute top-0 size-2.5 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full border-2 border-background outline-none focus-visible:border-ring",
                note.resolvedAt ? "bg-muted-foreground" : "bg-warning",
              )}
              style={{ left: `${Math.min(1, note.atSeconds / duration) * 100}%` }}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onNote?.(note)}
            />
          ),
        )}
    </div>
  );
}

function Clock({ playback }: { playback: Playback }) {
  const time = usePlaybackTime(playback);
  const { duration } = usePlaybackState(playback);
  return (
    <span dir="ltr" className="px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
      <span className="text-foreground">{formatTime(time, true)}</span>
      {` / ${formatTime(duration, duration < 10)}`}
    </span>
  );
}

export interface Sound {
  readonly volume: number;
  readonly muted: boolean;
}

export function PlaybackBar({
  playback,
  rate,
  loop,
  sound,
  stepping = true,
  peaks,
  notes,
  onRate,
  onLoop,
  onSound,
  onNote,
  children,
}: {
  playback: Playback;
  rate: number;
  loop: boolean;
  sound?: Sound;
  stepping?: boolean;
  peaks?: ReadonlyArray<number> | null;
  notes?: ReadonlyArray<GameReviewNote>;
  onRate: (rate: number) => void;
  onLoop: (loop: boolean) => void;
  onSound?: (sound: Sound) => void;
  onNote?: (note: GameReviewNote) => void;
  children?: ReactNode;
}) {
  const gt = useGT();
  const { paused } = usePlaybackState(playback);
  return (
    <div className="@container/bar flex shrink-0 flex-col gap-1 px-3 pt-2 pb-1.5">
      <Scrubber
        playback={playback}
        peaks={peaks ?? null}
        {...(notes ? { notes } : {})}
        {...(onNote ? { onNote } : {})}
        className={peaks ? "h-9" : "h-4"}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-0.5">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={paused ? gt({ context: "verb, play a sound or video" })`Play` : gt`Pause`}
          onClick={() => togglePlayback(playback)}
        >
          {paused ? <Play className="fill-current" /> : <Pause className="fill-current" />}
        </Button>
        {stepping && (
          <>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Previous frame`}
              title={gt`Previous frame (,)`}
              onClick={() => playback.step(-1)}
            >
              <StepBack />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Next frame`}
              title={gt`Next frame (.)`}
              onClick={() => playback.step(1)}
            >
              <StepForward />
            </Button>
          </>
        )}
        <Clock playback={playback} />
        <span className="flex-1" />
        {children}
        <OptionMenu
          label={gt`Speed`}
          value={rate}
          options={RATES.map((value) => ({ value, label: `${value}×` }))}
          onChange={onRate}
        />
        <Button
          size="icon-sm"
          variant={loop ? "secondary" : "ghost-muted"}
          aria-label={gt`Repeat`}
          aria-pressed={loop}
          title={gt`Repeat`}
          onClick={() => onLoop(!loop)}
        >
          <Repeat />
        </Button>
        {sound && onSound && <VolumeControl sound={sound} onChange={onSound} />}
      </div>
    </div>
  );
}

function VolumeControl({ sound, onChange }: { sound: Sound; onChange: (sound: Sound) => void }) {
  const gt = useGT();
  const silent = sound.muted || sound.volume === 0;
  return (
    <span className="flex items-center">
      <Button
        size="icon-sm"
        variant="ghost-muted"
        aria-label={silent ? gt`Turn the sound on` : gt`Mute`}
        onClick={() => onChange({ volume: sound.volume || 0.8, muted: !silent })}
      >
        {silent ? <VolumeX /> : <Volume2 />}
      </Button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={silent ? 0 : sound.volume}
        aria-label={gt`Volume`}
        className="hidden h-1 w-16 cursor-pointer accent-foreground @xl/bar:block pointer-coarse:hidden"
        onChange={(event) => {
          const volume = Number(event.currentTarget.value);
          onChange({ volume, muted: volume === 0 });
        }}
      />
    </span>
  );
}
