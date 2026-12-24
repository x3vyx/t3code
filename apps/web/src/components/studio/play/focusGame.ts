import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { previewBridge } from "~/components/preview/previewBridge";
import { readThreadPreviewState } from "~/previewStateStore";

const GIVE_UP_AFTER_MS = 15_000;

/**
 * Gives the keyboard to a game in a desktop browser tab once it has loaded. The panel gives it
 * to the address bar when the tab opens, and the user keeps it once they press anything.
 */
export function focusGame(threadRef: ScopedThreadRef, tabId: string, alreadyLoaded = false) {
  if (!previewBridge) return;
  const waiting = new AbortController();
  const { signal } = waiting;
  const giveUp = () => waiting.abort();
  const runtimeTabId = () =>
    previewRuntimeTabId(threadRef, readThreadPreviewState(threadRef).serverEpoch, tabId);
  let loaded = alreadyLoaded;
  const move = () => {
    if (!loaded || !document.activeElement?.matches("[data-preview-url-input]")) return;
    giveUp();
    document
      .querySelector<HTMLElement>(`webview[data-preview-tab="${CSS.escape(runtimeTabId())}"]`)
      ?.focus();
  };
  const stopFollowing = previewBridge.onStateChange((changedTabId, { navStatus }) => {
    if (changedTabId !== runtimeTabId()) return;
    loaded = navStatus.kind === "Success";
    move();
  });
  signal.addEventListener("abort", stopFollowing);
  // The panel checks its own focus() right after the call, so this moves on after that.
  document.addEventListener("focusin", () => queueMicrotask(move), { signal });
  document.addEventListener("pointerdown", giveUp, { signal, capture: true });
  document.addEventListener("keydown", giveUp, { signal, capture: true });
  setTimeout(giveUp, GIVE_UP_AFTER_MS);
}
