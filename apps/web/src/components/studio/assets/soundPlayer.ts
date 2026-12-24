import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useSyncExternalStore } from "react";

import { readPreferences } from "./viewState";

/** One sound at a time for a whole panel, so listening through a folder never overlaps. */
export class SoundPlayer {
  #audio: HTMLAudioElement | null = null;
  #path: string | null = null;
  #onEnded: (() => void) | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly #emit = () => {
    for (const listener of this.#listeners) listener();
  };

  /** Null while another sound, or none, is loaded. */
  progressOf(path: string): number | null {
    const audio = this.#audio;
    if (!audio || this.#path !== path) return null;
    return audio.duration > 0 ? audio.currentTime / audio.duration : 0;
  }

  isPlaying(path: string) {
    return this.#path === path && this.#audio !== null && !this.#audio.paused;
  }

  play(
    asset: GameAssetEntry,
    url: string,
    {
      from,
      onEnded,
      onUnsupported,
    }: {
      /** From 0 to 1. */
      from?: number | undefined;
      onEnded?: (() => void) | undefined;
      /** The browser does not play this format. */
      onUnsupported?: () => void;
    },
  ) {
    this.#onEnded = onEnded;
    const audio = this.#audio ?? this.#create();
    if (this.#path !== asset.relativePath) {
      this.#path = asset.relativePath;
      audio.src = url;
    }
    const { volume, muted } = readPreferences();
    audio.volume = volume;
    audio.muted = muted;
    if (from !== undefined) this.#seek(audio, from);
    const { relativePath } = asset;
    void audio.play().catch((error: unknown) => {
      const unsupported = error instanceof DOMException && error.name === "NotSupportedError";
      // Otherwise the sound was replaced or stopped before it started, which needs no answer.
      if (!unsupported || this.#path !== relativePath) return;
      this.stop();
      onUnsupported?.();
    });
  }

  pause() {
    this.#audio?.pause();
  }

  stop() {
    this.#audio?.pause();
    this.#audio?.removeAttribute("src");
    this.#path = null;
    this.#onEnded = undefined;
    this.#emit();
  }

  #seek(audio: HTMLAudioElement, fraction: number) {
    if (audio.duration > 0) audio.currentTime = fraction * audio.duration;
    else {
      audio.addEventListener(
        "loadedmetadata",
        () => {
          if (audio.duration > 0) audio.currentTime = fraction * audio.duration;
        },
        { once: true },
      );
    }
  }

  #create() {
    const audio = new Audio();
    this.#audio = audio;
    const stopTicking = () => {
      clearInterval(this.#timer);
      this.#timer = undefined;
      this.#emit();
    };
    audio.addEventListener("playing", () => {
      // `timeupdate` comes four times a second, too coarse for a playhead on a short sound.
      this.#timer ??= setInterval(this.#emit, 50);
      this.#emit();
    });
    audio.addEventListener("pause", stopTicking);
    audio.addEventListener("error", stopTicking);
    audio.addEventListener("ended", () => {
      audio.currentTime = 0;
      stopTicking();
      this.#onEnded?.();
    });
    return audio;
  }
}

export function useSoundState(player: SoundPlayer, path: string) {
  const playing = useSyncExternalStore(player.subscribe, () => player.isPlaying(path));
  const progress = useSyncExternalStore(player.subscribe, () => player.progressOf(path));
  return { playing, progress };
}
