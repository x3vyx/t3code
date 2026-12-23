import type { StudioPlanStep } from "@t3tools/contracts/studioPlan";
import { Ellipsis } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import type { StepAction } from "./useStepActions";

export function StepMenu({
  step,
  actions,
}: {
  step: StudioPlanStep;
  actions: ReadonlyArray<StepAction>;
}) {
  if (actions.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-only copy stays out of the translation files
            aria-label={`More for ${step.title}`}
          />
        }
      >
        <Ellipsis />
      </MenuTrigger>
      <MenuPopup align="end">
        {actions.map(({ label, icon: Icon, run }) => (
          <MenuItem key={label} onClick={run}>
            <Icon />
            {label}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
