/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GameStoryResult, GameStoryStep } from "@t3tools/contracts/gameStudio";
import { Pause, Play } from "lucide-react";
import { memo } from "react";

import { ThreadDetailsSection } from "~/components/chat/ThreadDetailsSection";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useRightPanelStore } from "~/rightPanelStore";
import { studioMediaUrl } from "~/state/gameStudio";
import { useSoundState } from "../assets/soundPlayer";
import { StudioContext, useStudio } from "../assets/studioContext";
import { useHoverPlay } from "../assets/useHoverPlay";
import { useViewOnlyStudio } from "../assets/useViewOnlyStudio";
import { madeResults } from "../canvas/stepCard";
import { ResultThumbnail, useResultMedia } from "../canvas/StoryTile";
import { useStory } from "../canvas/useStory";
import { openInStudio } from "../openInStudio";
import { MADE_IN_CHAT } from "./detailsCopy";

/** What a glance needs. The canvas has the rest of a long chat. */
const TURNS_READ = 20;
const TILES_SHOWN = 6;

function newestResults(steps: ReadonlyArray<GameStoryStep>) {
  const newest = new Map<string, GameStoryResult>();
  for (const step of steps.toReversed()) {
    for (const result of madeResults(step)) {
      const { relativePath } = result.asset;
      if (!newest.has(relativePath)) newest.set(relativePath, result);
    }
  }
  return [...newest.values()];
}

/** The newest pictures, videos and sounds of a chat, each a click away from its large view. */
export const MadeInChat = memo(function MadeInChat({
  environmentId,
  threadId,
  cwd,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  cwd: string;
}) {
  const threadRef = scopeThreadRef(environmentId, threadId);
  const { steps } = useStory(threadRef, cwd, true, TURNS_READ);
  const results = newestResults(steps);
  if (results.length === 0) return null;
  return <Shelf threadRef={threadRef} cwd={cwd} results={results.slice(0, TILES_SHOWN)} />;
});

function Shelf({
  threadRef,
  cwd,
  results,
}: {
  threadRef: ScopedThreadRef;
  cwd: string;
  results: ReadonlyArray<GameStoryResult>;
}) {
  const studio = useViewOnlyStudio(threadRef.environmentId, cwd);
  const openCanvas = () => useRightPanelStore.getState().open(threadRef, "canvas");
  return (
    <StudioContext value={studio}>
      <ThreadDetailsSection
        headingId="thread-details-made-heading"
        title={MADE_IN_CHAT}
        separated={false}
        actions={
          <Button variant="ghost-muted" size="micro" onClick={openCanvas}>
            See all
          </Button>
        }
      >
        <ul className="grid grid-cols-3 gap-1.5 px-2.5 pb-1">
          {results.map((result) => {
            const { kind, relativePath } = result.asset;
            const Tile = kind === "audio" ? SoundTile : PictureTile;
            return (
              <li key={relativePath} className="aspect-4/3">
                <Tile
                  result={result}
                  // The library has no file from outside the project.
                  onOpen={() =>
                    result.mediaUrl ? openCanvas() : openInStudio(threadRef, relativePath)
                  }
                />
              </li>
            );
          })}
        </ul>
      </ThreadDetailsSection>
    </StudioContext>
  );
}

const tileClassName =
  "group/thumb relative block size-full cursor-pointer overflow-hidden rounded-lg bg-foreground/5 outline-none -outline-offset-2 outline-ring hover:brightness-110 focus-visible:outline-2";

interface TileProps {
  readonly result: GameStoryResult;
  readonly onOpen: () => void;
}

function PictureTile({ result, onOpen }: TileProps) {
  const { kind, name } = result.asset;
  const { playing, stopPlaying, hoverHandlers } = useHoverPlay(result.asset);
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          data-small
          aria-label={`Open ${name}`}
          className={tileClassName}
          {...hoverHandlers}
          onClick={() => {
            stopPlaying();
            onOpen();
          }}
        />
      }
      label={name}
    >
      <ResultThumbnail result={result} fit="cover" playing={playing} />
      {kind === "video" && !playing && (
        <span className="absolute end-1 bottom-1 grid size-4 place-items-center rounded-full bg-black/60">
          <Play aria-hidden className="size-2 fill-white text-white" />
        </span>
      )}
    </SharedTooltipTrigger>
  );
}

/** A sound says more when it plays than when it opens. */
function SoundTile({ result, onOpen }: TileProps) {
  const { sounds } = useStudio();
  const media = useResultMedia(result);
  const { modifiedAt, name, relativePath } = result.asset;
  const { playing } = useSoundState(sounds, relativePath);
  const Icon = playing ? Pause : Play;
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={playing ? `Pause ${name}` : `Play ${name}`}
          className={tileClassName}
          onClick={() => {
            if (playing || !media) sounds.pause();
            else {
              const url = studioMediaUrl(media, "file", relativePath, modifiedAt);
              sounds.play(result.asset, url, { onUnsupported: onOpen });
            }
          }}
        />
      }
      label={name}
    >
      <span className="flex size-full flex-col items-center justify-center gap-1.5 px-1.5 text-muted-foreground group-hover/thumb:text-foreground">
        <Icon aria-hidden className="size-4 shrink-0 fill-current" />
        <span className="max-w-full truncate text-2xs leading-none">
          {name.replace(/\.[^.]+$/, "")}
        </span>
      </span>
    </SharedTooltipTrigger>
  );
}
