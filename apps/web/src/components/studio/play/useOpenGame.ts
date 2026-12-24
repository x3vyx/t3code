import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GamePlaySession } from "@t3tools/contracts/gameStudio";
import { useGT, useMessages } from "gt-react";

import { canOpenLinksInApp } from "~/browser/browserLinkTarget";
import { resolveDiscoveredServerUrl } from "~/browser/browserTargetResolver";
import { previewRuntimeFor, rendersServerTabNatively } from "~/browser/previewRuntime";
import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { useOpenInSystemBrowser } from "~/browser/useOpenInSystemBrowser";
import { closePreviewSession } from "~/components/preview/closePreviewSession";
import { openPreviewSession } from "~/components/preview/openPreviewSession";
import { previewBridge } from "~/components/preview/previewBridge";
import { toastManager } from "~/components/ui/toast";
import { previewNavStatus, readThreadPreviewState } from "~/previewStateStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { previewEnvironment } from "~/state/preview";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { useAtomCommand } from "~/state/use-atom-command";
import { focusGame } from "./focusGame";

const portOf = (url: string) => URL.parse(url)?.port;

/** The run each tab loaded its page from. After a restart the page is out of date. */
const loadedFrom = new Map<string, GamePlaySession["startedAt"]>();

export function useOpenGame(threadRef: ScopedThreadRef) {
  const gt = useGT();
  const m = useMessages();
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const closePreview = useAtomCommand(previewEnvironment.close, { reportFailure: false });
  const openInSystemBrowser = useOpenInSystemBrowser(threadRef.environmentId);
  const report = (error: unknown) => {
    toastManager.add({
      type: "error",
      title: gt`Could not open the page`,
      description: thrownErrorMessage(error, m),
    });
  };

  const openOutside = (url: string) => openInSystemBrowser(url).catch(report);

  /** Beside the chat when this app can show pages, and otherwise in the user's browser. */
  const openBeside = async (url: string, { startedAt }: GamePlaySession) => {
    if (!canOpenLinksInApp(threadRef)) return openOutside(url);
    const { environmentId } = threadRef;
    const address =
      previewRuntimeFor(environmentId) === "server"
        ? url
        : resolveDiscoveredServerUrl(environmentId, url);
    const { desktopByTabId, serverEpoch, sessions } = readThreadPreviewState(threadRef);
    // A game keeps its port, so the tab that shows it is found again instead of opening one more.
    const tab = Object.values(sessions).find(
      ({ navStatus }) => navStatus._tag !== "Idle" && portOf(navStatus.url) === portOf(address),
    );
    if (tab) {
      const { tabId } = tab;
      const { _tag: status } = previewNavStatus(tab, desktopByTabId[tabId] ?? null);
      const reload = status === "LoadFailed" || loadedFrom.get(tabId) !== startedAt;
      const drawnHere =
        tab.runtime !== "server" ||
        rendersServerTabNatively(environmentId, appAtomRegistry.get(primaryEnvironmentIdAtom), tab);
      if (!reload || drawnHere) {
        loadedFrom.set(tabId, startedAt);
        useRightPanelStore.getState().openBrowser(threadRef, tabId);
        focusGame(threadRef, tabId, !reload);
        if (reload) {
          const runtimeTabId = previewRuntimeTabId(threadRef, serverEpoch, tabId);
          await previewBridge?.navigate(runtimeTabId, address).catch(report);
        }
        return;
      }
      // A page streamed from the server cannot be told to load again from here.
      await closePreviewSession({ closePreview, snapshot: tab, tabId, threadRef });
    }
    const result = await openPreviewSession({ openPreview, threadRef, url: address });
    if (result._tag === "Success") {
      const { tabId } = result.value;
      loadedFrom.set(tabId, startedAt);
      useRightPanelStore.getState().openBrowser(threadRef, tabId);
      focusGame(threadRef, tabId);
    } else if (!isAtomCommandInterrupted(result)) {
      report(squashAtomCommandFailure(result));
    }
  };

  return { openBeside, openOutside };
}
