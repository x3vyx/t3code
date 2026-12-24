import type { GameStoryStep } from "@t3tools/contracts/gameStudio";

import type { Box, Point } from "./geometry";
import { cardOf, entryOf, exitOf, type StepCard } from "./stepCard";
import { layoutStory, linePath, type StoryLayout, type Work } from "./storyLayout";
import { workTitle } from "./workTitle";

/** What one step took from another, as a line between their cards. */
export interface StoryLink {
  readonly from: string;
  readonly to: string;
  /** Whether it leads to what the step mainly goes on from. */
  readonly main: boolean;
  readonly path: string;
  readonly end: Point;
}

export interface StoryWork extends Work {
  readonly title: string;
  readonly first: GameStoryStep;
  readonly last: GameStoryStep;
}

/** A chat's story as it is drawn. */
export interface StoryView {
  readonly steps: ReadonlyArray<GameStoryStep>;
  readonly cards: ReadonlyMap<string, StepCard>;
  readonly boxes: StoryLayout["cards"];
  readonly works: ReadonlyArray<StoryWork>;
  readonly links: ReadonlyArray<StoryLink>;
  readonly box: Box | null;
}

const NOTHING_BESIDE: ReadonlyArray<Box> = [];

export function viewStory(
  steps: ReadonlyArray<GameStoryStep>,
  fontFamily: string,
  beside: ReadonlyMap<string, ReadonlyArray<Box>>,
  chatTitle: string,
): StoryView {
  const cards = new Map(steps.map((step) => [step.id, cardOf(step, fontFamily)]));
  const layout = layoutStory(
    steps.map((step) => ({
      id: step.id,
      day: new Date(step.startedAt).toDateString(),
      sources: step.sources.map(({ stepId }) => stepId),
      size: cards.get(step.id)!,
      beside: beside.get(step.id) ?? NOTHING_BESIDE,
    })),
  );
  const boxes = layout.cards;
  const links = steps.flatMap((step) =>
    step.sources.flatMap(({ stepId, result }, index): StoryLink[] => {
      const [from, to] = [boxes.get(stepId), boxes.get(step.id)!];
      if (!from) return [];
      const entry = entryOf(cards.get(step.id)!);
      const exit = exitOf(cards.get(stepId)!, result);
      const main = index === 0;
      const route = (main && layout.routes.get(step.id)) || { level: 0 };
      return [
        {
          from: stepId,
          to: step.id,
          main,
          path: linePath(from, exit, to, entry, route),
          end: { x: to.x + (route === "below" ? exit : entry).x, y: to.y },
        },
      ];
    }),
  );
  return {
    steps,
    cards,
    boxes,
    works: layout.works.map((work) => {
      const own = work.steps.map((id) => cards.get(id)!.step);
      // A chat about one thing is already called after it.
      const title = (layout.works.length === 1 && chatTitle) || workTitle(own);
      return { ...work, title, first: own[0]!, last: own.at(-1)! };
    }),
    links,
    box: layout.box,
  };
}

/** The step where something happened last. A helper can finish an older one after a newer one. */
export function latestStep(steps: ReadonlyArray<GameStoryStep>): GameStoryStep | undefined {
  const at = ({ endedAt, startedAt }: GameStoryStep) => Date.parse(endedAt ?? startedAt);
  return steps.reduce<GameStoryStep | undefined>(
    (latest, step) => (latest && at(latest) > at(step) ? latest : step),
    undefined,
  );
}

/** A step with what it goes back to, up to the first request, and what goes on from it. */
export function pathThrough({ cards, links }: StoryView, id: string): ReadonlySet<string> {
  const path = new Set<string>();
  let at: string | undefined = id;
  while (at !== undefined && !path.has(at)) {
    path.add(at);
    at = cards.get(at)?.step.sources[0]?.stepId;
  }
  for (const { from, to } of links) {
    if (from === id) path.add(to);
    else if (to === id) path.add(from);
  }
  return path;
}

/**
 * The card one would call next in a direction: up is what a step goes on from and down what goes on
 * from it. Otherwise it is one that is near, and not far off to the side.
 */
export function nextCard(
  { boxes, cards, links }: StoryView,
  id: string,
  { x, y }: Point,
): string | null {
  const from = boxes.get(id)!;
  if (y < 0) {
    const source = cards.get(id)?.step.sources[0]?.stepId;
    if (source !== undefined && boxes.has(source)) return source;
  }
  if (y > 0) {
    const next = links.filter((link) => link.main && link.from === id).map(({ to }) => to);
    const goesOn = next.find((to) => boxes.get(to)!.x === from.x) ?? next.at(-1);
    if (goesOn !== undefined) return goesOn;
  }
  let best: string | null = null;
  let least = Infinity;
  for (const [other, box] of boxes) {
    const dx = box.x + box.width / 2 - from.x - from.width / 2;
    const dy = box.y + box.height / 2 - from.y - from.height / 2;
    const ahead = dx * x + dy * y;
    const aside = Math.abs(dx * y) + Math.abs(dy * x);
    if (ahead > 1 && ahead + 2 * aside < least) {
      least = ahead + 2 * aside;
      best = other;
    }
  }
  return best;
}
