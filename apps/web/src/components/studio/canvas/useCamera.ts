import { useState } from "react";
import { create } from "zustand";

import { heldCamera, holdCamera, type Camera, type HeldCamera } from "./camera";
import type { Box, Size } from "./geometry";

type Held = HeldCamera | "everything" | null;

/** By chat and board. The panel unmounts with every other tab, and should come back as it was. */
const useHeldCameras = create<Readonly<Record<string, Held>>>(() => ({}));

/**
 * Where the canvas is looked at from. That is `following`, which goes along with the newest step,
 * until the reader moves it or asks for `everything`.
 */
export function useCamera({
  place,
  view,
  boxes,
  newest,
  target,
  following,
  everything,
}: {
  place: string;
  view: Size;
  boxes: ReadonlyMap<string, Box>;
  newest: string | null;
  /** Changes when `following` has somewhere else to go, other than by a new size of the panel. */
  target: string;
  following: Camera;
  everything: Camera;
}) {
  const stored = useHeldCameras((all) => all[place] ?? null);
  const [gliding, setGliding] = useState(false);
  const [reached, setReached] = useState(target);
  if (target !== reached) {
    setReached(target);
    setGliding(true);
  }
  const cameraOf = (held: Held): Camera => {
    if (held === "everything") return everything;
    const isHeld = held && (held.awaiting === null || held.awaiting === newest);
    return isHeld ? heldCamera(held, view, boxes) : following;
  };
  const change = (next: (from: Camera) => Held) =>
    useHeldCameras.setState((all) => ({ [place]: next(cameraOf(all[place] ?? null)) }));
  const camera = cameraOf(stored);
  return {
    camera,
    gliding,
    isFollowing: camera === following,
    /** Follows the reader's hand. */
    move: (step: (from: Camera) => Camera) => {
      setGliding(false);
      change((from) => holdCamera(step(from), view, boxes, newest));
    },
    goTo: (step: (from: Camera) => Camera) => {
      setGliding(true);
      change((from) => holdCamera(step(from), view, boxes, newest));
    },
    showEverything: () => {
      setGliding(true);
      change(() => "everything");
    },
    follow: () => {
      setGliding(true);
      change(() => null);
    },
    endGlide: () => setGliding(false),
  };
}
