/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type {
  GameStudioPlanUpdateInput,
  StudioPlanKeeping,
  StudioPlanKind,
} from "@t3tools/contracts/studioPlan";
import { ScanSearch } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { KIND_ICONS } from "./disciplines";
import { KIND_NAMES } from "./planModel";
import { Freshness } from "./PlanHeader";
import { ProgressRing } from "./ProgressRing";
import { rowFocusClassName } from "./Section";

/** The short way of each kind, so someone who never made one sees what is ahead. */
const WAYS: Readonly<Record<StudioPlanKind, ReadonlyArray<string>>> = {
  game: ["Concept", "Prototype", "Alpha", "Beta", "Launch"],
  video: ["Script", "Footage", "Edit", "Sound", "Upload"],
  music: ["Melody", "Arrangement", "Mix", "Master", "Release"],
  art: ["Sketch", "Line art", "Color", "Details", "Export"],
  app: ["Idea", "Prototype", "First version", "Beta", "Launch"],
};
const KINDS: ReadonlyArray<StudioPlanKind> = ["game", "video", "music", "art", "app"];

/** Nothing to fill in: the plan comes from what the user asks for in a chat. */
export function EmptyPlan({
  guess,
  keeping,
  onChange,
}: {
  /** What the project looks like to be. Null when there is nothing in it to read yet. */
  guess: StudioPlanKind | null;
  keeping: StudioPlanKeeping;
  onChange: ((wanted: GameStudioPlanUpdateInput["change"]) => Promise<boolean>) | undefined;
}) {
  const isBusy = keeping.busySince !== undefined;
  const [shown, setShown] = useState<StudioPlanKind>(guess ?? "game");
  const way = WAYS[shown];
  return (
    <div className="@container m-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-10">
      <ol aria-hidden className="grid grid-cols-5">
        {way.map((name, index) => (
          <li key={name} className="relative flex min-w-0 flex-col items-center gap-2">
            {index < way.length - 1 && (
              <span className="absolute start-[calc(50%+1.5rem)] end-[calc(-50%+1.5rem)] top-5 h-0.5 rounded-full bg-foreground/10" />
            )}
            <ProgressRing
              share={index === 0 ? 0.3 : 0}
              className="size-10"
              arcClassName="stroke-info"
            >
              <span className="text-xs font-semibold text-muted-foreground tabular-nums">
                {index + 1}
              </span>
            </ProgressRing>
            <span className="text-center text-2xs text-balance text-muted-foreground @lg:text-xs">
              {name}
            </span>
          </li>
        ))}
      </ol>
      <div className="flex flex-col items-center gap-2 text-center">
        <h2 className="text-lg font-semibold text-balance">
          {isBusy
            ? "Reading your project"
            : guess
              ? "See how far this project is"
              : "Your plan writes itself"}
        </h2>
        <p className="max-w-md text-sm text-pretty text-muted-foreground">
          {isBusy
            ? "Everything it takes shows up here once that is done. You can go on with something else."
            : guess
              ? "A scan reads the files, writes down everything the project takes, and marks what is there and what is missing."
              : "Ask for what you want in the chat. Everything it takes shows up here, and gets checked off as it is made."}
        </p>
        {guess && onChange && !isBusy && (
          <span className="mt-2">
            <Button onClick={() => void onChange({ op: "scan" })}>
              <ScanSearch />
              Scan project
            </Button>
          </span>
        )}
        <Freshness plan={null} keeping={keeping} onChange={onChange} />
      </div>
      {onChange && !isBusy && (
        <section aria-label="Templates" className="flex flex-col gap-2.5">
          <h3 className="text-center text-xs text-muted-foreground">
            Or start from the full list of steps
          </h3>
          <ul className="grid grid-cols-5 gap-2">
            {KINDS.map((kind) => {
              const Icon = KIND_ICONS[kind];
              const show = () => setShown(kind);
              return (
                <li key={kind}>
                  <button
                    type="button"
                    className={cn(
                      "group/kind flex w-full cursor-pointer flex-col items-center gap-2 rounded-xl border bg-card px-1 py-3.5 text-xs font-medium hover:border-ring/50 hover:bg-accent @lg:py-4 @lg:text-sm",
                      rowFocusClassName,
                    )}
                    onMouseEnter={show}
                    onFocus={show}
                    onClick={() => void onChange({ op: "start", about: { kind } })}
                  >
                    <Icon
                      aria-hidden
                      className={cn(
                        "size-5",
                        shown === kind ? "text-info" : "text-muted-foreground",
                      )}
                    />
                    {KIND_NAMES[kind]}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
