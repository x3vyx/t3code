/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { StudioPlanStatus, StudioPlanStep } from "@t3tools/contracts/studioPlan";
import { useState } from "react";
import { createPortal } from "react-dom";

import { Badge } from "~/components/ui/badge";
import { InlineButton } from "~/components/ui/button";
import { usePortalContainer } from "~/components/ui/portal-container";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";
import { ChatStamp } from "./ChatStamp";
import { PartBar } from "./PartBar";
import { StepPicture } from "./PlanFile";
import { disciplineLook } from "./disciplines";
import { usePlanContext } from "./planContext";
import { boardColumns, isDone, neededParts, STATE_LABELS, stateOf } from "./planModel";
import { makeRequest } from "./planRequests";
import { STATE_TEXTS, StateMark } from "./StateMark";

const CARDS_SHOWN = 12;

/** Every step by how far it is. A card goes to another column by hand too. */
export function PlanBoard() {
  const { plan, progress, onAsk, onEdit } = usePlanContext();
  const portal = usePortalContainer();
  const { now } = progress;
  const [isWhole, setIsWhole] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  /** Where a card was put, until the plan says so too. */
  const [moved, setMoved] = useState<{
    readonly id: string;
    readonly status: StudioPlanStatus;
    readonly revision: number;
  } | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A finger that moves right away scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  const isOnePhase = now !== null && !isWhole;
  const steps = (isOnePhase ? now.steps : plan.steps).map((step) =>
    moved?.id === step.id && moved.revision === plan.revision
      ? { ...step, status: moved.status }
      : step,
  );
  const dragged = steps.find(({ id }) => id === draggedId);

  const drop = async (step: StudioPlanStep, status: StudioPlanStatus) => {
    if (step.status === status) return;
    // Someone has to make it, so it moves by itself once a chat has begun.
    if (status === "making" && !step.byUser) {
      onAsk?.(makeRequest(plan, step));
      return;
    }
    if (!onEdit) return;
    setMoved({ id: step.id, status, revision: plan.revision });
    if (!(await onEdit({ steps: [{ id: step.id, status }] }))) setMoved(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {now && (
        <ToggleGroup
          variant="default"
          size="compact"
          aria-label="Show"
          value={[isWhole ? "all" : "now"]}
          onValueChange={([next]) => next && setIsWhole(next === "all")}
        >
          <Toggle value="now" variant="pill" size="compact">
            {now.phase.name}
          </Toggle>
          <Toggle value="all" variant="pill" size="compact">
            Everything
          </Toggle>
        </ToggleGroup>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={({ active }) => setDraggedId(String(active.id))}
        onDragCancel={() => setDraggedId(null)}
        onDragEnd={({ over }) => {
          setDraggedId(null);
          if (dragged && over) void drop(dragged, over.id as StudioPlanStatus);
        }}
      >
        <div className="-mx-4 flex min-h-72 flex-1 snap-x scroll-px-4 gap-2 overflow-x-auto overflow-y-hidden px-4 pb-2">
          {boardColumns(steps).map((column) => (
            <Column
              key={column.status}
              {...column}
              draggedId={draggedId}
              isOnePhase={isOnePhase}
              hint={column.status === "making" && onAsk ? "Drop a card here to start it" : null}
            />
          ))}
        </div>
        {createPortal(
          <DragOverlay dropAnimation={null} zIndex={100}>
            {dragged && (
              <div className="cursor-grabbing rounded-lg border bg-popover shadow-lg">
                <CardContent step={dragged} isOnePhase={isOnePhase} />
              </div>
            )}
          </DragOverlay>,
          portal ?? document.body,
        )}
      </DndContext>
    </div>
  );
}

function Column({
  status,
  label,
  steps,
  draggedId,
  isOnePhase,
  hint,
}: {
  status: StudioPlanStatus;
  label: string;
  steps: ReadonlyArray<StudioPlanStep>;
  draggedId: string | null;
  isOnePhase: boolean;
  /** Shown while the column is empty. */
  hint: string | null;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const [isWhole, setIsWhole] = useState(false);
  const shown = isWhole ? steps : steps.slice(0, CARDS_SHOWN);
  return (
    <div
      ref={setNodeRef}
      role="group"
      aria-label={label}
      className={cn(
        "flex min-w-38 flex-1 snap-start flex-col rounded-xl bg-foreground/3 p-1.5",
        isOver && "ring-2 ring-ring ring-inset",
      )}
    >
      <h3 className="flex items-center gap-1.5 px-1.5 pt-1 pb-2 text-xs font-medium">
        <StateMark state={status} className="size-3.5" />
        <span className="truncate">{label}</span>
        <span className="ms-auto font-normal text-muted-foreground tabular-nums">
          {steps.length}
        </span>
      </h3>
      {/* Each column scrolls by itself, so there is always one beside a card to drop it on. */}
      <div className="-mx-1.5 min-h-0 flex-1 overflow-y-auto px-1.5">
        <ul className="flex flex-col gap-1.5">
          {shown.map((step) => (
            <Card
              key={step.id}
              step={step}
              isDragged={step.id === draggedId}
              isOnePhase={isOnePhase}
            />
          ))}
        </ul>
        {steps.length > shown.length && (
          <p className="mx-1.5 my-2 text-xs">
            <InlineButton tone="muted" onClick={() => setIsWhole(true)}>
              Show {steps.length - shown.length} more
            </InlineButton>
          </p>
        )}
        {steps.length === 0 && hint && (
          <p className="px-2 py-3 text-center text-xs text-balance text-muted-foreground">{hint}</p>
        )}
      </div>
    </div>
  );
}

function Card({
  step,
  isDragged,
  isOnePhase,
}: {
  step: StudioPlanStep;
  isDragged: boolean;
  isOnePhase: boolean;
}) {
  const { onEdit, onSelect } = usePlanContext();
  const { setNodeRef, listeners } = useDraggable({ id: step.id, disabled: !onEdit });
  return (
    <li
      ref={setNodeRef}
      {...listeners}
      className={cn(
        "relative rounded-lg border bg-card select-none hover:border-ring/50",
        isDragged && "opacity-40",
      )}
    >
      <button
        type="button"
        aria-label={step.title}
        className="absolute inset-0 cursor-pointer rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={(event) => onSelect({ stepId: step.id, anchor: event.currentTarget })}
      />
      <CardContent step={step} isOnePhase={isOnePhase} />
    </li>
  );
}

function CardContent({ step, isOnePhase }: { step: StudioPlanStep; isOnePhase: boolean }) {
  const { plan, chats, progress } = usePlanContext();
  const { byUser, discipline, phaseId, status, tableId, threadId, title } = step;
  const parts = neededParts(step);
  const done = parts.filter((part) => part.status === "done").length;
  const place =
    plan.tables.find(({ id }) => id === tableId)?.name ??
    // With one phase on screen, its name is above the cards.
    (isOnePhase ? undefined : plan.phases.find(({ id }) => id === phaseId)?.name) ??
    (discipline && disciplineLook(discipline).name);
  const isTheirs = byUser === true && !isDone(step);
  const isCounted = parts.length > 0 && !isDone(step);
  const state = stateOf(step, status, chats, progress.isBehind(step));
  const isTold = state === "missing" || state === "paused";
  return (
    <div className="pointer-events-none flex flex-col overflow-hidden rounded-[inherit]">
      <StepPicture step={step} className="h-20 w-full" />
      <div className="flex flex-col gap-1 p-2">
        <span className="text-sm leading-snug font-medium text-pretty wrap-anywhere" dir="auto">
          {title}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {isTheirs ? (
            <Badge variant="warning" size="sm">
              You
            </Badge>
          ) : isTold ? (
            <span className={cn("flex items-center gap-1.5", STATE_TEXTS[state])}>
              <StateMark state={state} className="size-3.5" />
              {STATE_LABELS[state]}
            </span>
          ) : (
            <span className="truncate" dir="auto">
              {place}
            </span>
          )}
          {isCounted && (
            <span className="ms-auto shrink-0 tabular-nums">
              {done}/{parts.length}
            </span>
          )}
        </span>
        {isCounted && done > 0 && <PartBar step={step} parts={parts} className="mt-0.5" />}
        {state === "making" && threadId && (
          <span className="pointer-events-auto relative self-start">
            <ChatStamp threadId={threadId} />
          </span>
        )}
      </div>
    </div>
  );
}
