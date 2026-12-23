/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type {
  GameStudioPlanUpdateInput,
  StudioPlan,
  StudioPlanKeeping,
} from "@t3tools/contracts/studioPlan";
import { studioPlanShare } from "@t3tools/contracts/studioPlanProgress";
import { Ellipsis, Play, ScanSearch, Trash2 } from "lucide-react";
import type { ReactNode } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Button, InlineButton } from "~/components/ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { usePlanContext } from "./planContext";
import { Cover } from "./PlanFile";
import { filesOf, isDone, KIND_NAMES } from "./planModel";
import { ProgressRing } from "./ProgressRing";

type Change = (wanted: GameStudioPlanUpdateInput["change"]) => Promise<boolean>;

/** The newest wide picture of a place or a piece, which looks most like the project itself. */
function useBackdrop() {
  const { plan, files } = usePlanContext();
  const newest = plan.steps
    .filter(({ status }) => status === "done" || status === "review")
    .toSorted((a, b) => Date.parse(b.changedAt) - Date.parse(a.changedAt));
  // What is made to sell it often has its name in it, which would stand behind the name.
  const sorted = newest.toSorted(
    (a, b) => Number(a.tableId === undefined) - Number(b.tableId === undefined),
  );
  return sorted
    .filter(({ discipline }) => discipline !== "marketing")
    .flatMap(filesOf)
    .map((path) => files.get(path))
    .find(
      (asset) =>
        asset?.kind === "image" &&
        asset.dimensions !== undefined &&
        asset.dimensions.width > asset.dimensions.height * 1.2,
    );
}

export function PlanHeader({
  name,
  keeping,
  onPlay,
  onChange,
  onRemove,
  children,
}: {
  name: string;
  keeping: StudioPlanKeeping;
  onPlay: (() => void) | undefined;
  onChange: Change | undefined;
  onRemove: (() => void) | undefined;
  /** What stands in line with how fresh the plan is. */
  children: ReactNode;
}) {
  const { plan } = usePlanContext();
  const backdrop = useBackdrop();
  const done = plan.steps.filter(isDone).length;
  const share = studioPlanShare(plan.steps);
  return (
    <header className="relative isolate flex shrink-0 flex-col gap-4 overflow-hidden border-b px-4 pt-4 pb-3">
      {backdrop && (
        <span
          aria-hidden
          className="absolute inset-y-0 end-0 -z-10 w-3/4 mask-b-from-35% opacity-60 @3xl:w-3/5 ltr:mask-l-from-10% rtl:mask-r-from-10%"
        >
          <Cover asset={backdrop} />
        </span>
      )}
      <div className="flex items-start gap-3.5">
        <ProgressRing share={share} className="size-12 bg-background/70">
          <span
            role="img"
            aria-label={`${done} of ${plan.steps.length} tasks done`}
            className="text-xs font-semibold tabular-nums"
          >
            {Math.floor(share * 100)}%
          </span>
        </ProgressRing>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="truncate text-lg leading-tight font-semibold @3xl:text-xl" dir="auto">
            {name}
          </h2>
          <p className="truncate text-xs text-muted-foreground" dir="auto">
            {[KIND_NAMES[plan.kind], ...plan.tags].join(" · ")}
          </p>
          {plan.goal && (
            <p
              className="mt-1 hidden max-w-2xl text-sm text-pretty text-muted-foreground @2xl:line-clamp-2"
              dir="auto"
            >
              {plan.goal}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onPlay && (
            <Button size="sm" onClick={onPlay}>
              <Play />
              {plan.kind === "game" ? "Play" : "Open"}
            </Button>
          )}
          {onChange && <PlanMenu keeping={keeping} onChange={onChange} onRemove={onRemove} />}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        {children}
        <Freshness plan={plan} keeping={keeping} onChange={onChange} />
      </div>
    </header>
  );
}

function PlanMenu({
  keeping,
  onChange,
  onRemove,
}: {
  keeping: StudioPlanKeeping;
  onChange: Change;
  onRemove: (() => void) | undefined;
}) {
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="icon-sm" variant="outline" aria-label="More for the plan" />}
      >
        <Ellipsis />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem
          disabled={keeping.busySince !== undefined}
          onClick={() => void onChange({ op: "scan" })}
        >
          <ScanSearch />
          Scan project
        </MenuItem>
        <MenuCheckboxItem
          variant="switch"
          checked={keeping.isOn}
          onCheckedChange={(isOn) => void onChange({ op: "keep", isOn })}
        >
          Update automatically
        </MenuCheckboxItem>
        {onRemove && (
          <>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={onRemove}>
              <Trash2 />
              Remove the plan
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

export function Freshness({
  plan,
  keeping,
  onChange,
}: {
  plan: StudioPlan | null;
  keeping: StudioPlanKeeping;
  onChange: Change | undefined;
}) {
  const { busySince, problem } = keeping;
  if (busySince) {
    return (
      <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Spinner size="xs" aria-hidden />
        Reading what was made
      </span>
    );
  }
  if (problem) {
    return (
      <span className="flex max-w-full min-w-0 items-center gap-2 text-xs text-warning-foreground">
        <span className="line-clamp-2 min-w-0" dir="auto">
          {problem}
        </span>
        {onChange && (
          <InlineButton onClick={() => void onChange({ op: "scan" })}>Try again</InlineButton>
        )}
      </span>
    );
  }
  if (!plan?.checkedAt) return null;
  return (
    <span className="text-xs text-muted-foreground">
      Updated <RelativeTime timestamp={plan.checkedAt} />
    </span>
  );
}
