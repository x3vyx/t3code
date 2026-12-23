/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { useNavigate } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { studioPlanProgress } from "@t3tools/contracts/studioPlanProgress";
import { useEffect, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Popover, PopoverPopup } from "~/components/ui/popover";
import { Skeleton } from "~/components/ui/skeleton";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { readRightPanelSheetLayout } from "~/hooks/useRightPanelSheetLayout";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { resolveThreadOpenRoute } from "~/lib/sideChatPane";
import { useRightPanelStore } from "~/rightPanelStore";
import { useQuietThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { SoundPlayer } from "./assets/soundPlayer";
import { StudioContext, type StudioContextValue } from "./assets/studioContext";
import type { StudioChat } from "./assets/useAssetActions";
import { openChatFile } from "./openInStudio";
import { EmptyPlan } from "./plan/EmptyPlan";
import { PlanBoard } from "./plan/PlanBoard";
import { PlanContext, type PlanContextValue, type PlanSelection } from "./plan/planContext";
import { PlanContent } from "./plan/PlanContent";
import { PlanHeader } from "./plan/PlanHeader";
import { chatState, missingIn, playTargetId, type PlanView } from "./plan/planModel";
import { Roadmap } from "./plan/Roadmap";
import { StepCard } from "./plan/StepCard";
import { usePlan } from "./plan/usePlan";
import { usePlanFiles } from "./plan/usePlanFiles";
import { usePlanGame } from "./plan/usePlanGame";
import { Notice } from "./StudioControls";
import { uncoverChat } from "./uncoverChat";
import { useStudioProject } from "./useStudioProject";

const NOTHING_OPENED: ReadonlySet<string> = new Set();
const NOTHING_SELECTED: ReadonlyMap<string, GameAssetEntry> = new Map();

/** By project. The panel unmounts with every other tab, and should come back as it was. */
const rememberedViews = new Map<string, PlanView>();

export interface PlanPanelProps {
  environmentId: EnvironmentId;
  cwd: string;
  threadRef: ScopedThreadRef;
  chat: StudioChat;
}

export function PlanPanel(props: PlanPanelProps) {
  const { environmentId, threadRef } = props;
  const { project, folder } = useStudioProject(threadRef);
  // Chats in a checkout of their own work on the same plan.
  const root = folder ?? props.cwd;
  const place = `${environmentId}\0${root}`;
  return <ProjectPlan key={place} {...props} place={place} root={root} project={project} />;
}

function ProjectPlan({
  environmentId,
  cwd,
  threadRef,
  chat,
  place,
  root,
  project,
}: PlanPanelProps & { place: string; root: string; project: EnvironmentProject | null }) {
  const { plan, guess, keeping, isLoading, error, change, edit, changeWithUndo } = usePlan(
    environmentId,
    root,
  );
  const inProject = useQuietThreadShells().filter(
    (shell) =>
      shell.environmentId === environmentId &&
      shell.projectId === project?.id &&
      (!project.isScratch || shell.worktreePath === root),
  );
  const chats = new Map<string, (typeof inProject)[number]>(
    inProject.map((shell) => [shell.id, shell]),
  );
  // What a chat has its helpers do is part of what it does.
  const running = inProject
    .filter(
      (shell) =>
        shell.lineage.relationshipToParent !== "subagent" && chatState(shell) !== "stopped",
    )
    .toSorted((a, b) => Number(chatState(b) === "asking") - Number(chatState(a) === "asking"));
  const { files, library } = usePlanFiles(environmentId, root, plan, running.length > 0);
  const [sounds] = useState(() => new SoundPlayer());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Leaving the panel ends what it plays.
  useEffect(() => () => sounds.stop(), [sounds]);

  const [chosenView, setChosenView] = useState<PlanView>(
    () => rememberedViews.get(place) ?? "roadmap",
  );
  const showView = (next: PlanView) => {
    rememberedViews.set(place, next);
    setChosenView(next);
  };
  const [selection, setSelection] = useState<PlanSelection | null>(null);
  /** Apart from what is chosen, which stays on screen until the card has closed. */
  const [isCardOpen, setIsCardOpen] = useState(false);

  const view = useOwnerWindow();
  const navigate = useNavigate();
  const newThread = useNewThreadHandler();
  const { onInsertText: onAsk } = chat;
  const showBesideChat = (ref: ScopedThreadRef) => {
    if (!readRightPanelSheetLayout(view)) useRightPanelStore.getState().open(ref, "studio-plan");
  };
  const openChat = (threadId: ThreadId, text?: string) => {
    if (threadId === threadRef.threadId) {
      uncoverChat(threadRef, view);
      if (text) onAsk?.(text);
      return;
    }
    const ref = scopeThreadRef(environmentId, threadId);
    if (text) {
      const { getComposerDraft, setPrompt } = useComposerDraftStore.getState();
      const written = getComposerDraft(ref)?.prompt.trimEnd();
      setPrompt(ref, written ? `${written}\n\n${text}` : text);
    }
    const route = resolveThreadOpenRoute(ref, chats.get(threadId) ?? null, view !== window);
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(route) });
    showBesideChat(route);
  };
  const askNewChat = async (projectRef: ReturnType<typeof scopeProjectRef>, text: string) => {
    const started = await newThread(projectRef, { prompt: text });
    if (started) showBesideChat(scopeThreadRef(environmentId, started.threadId));
  };

  const game = usePlanGame(environmentId, root, threadRef, plan);
  const openFile = (path: string) => {
    const target = game.canRun ? playTargetId(path) : undefined;
    if (target) void game.play(target);
    else openChatFile(threadRef, root === cwd ? path : `${root}/${path}`);
  };

  const studio: StudioContextValue = {
    environmentId,
    cwd: root,
    media: library.media,
    reviews: library.reviews,
    sounds,
    seenAt: Number.POSITIVE_INFINITY,
    opened: NOTHING_OPENED,
    pixelated: false,
    selected: NOTHING_SELECTED,
    onSelect: () => undefined,
    onContextMenu: () => undefined,
  };

  if (!plan) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-auto bg-background text-sm">
        <Notice message={error} />
        {isLoading ? (
          <PlanSkeleton />
        ) : (
          !error && <EmptyPlan guess={guess} keeping={keeping} onChange={change} />
        )}
      </div>
    );
  }

  const progress = studioPlanProgress(plan);
  const rows = plan.steps.filter(({ tableId }) => tableId !== undefined);
  const missing = missingIn(rows.filter(progress.isBehind)).forAgents;
  const hasParts = plan.tables.some(({ parts }) => parts.length > 0);
  const shownView = chosenView === "content" && !hasParts ? "roadmap" : chosenView;
  const context: PlanContextValue = {
    environmentId,
    cwd: root,
    threadRef,
    plan,
    progress,
    files,
    chats,
    onSelect: (next) => {
      // A part chosen in the card shows in its place.
      const isInCard = next.anchor.closest('[data-slot="popover-popup"]') !== null;
      setSelection(isInCard && selection ? { ...next, anchor: selection.anchor } : next);
      setIsCardOpen(true);
    },
    onAsk,
    onAskNewChat:
      project && !project.isScratch && onAsk
        ? (text) => void askNewChat(scopeProjectRef(environmentId, project.id), text)
        : undefined,
    onEdit: edit,
    onLeaveOut:
      changeWithUndo &&
      ((step) =>
        void changeWithUndo(
          plan,
          { op: "edit", edit: { steps: [{ id: step.id, status: "notNeeded" }] } },
          { title: `${step.title} is out of scope`, undo: "Undo" },
        )),
    onOpenChat: openChat,
    onOpenFile: openFile,
  };
  const chosen = [...plan.steps, ...(plan.notNeeded ?? [])].find(
    ({ id }) => id === selection?.stepId,
  );
  return (
    <StudioContext value={studio}>
      <PlanContext value={context}>
        <div className="@container flex h-full min-h-0 flex-col bg-background text-sm">
          <PlanHeader
            name={plan.name ?? project?.title ?? "Plan"}
            keeping={keeping}
            onPlay={game.targetId ? () => void game.play(game.targetId!) : undefined}
            onChange={change}
            onRemove={
              changeWithUndo &&
              (() =>
                void changeWithUndo(
                  plan,
                  { op: "delete" },
                  { title: "The plan is gone", undo: "Undo" },
                ))
            }
          >
            <ToggleGroup
              aria-label="Show"
              value={[shownView]}
              onValueChange={([next]) => next && showView(next as PlanView)}
            >
              <Toggle value="roadmap">Roadmap</Toggle>
              {hasParts && (
                <Toggle value="content">
                  Content
                  {missing > 0 && (
                    <Badge variant="error" size="sm" aria-label={`${missing} missing`}>
                      {missing}
                    </Badge>
                  )}
                </Toggle>
              )}
              <Toggle value="board">Board</Toggle>
            </ToggleGroup>
          </PlanHeader>
          <Notice message={error} />
          <div
            key={shownView}
            className="flex min-h-0 flex-1 scrollbar-gutter-both flex-col overflow-auto px-4 pt-5 pb-8"
          >
            {shownView === "roadmap" ? (
              <Roadmap running={running} onGrow={change && (() => void change({ op: "grow" }))} />
            ) : shownView === "content" ? (
              <PlanContent />
            ) : (
              <PlanBoard />
            )}
          </div>
        </div>
        <Popover open={isCardOpen && chosen !== undefined} onOpenChange={setIsCardOpen}>
          <PopoverPopup
            anchor={selection?.anchor}
            align="start"
            collisionAvoidance={{ side: "shift", align: "shift" }}
            padding="none"
            width="lg"
          >
            {chosen && (
              <StepCard
                step={chosen}
                part={chosen.parts?.find(({ name }) => name === selection?.part)}
                onDone={() => setIsCardOpen(false)}
              />
            )}
          </PopoverPopup>
        </Popover>
      </PlanContext>
    </StudioContext>
  );
}

function PlanSkeleton() {
  return (
    <div className="flex flex-col gap-4 p-4" aria-busy>
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-24" shape="card" />
      <Skeleton className="h-8" />
      <Skeleton className="h-8" />
      <Skeleton className="h-8" />
      <Skeleton className="h-8" />
    </div>
  );
}
