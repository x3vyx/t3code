import type { GameReviewNote } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { usePlaybackTime, type Playback } from "./playback";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** How long before and after its moment a note's spot shows in a video. */
const NEAR_SECONDS = 0.5;

function Pin({
  point,
  className,
  children,
}: {
  point: Point;
  className: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "pointer-events-none absolute grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white text-3xs font-semibold shadow",
        className,
      )}
      style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
    >
      {children}
    </span>
  );
}

/** Notes left on a spot of the picture, numbered like the list beside it. */
export function NotePins({
  notes,
  draft,
  at,
}: {
  notes: ReadonlyArray<GameReviewNote>;
  /** The spot of the note being written. */
  draft: Point | null;
  /** The moment on screen, for a video. */
  at?: number;
}) {
  const gt = useGT();
  return (
    <>
      {notes.map((note, index) => {
        const near =
          at === undefined ||
          note.atSeconds === undefined ||
          Math.abs(note.atSeconds - at) <= NEAR_SECONDS;
        if (!note.point || !near) return null;
        return (
          <Pin
            key={note.id}
            point={note.point}
            className={note.resolvedAt ? "bg-muted text-muted-foreground" : "bg-warning text-black"}
          >
            <span className="sr-only">{gt({
              context: "a note about a picture or video",
            })`Note`}</span>
            {index + 1}
          </Pin>
        );
      })}
      {draft && (
        <Pin point={draft} className="bg-primary text-primary-foreground">
          +
        </Pin>
      )}
    </>
  );
}

export function PlayingNotePins({
  playback,
  ...pins
}: {
  playback: Playback;
  notes: ReadonlyArray<GameReviewNote>;
  draft: Point | null;
}) {
  return <NotePins {...pins} at={usePlaybackTime(playback)} />;
}
