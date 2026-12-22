import { lumaOf } from "./sceneCrop.ts";
import { measure, scoreOf } from "./sceneLook.ts";

/** Small RGBA copies of a stretch of a video, `step` seconds apart. */
export interface Stretch {
  readonly from: number;
  readonly step: number;
  readonly width: number;
  readonly height: number;
  readonly frames: ReadonlyArray<Uint8Array>;
}

export interface Shot {
  readonly from: number;
  readonly to: number;
  /** How good it is to play, apart from what it shows. */
  readonly calm: number;
  readonly score: number;
}

const SHORTEST = 1;
const LONGEST = 3.5;

/** The runs of frames without a cut or a flash that are long enough to play. */
export function calmShots(
  { from, step, width, height, frames }: Stretch,
  size: { width: number; height: number },
): Shot[] {
  let before: Float64Array | undefined;
  const changes = frames.map((frame) => {
    const luma = lumaOf(frame);
    let total = 0;
    for (let at = 0; before && at < luma.length; at++) total += Math.abs(luma[at]! - before[at]!);
    before = luma;
    return total / luma.length;
  });
  const shots: Shot[] = [];
  const consider = (first: number, end: number) => {
    // The frames next to a cut can hold part of the other side of it.
    const most = Math.floor(LONGEST / step);
    const middle = (first + end) / 2;
    const start = Math.max(first, Math.ceil(middle - most / 2));
    const stop = Math.min(end, start + most);
    const seconds = (stop - start) * step;
    if (seconds < SHORTEST) return;
    const inside = changes.slice(start + 1, stop + 1);
    const motion = inside.reduce((sum, change) => sum + change, 0) / inside.length;
    // A still stretch has nothing to play, and a wild one draws the eye away from the chat.
    const pace = motion < 0.25 ? 0.55 : Math.min(1, Math.max(0.2, 1.25 - motion / 12));
    const calm = pace * Math.min(1, 0.6 + seconds / 8);
    const samples = [start, Math.round((start + stop) / 2), stop];
    const look =
      samples.reduce(
        (sum, index) => sum + scoreOf(measure(frames[index]!, width, height).facts, size),
        0,
      ) / samples.length;
    shots.push({ from: from + start * step, to: from + stop * step, calm, score: look * calm });
  };
  let first = 0;
  for (let index = 1; index <= frames.length; index++) {
    const around = [changes[index - 1] ?? 0, changes[index + 1] ?? 0];
    const isCut =
      index === frames.length ||
      changes[index]! > 24 ||
      (changes[index]! > 9 && changes[index]! > 2.6 * Math.max(1, Math.min(...around)));
    if (!isCut) continue;
    consider(first, index - 1);
    first = index;
  }
  return shots;
}
