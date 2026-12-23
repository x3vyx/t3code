import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { cn } from "~/lib/utils";
import type { ToolStatus } from "./toolModel";

const TONES: Readonly<Record<ToolStatus["tone"], string>> = {
  ready: "bg-success",
  attention: "bg-warning",
  quiet: "bg-muted-foreground/40",
};

export function Row({
  icon,
  title,
  suffix,
  subtitle,
  status,
  extra,
  isOff,
  open,
  onOpenChange,
  children,
}: {
  icon: ReactNode;
  title: string;
  suffix?: string | null;
  subtitle: string;
  status: { readonly label: ReactNode; readonly tone: ToolStatus["tone"] };
  extra?: ReactNode;
  isOff?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Drawn once it is open. */
  children: ReactNode;
}) {
  return (
    <li className={cn("@container rounded-xl", open && "bg-accent/40")}>
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <CollapsibleTrigger className="flex w-full min-w-0 items-center gap-3 rounded-xl px-2 py-1.5 text-start outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <span
            aria-hidden
            className={cn(
              "relative grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground *:[svg]:size-4.5",
              isOff && "opacity-50",
            )}
          >
            {icon}
          </span>
          <span className={cn("flex min-w-0 flex-1 flex-col", isOff && "opacity-60")}>
            <span className="flex min-w-0 items-baseline gap-1.5 text-sm">
              <span className="truncate font-medium" dir="auto">
                {title}
              </span>
              {suffix && (
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {suffix}
                </span>
              )}
            </span>
            <span className="truncate text-xs text-muted-foreground" dir="auto">
              {subtitle}
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end text-xs">
            <span className="flex items-center gap-1.5">
              <span aria-hidden className={cn("size-1.5 rounded-full", TONES[status.tone])} />
              <span className={cn(status.tone === "quiet" && "sr-only @sm:not-sr-only")}>
                {status.label}
              </span>
            </span>
            {extra && (
              <span className="max-w-32 truncate text-muted-foreground" dir="auto">
                {extra}
              </span>
            )}
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground/60 transition-transform motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="flex flex-col gap-4 px-2 pt-1 pb-3 text-xs @sm:ps-14">{children}</div>
        </CollapsiblePanel>
      </Collapsible>
    </li>
  );
}

export function RowSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-1.5">
      <h4 className="font-medium">{title}</h4>
      {children}
    </section>
  );
}
