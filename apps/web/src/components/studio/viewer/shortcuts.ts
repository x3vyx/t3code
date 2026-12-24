import type { KeyboardEvent } from "react";

import type { Playback } from "./playback";
import { togglePlayback } from "./PlaybackBar";
import type { MediaSettings } from "./useMediaSettings";

type Shortcuts = Readonly<Record<string, () => void>>;

export const playbackShortcuts = (playback: Playback | null, settings: MediaSettings): Shortcuts =>
  playback
    ? {
        " ": () => togglePlayback(playback),
        ",": () => playback.step(-1),
        ".": () => playback.step(1),
        j: () => playback.seek(playback.time() - 5),
        l: () => playback.seek(playback.time() + 5),
        m: () => settings.setSound({ ...settings.sound, muted: !settings.sound.muted }),
      }
    : {};

/** Runs a single-key shortcut, unless the key belongs to a field, a menu or a focused button. */
export function runShortcut(event: KeyboardEvent<HTMLElement>, shortcuts: Shortcuts) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as Element;
  if (target.closest("input,textarea,[role=menu]")) return;
  if (event.key === " " && target.closest("button")) return;
  const run = shortcuts[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (!run) return;
  event.preventDefault();
  event.stopPropagation();
  run();
}
