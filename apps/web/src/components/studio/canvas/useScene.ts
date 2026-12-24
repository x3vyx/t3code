import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GameCanvasNode, GameStoryStep } from "@t3tools/contracts/gameStudio";

import { useQuietThreadShellSelector } from "~/state/entities";
import { nodesBeside, placeNodes } from "./boardLogic";
import { around, moved, type Box } from "./geometry";
import { CARD_WIDTH, cardOf } from "./stepCard";
import { latestStep, viewStory } from "./storyView";
import { useGame } from "./useGame";
import { useStory } from "./useStory";

const GAME_GAP = 28;
/** How far beside the chat's story things stand that belong to no request. */
const LOOSE_GAP = 160;

const titleOf = (shell: { readonly title: string } | null) => shell?.title ?? "";

function sceneOf(
  steps: ReadonlyArray<GameStoryStep>,
  nodes: ReadonlyArray<GameCanvasNode>,
  gameHeight: number | null,
  fontFamily: string,
  chatTitle: string,
) {
  const newest = steps.at(-1);
  const beside = new Map<string, ReadonlyArray<Box>>(nodesBeside(nodes));
  const gameRoom = newest &&
    gameHeight !== null && {
      x: 0,
      y: cardOf(newest, fontFamily).height + GAME_GAP,
      width: CARD_WIDTH,
      height: gameHeight,
    };
  if (newest && gameRoom) {
    beside.set(newest.id, [...(beside.get(newest.id) ?? []), gameRoom]);
  }
  const told = viewStory(steps, fontFamily, beside, chatTitle);
  const { boxes } = told;
  const gameBox = newest && gameRoom ? moved<Box>(gameRoom, boxes.get(newest.id)!) : null;
  const origin = { x: told.box ? told.box.x + told.box.width + LOOSE_GAP : 0, y: 0 };
  const settled = placeNodes(nodes, boxes, origin);
  const latest = latestStep(steps);
  const latestBox = latest ? boxes.get(latest.id)! : null;
  return {
    told,
    gameBox,
    /** Where things count from that belong to no request. */
    origin,
    /** The nodes at their places on the canvas. */
    settled,
    /** Around those that belong to no request, on a board that also has requests. */
    loose: told.box && around(settled.filter((node) => !node.anchorId)),
    /** The step where something happened last, */
    latest,
    latestBox,
    /** and what one wants to see with it. */
    focus: latestBox && (gameBox && latest === newest ? around([latestBox, gameBox]) : latestBox),
    everything: around([...boxes.values(), ...(gameBox ? [gameBox] : []), ...settled]),
  };
}

/** What is on a board and where: the chat's requests, its game, and what was put there. */
export function useScene({
  threadRef,
  cwd,
  isStory,
  nodes,
  fontFamily,
}: {
  threadRef: ScopedThreadRef;
  cwd: string;
  isStory: boolean;
  nodes: ReadonlyArray<GameCanvasNode>;
  fontFamily: string;
}) {
  const story = useStory(threadRef, cwd, isStory);
  const game = useGame(threadRef, cwd, story.steps);
  const chatTitle = useQuietThreadShellSelector(threadRef, titleOf);
  const scene = sceneOf(story.steps, nodes, game?.height ?? null, fontFamily, chatTitle);
  return { story, game, ...scene };
}
