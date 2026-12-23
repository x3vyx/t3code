import type { StudioPlanPart, StudioPlanStep } from "@t3tools/contracts/studioPlan";

import { cn } from "~/lib/utils";
import { usePlanContext } from "./planContext";
import { stateOf } from "./planModel";
import { STATE_FILLS } from "./StateMark";

/** One short line for each part, in the color of how far it is. */
export function PartBar({
  step,
  parts,
  className,
}: {
  step: StudioPlanStep;
  parts: ReadonlyArray<StudioPlanPart>;
  className?: string;
}) {
  const { chats, progress } = usePlanContext();
  const isBehind = progress.isBehind(step);
  return (
    <span aria-hidden className={cn("flex gap-0.5", className)}>
      {parts.map(({ name, status }) => (
        <span
          key={name}
          className={cn(
            "h-1 min-w-0.5 flex-1 rounded-full",
            STATE_FILLS[stateOf(step, status, chats, isBehind)],
          )}
        />
      ))}
    </span>
  );
}
