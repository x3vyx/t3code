import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { useRightPanelStore } from "~/rightPanelStore";
import { Notice } from "../StudioControls";
import { PlayingCard } from "./PlayingCard";
import { useOpenGame } from "./useOpenGame";
import { usePlay } from "./usePlay";

/** The game of a canvas board: what the Games panel runs, or the way there. */
export function PlayNode({
  environmentId,
  cwd,
  threadRef,
}: {
  environmentId: EnvironmentId;
  cwd: string;
  threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const play = usePlay(environmentId, cwd);
  const { openBeside } = useOpenGame(threadRef);
  const { session } = play;
  const target = session?.target;
  return (
    <>
      {session && target ? (
        <PlayingCard
          environmentId={environmentId}
          session={session}
          mediaBase={null}
          canRun={play.canRun}
          onOpen={(url) => void openBeside(url, session)}
          onStart={(restart) => void play.start(target, restart)}
          onStop={() => void play.stop()}
        />
      ) : (
        <div className="p-3">
          <Button
            size="sm"
            variant="outline"
            onClick={() => useRightPanelStore.getState().open(threadRef, "game-server")}
          >
            {gt`Choose what to play`}
          </Button>
        </div>
      )}
      <Notice message={play.error} />
    </>
  );
}
