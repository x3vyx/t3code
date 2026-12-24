import { useGT } from "gt-react";
import { ArrowDown, History, Maximize, Minus, Plus, Waypoints } from "lucide-react";

import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";
import { Tool } from "../StudioControls";

/** Zooms and brings back what went out of view, from over the canvas's lower edge. */
export function CanvasControls({
  percent,
  onZoom,
  onActualSize,
  onFit,
  onNewest,
  onEarlier,
  isLoadingEarlier,
}: {
  percent: number;
  onZoom: (factor: number) => void;
  onActualSize: () => void;
  onFit: () => void;
  /** Missing while the newest request is in view. */
  onNewest: (() => void) | undefined;
  /** Missing until the first request is in view, and when the chat has none before it. */
  onEarlier: (() => void) | undefined;
  isLoadingEarlier: boolean;
}) {
  const gt = useGT();
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between gap-2 [&>*]:pointer-events-auto">
      <div className="flex flex-wrap-reverse gap-1.5">
        {onNewest && (
          <Button size="sm-pill" variant="outline" onClick={onNewest}>
            <ArrowDown />
            {gt`Go to the newest`}
          </Button>
        )}
        {(onEarlier || isLoadingEarlier) && (
          <Button size="sm-pill" variant="outline" disabled={isLoadingEarlier} onClick={onEarlier}>
            {isLoadingEarlier ? <Spinner /> : <History />}
            {gt`Show earlier requests`}
          </Button>
        )}
      </div>
      <div
        role="group"
        aria-label={gt`Zoom`}
        className="flex shrink-0 items-center rounded-lg border bg-popover p-0.5 shadow-sm/5"
      >
        <Tool label={gt`Zoom out`} onClick={() => onZoom(1 / 1.25)}>
          <Minus />
        </Tool>
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              className="w-11 cursor-pointer rounded-md py-1 text-center text-xs text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={onActualSize}
            />
          }
          label={gt`Actual size`}
        >
          {percent}%
        </SharedTooltipTrigger>
        <Tool label={gt`Zoom in`} onClick={() => onZoom(1.25)}>
          <Plus />
        </Tool>
        <Tool label={gt`Show everything`} onClick={onFit}>
          <Maximize />
        </Tool>
      </div>
    </div>
  );
}

export function EmptyCanvas({ isStory }: { isStory: boolean }) {
  const gt = useGT();
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center">
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Waypoints />
          </EmptyMedia>
          <EmptyTitle>{isStory ? gt`Nothing here yet` : gt`This board is empty`}</EmptyTitle>
          <EmptyDescription>
            {isStory
              ? gt`Each request of this chat shows up here with what came of it, connected to the version it came from.`
              : gt`Add a note, or drop images, videos or sounds here.`}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}

export function LoadingCanvas() {
  return (
    <div
      aria-busy
      className="pointer-events-none absolute inset-0 flex flex-col items-center gap-11 overflow-hidden pt-18"
    >
      <Skeleton shape="card" className="h-72 w-85 max-w-[90%] shrink-0" />
      <Skeleton shape="card" className="h-72 w-85 max-w-[90%] shrink-0" />
    </div>
  );
}
