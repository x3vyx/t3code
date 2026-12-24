import { useState } from "react";

import { readPreferences, savePreferences } from "../assets/viewState";
import type { Sound } from "./PlaybackBar";

/** How the user likes to watch and listen. All but the speed is kept for next time. */
export function useMediaSettings() {
  const [preferences, setPreferences] = useState(readPreferences);
  const [rate, setRate] = useState(1);
  const { loop, muted, volume } = preferences;
  const change = (next: Partial<typeof preferences>) => {
    savePreferences(next);
    setPreferences((previous) => ({ ...previous, ...next }));
  };
  return {
    loop,
    rate,
    sound: { muted, volume },
    setRate,
    setLoop: (next: boolean) => change({ loop: next }),
    setSound: (sound: Sound) => change(sound),
  };
}

export type MediaSettings = ReturnType<typeof useMediaSettings>;
