import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useEffect, useState } from "react";

import { useStudioLibrary } from "~/state/gameStudio";
import { SoundPlayer } from "./soundPlayer";
import type { StudioContextValue } from "./studioContext";

const NOTHING_OPENED: ReadonlySet<string> = new Set();
const NOTHING_SELECTED: ReadonlyMap<string, GameAssetEntry> = new Map();
const nothing = () => undefined;

/** What thumbnails need where files are only looked at. */
export function useViewOnlyStudio(environmentId: EnvironmentId, cwd: string): StudioContextValue {
  const { library } = useStudioLibrary(environmentId, cwd);
  const [sounds] = useState(() => new SoundPlayer());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Leaving the page ends what it plays.
  useEffect(() => () => sounds.stop(), [sounds]);
  return {
    environmentId,
    cwd,
    media: library.media,
    reviews: library.reviews,
    sounds,
    seenAt: Number.POSITIVE_INFINITY,
    opened: NOTHING_OPENED,
    pixelated: false,
    selected: NOTHING_SELECTED,
    onSelect: nothing,
    onContextMenu: nothing,
  };
}
