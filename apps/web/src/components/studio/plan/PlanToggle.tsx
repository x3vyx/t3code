import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Toggle } from "~/components/ui/toggle";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { useEnvironmentQuery } from "~/state/query";
import { STUDIO_SURFACES } from "../studioSurfaces";
import { useStudioProject } from "../useStudioProject";

export interface PlanToggleProps {
  threadRef: ScopedThreadRef;
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
}

/** The way to the plan, which says how far it is. It never opens by itself, so it stays closed. */
export function PlanToggle({ threadRef, pressed, onPressedChange }: PlanToggleProps) {
  const { environmentId } = threadRef;
  const { folder } = useStudioProject(threadRef);
  const { data } = useEnvironmentQuery(
    folder ? studio.planProgress({ environmentId, input: { cwd: folder } }) : null,
  );
  const progress = data?.progress;

  const Icon = STUDIO_SURFACES["studio-plan"].icon;
  const label = progress ? `Plan, ${progress.done} of ${progress.total} done` : "Plan";
  return (
    <SharedTooltipTrigger render={<span className="flex shrink-0" />} label={label} side="bottom">
      <Toggle
        className="shrink-0 [-webkit-app-region:no-drag]"
        pressed={pressed}
        onPressedChange={onPressedChange}
        aria-label={label}
        variant="ghost"
        size="sm"
      >
        <span className="relative">
          <Icon className="size-4" />
          {progress && (
            <span
              aria-hidden
              className="absolute inset-x-0 -bottom-1 h-0.5 overflow-hidden rounded-full bg-foreground/15"
            >
              <span
                className="block h-full rounded-full bg-success"
                style={{ width: `${(progress.done / Math.max(progress.total, 1)) * 100}%` }}
              />
            </span>
          )}
        </span>
      </Toggle>
    </SharedTooltipTrigger>
  );
}
