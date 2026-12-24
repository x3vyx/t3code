import { expect, it } from "vite-plus/test";

import { overlaps } from "./geometry";
import { layoutStory, type LayoutStep, type StoryLayout } from "./storyLayout";

const step = (id: string, day: string, height: number, ...sources: string[]): LayoutStep => ({
  id,
  day,
  sources,
  size: { width: 340, height },
  beside: [],
});

it("moves no request when the chat goes on, and covers none with another", () => {
  const steps = [
    step("first", "Mon", 300),
    step("next", "Mon", 300, "first"),
    step("back to the first", "Mon", 300, "first"),
    step("too tall to go below", "Mon", 1_900, "next"),
    step("a new day", "Tue", 300, "too tall to go below"),
    step("from the second branch", "Tue", 300, "back to the first"),
    step("from the first again", "Tue", 300, "first"),
  ];
  let before: StoryLayout["cards"] = new Map();
  for (const [index, { id }] of steps.entries()) {
    const { cards } = layoutStory(steps.slice(0, index + 1));
    for (const [earlier, card] of before) {
      expect(cards.get(earlier)).toEqual(card);
      expect(overlaps(card, cards.get(id)!)).toBe(false);
    }
    before = cards;
  }
});
