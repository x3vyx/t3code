import { T } from "gt-react";
import { useId, type ReactNode } from "react";

import { cn } from "~/lib/utils";

/** The picture area and the controls under it. */
export function StageFrame({
  children,
  controls,
  dark = false,
}: {
  children: ReactNode;
  controls?: ReactNode;
  dark?: boolean;
}) {
  return (
    <>
      <div className={cn("relative min-h-0 flex-1", dark ? "bg-black" : "bg-muted/40")}>
        {children}
      </div>
      {controls}
    </>
  );
}

export function UnreadableNotice() {
  return (
    <p className="absolute inset-0 grid place-items-center p-6 text-center text-muted-foreground">
      <T>This file cannot be shown here.</T>
    </p>
  );
}

/** Behind a picture that may be see-through. */
export function Checkers() {
  const id = useId();
  return (
    <svg aria-hidden className="absolute size-full text-muted-foreground/15">
      <pattern id={id} width="20" height="20" patternUnits="userSpaceOnUse">
        <path d="M0 0h10v10H0zM10 10h10v10H10z" fill="currentColor" />
      </pattern>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

/** A row of small controls under the picture. */
export function StageControls({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-0.5 px-2 py-1">{children}</div>
  );
}
