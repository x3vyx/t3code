import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { readRightPanelSheetLayout } from "~/hooks/useRightPanelSheetLayout";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { resolveThreadOpenRoute } from "~/lib/sideChatPane";
import { useRightPanelStore } from "~/rightPanelStore";
import { readThreadShell } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import type { StudioSurfaceKind } from "./studioSurfaces";
import { uncoverChat } from "./uncoverChat";

/** Goes to another chat of the project, with the tab that led there open beside it. */
export function useOpenChat(threadRef: ScopedThreadRef, tab: StudioSurfaceKind) {
  const view = useOwnerWindow();
  const navigate = useNavigate();
  const showBesideChat = (ref: ScopedThreadRef) => {
    if (!readRightPanelSheetLayout(view)) useRightPanelStore.getState().open(ref, tab);
  };
  const openChat = (threadId: ThreadId) => {
    if (threadId === threadRef.threadId) {
      uncoverChat(threadRef, view);
      return;
    }
    const ref = scopeThreadRef(threadRef.environmentId, threadId);
    const route = resolveThreadOpenRoute(ref, readThreadShell(ref), view !== window);
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(route) });
    showBesideChat(route);
  };
  return { openChat, showBesideChat };
}
