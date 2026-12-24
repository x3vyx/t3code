import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { Play } from "lucide-react";

import { Button } from "~/components/ui/button";
import { PlayingCard } from "../play/PlayingCard";
import { PLAY_KINDS } from "../play/playModel";
import { TargetIcon } from "../play/TargetIcon";
import { isActive } from "../play/usePlay";
import { Notice } from "../StudioControls";
import { rem, type Box } from "./geometry";
import { ResultThumbnail } from "./StoryTile";
import type { Game } from "./useGame";

/** What the chat builds, ready to play, below the newest request. */
export function GameCard({
  environmentId,
  game: { canRun, cover, error, mediaBase, session, show, start, stop, target },
  box,
  onShowAll,
}: {
  environmentId: EnvironmentId;
  game: Game;
  box: Box;
  onShowAll: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const active = isActive(session);
  const play = () => (session?.url && active ? show(session.url) : void start(target));
  return (
    <section
      aria-label={target.name}
      className="absolute overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm/5"
      style={{ left: rem(box.x), top: rem(box.y), width: rem(box.width) }}
    >
      {cover && (
        <button
          type="button"
          aria-label={gt`Play ${{ name: target.name }}`}
          disabled={!canRun}
          className="group/cover relative block aspect-video w-full cursor-pointer overflow-hidden bg-foreground/5 outline-none -outline-offset-2 outline-ring focus-visible:outline-2 disabled:pointer-events-none"
          onClick={play}
        >
          <ResultThumbnail result={cover} fit="cover" width={box.width} />
          {!active && canRun && (
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid size-14 place-items-center rounded-full bg-black/65 text-white group-hover/cover:bg-black/80">
                <Play className="size-6 translate-x-0.5 fill-current" />
              </span>
            </span>
          )}
        </button>
      )}
      {session && session.state !== "stopped" ? (
        <PlayingCard
          environmentId={environmentId}
          session={session}
          mediaBase={mediaBase}
          canRun={canRun}
          onOpen={show}
          onStart={(restart) => void start(target, restart)}
          onStop={stop}
        />
      ) : (
        <div className="flex flex-col gap-2.5 p-3">
          <div className="flex min-w-0 items-center gap-3">
            <TargetIcon key={target.id} target={target} mediaBase={mediaBase} />
            <div className="min-w-0 flex-1">
              <p dir="auto" className="truncate text-sm font-medium">
                {target.name}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {m(PLAY_KINDS[target.kind].label)}
              </p>
            </div>
          </div>
          <div className="flex gap-1.5">
            <Button size="sm" disabled={!canRun} onClick={play}>
              <Play />
              {gt({ context: "verb, play a game" })`Play`}
            </Button>
            <Button size="sm" variant="ghost" onClick={onShowAll}>
              {gt`All games`}
            </Button>
          </div>
        </div>
      )}
      <Notice message={error} />
    </section>
  );
}
