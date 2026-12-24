import type { ReactNode } from "react";
import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";

export function Tool({
  label,
  children,
  disabled,
  onClick,
}: {
  label: string;
  children: ReactNode;
  disabled?: boolean | undefined;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
          >
            {children}
          </Button>
        }
      />
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

export function NumberField({
  label,
  value,
  max,
  min = 1,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  min?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="grid min-w-12 flex-1 gap-1 text-xs text-muted-foreground">
      {label}
      <Input
        type="number"
        size="compact"
        min={min}
        max={max}
        value={value}
        onChange={(e) =>
          onChange(Math.max(min, Math.min(max, Math.round(Number(e.currentTarget.value)))))
        }
      />
    </label>
  );
}

export function Notice({ message }: { message: string | null | undefined }) {
  return message ? (
    <p
      role="alert"
      className="max-h-24 overflow-auto px-3 py-1 text-xs whitespace-pre-wrap text-destructive-foreground"
    >
      {message}
    </p>
  ) : null;
}
