import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Toggle } from "~/components/ui/toggle";
import {
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { PlanToggle } from "./plan/PlanToggle";
import { STUDIO_SURFACES } from "./studioSurfaces";

const SHOWN = ["assets", "game-server", "canvas", "studio-tools"] as const;

/** The Studio's way in from any chat, whether or not the right panel is open. */
export function StudioQuickActions({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const active = useRightPanelStore(({ byThreadKey }) =>
    selectThreadRightPanelState(byThreadKey, threadRef).isOpen
      ? selectSelectedRightPanelSurface(byThreadKey, threadRef)?.kind
      : undefined,
  );
  const toggle = (kind: "studio-plan" | (typeof SHOWN)[number]) => (pressed: boolean) => {
    const panels = useRightPanelStore.getState();
    if (pressed) panels.open(threadRef, kind);
    else panels.close(threadRef);
  };
  return (
    <div role="group" aria-label={gt`Game Studio`} className="flex shrink-0 items-center gap-1">
      <PlanToggle
        threadRef={threadRef}
        pressed={active === "studio-plan"}
        onPressedChange={toggle("studio-plan")}
      />
      {SHOWN.map((kind) => {
        const { label, icon: Icon } = STUDIO_SURFACES[kind];
        return (
          <SharedTooltipTrigger
            key={kind}
            render={<span className="flex shrink-0" />}
            label={m(label)}
            side="bottom"
          >
            <Toggle
              className="shrink-0 [-webkit-app-region:no-drag]"
              pressed={active === kind}
              onPressedChange={toggle(kind)}
              aria-label={m(label)}
              variant="ghost"
              size="sm"
            >
              <Icon className="size-4" />
            </Toggle>
          </SharedTooltipTrigger>
        );
      })}
    </div>
  );
}
