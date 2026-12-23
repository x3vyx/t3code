/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { StudioPlanStep } from "@t3tools/contracts/studioPlan";

import { cn } from "~/lib/utils";
import { OutOfScope } from "./OutOfScope";
import { PartBar } from "./PartBar";
import { usePlanContext } from "./planContext";
import { Cover, usePicture } from "./PlanFile";
import {
  filesOf,
  isDone,
  neededParts,
  openParts,
  pipelineOf,
  STATE_LABELS,
  stateOf,
} from "./planModel";
import { rowFocusClassName, Section } from "./Section";
import { STATE_TEXTS, StateMark } from "./StateMark";
import { StepMenu } from "./StepMenu";
import { useStepActions } from "./useStepActions";

const DONE_NAMES = { video: "Finished videos", music: "Finished songs", art: "Finished pictures" };

/** Videos, songs or pictures. Each goes its own way from the idea to the end. */
export function Pieces() {
  const { plan, chats } = usePlanContext();
  const isBegun = (step: StudioPlanStep) =>
    neededParts(step).some(({ status }) => status !== "todo") ||
    stateOf(step, step.status, chats, false) !== "todo";
  const open = plan.steps.filter((step) => !isDone(step));
  const begun = open.filter(isBegun);
  const planned = open.filter((step) => !isBegun(step));
  const done = plan.steps.filter(isDone);
  return (
    <>
      {begun.length > 0 && (
        <Section title="In production" count={begun.length}>
          <ul className="grid gap-3 @5xl:grid-cols-2">
            {begun.map((step) => (
              <Piece key={step.id} step={step} />
            ))}
          </ul>
        </Section>
      )}
      {planned.length > 0 && (
        <Section title="Planned" count={planned.length}>
          <ul className="grid gap-3 @5xl:grid-cols-2">
            {planned.map((step) => (
              <PlannedPiece key={step.id} step={step} />
            ))}
          </ul>
        </Section>
      )}
      {done.length > 0 && (
        <Section
          title={DONE_NAMES[plan.kind as keyof typeof DONE_NAMES] ?? "Finished"}
          count={done.length}
        >
          <ul
            className={cn(
              "grid grid-cols-2 gap-3",
              // Once all of them are finished, they are what the page is about.
              open.length > 0 ? "@xl:grid-cols-3 @5xl:grid-cols-4" : "@5xl:grid-cols-3",
            )}
          >
            {done.map((step) => (
              <FinishedPiece key={step.id} step={step} />
            ))}
          </ul>
        </Section>
      )}
      <OutOfScope steps={plan.notNeeded ?? []} />
    </>
  );
}

function Piece({ step }: { step: StudioPlanStep }) {
  const { onSelect } = usePlanContext();
  const { state, actions } = useStepActions(step);
  const picture = usePicture(filesOf(step));
  const parts = neededParts(step);
  const done = parts.filter(({ status }) => status === "done").length;
  const at = parts.find(({ status }) => status === "making" || status === "review");
  const next = at ?? openParts(step)[0];
  return (
    <li className="flex flex-col gap-4 rounded-xl border bg-card p-3.5">
      <div className="flex gap-3.5">
        {picture && (
          <span className="relative block aspect-video w-28 shrink-0 self-start overflow-hidden rounded-lg bg-foreground/5 @xl:w-40">
            <Cover asset={picture} />
          </span>
        )}
        <button
          type="button"
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer flex-col gap-1 rounded-sm text-start",
            rowFocusClassName,
          )}
          onClick={(event) => onSelect({ stepId: step.id, anchor: event.currentTarget })}
        >
          <span className="line-clamp-2 max-w-full text-sm font-semibold" dir="auto">
            {step.title}
          </span>
          <span className="flex max-w-full items-center gap-1.5 text-xs">
            <StateMark state={state} live className="size-3.5" />
            <span className={cn("truncate", STATE_TEXTS[state])}>
              {next
                ? `${state === "todo" ? "Next" : STATE_LABELS[state]}: ${next.name}`
                : STATE_LABELS[state]}
            </span>
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {done} of {parts.length} steps done
          </span>
        </button>
        <span className="-me-1.5 -mt-1 self-start">
          <StepMenu step={step} actions={actions} />
        </span>
      </div>
      <Pipeline step={step} />
    </li>
  );
}

/** Nobody has begun with it, so its way ahead is all there is to show. */
function PlannedPiece({ step }: { step: StudioPlanStep }) {
  const { onSelect } = usePlanContext();
  const { actions } = useStepActions(step);
  const { length: count } = neededParts(step);
  return (
    <li className="flex flex-col gap-2.5 rounded-xl border bg-card px-3.5 pt-2.5 pb-3.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer items-baseline gap-2 rounded-sm text-start",
            rowFocusClassName,
          )}
          onClick={(event) => onSelect({ stepId: step.id, anchor: event.currentTarget })}
        >
          <span className="truncate text-sm font-semibold" dir="auto">
            {step.title}
          </span>
          {count > 0 && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {count} steps
            </span>
          )}
        </button>
        <span className="-me-1.5">
          <StepMenu step={step} actions={actions} />
        </span>
      </div>
      {count > 0 && <Pipeline step={step} />}
    </li>
  );
}

function Pipeline({ step }: { step: StudioPlanStep }) {
  const { plan } = usePlanContext();
  const stages = pipelineOf(
    step,
    plan.tables.find(({ id }) => id === step.tableId),
  );
  return (
    <ol className="flex gap-3">
      {stages.map(({ name, parts: inside }) => {
        const isOver = inside.every(({ status }) => status === "done");
        return (
          <li
            key={name}
            className="flex min-w-0 flex-col gap-1.5"
            // As wide as the work in it.
            style={{ flexGrow: inside.length, flexBasis: 0 }}
          >
            <PartBar step={step} parts={inside} />
            {name && (
              <span
                className={cn(
                  "hidden truncate text-2xs @xl:block",
                  isOver ? "text-success-foreground" : "text-muted-foreground",
                )}
              >
                {name}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function FinishedPiece({ step }: { step: StudioPlanStep }) {
  const { onSelect } = usePlanContext();
  const picture = usePicture(filesOf(step));
  return (
    <li className="min-w-0">
      <button
        type="button"
        className={cn(
          "group/piece flex w-full cursor-pointer flex-col gap-2 rounded-xl text-start",
          rowFocusClassName,
        )}
        onClick={(event) => onSelect({ stepId: step.id, anchor: event.currentTarget })}
      >
        <span className="relative block aspect-video w-full overflow-hidden rounded-xl bg-foreground/5">
          {picture ? (
            <Cover asset={picture} />
          ) : (
            <span className="grid size-full place-items-center">
              <StateMark state="done" className="size-6" />
            </span>
          )}
        </span>
        <span className="flex w-full min-w-0 items-center gap-1.5 px-0.5 pb-1 text-sm font-medium">
          <span className="truncate" dir="auto">
            {step.title}
          </span>
          {picture && <StateMark state="done" className="ms-auto size-3.5" />}
        </span>
      </button>
    </li>
  );
}
