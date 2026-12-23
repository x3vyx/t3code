import { Check, Circle, CircleDashed, CirclePause, Eye, LoaderCircle, Minus } from "lucide-react";

import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { type PlanState, STATE_LABELS } from "./planModel";

/** How a state is drawn wherever it shows. Only one that is `live` moves. */
export function StateMark({
  state,
  live = false,
  className,
}: {
  state: PlanState;
  live?: boolean;
  className?: string;
}) {
  const shared = { role: "img", "aria-label": STATE_LABELS[state] } as const;
  switch (state) {
    case "done":
      return (
        <span
          {...shared}
          className={cn(
            "grid size-4 shrink-0 place-items-center rounded-full bg-success text-background",
            className,
          )}
        >
          <Check aria-hidden className="size-[70%]" strokeWidth={3.5} />
        </span>
      );
    case "review":
      return (
        <span
          {...shared}
          className={cn(
            "grid size-4 shrink-0 place-items-center rounded-full bg-warning text-background",
            className,
          )}
        >
          <Eye aria-hidden className="size-[75%]" strokeWidth={2.5} />
        </span>
      );
    case "making":
      return live ? (
        <span className={cn("block size-4 shrink-0 text-info", className)}>
          <Spinner aria-label={STATE_LABELS[state]} className="size-full" />
        </span>
      ) : (
        <LoaderCircle {...shared} className={cn("size-4 shrink-0 text-info", className)} />
      );
    case "paused":
      return <CirclePause {...shared} className={cn("size-4 shrink-0 text-warning", className)} />;
    case "missing":
      return (
        <CircleDashed
          {...shared}
          strokeWidth={2.5}
          className={cn("size-4 shrink-0 text-destructive", className)}
        />
      );
    case "notNeeded":
      return (
        <Minus {...shared} className={cn("size-4 shrink-0 text-muted-foreground/60", className)} />
      );
    case "todo":
      return (
        <Circle {...shared} className={cn("size-4 shrink-0 text-muted-foreground/50", className)} />
      );
  }
}

/** The color of a state where nothing but color fits. */
export const STATE_FILLS: Readonly<Record<PlanState, string>> = {
  done: "bg-success",
  making: "bg-info",
  paused: "bg-warning/50",
  review: "bg-warning",
  missing: "bg-destructive",
  todo: "bg-foreground/12",
  notNeeded: "bg-foreground/6",
};

export const STATE_TEXTS: Readonly<Record<PlanState, string>> = {
  done: "text-success-foreground",
  making: "text-info-foreground",
  paused: "text-warning-foreground",
  review: "text-warning-foreground",
  missing: "text-destructive-foreground",
  todo: "text-muted-foreground",
  notNeeded: "text-muted-foreground",
};
