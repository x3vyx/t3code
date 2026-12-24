import { useState, useSyncExternalStore } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useOwnerWindow } from "~/lib/ownerWindow";

/** Lets one element fill the screen. Attach `ref` to it, and make it focusable. */
export function useFullScreen() {
  const { document } = useOwnerWindow();
  const [element, setElement] = useState<HTMLElement | null>(null);
  const subscribe = useStableCallback((listener: () => void) => {
    document.addEventListener("fullscreenchange", listener);
    return () => document.removeEventListener("fullscreenchange", listener);
  });
  const active = useSyncExternalStore(
    subscribe,
    () => element !== null && document.fullscreenElement === element,
  );
  const toggle = async () => {
    try {
      if (active) await document.exitFullscreen();
      else await element?.requestFullscreen?.();
      // What had the focus is hidden behind the element, and the keys would go nowhere.
      element?.focus({ preventScroll: true });
    } catch {
      // Refused where the browser allows none, as on a phone; the picture just stays as it is.
    }
  };
  return { ref: setElement, element, active, toggle };
}
