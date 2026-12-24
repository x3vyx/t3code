import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "~/components/ui/menu";

/** One choice out of a few, shown as its current value. */
export function OptionMenu<V extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V;
  options: ReadonlyArray<{ readonly value: V; readonly label: ReactNode }>;
  onChange: (value: V) => void;
}) {
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="xs" variant="ghost-muted" aria-label={label} title={label}>
            <span className="max-w-32 truncate">
              {options.find((option) => option.value === value)?.label}
            </span>
          </Button>
        }
      />
      <MenuPopup align="end" width="content">
        <MenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((option) => (
            <MenuRadioItem key={option.value} value={option.value} closeOnClick>
              {option.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
