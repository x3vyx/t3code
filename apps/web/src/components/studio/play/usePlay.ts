import { useAtomValue } from "@effect/atom-react";
import type { StudioPlayState } from "@t3tools/client-runtime/state/gameStudio";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GamePlaySession, GamePlayTarget } from "@t3tools/contracts/gameStudio";
import { useMessages } from "gt-react";
import { useState } from "react";

import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

const NO_LINES: StudioPlayState["lines"] = [];

export const isActive = (session: GamePlaySession | null) =>
  session?.state === "running" || session?.state === "starting";

/** What one workspace runs, or ran last, and the commands that change it. */
export function usePlay(environmentId: EnvironmentId, cwd: string) {
  const m = useMessages();
  const [failure, setFailure] = useState("");
  const { data, error } = useEnvironmentQuery(studio.play({ environmentId, input: { cwd } }));
  const startPlay = useAtomCommand(studio.startPlay, { reportFailure: false });
  const stopPlay = useAtomCommand(studio.stopPlay, { reportFailure: false });
  return {
    session: data?.session ?? null,
    lines: data?.lines ?? NO_LINES,
    canRun: useAtomValue(studio.startPlay.permissionAtom(environmentId)),
    error: failure || error,
    /** Returns what runs once it does, or null when it could not start. */
    start: async (
      { id }: Pick<GamePlayTarget, "id">,
      restart = false,
    ): Promise<GamePlaySession | null> => {
      setFailure("");
      const result = await startPlay({
        environmentId,
        input: { cwd, targetId: id, ...(restart && { restart }) },
      });
      if (result._tag === "Success") return result.value;
      setFailure(formatEnvironmentQueryError(result.cause, m));
      return null;
    },
    stop: async () => {
      setFailure("");
      const result = await stopPlay({ environmentId, input: { cwd } });
      if (result._tag === "Failure") setFailure(formatEnvironmentQueryError(result.cause, m));
    },
  };
}
