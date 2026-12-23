/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { StudioPlanStep } from "@t3tools/contracts/studioPlan";
import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { cn } from "~/lib/utils";
import { usePlanContext } from "./planContext";
import { rowFocusClassName } from "./Section";
import { useStepActions } from "./useStepActions";

/** What the project does without, so nothing leaves the plan unseen and any of it can come back. */
export function OutOfScope({ steps }: { steps: ReadonlyArray<StudioPlanStep> }) {
  const [isOpen, setIsOpen] = useState(false);
  if (steps.length === 0) return null;
  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger className="flex items-center gap-1.5 rounded-md py-0.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        {steps.length} out of scope
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3 transition-transform motion-reduce:transition-none",
            isOpen && "rotate-180",
          )}
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ul className="pt-1.5">
          {steps.map((step) => (
            <Outside key={step.id} step={step} />
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function Outside({ step }: { step: StudioPlanStep }) {
  const { onSelect } = usePlanContext();
  const { actions } = useStepActions(step);
  return (
    <li className="flex items-center gap-2 py-0.5">
      <button
        type="button"
        className={cn(
          "min-w-0 flex-1 cursor-pointer truncate rounded-sm text-start text-sm text-muted-foreground hover:text-foreground",
          rowFocusClassName,
        )}
        dir="auto"
        onClick={(event) => onSelect({ stepId: step.id, anchor: event.currentTarget })}
      >
        {step.title}
      </button>
      {actions.map(({ label, run }) => (
        <Button key={label} size="xs" variant="ghost-muted" onClick={run}>
          {label}
        </Button>
      ))}
    </li>
  );
}
