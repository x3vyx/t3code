/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import {
  studioPlanPhaseId,
  studioPlanShare,
  type StudioPlanPhaseProgress,
} from "@t3tools/contracts/studioPlanProgress";
import { Check, Flag } from "lucide-react";

import { InlineButton } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { disciplineLook } from "./disciplines";
import { OutOfScope } from "./OutOfScope";
import { usePlanContext } from "./planContext";
import { byDiscipline, isDone, missingIn } from "./planModel";
import { ProgressRing } from "./ProgressRing";
import { rowFocusClassName } from "./Section";
import { TaskRow } from "./TaskRow";

/** What a milestone still lacks, once the project went past it. */
function gapsOf({ state, steps }: StudioPlanPhaseProgress) {
  if (state !== "behind") return null;
  const { forAgents, forUser } = missingIn(steps);
  return forAgents > 0
    ? { text: `${forAgents} missing`, isTheirs: false }
    : { text: `${forUser} for you`, isTheirs: true };
}

/** The whole production in a line, with the one that is chosen among its milestones. */
export function Milestones({
  chosen,
  isOpen,
  onChoose,
}: {
  chosen: StudioPlanPhaseProgress;
  /** Whether the tasks of the chosen one stand right below. */
  isOpen: boolean;
  onChoose: (phaseId: string) => void;
}) {
  const { phases } = usePlanContext().progress;
  const stages = phases.reduce<{ id: string; name: string; count: number }[]>((all, { phase }) => {
    const last = all.at(-1);
    if (last && last.name === (phase.stage ?? "")) last.count++;
    else all.push({ id: phase.id, name: phase.stage ?? "", count: 1 });
    return all;
  }, []);
  const hasStages = stages.some(({ name }) => name !== "");
  return (
    <nav aria-label="Milestones" className="-mx-4 overflow-x-auto overflow-y-hidden px-4">
      <div
        className="grid"
        style={{ gridTemplateColumns: `repeat(${phases.length}, minmax(3.25rem, 1fr))` }}
      >
        {hasStages &&
          stages.map(({ id, name, count }) => (
            <span
              key={id}
              className="mx-1 mb-3 hidden items-center gap-2.5 text-xs text-muted-foreground @xl:flex"
              style={{ gridColumn: `span ${count}` }}
            >
              <span aria-hidden className="h-px flex-1 bg-border" />
              <span className="truncate">{name}</span>
              <span aria-hidden className="h-px flex-1 bg-border" />
            </span>
          ))}
        {phases.map((phase, index) => (
          <Milestone
            key={phase.phase.id}
            progress={phase}
            number={index + 1}
            isLast={index === phases.length - 1}
            isChosen={phase === chosen}
            isOpen={isOpen && phase === chosen}
            onChoose={() => onChoose(phase.phase.id)}
          />
        ))}
      </div>
    </nav>
  );
}

function Milestone({
  progress,
  number,
  isLast,
  isChosen,
  isOpen,
  onChoose,
}: {
  progress: StudioPlanPhaseProgress;
  number: number;
  isLast: boolean;
  isChosen: boolean;
  isOpen: boolean;
  onChoose: () => void;
}) {
  const { phase, state, steps, done } = progress;
  const gaps = gapsOf(progress);
  const isNow = state === "now";
  return (
    <button
      type="button"
      aria-pressed={isChosen}
      aria-current={isNow ? "step" : undefined}
      className={cn(
        "group/milestone relative flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-lg pb-4",
        rowFocusClassName,
      )}
      onClick={onChoose}
    >
      {!isLast && (
        <span
          aria-hidden
          className={cn(
            "absolute start-[calc(50%+1.375rem)] end-[calc(-50%+1.375rem)] top-4.5 h-0.5 rounded-full @xl:start-[calc(50%+1.75rem)] @xl:end-[calc(-50%+1.75rem)] @xl:top-6",
            state === "done" ? "bg-success/50" : "bg-foreground/12",
          )}
        />
      )}
      <ProgressRing
        share={studioPlanShare(steps)}
        className={cn(
          "size-9 @xl:size-12",
          isNow && "bg-info/12",
          !isChosen && "group-hover/milestone:bg-accent",
        )}
        arcClassName={
          isNow
            ? "stroke-info"
            : gaps
              ? gaps.isTheirs
                ? "stroke-warning"
                : "stroke-destructive"
              : undefined
        }
      >
        {state === "done" ? (
          <Check aria-hidden className="size-4 text-success @xl:size-5" strokeWidth={2.75} />
        ) : (
          <span
            className={cn(
              "text-xs font-semibold tabular-nums @xl:text-sm",
              isNow ? "text-info-foreground" : "text-muted-foreground",
            )}
          >
            {number}
          </span>
        )}
      </ProgressRing>
      <span className="flex w-full flex-col items-center tracking-tight @xl:px-0.5 @xl:tracking-normal">
        <span
          className={cn(
            "line-clamp-2 text-2xs leading-tight text-balance wrap-anywhere @xl:text-xs",
            isChosen
              ? "font-semibold"
              : "text-muted-foreground group-hover/milestone:text-foreground",
          )}
          dir="auto"
        >
          {phase.name}
        </span>
        <span
          className={cn(
            "mt-0.5 text-2xs text-muted-foreground tabular-nums @xl:text-xs",
            gaps && (gaps.isTheirs ? "text-warning-foreground" : "text-destructive-foreground"),
          )}
        >
          {gaps ? gaps.text : `${done}/${steps.length}`}
        </span>
      </span>
      {isOpen && (
        <span
          aria-hidden
          className="absolute -bottom-1.75 z-10 size-3 rotate-45 rounded-tl-xs border-s border-t bg-card"
        />
      )}
    </button>
  );
}

/** What a milestone is for, and all of its tasks. */
export function MilestoneTasks({
  progress,
  back,
}: {
  progress: StudioPlanPhaseProgress;
  /** The way back to where the project is, while another milestone is looked at. */
  back?: { readonly name: string; readonly run: () => void } | undefined;
}) {
  const { plan } = usePlanContext();
  const { phase, steps, done } = progress;
  const groups = byDiscipline(steps, plan.tables);
  const outside = (plan.notNeeded ?? []).filter(
    (step) => studioPlanPhaseId(plan, step) === phase.id,
  );
  return (
    <div className="flex flex-col rounded-xl border bg-card">
      <div className="flex flex-col gap-3 border-b px-4 py-4 @3xl:flex-row @3xl:items-start @3xl:gap-8">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="flex items-baseline gap-2 text-base font-semibold">
            <span dir="auto">{phase.name}</span>
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {done} of {steps.length} done
            </span>
            {back && (
              <span className="ms-auto text-xs font-normal">
                <InlineButton tone="muted" onClick={back.run}>
                  Back to {back.name}
                </InlineButton>
              </span>
            )}
          </h3>
          {phase.about && (
            <p className="text-sm text-pretty text-muted-foreground" dir="auto">
              {phase.about}
            </p>
          )}
        </div>
        {phase.goal && (
          <p className="flex items-start gap-2.5 text-sm text-pretty @3xl:max-w-md @3xl:flex-1">
            <Flag aria-hidden className="mt-0.75 size-3.5 shrink-0 text-muted-foreground" />
            <span dir="auto">
              <span className="text-muted-foreground">Done when: </span>
              {phase.goal}
            </span>
          </p>
        )}
      </div>
      <div className="gap-6 px-2 pb-2 @4xl:columns-2">
        {groups.map(({ discipline, steps: inside }) => {
          const { name, icon: Icon } = disciplineLook(discipline);
          return (
            <section key={name} aria-label={name} className="break-inside-avoid pt-4">
              <h4 className="flex items-center gap-2 px-2 pb-1 text-xs text-muted-foreground">
                <Icon aria-hidden className="size-3.5" />
                <span className="font-medium">{name}</span>
                <span className="tabular-nums">
                  {inside.filter(isDone).length}/{inside.length}
                </span>
              </h4>
              <ul>
                {inside.map((step) => (
                  <TaskRow key={step.id} step={step} />
                ))}
              </ul>
            </section>
          );
        })}
        {steps.length === 0 && (
          <p className="px-2 py-3 text-sm text-muted-foreground">Nothing in it yet.</p>
        )}
      </div>
      {outside.length > 0 && (
        <div className="border-t px-4 py-2.5">
          <OutOfScope steps={outside} />
        </div>
      )}
    </div>
  );
}
