import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { Suspense, useState } from "react";

import { RenderErrorBoundary } from "~/components/RenderErrorBoundary";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "~/components/ui/empty";
import { useRightPanelStore } from "~/rightPanelStore";
import { lazyPanel } from "~/lib/lazyPanel";
import { useOwnerWindow } from "~/lib/ownerWindow";
import type { StudioChat } from "./assets/useAssetActions";
import type { StudioSurfaceKind } from "./studioSurfaces";
import { uncoverChat } from "./uncoverChat";
import { useStudioProject } from "./useStudioProject";

const AssetsPanel = lazyPanel(async () => ({
  default: (await import("./AssetsPanel")).AssetsPanel,
}));
const PlayPanel = lazyPanel(async () => ({ default: (await import("./PlayPanel")).PlayPanel }));
const CanvasPanel = lazyPanel(async () => ({
  default: (await import("./canvas/CanvasPanel")).CanvasPanel,
}));
const PlanPanel = lazyPanel(async () => ({ default: (await import("./PlanPanel")).PlanPanel }));
const ToolsPanel = lazyPanel(async () => ({ default: (await import("./ToolsPanel")).ToolsPanel }));

/** What the Studio's tabs of the right panel show. */
export function StudioSurface({
  kind,
  cwd,
  threadRef,
  chat,
  workspaceRevision,
  ...workspace
}: {
  kind: StudioSurfaceKind;
  environmentId: EnvironmentId;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  chat: StudioChat;
  /** Changes when the agent changed the workspace. */
  workspaceRevision: string | null;
}) {
  /** Waits here for the canvas, which takes it once its board is loaded. */
  const [dropped, setDropped] = useState<GameAssetEntry | null>(null);
  const [attempt, setAttempt] = useState(0);
  const view = useOwnerWindow();
  const { project, folder } = useStudioProject(threadRef);
  if (!cwd) return null;
  if (project && !folder && kind !== "studio-tools") return <NothingYet />;
  const { onInsertText, onAttachFile } = chat;
  const visibleChat: StudioChat = {
    onInsertText:
      onInsertText &&
      ((text) => {
        uncoverChat(threadRef, view);
        onInsertText(text);
      }),
    onAttachFile:
      onAttachFile &&
      ((readFile) => {
        uncoverChat(threadRef, view);
        return onAttachFile(readFile);
      }),
  };
  const panel = { ...workspace, cwd, threadRef, chat: visibleChat };
  return (
    <RenderErrorBoundary
      resetKeys={[kind, attempt]}
      fallback={<BrokenPanel onRetry={() => setAttempt(attempt + 1)} />}
    >
      <Suspense fallback={null}>
        {kind === "assets" ? (
          <AssetsPanel
            {...panel}
            onAddToCanvas={(asset) => {
              setDropped(asset);
              useRightPanelStore.getState().open(threadRef, "canvas");
            }}
          />
        ) : kind === "game-server" ? (
          <PlayPanel {...panel} workspaceRevision={workspaceRevision} />
        ) : kind === "studio-plan" ? (
          <PlanPanel {...panel} />
        ) : kind === "studio-tools" ? (
          <ToolsPanel {...panel} />
        ) : (
          <CanvasPanel
            {...panel}
            pendingAssetDrop={dropped}
            onConsumePendingAssetDrop={() => setDropped(null)}
          />
        )}
      </Suspense>
    </RenderErrorBoundary>
  );
}

/** For a chat without a project until its first message, which gives it a folder. */
function NothingYet() {
  return (
    <Empty>
      <EmptyHeader>
        {/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */}
        <EmptyTitle>Nothing here yet</EmptyTitle>
        <EmptyDescription>
          Ask for something in the chat. What it makes shows up here.
        </EmptyDescription>
        {/* oxlint-enable t3code/no-untranslated-copy */}
      </EmptyHeader>
    </Empty>
  );
}

/** A panel that fails leaves the chat beside it alone. */
function BrokenPanel({ onRetry }: { onRetry: () => void }) {
  const gt = useGT();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{gt`This panel stopped working`}</EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" variant="outline" onClick={onRetry}>
          {gt`Try again`}
        </Button>
      </EmptyContent>
    </Empty>
  );
}
