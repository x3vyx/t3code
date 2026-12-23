/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { StudioPlanStep } from "@t3tools/contracts/studioPlan";
import { ListVideo, Play } from "lucide-react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { disciplineLook, KIND_ICONS } from "./disciplines";
import { usePlanContext } from "./planContext";
import { KIND_NAMES, nextSteps, openParts, pausedSteps, STATE_LABELS } from "./planModel";
import { continueRequest } from "./planRequests";
import { rowFocusClassName, Section } from "./Section";
import { STATE_TEXTS } from "./StateMark";
import { StepMenu } from "./StepMenu";
import { useStepActions } from "./useStepActions";

const SHOWN = 3;
/** So that old work that stopped does not push out what comes next. */
const PAUSED_SHOWN = 2;

/** What comes after what is being made, one by one or all in one go. */
export function UpNext({ isBusy }: { isBusy: boolean }) {
  const { plan, chats, progress, onAsk } = usePlanContext();
  const steps = [
    ...pausedSteps(plan, chats).slice(0, PAUSED_SHOWN),
    ...nextSteps(plan, progress),
  ].slice(0, SHOWN);
  if (steps.length === 0) return null;
  return (
    <Section
      title="Up next"
      action={
        onAsk &&
        steps.length > 1 && (
          <SharedTooltipTrigger
            label={`Has an agent do these ${steps.length}, one after the other`}
            render={
              <Button
                size="xs"
                variant="ghost"
                onClick={() => onAsk(continueRequest(plan, steps))}
              />
            }
          >
            <ListVideo />
            Continue
          </SharedTooltipTrigger>
        )
      }
    >
      <ol className="flex flex-col rounded-xl border bg-card px-3.5">
        {steps.map((step, index) => (
          <NextStep key={step.id} step={step} isFirst={index === 0 && !isBusy} />
        ))}
      </ol>
    </Section>
  );
}

function NextStep({ step, isFirst }: { step: StudioPlanStep; isFirst: boolean }) {
  const { plan, onSelect } = usePlanContext();
  const { state, actions } = useStepActions(step);
  const [start, ...others] = actions;
  const table = plan.tables.find(({ id }) => id === step.tableId);
  const look = disciplineLook(step.discipline ?? table?.discipline);
  // A video or a song is all disciplines in one.
  const isPiece = plan.phases.length === 0;
  const Icon = isPiece ? KIND_ICONS[plan.kind] : look.icon;
  const [first, ...later] = openParts(step);
  const stopped = step.parts?.find(({ status }) => status === "making");
  return (
    <li className="flex items-center gap-3 border-t py-3 first:border-t-0">
      <span
        role="img"
        aria-label={isPiece ? KIND_NAMES[plan.kind] : look.name}
        className="grid size-8 shrink-0 place-items-center rounded-lg bg-foreground/6 text-muted-foreground"
      >
        <Icon aria-hidden className="size-4" />
      </span>
      <button
        type="button"
        className={cn(
          "flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-sm text-start",
          rowFocusClassName,
        )}
        onClick={(event) => onSelect({ stepId: step.id, anchor: event.currentTarget })}
      >
        <span className="flex max-w-full items-baseline gap-2 text-sm font-medium">
          <span className="truncate" dir="auto">
            {step.title}
          </span>
          {state === "paused" && (
            <span className={cn("shrink-0 text-xs font-normal", STATE_TEXTS.paused)}>
              {STATE_LABELS.paused}
            </span>
          )}
        </span>
        <span className="line-clamp-2 text-xs text-pretty text-muted-foreground" dir="auto">
          {(state === "paused" && stopped ? `Stopped at ${stopped.name}` : step.why) ??
            (first &&
              `Starts with ${first.name}${later.length > 0 ? `, then ${later.length} more` : ""}`)}
        </span>
      </button>
      <span className="flex shrink-0 items-center gap-0.5">
        {start && (
          <Button size="xs" variant={isFirst ? "default" : "secondary"} onClick={start.run}>
            {isFirst && <Play />}
            {start.label}
          </Button>
        )}
        <StepMenu step={step} actions={others} />
      </span>
    </li>
  );
}
