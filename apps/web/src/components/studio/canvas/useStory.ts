import type { StudioStoryState } from "@t3tools/client-runtime/state/gameStudio";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GameStoryStep } from "@t3tools/contracts/gameStudio";
import { useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { resolveThreadDetailRef, useQuietThreadShell } from "~/state/entities";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { useEnvironmentQuery } from "~/state/query";

const FIRST_TURNS = 120;
const MOST_TURNS = 2_000;
const NO_STEPS: ReadonlyArray<GameStoryStep> = [];

/** What a chat asked for and what came of it, kept up to date. */
export function useStory(
  threadRef: ScopedThreadRef,
  cwd: string,
  isShown: boolean,
  firstTurns = FIRST_TURNS,
) {
  const { environmentId, threadId } = threadRef;
  // Asked about a chat that is not sent yet, the server would take it for deleted.
  const waitForShell = useComposerDraftStore(
    (store) => store.getDraftSessionByRef(threadRef) !== null,
  );
  const shellExists = useQuietThreadShell(threadRef) !== null;
  const isAsked =
    isShown && resolveThreadDetailRef(threadRef, { shellExists, waitForShell }) !== null;
  const [limit, setLimit] = useState(firstTurns);
  const { data, error } = useEnvironmentQuery(
    isAsked ? studio.story({ environmentId, input: { cwd, threadId, limit } }) : null,
  );
  /** Stays on screen while more of the chat is read. */
  const [last, setLast] = useState<StudioStoryState | null>(null);
  if (data?.steps && data !== last) setLast(data);
  const told = data?.steps ? data : last;
  return {
    steps: told?.steps ?? NO_STEPS,
    isLoading: isAsked && !told && !error,
    isLoadingEarlier: told !== null && data?.steps == null && !error,
    error,
    showEarlier:
      told?.earlier && limit < MOST_TURNS
        ? () => setLimit((turns) => Math.min(MOST_TURNS, turns * 4))
        : null,
  };
}
