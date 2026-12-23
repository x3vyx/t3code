import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

export const rowFocusClassName =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** A part of the page with its name above it. */
export function Section({
  title,
  count,
  action,
  className,
  children,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={cn("flex min-w-0 flex-col gap-2.5", className)}>
      <div className="flex h-6 items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {count !== undefined && (
          <span className="text-sm text-muted-foreground tabular-nums">{count}</span>
        )}
        {action && <span className="ms-auto flex items-center gap-1">{action}</span>}
      </div>
      {children}
    </section>
  );
}
