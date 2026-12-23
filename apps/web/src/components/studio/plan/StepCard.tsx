/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { StudioPlanPart, StudioPlanStep } from "@t3tools/contracts/studioPlan";
import { ArrowLeft, ChevronRight } from "lucide-react";

import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { AssetThumbnail } from "../assets/AssetThumbnail";
import { disciplineLook } from "./disciplines";
import { isPictured, PlanFile } from "./PlanFile";
import { usePlanContext } from "./planContext";
import { fileName, filesOf, neededParts, STATE_LABELS, stateOf, whyOf } from "./planModel";
import { rowFocusClassName } from "./Section";
import { STATE_TEXTS, StateMark } from "./StateMark";
import { StepMenu } from "./StepMenu";
import { useStepActions } from "./useStepActions";

const FILES_SHOWN = 6;

/** All there is to know about a step, or about one of its parts, and what can be done with it. */
export function StepCard({
  step,
  part,
  onDone,
}: {
  step: StudioPlanStep;
  part: StudioPlanPart | undefined;
  onDone: () => void;
}) {
  const { plan, chats, files, onOpenFile, onSelect } = usePlanContext();
  const { state, actions } = useStepActions(step, part);
  const table = plan.tables.find(({ id }) => id === step.tableId);
  const phase = plan.phases.find(({ id }) => id === (step.phaseId ?? table?.phaseId));
  const why = whyOf(step, part, table);
  const paths = part ? (part.file ? [part.file] : []) : filesOf(step);
  const cover = paths.find((path) => isPictured(files.get(path)));
  const asset = cover ? files.get(cover) : undefined;
  const others = paths.filter((path) => path !== cover);
  const chat = step.threadId ? chats.get(step.threadId) : undefined;
  const discipline = step.discipline ?? table?.discipline;
  const leave = (run: () => void) => () => {
    onDone();
    run();
  };
  const buttons = actions.slice(0, 2);
  return (
    <div className="flex flex-col">
      {asset && cover && (
        <button
          type="button"
          aria-label={`Open ${fileName(cover)}`}
          className="group/thumb relative block aspect-video w-full cursor-pointer overflow-hidden rounded-t-lg bg-foreground/5 outline-none -outline-offset-2 outline-ring *:absolute *:inset-0 focus-visible:outline-2"
          onClick={() => onOpenFile(cover)}
        >
          <AssetThumbnail asset={asset} fit="cover" width={384} />
        </button>
      )}
      <div className="flex flex-col gap-3.5 p-4 text-sm">
        <div className="flex flex-col gap-1.5">
          {part && (
            <span className="-ms-1.5 flex">
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={(event) => onSelect({ stepId: step.id, anchor: event.currentTarget })}
              >
                <ArrowLeft className="rtl:rotate-180" />
                {step.title}
              </Button>
            </span>
          )}
          <h3 className="flex items-center gap-2 text-base leading-snug font-semibold">
            <span className="min-w-0 text-pretty wrap-anywhere" dir="auto">
              {part?.name ?? step.title}
            </span>
            {step.byUser && (
              <Badge variant="warning" size="sm">
                You
              </Badge>
            )}
          </h3>
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground [&>span+span]:before:me-1.5 [&>span+span]:before:content-['·']">
            <StateMark state={state} className="size-3.5" />
            <span className={STATE_TEXTS[state]}>{STATE_LABELS[state]}</span>
            {state !== "todo" && state !== "missing" && !part && (
              <span>
                <RelativeTime timestamp={step.changedAt} />
              </span>
            )}
            {(phase ?? table) && (
              <span className="truncate" dir="auto">
                {phase?.name ?? table?.name}
              </span>
            )}
            {discipline && <span>{disciplineLook(discipline).name}</span>}
          </p>
        </div>
        {why && (
          <p className="text-pretty text-muted-foreground" dir="auto">
            {why}
          </p>
        )}
        {step.note && (
          <p className="border-s-2 border-foreground/15 ps-3 text-pretty" dir="auto">
            {step.note}
          </p>
        )}
        {!part && state !== "notNeeded" && <Parts step={step} />}
        {others.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {others.slice(0, FILES_SHOWN).map((path) => (
              <PlanFile key={path} path={path} className="h-11 w-16" />
            ))}
          </div>
        )}
        {chat && (
          <p className="truncate text-xs text-muted-foreground" dir="auto">
            From the chat “{chat.title}”
          </p>
        )}
        {actions.length > 0 && (
          <div className="flex items-center gap-1.5">
            {buttons.map(({ label, icon: Icon, run }, index) => (
              <Button
                key={label}
                size="sm"
                variant={index === 0 ? "default" : "outline"}
                onClick={leave(run)}
              >
                {index === 0 && <Icon />}
                {label}
              </Button>
            ))}
            <span className="ms-auto">
              <StepMenu
                step={step}
                actions={actions
                  .slice(buttons.length)
                  .map((action) => ({ ...action, run: leave(action.run) }))}
              />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** What it is made of, with what is missing where it can be seen at once. */
function Parts({ step }: { step: StudioPlanStep }) {
  const { chats, progress, onSelect } = usePlanContext();
  const parts = neededParts(step);
  if (parts.length === 0) return null;
  const isBehind = progress.isBehind(step);
  return (
    <ul className="-mx-2 flex flex-col">
      {parts.map(({ name, status }) => {
        const state = stateOf(step, status, chats, isBehind);
        return (
          <li key={name}>
            <button
              type="button"
              className={cn(
                "group/part flex min-h-7 w-full cursor-pointer items-center gap-2.5 rounded-md px-2 text-start hover:bg-accent/60",
                rowFocusClassName,
              )}
              onClick={(event) =>
                onSelect({ stepId: step.id, part: name, anchor: event.currentTarget })
              }
            >
              <StateMark state={state} className="size-3.5" />
              <span
                className={cn("min-w-0 truncate", state === "done" && "text-muted-foreground")}
                dir="auto"
              >
                {name}
              </span>
              <span className={cn("ms-auto shrink-0 text-xs", STATE_TEXTS[state])}>
                {state !== "done" && state !== "todo" && STATE_LABELS[state]}
              </span>
              <ChevronRight
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground/50 group-hover/part:text-foreground rtl:rotate-180"
              />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
