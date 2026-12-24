import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { isStudioMedia } from "./assets/chatMedia";

interface StudioRequest {
  readonly threadKey: string;
  /** As the chat gives it: relative to the project, or absolute. */
  readonly path: string;
}

/** A file to show, until the Assets panel of its thread has opened it. */
export const useStudioRequest = create<{ readonly request: StudioRequest | null }>(() => ({
  request: null,
}));

/** Models have no viewer among the file previews. */
export const isStudioModel = (path: string) => /\.(?:glb|gltf|obj|fbx|stl|vrm)$/iu.test(path);

export function openInStudio(threadRef: ScopedThreadRef, path: string) {
  const threadKey = scopedThreadKey(rightPanelHostRef(threadRef));
  useStudioRequest.setState({ request: { threadKey, path } });
  useRightPanelStore.getState().open(threadRef, "assets");
}

/** Media opens in Assets, beside its versions and notes. False for a file that belongs in the file panel. */
export function openMediaInStudio(threadRef: ScopedThreadRef, path: string) {
  if (!isStudioMedia(path)) return false;
  openInStudio(threadRef, path);
  return true;
}

export function openChatFile(
  threadRef: ScopedThreadRef,
  path: string,
  openOther = () => useRightPanelStore.getState().openFile(threadRef, path),
) {
  if (!openMediaInStudio(threadRef, path)) openOther();
}
