import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

const RADIUS = 20;
const LENGTH = 2 * Math.PI * RADIUS;

/** A circle that closes as the work in it gets done. */
export function ProgressRing({
  share,
  className,
  arcClassName = "stroke-success",
  children,
}: {
  /** From 0 to 1. */
  share: number;
  className?: string;
  arcClassName?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <span className={cn("relative grid shrink-0 place-items-center rounded-full", className)}>
      <svg aria-hidden viewBox="0 0 44 44" className="absolute inset-0 size-full -rotate-90">
        <circle
          cx={22}
          cy={22}
          r={RADIUS}
          strokeWidth={3}
          fill="none"
          className="stroke-foreground/12"
        />
        {share > 0 && (
          <circle
            cx={22}
            cy={22}
            r={RADIUS}
            strokeWidth={3}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${Math.max(share * LENGTH, 0.1)} ${LENGTH}`}
            className={cn(
              "transition-[stroke-dasharray] duration-500 motion-reduce:transition-none",
              arcClassName,
            )}
          />
        )}
      </svg>
      {children}
    </span>
  );
}
