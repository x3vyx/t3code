import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { readRightPanelSheetLayout } from "~/hooks/useRightPanelSheetLayout";
import { useRightPanelStore } from "~/rightPanelStore";

/** Brings the chat out from under a panel that covers it. */
export function uncoverChat(threadRef: ScopedThreadRef, view: Window) {
  const panels = useRightPanelStore.getState();
  panels.setMaximized(threadRef, false);
  if (readRightPanelSheetLayout(view)) panels.close(threadRef);
}
