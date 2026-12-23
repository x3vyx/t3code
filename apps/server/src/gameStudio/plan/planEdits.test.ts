import type { StudioPlan, StudioPlanAbout, StudioPlanEdit } from "@t3tools/contracts/studioPlan";
import { describe, expect, it } from "vite-plus/test";

import { editPlan, growPlan, startPlan } from "./planEdits.ts";

const about: StudioPlanAbout = {
  kind: "game",
  size: "small",
  genre: "platformer",
  name: "Pond Hopper",
  goal: "A frog hops home.",
  characters: ["Frog", "Crow"],
  places: ["Pond"],
};
const context = { now: "2026-12-23T00:00:00.000Z", findFile: (written: string) => written };

const change = (plan: StudioPlan, edit: StudioPlanEdit) => editPlan(plan, edit, context);
const stepOf = ({ steps }: StudioPlan, title: string) => steps.find((step) => step.title === title);
const partsOf = (plan: StudioPlan, title: string) =>
  Object.fromEntries((stepOf(plan, title)?.parts ?? []).map(({ name, status }) => [name, status]));

describe("editPlan", () => {
  it("keeps what an agent did not name open in a character it calls done", () => {
    const plan = startPlan(about, context);

    const unnamed = change(plan, { done: ["Frog"] });
    expect(stepOf(unnamed.plan, "Frog")?.status).toBe("todo");
    expect(unnamed.problems.join(" ")).toContain("Frog: all");

    const named = change(plan, { done: ["Frog: Model or sprite, Animations"] });
    expect(stepOf(named.plan, "Frog")?.status).toBe("todo");
    expect(partsOf(named.plan, "Frog")).toMatchObject({
      "Model or sprite": "done",
      Animations: "done",
      SFX: "todo",
    });
  });

  it("finds a step by the line an agent copied from the plan", () => {
    const plan = startPlan(about, context);
    const outcome = change(plan, {
      done: [
        "Playable build | It starts with one click, every time",
        "Prototype: Camera (0 of 2 parts; to do: Follows the action, Never gets stuck)",
      ],
    });
    expect(outcome.problems).toEqual([]);
    expect(stepOf(outcome.plan, "Playable build")?.status).toBe("done");
    expect(stepOf(outcome.plan, "Camera")?.status).toBe("done");
  });

  it("shows a file beside the step it is of, and says when it is of none", () => {
    const plan = startPlan(about, context);
    const outcome = change(plan, {
      done: ["Frog: Model or sprite", "Crow: Model or sprite"],
      files: ["art/frog.png", "art/crow.png", "art/tile.png"],
    });
    expect(stepOf(outcome.plan, "Frog")?.parts?.[0]?.file).toBe("art/frog.png");
    expect(stepOf(outcome.plan, "Crow")?.parts?.[0]?.file).toBe("art/crow.png");
    expect(outcome.problems.join(" ")).toContain("art/tile.png");
  });

  it("brings back what was not needed as it was, and never adds it by itself", () => {
    const made = change(startPlan(about, context), { done: ["Crow: Model or sprite"] }).plan;
    const without = change(made, {
      steps: [{ id: "Crow", status: "notNeeded", note: "The pond is calm." }],
    }).plan;
    expect(stepOf(without, "Crow")).toBeUndefined();
    expect(without.notNeeded).toMatchObject([{ title: "Crow", note: "The pond is calm." }]);

    const whole = growPlan(without, context);
    expect(whole.steps.length).toBeGreaterThan(without.steps.length);
    expect(stepOf(whole, "Crow")).toBeUndefined();

    const back = change(whole, { todo: ["Crow"] }).plan;
    expect(back.notNeeded).toBeUndefined();
    expect(partsOf(back, "Crow")["Model or sprite"]).toBe("done");
  });

  it("takes parts out of a step, and never the whole step for them", () => {
    const plan = startPlan(about, context);
    const outcome = change(plan, {
      steps: [
        { id: "Frog: SFX, Animations", status: "notNeeded" },
        { id: "Toad", status: "notNeeded" },
      ],
    });
    expect(partsOf(outcome.plan, "Frog")).toMatchObject({
      "Model or sprite": "todo",
      Animations: "notNeeded",
      SFX: "notNeeded",
    });
    expect(outcome.problems.join(" ")).toContain("Toad");
  });
});
