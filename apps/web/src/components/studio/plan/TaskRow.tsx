/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { StudioPlanStep } from "@t3tools/contracts/studioPlan";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { ChatStamp } from "./ChatStamp";
import { PartBar } from "./PartBar";
import { usePlanContext } from "./planContext";
import { StepPicture } from "./PlanFile";
import { isDone, neededParts, openParts, STATE_LABELS } from "./planModel";
import { rowFocusClassName } from "./Section";
import { STATE_TEXTS, StateMark } from "./StateMark";
import { StepMenu } from "./StepMenu";
import { useStepActions } from "./useStepActions";

/** A task in one or two lines. All there is to know about it opens on a click. */
export function TaskRow({ step }: { step: StudioPlanStep }) {
  const { plan, onSelect } = usePlanContext();
  const { state, actions } = useStepActions(step);
  const [main] = actions;
  const parts = neededParts(step);
  const over = isDone(step);
  const done = parts.filter(({ status }) => status === "done").length;
  const table = plan.tables.find(({ id }) => id === step.tableId);
  const open = openParts(step);
  // Once it is begun, what is left says more than why it matters.
  const about =
    done > 0 && open.length > 0
      ? `Left: ${open.map(({ name }) => name).join(", ")}`
      : (step.why ?? step.note ?? table?.name);
  const isOffered = state === "todo" || state === "missing" || state === "paused";
  return (
    <li className="group/task relative flex min-h-11 items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent/50">
      <button
        type="button"
        aria-label={`${step.title}: ${STATE_LABELS[state]}`}
        className={cn("absolute inset-0 cursor-pointer rounded-[inherit]", rowFocusClassName)}
        onClick={(event) => onSelect({ stepId: step.id, anchor: event.currentTarget })}
      />
      <StateMark state={state} live className="pointer-events-none relative" />
      <div className="pointer-events-none relative flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2 text-sm">
          <span className={cn("truncate", !over && "font-medium")} dir="auto">
            {step.title}
          </span>
          {step.byUser && !over && (
            <Badge variant="warning" size="sm">
              You
            </Badge>
          )}
          {(state === "missing" || state === "paused" || state === "review") && (
            <span className={cn("shrink-0 text-xs", STATE_TEXTS[state])}>
              {STATE_LABELS[state]}
            </span>
          )}
        </span>
        {!over && about && (
          <span className="truncate text-xs text-muted-foreground" dir="auto">
            {about}
          </span>
        )}
        {!over && parts.length > 0 && done > 0 && (
          <PartBar step={step} parts={parts} className="mt-1.5 max-w-52" />
        )}
      </div>
      <div className="relative flex shrink-0 items-center gap-1.5">
        {state === "making" && step.threadId && <ChatStamp threadId={step.threadId} />}
        <StepPicture
          step={step}
          className="h-9 w-14 rounded-md group-focus-within/task:hidden group-hover/task:hidden pointer-coarse:flex!"
        />
        <span className="hidden items-center gap-0.5 group-focus-within/task:flex group-hover/task:flex has-data-popup-open:flex pointer-coarse:flex">
          {main && isOffered && (
            <span className="pointer-coarse:hidden">
              <Button size="xs" variant="secondary" onClick={main.run}>
                {main.label}
              </Button>
            </span>
          )}
          <StepMenu step={step} actions={isOffered ? actions.slice(1) : actions} />
        </span>
      </div>
    </li>
  );
}
