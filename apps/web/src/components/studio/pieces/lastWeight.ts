import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { StudioFolderHolds } from "@t3tools/contracts/gameStudio";
import type { GameStudioStorage } from "@t3tools/contracts/studioPieces";
import { useEffect, useState } from "react";

import { useStudio } from "../assets/studioContext";
import { weightsOf } from "./piecesModel";

interface Weight {
  readonly sizeBytes: number;
  readonly weights: Readonly<Record<StudioFolderHolds, number>>;
}

const keyOf = (environmentId: EnvironmentId, cwd: string) =>
  `t3code:studio-weight:${environmentId}\0${cwd}`;

function readLast(key: string): Weight | null {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null") as Weight | null;
  } catch {
    return null;
  }
}

/** What a project weighs. While it is counted, that is what it weighed the last time. */
export function useWeight(storage: GameStudioStorage | null): Weight | null {
  const { environmentId, cwd } = useStudio();
  const key = keyOf(environmentId, cwd);
  const [last] = useState(() => readLast(key));
  const isCounted = storage !== null && !storage.measuring;
  const now = storage && { sizeBytes: storage.sizeBytes, weights: weightsOf(storage) };
  const counted = isCounted ? JSON.stringify(now) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the numbers in the browser for the next visit.
  useEffect(() => {
    if (counted === null) return;
    try {
      window.localStorage.setItem(key, counted);
    } catch {
      // Without storage the next visit counts up from nothing.
    }
  }, [counted, key]);
  return isCounted ? now : (last ?? now);
}
