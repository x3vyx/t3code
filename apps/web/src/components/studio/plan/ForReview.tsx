/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import type { StudioPlanStep } from "@t3tools/contracts/studioPlan";
import { useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button, InlineButton } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { isSmallPicture } from "../assets/assetModel";
import { AssetThumbnail } from "../assets/AssetThumbnail";
import { SoundRow } from "../assets/SoundRow";
import { usePlanContext } from "./planContext";
import { isPictured, PlanFile, StepPicture } from "./PlanFile";
import { filesOf, inReview } from "./planModel";
import { rowFocusClassName, Section } from "./Section";
import { StepMenu } from "./StepMenu";
import { useStepActions } from "./useStepActions";

const SHOWN = 2;
const THEIRS_SHOWN = 3;
/** About how wide a waveform is here, for as many bars as fit. */
const SOUND_WIDTH = 480;

/** What to show for a step that waits, with what is new in it first. */
const reviewFiles = (step: StudioPlanStep) => [
  ...new Set([...inReview(step).flatMap(({ file }) => file ?? []), ...filesOf(step)]),
];

/** What agents made and the user has not seen yet, as large as the page allows. */
export function ForReview({ steps }: { steps: ReadonlyArray<StudioPlanStep> }) {
  const { files } = usePlanContext();
  const [isWhole, setIsWhole] = useState(false);
  if (steps.length === 0) return null;
  const waiting = steps.map((step) => {
    const seen = reviewFiles(step).map((path) => files.get(path));
    const isSeen = (asset: GameAssetEntry | undefined) =>
      asset !== undefined && asset.kind !== "data" && asset.kind !== "font";
    return { step, asset: seen.find(isSeen) };
  });
  // A sound, or what has nothing to look at, makes a line of its own below the pictures.
  const sorted = waiting.toSorted(
    (a, b) => Number(!isPictured(a.asset)) - Number(!isPictured(b.asset)),
  );
  const shown = isWhole ? sorted : sorted.slice(0, SHOWN);
  const pictures = shown.filter(({ asset }) => isPictured(asset)).length;
  return (
    <Section
      title="Waiting for your review"
      className="@5xl:col-span-3"
      count={steps.length}
      action={
        steps.length > SHOWN && (
          <span className="text-xs">
            <InlineButton tone="muted" onClick={() => setIsWhole(!isWhole)}>
              {isWhole ? "Show less" : `Show all ${steps.length}`}
            </InlineButton>
          </span>
        )
      }
    >
      <ul className="grid gap-3 @xl:grid-cols-2">
        {shown.map(({ step, asset }, index) => (
          <ReviewCard
            key={step.id}
            step={step}
            asset={asset}
            // Without a neighbor it takes the whole width.
            isWide={index === 0 && pictures % 2 === 1}
          />
        ))}
      </ul>
    </Section>
  );
}

function ReviewCard({
  step,
  asset,
  isWide,
}: {
  step: StudioPlanStep;
  asset: GameAssetEntry | undefined;
  isWide: boolean;
}) {
  const { onOpenFile, onSelect } = usePlanContext();
  const { actions } = useStepActions(step);
  const isSound = asset?.kind === "audio";
  const names = inReview(step)
    .map(({ name }) => name)
    .join(", ");
  const [approve, change, ...others] = actions;
  const first = reviewFiles(step)[0];
  return (
    <li
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border bg-card",
        (isWide || isSound || !asset) && "@xl:col-span-2",
      )}
    >
      {isSound && (
        <div className="flex items-center gap-3 border-b bg-foreground/3 p-3.5">
          <StepPicture step={step} className="size-13 shrink-0 rounded-lg" />
          <div className="h-13 min-w-0 flex-1">
            <SoundRow
              asset={asset}
              width={SOUND_WIDTH}
              onOpen={() => onOpenFile(asset.relativePath)}
              onSelect={() => onOpenFile(asset.relativePath)}
            />
          </div>
        </div>
      )}
      {asset && !isSound && (
        <button
          type="button"
          aria-label={`Open ${asset.name}`}
          className={cn(
            "group/thumb relative block aspect-video w-full cursor-pointer overflow-hidden bg-foreground/5 outline-none -outline-offset-2 outline-ring *:absolute *:inset-0 focus-visible:outline-2",
            isWide && "@xl:aspect-21/9",
          )}
          onClick={() => onOpenFile(asset.relativePath)}
        >
          {asset.kind === "image" && !isSmallPicture(asset) && (
            <span aria-hidden className="scale-125 opacity-50 blur-xl">
              <AssetThumbnail asset={asset} fit="cover" />
            </span>
          )}
          {/* All of it, since the user judges the whole picture. */}
          <AssetThumbnail asset={asset} fit="contain" width={360} />
        </button>
      )}
      <div
        className={cn(
          "flex flex-1 flex-col gap-3 p-3.5",
          (isWide || isSound || !asset) && "@xl:flex-row @xl:items-center",
        )}
      >
        {!asset && first && <PlanFile path={first} className="h-10 w-14" />}
        <button
          type="button"
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-sm text-start",
            rowFocusClassName,
          )}
          onClick={(event) => onSelect({ stepId: step.id, anchor: event.currentTarget })}
        >
          <span className="max-w-full text-sm font-semibold wrap-anywhere" dir="auto">
            {step.title}
            {names && <span className="font-normal text-muted-foreground"> · {names}</span>}
          </span>
          {(step.note ?? step.why) && (
            <span className="line-clamp-2 text-xs text-pretty text-muted-foreground" dir="auto">
              {step.note ?? step.why}
            </span>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-1.5">
          {approve && (
            <Button size="sm" onClick={approve.run}>
              <approve.icon />
              {approve.label}
            </Button>
          )}
          {change && (
            <Button size="sm" variant="outline" onClick={change.run}>
              {change.label}
            </Button>
          )}
          {others.length > 0 && <StepMenu step={step} actions={others} />}
        </div>
      </div>
    </li>
  );
}

/** What no agent can do, such as asking a friend to play. */
export function OnlyYou({ steps }: { steps: ReadonlyArray<StudioPlanStep> }) {
  const [isWhole, setIsWhole] = useState(false);
  if (steps.length === 0) return null;
  const shown = isWhole ? steps : steps.slice(0, THEIRS_SHOWN);
  return (
    <Section
      title="Only you can do this"
      count={steps.length}
      action={
        steps.length > THEIRS_SHOWN && (
          <span className="text-xs">
            <InlineButton tone="muted" onClick={() => setIsWhole(!isWhole)}>
              {isWhole ? "Show less" : `Show all ${steps.length}`}
            </InlineButton>
          </span>
        )
      }
    >
      <ul className="flex flex-col rounded-xl border bg-card px-3.5">
        {shown.map((step) => (
          <Theirs key={step.id} step={step} />
        ))}
      </ul>
    </Section>
  );
}

function Theirs({ step }: { step: StudioPlanStep }) {
  const { onSelect } = usePlanContext();
  const { actions } = useStepActions(step);
  const [first] = filesOf(step);
  return (
    <li className="flex flex-col gap-2.5 border-t py-3 first:border-t-0">
      <div className="flex items-start gap-3">
        <button
          type="button"
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 rounded-sm text-start",
            rowFocusClassName,
          )}
          onClick={(event) => onSelect({ stepId: step.id, anchor: event.currentTarget })}
        >
          <span className="flex max-w-full items-center gap-2 text-sm font-medium">
            <span className="truncate" dir="auto">
              {step.title}
            </span>
            <Badge variant="warning" size="sm">
              You
            </Badge>
          </span>
          <span className="line-clamp-2 text-xs text-pretty text-muted-foreground" dir="auto">
            {step.note ?? step.why}
          </span>
        </button>
        {first && <PlanFile path={first} className="h-10 w-14" />}
      </div>
      <div className="flex gap-1.5">
        {actions.slice(0, 2).map(({ label, run }, index) => (
          <Button key={label} size="xs" variant={index === 0 ? "secondary" : "ghost"} onClick={run}>
            {label}
          </Button>
        ))}
      </div>
    </li>
  );
}
