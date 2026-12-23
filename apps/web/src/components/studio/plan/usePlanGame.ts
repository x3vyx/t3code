import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { StudioPlan } from "@t3tools/contracts/studioPlan";

import { useRightPanelStore } from "~/rightPanelStore";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { useEnvironmentQuery } from "~/state/query";
import { markRecent, playOrder, readRecent } from "../play/playModel";
import { useOpenGame } from "../play/useOpenGame";
import { usePlay } from "../play/usePlay";
import { isDone, playTargetOf } from "./planModel";

/** The game or app a plan is about: what an agent said came of it, or what the project has. */
export function usePlanGame(
  environmentId: EnvironmentId,
  root: string,
  threadRef: ScopedThreadRef,
  plan: StudioPlan | null,
) {
  const { start, canRun } = usePlay(environmentId, root);
  const { openBeside } = useOpenGame(threadRef);
  const named = plan ? playTargetOf(plan) : undefined;
  const isSearched = canRun && !named && (plan?.kind === "game" || plan?.kind === "app");
  const { data } = useEnvironmentQuery(
    isSearched
      ? revisionedQuery(
          studio.listPlay({ environmentId, input: { cwd: root } }),
          String(plan.steps.filter(isDone).length),
        )
      : null,
  );
  const [first] = playOrder(data?.targets ?? [], readRecent(environmentId, root));
  return {
    canRun,
    targetId: canRun ? (named ?? first?.id) : undefined,
    play: async (id: string) => {
      markRecent(environmentId, root, id);
      const session = await start({ id });
      // A page that belongs to a program runs with it, which Games knows how to do.
      if (!session) useRightPanelStore.getState().open(threadRef, "game-server");
      // A launcher opens its own page.
      else if (session.url && session.target?.kind !== "launcher") {
        await openBeside(session.url, session);
      }
    },
  };
}
