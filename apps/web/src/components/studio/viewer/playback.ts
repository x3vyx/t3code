import { useState, useSyncExternalStore } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

/** Anything that plays over time: a video, a sound, numbered frames or a sprite sheet. */
export interface Playback {
  readonly subscribe: (listener: () => void) => () => void;
  readonly time: () => number;
  readonly duration: () => number;
  readonly paused: () => boolean;
  readonly play: () => void;
  readonly pause: () => void;
  readonly seek: (seconds: number) => void;
  readonly setRate: (rate: number) => void;
  readonly setLoop: (loop: boolean) => void;
  /** Stops, and moves by whole frames. Sounds have none and move by hundredths. */
  readonly step: (frames: number) => void;
}

class Emitter {
  readonly #listeners = new Set<() => void>();
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
  readonly emit = () => {
    for (const listener of this.#listeners) listener();
  };
}

const COMMON_RATES = [24_000 / 1_001, 24, 25, 30_000 / 1_001, 30, 48, 50, 60_000 / 1_001, 60, 120];
const DEFAULT_FRAME = 1 / 30;

/** The nearest frame rate videos are made with, so stepping lands on whole frames. */
function commonFrame(seconds: number) {
  const rate = COMMON_RATES.reduce((best, next) =>
    Math.abs(next * seconds - 1) < Math.abs(best * seconds - 1) ? next : best,
  );
  return 1 / rate;
}

/** A media element as a playback. Call `dispose` when the element goes away. */
function mediaPlayback(media: HTMLMediaElement): Playback & { readonly dispose: () => void } {
  const { emit, subscribe } = new Emitter();
  const video = media instanceof HTMLVideoElement ? media : null;
  let frame = video ? DEFAULT_FRAME : null;
  let shortest = Number.POSITIVE_INFINITY;
  let lastFrameTime: number | null = null;
  let ticking = 0;
  let watching = 0;

  const tick = () => {
    emit();
    ticking = media.paused ? 0 : requestAnimationFrame(tick);
  };
  const start = () => {
    cancelAnimationFrame(ticking);
    tick();
  };
  // The file does not say its frame rate to a page, but the time between shown frames does.
  const watchFrames = () => {
    if (!video || !("requestVideoFrameCallback" in video)) return;
    watching = video.requestVideoFrameCallback((_now, { mediaTime }) => {
      const passed = lastFrameTime === null ? 0 : mediaTime - lastFrameTime;
      lastFrameTime = mediaTime;
      if (passed > 1 / 130 && passed < 0.2 && passed < shortest) {
        shortest = passed;
        frame = commonFrame(passed);
      }
      watchFrames();
    });
  };
  const abort = new AbortController();
  const { signal } = abort;
  media.addEventListener("play", start, { signal });
  for (const event of ["pause", "seeked", "seeking", "durationchange", "ended", "emptied"]) {
    media.addEventListener(event, emit, { signal });
  }
  watchFrames();

  const seek = (seconds: number) => {
    media.currentTime = Math.min(Math.max(0, seconds), media.duration || 0);
  };
  return {
    subscribe,
    time: () => media.currentTime,
    duration: () => (Number.isFinite(media.duration) ? media.duration : 0),
    paused: () => media.paused,
    // Rejects when the source changes first, which its own events already tell.
    play: () => void media.play().catch(emit),
    pause: () => media.pause(),
    seek,
    setRate: (rate) => {
      media.playbackRate = rate;
      media.defaultPlaybackRate = rate;
    },
    setLoop: (loop) => {
      media.loop = loop;
    },
    step: (frames) => {
      media.pause();
      const length = frame ?? 0.01;
      // The middle of a frame, so rounding in the file's own clock cannot land on its neighbor.
      const at = Math.floor(media.currentTime / length + 1e-3);
      seek((at + frames) * length + length / 2);
    },
    dispose: () => {
      abort.abort();
      cancelAnimationFrame(ticking);
      if (video && watching) video.cancelVideoFrameCallback(watching);
    },
  };
}

/** The seconds of each of a number of frames, at a frame rate. */
export const evenFrames = (count: number, fps: number) =>
  Array.from({ length: Math.max(1, count) }, () => 1 / fps);

/** When each frame ends. */
function endsOf(seconds: ReadonlyArray<number>) {
  let end = 0;
  return seconds.map((length) => (end += length));
}

/** Plays still pictures, each for its own time. `ready` holds it back while one loads. */
export class FramePlayback implements Playback {
  readonly #emitter = new Emitter();
  readonly subscribe = this.#emitter.subscribe;
  #ends: ReadonlyArray<number>;
  #time = 0;
  #rate = 1;
  #loop = true;
  #paused = true;
  #last = 0;
  #request = 0;
  #ready: (frame: number) => boolean = () => true;

  constructor(seconds: ReadonlyArray<number>) {
    this.#ends = endsOf(seconds);
  }

  setFrames(seconds: ReadonlyArray<number>) {
    const ends = endsOf(seconds);
    if (ends.length === this.#ends.length && ends.at(-1) === this.#ends.at(-1)) return;
    const at = this.index();
    this.#ends = ends;
    this.#show(Math.min(at, ends.length - 1));
  }

  setReady(ready: (frame: number) => boolean) {
    this.#ready = ready;
  }

  #indexAt(time: number) {
    const index = this.#ends.findIndex((end) => time + 1e-6 < end);
    return index === -1 ? this.#ends.length - 1 : index;
  }
  #show(index: number) {
    this.#time = this.#ends[index - 1] ?? 0;
    this.#emitter.emit();
  }

  readonly index = () => this.#indexAt(this.#time);
  readonly time = () => this.#time;
  readonly duration = () => this.#ends.at(-1) ?? 0;
  readonly paused = () => this.#paused;
  readonly step = (frames: number) => {
    this.pause();
    const count = this.#ends.length;
    this.#show((((this.index() + frames) % count) + count) % count);
  };

  readonly play = () => {
    if (!this.#paused) return;
    if (this.index() === this.#ends.length - 1) this.#time = 0;
    this.#paused = false;
    this.#last = performance.now();
    this.#request = requestAnimationFrame(this.#advance);
    this.#emitter.emit();
  };
  readonly pause = () => {
    cancelAnimationFrame(this.#request);
    this.#paused = true;
    this.#emitter.emit();
  };
  readonly seek = (seconds: number) => {
    this.#time = Math.min(Math.max(0, seconds), this.duration() - 1e-6);
    this.#emitter.emit();
  };
  readonly setRate = (rate: number) => {
    this.#rate = rate;
  };
  readonly setLoop = (loop: boolean) => {
    this.#loop = loop;
  };

  readonly #advance = (now: number) => {
    const passed = ((now - this.#last) / 1_000) * this.#rate;
    const next = this.#time + passed;
    const ended = next >= this.duration();
    const target = ended ? (this.#loop ? next % this.duration() : this.duration() - 1e-6) : next;
    // Waiting for a picture keeps the clock where it is, so no frame is skipped.
    this.#last = now;
    if (this.#ready(this.#indexAt(target))) {
      this.#time = target;
      this.#emitter.emit();
      if (ended && !this.#loop) return this.pause();
    }
    this.#request = requestAnimationFrame(this.#advance);
  };
}

export function usePlaybackTime(playback: Playback) {
  return useSyncExternalStore(playback.subscribe, playback.time);
}

export function usePlaybackState(playback: Playback) {
  const paused = useSyncExternalStore(playback.subscribe, playback.paused);
  const duration = useSyncExternalStore(playback.subscribe, playback.duration);
  return { paused, duration };
}

/** Attach `ref` to a video or sound. The rest is null until it mounts. */
export function useMediaPlayback<Media extends HTMLMediaElement>() {
  const [mounted, setMounted] = useState<{ media: Media; playback: Playback } | null>(null);
  const ref = useStableCallback((media: Media) => {
    const created = mediaPlayback(media);
    setMounted({ media, playback: created });
    return () => {
      created.dispose();
      setMounted(null);
    };
  });
  return { ref, media: mounted?.media ?? null, playback: mounted?.playback ?? null };
}

export function setMediaSound(media: HTMLMediaElement | null, volume: number, rate?: number) {
  if (!media) return;
  media.volume = volume;
  if (rate !== undefined) media.playbackRate = rate;
}

/** Further apart than this and a member jumps; closer, it only runs a little faster or slower. */
const JUMP_SECONDS = 0.3;
const APART_SECONDS = 0.02;

/** Several playbacks as one, over the length they share. The first keeps the time for the rest. */
export class PlaybackGroup implements Playback {
  readonly #members: ReadonlyArray<Playback>;
  readonly #lead: Playback;
  readonly #rates = new Map<Playback, number>();
  readonly subscribe: Playback["subscribe"];
  readonly time: Playback["time"];
  #playing = false;
  #rate = 1;
  #loop = true;

  constructor(lead: Playback, others: ReadonlyArray<Playback>) {
    this.#lead = lead;
    this.#members = [lead, ...others];
    this.subscribe = lead.subscribe;
    this.time = lead.time;
  }

  readonly duration = () => Math.min(...this.#members.map((member) => member.duration()));
  readonly paused = () => !this.#playing;

  readonly play = () => {
    const at = this.time() >= this.duration() - APART_SECONDS ? 0 : this.time();
    this.#playing = true;
    for (const member of this.#members) {
      if (Math.abs(member.time() - at) > APART_SECONDS) member.seek(at);
      member.play();
    }
  };
  readonly pause = () => {
    this.#playing = false;
    for (const member of this.#members) member.pause();
    this.seek(this.time());
  };
  readonly seek = (seconds: number) => {
    const at = Math.min(Math.max(0, seconds), this.duration());
    for (const member of this.#members) member.seek(at);
  };
  readonly step = (frames: number) => {
    this.pause();
    this.#lead.step(frames);
    this.seek(this.time());
  };
  readonly setRate = (rate: number) => {
    this.#rate = rate;
    for (const member of this.#members) this.#run(member, rate);
  };
  readonly setLoop = (loop: boolean) => {
    this.#loop = loop;
  };

  /** Keeps the members together until the returned function is called. */
  readonly connect = () => this.#lead.subscribe(this.#keepTogether);

  #run(member: Playback, rate: number) {
    if (this.#rates.get(member) === rate) return;
    this.#rates.set(member, rate);
    member.setRate(rate);
  }

  readonly #keepTogether = () => {
    if (!this.#playing) return;
    const at = this.time();
    const end = this.duration();
    if (end > 0 && at >= end - APART_SECONDS) {
      if (this.#loop) this.play();
      else this.pause();
      return;
    }
    // Paused from outside, as by a media key.
    if (this.#lead.paused()) return this.pause();
    for (const member of this.#members) {
      if (member === this.#lead) continue;
      const ahead = member.time() - at;
      if (Math.abs(ahead) > JUMP_SECONDS) member.seek(at);
      const pull = ahead > APART_SECONDS ? 0.94 : ahead < -APART_SECONDS ? 1.06 : 1;
      this.#run(member, this.#rate * pull);
    }
  };
}
