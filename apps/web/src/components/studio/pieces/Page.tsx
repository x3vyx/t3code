/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { ArrowLeft } from "lucide-react";
import { useLayoutEffect, useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useStudio } from "../assets/studioContext";
import { rememberedWorkspace, type StudioPage } from "../assets/viewState";
import { usePieces } from "./piecesContext";

/** A page on top of the folders. Escape and the arrow lead back to where it was opened. */
export function Page({
  page,
  title,
  label = title,
  detail,
  actions,
  footer,
  isReady,
  children,
}: {
  page: StudioPage;
  title: string;
  /** What the page is about, when its title only says where it is. */
  label?: string;
  detail?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  /** Whether it is as tall as it was, so that it can scroll back to where it was left. */
  isReady: boolean;
  children: ReactNode;
}) {
  const { environmentId, cwd } = useStudio();
  const { onBack } = usePieces();
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const place = JSON.stringify(page);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Puts the page back where it was scrolled to, once it is tall enough again.
  useLayoutEffect(() => {
    if (!scroller || !isReady) return;
    scroller.scrollTo({ top: rememberedWorkspace(environmentId, cwd).scroll.get(place) ?? 0 });
  }, [cwd, environmentId, isReady, place, scroller]);
  // The tile that opened this is gone, and Escape should work without another click.
  const takeFocus = useStableCallback((node: HTMLElement | null) => {
    const active = node?.ownerDocument.activeElement;
    if (!active || active === node.ownerDocument.body) node?.focus({ preventScroll: true });
  });
  return (
    <div
      ref={takeFocus}
      role="region"
      tabIndex={-1}
      data-workspace-focus-default
      aria-label={label}
      className="flex min-h-0 flex-1 flex-col outline-none"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        onBack();
      }}
    >
      <header className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
        <Button size="icon-sm" variant="ghost" aria-label="Back" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <h2 className="min-w-0 truncate px-1 font-medium" dir="auto">
          {title}
        </h2>
        {detail && (
          <span className="shrink-0 truncate text-xs text-muted-foreground tabular-nums">
            {detail}
          </span>
        )}
        <span className="flex-1" />
        {actions}
      </header>
      <div
        ref={setScroller}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-8"
        onScroll={(event) => {
          if (!isReady) return;
          rememberedWorkspace(environmentId, cwd).scroll.set(place, event.currentTarget.scrollTop);
        }}
      >
        {children}
      </div>
      {footer}
    </div>
  );
}
