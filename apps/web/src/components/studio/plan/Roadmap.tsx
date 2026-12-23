/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { Layers } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { ForReview, OnlyYou } from "./ForReview";
import { Milestones, MilestoneTasks } from "./Milestones";
import { NowCards } from "./NowCards";
import { Pieces } from "./Pieces";
import { usePlanContext } from "./planContext";
import { stepsForUser } from "./planModel";
import { UpNext } from "./UpNext";

/** Where the project is, what goes on right now, and the whole way ahead. */
export function Roadmap({
  running,
  onGrow,
}: {
  running: ReadonlyArray<EnvironmentThreadShell>;
  onGrow: (() => void) | undefined;
}) {
  const { plan, progress } = usePlanContext();
  const { phases, now } = progress;
  const [chosenId, setChosenId] = useState<string | null>(null);
  const current = now ?? phases.at(-1);
  const chosen = phases.find(({ phase }) => phase.id === chosenId) ?? current;
  const waiting = plan.steps.filter(({ status }) => status === "review");
  const isBusy = running.length > 0;
  const hasReview = waiting.length > 0;
  const milestones = chosen && (
    <Milestones chosen={chosen} isOpen={chosen !== current} onChoose={setChosenId} />
  );
  if (chosen && current && chosen !== current) {
    return (
      <div className="flex flex-col">
        {milestones}
        <MilestoneTasks
          key={chosen.phase.id}
          progress={chosen}
          back={{ name: current.phase.name, run: () => setChosenId(null) }}
        />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-8">
      {/* Below the line is room for the tip that points at the tasks of another milestone. */}
      {milestones && <div className="-mb-4">{milestones}</div>}
      {isBusy && (
        <div className="grid gap-3 @5xl:grid-cols-2 @5xl:*:last:odd:col-span-2">
          <NowCards running={running} />
        </div>
      )}
      <div
        className={cn(
          "flex flex-col gap-8 not-has-[section]:hidden",
          hasReview && "@5xl:grid @5xl:grid-cols-5 @5xl:items-start @5xl:gap-6",
        )}
      >
        <ForReview steps={waiting} />
        <div
          className={cn(
            "flex min-w-0 flex-col gap-8 not-has-[section]:hidden",
            hasReview
              ? "@5xl:col-span-2 @5xl:gap-6"
              : "@4xl:grid @4xl:auto-cols-fr @4xl:grid-flow-col @4xl:items-start @4xl:gap-6",
          )}
        >
          <OnlyYou steps={stepsForUser(progress)} />
          <UpNext isBusy={isBusy} />
        </div>
      </div>
      {current ? <MilestoneTasks progress={current} /> : <Pieces />}
      {plan.size === "small" && onGrow && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border bg-card p-4">
          <Layers aria-hidden className="size-5 shrink-0 text-muted-foreground" />
          <div className="min-w-48 flex-1">
            <h3 className="text-sm font-semibold">Going all the way?</h3>
            <p className="text-xs text-pretty text-muted-foreground">
              This is the short plan. The full one adds more content, testing with players, a store
              page and a launch.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={onGrow}>
            Plan the full production
          </Button>
        </div>
      )}
    </div>
  );
}
