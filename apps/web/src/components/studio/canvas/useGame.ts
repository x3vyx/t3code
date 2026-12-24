import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GamePlayTarget, GameStoryStep } from "@t3tools/contracts/gameStudio";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { useEnvironmentQuery } from "~/state/query";
import { usePreparedConnection } from "~/state/session";
import { markRecent, playOrder, readRecent } from "../play/playModel";
import { useOpenGame } from "../play/useOpenGame";
import { isActive, usePlay } from "../play/usePlay";
import { CARD_WIDTH, madeResults } from "./stepCard";

const COVER_HEIGHT = Math.round((CARD_WIDTH * 9) / 16);
const CONTROLS_HEIGHT = 112;

/** Whether the chat works on more than pictures, videos and sounds. */
const buildsSomething = (steps: ReadonlyArray<GameStoryStep>) =>
  steps.some((step) => step.changedFiles > 0 && madeResults(step).length === 0);

/** The newest picture of the game itself, as wide as a screen. */
function coverOf(steps: ReadonlyArray<GameStoryStep>) {
  for (const { results } of steps.toReversed()) {
    const cover = results.findLast(
      ({ asset: { dimensions, kind } }) =>
        (kind === "image" || kind === "video") &&
        dimensions !== undefined &&
        dimensions.width / dimensions.height > 1.3 &&
        dimensions.width / dimensions.height < 2.5,
    );
    if (cover) return cover;
  }
  return null;
}

/** The game that belongs to a chat: what runs in its project, or what was made or played last. */
export function useGame(
  threadRef: ScopedThreadRef,
  cwd: string,
  steps: ReadonlyArray<GameStoryStep>,
) {
  const { environmentId } = threadRef;
  const play = usePlay(environmentId, cwd);
  const { openBeside } = useOpenGame(threadRef);
  const { session } = play;
  const active = isActive(session);
  const isWanted = active || buildsSomething(steps);
  const newest = steps.at(-1);
  const list = useEnvironmentQuery(
    isWanted
      ? revisionedQuery(
          studio.listPlay({ environmentId, input: { cwd } }),
          `${newest?.id}\0${newest?.state}`,
        )
      : null,
  );
  const connection = usePreparedConnection(environmentId);
  const recent = readRecent(environmentId, cwd);
  const target = active ? session?.target : playOrder(list.data?.targets ?? [], recent)[0];
  if (!isWanted || !target) return null;
  const cover = coverOf(steps);
  return {
    target,
    /** What it does now, or how its last run ended. */
    session: session?.target?.id === target.id ? session : null,
    canRun: play.canRun,
    error: play.error,
    cover,
    /** What its card takes up. */
    height: CONTROLS_HEIGHT + (cover ? COVER_HEIGHT : 0),
    mediaBase:
      list.data && connection._tag === "Some"
        ? resolveAssetUrl(connection.value.httpBaseUrl, list.data.mediaUrl)
        : null,
    start: async (what: GamePlayTarget, restart = false) => {
      markRecent(environmentId, cwd, what.id);
      const started = await play.start(what, restart);
      // A launcher opens its own page.
      if (started?.url && what.kind !== "launcher") await openBeside(started.url, started);
    },
    stop: () => void play.stop(),
    show: (url: string) => session && void openBeside(url, session),
  };
}

export type Game = NonNullable<ReturnType<typeof useGame>>;
