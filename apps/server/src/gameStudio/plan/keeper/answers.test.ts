import type { StudioPlanEdit } from "@t3tools/contracts/studioPlan";
import { describe, expect, it } from "vite-plus/test";

import { editPlan, startPlan } from "../planEdits.ts";
import { parseAbout, parseMarks, parseWithout } from "./answers.ts";
import { outlinePlan } from "./outline.ts";

const plan = startPlan(
  {
    kind: "game",
    size: "small",
    genre: "platformer",
    name: "Pond Hopper",
    goal: "A frog hops home.",
    characters: ["Frog", "Crow"],
  },
  { now: "2026-12-23T00:00:00.000Z", findFile: () => null },
);
const outline = outlinePlan(plan);
const numberOf = (title: string) => outline.tasks.findIndex((task) => task.title === title) + 1;
const editsOf = (answer: string, isNew = false) => {
  const { steps = [], ...about } = parseMarks(answer, plan, outline, isNew);
  const titleOf = (id: string | undefined) => plan.steps.find((step) => step.id === id)?.title;
  const edits: Record<string, NonNullable<StudioPlanEdit["steps"]>[number] | undefined> =
    Object.fromEntries(steps.map((step) => [titleOf(step.id) ?? step.title, step]));
  return { about, steps: edits };
};

describe("parseMarks", () => {
  it("reads what is made, whatever a small model does to the form", () => {
    const { steps } = editsOf(`Here is the plan:
**${numberOf("Playable build")}. Playable build**: all
- ${numberOf("Frog") + 3}. Frog {Model or sprite, Animations}: Model or sprite, animations, Wings
${numberOf("Crow")}. Crow: none
${numberOf("Main collectible")}. Main collectible [Golden Fly]: Icon or model
${numberOf("Art direction")}. Art direction (decision): Flat shapes in warm colors.
${numberOf("Fun check")}. Fun check (only the owner can do it): all
review: ${numberOf("Playable build")}`);
    expect(Object.keys(steps).toSorted()).toEqual([
      "Art direction",
      "Frog",
      "Main collectible",
      "Playable build",
    ]);
    expect(steps["Playable build"]?.status).toBe("review");
    expect(steps["Frog"]?.parts?.map(({ name }) => name)).toEqual([
      "Model or sprite",
      "Animations",
    ]);
    expect(steps["Main collectible"]?.title).toBe("Golden Fly");
    expect(steps["Art direction"]).toMatchObject({
      status: "done",
      note: "Flat shapes in warm colors.",
    });
  });

  it("adds only what the plan does not have, and renames only a new one", () => {
    const answer = `name: Lives
row: Characters | Toad | The boss | Animations, Playtested
row: Characters | frog | The player | Animations
add: Prototype | code | Tongue swing | It is how the frog crosses. | all`;
    const later = editsOf(answer);
    expect(later.about).toEqual({});
    expect(Object.keys(later.steps)).toEqual(["Toad", "Tongue swing"]);
    expect(later.steps["Toad"]?.parts).toEqual([{ name: "Animations", status: "done" }]);
    expect(editsOf(answer, true).about).toEqual({ name: "Lives" });
  });

  it("takes no name from the code, and none twice", () => {
    const { steps } = editsOf(`${numberOf("Main collectible")}. Main collectible (drawFly): Function
${numberOf("First level")}. First level (reed bank): Blockout
row: Levels | Reed Bank | The first level | Blockout
row: Characters | spawn_toad | The boss | Animations`);
    expect(steps["Main collectible"]).not.toHaveProperty("title");
    expect(steps["Main collectible"]?.parts).toEqual([{ name: "Function", status: "done" }]);
    expect(steps["First level"]?.title).toBe("Reed bank");
    expect(Object.keys(steps)).toHaveLength(2);
  });
});

describe("parseWithout", () => {
  const context = { now: "2026-12-23T00:00:00.000Z", findFile: () => null };

  it("keeps what an older project lacks, and drops what it is past or never had", () => {
    const old = startPlan(
      { kind: "game", genre: "platformer", name: "Pond Hopper", characters: ["Frog"] },
      context,
    );
    const read = outlinePlan(old);
    const late = new Set(["Alpha", "Beta", "Launch"]);
    const isLate = ({ phaseId }: { readonly phaseId?: string | undefined }) =>
      late.has(old.phases.find(({ id }) => id === phaseId)?.name ?? "");
    const said: Readonly<Record<string, string>> = {
      "Comparable games": "none",
      Camera: "Follows the action | missing: Never gets stuck",
      "Hit feedback": "Sound | missing: Hit stop | out: Flash, Particles",
      HUD: "none",
      Performance: "none",
      Frog: "Animations, Gameplay, In game | out: VFX",
      "Bug fixing": "unknown",
      "Release build": "none",
      "Final mix": "Music | out: Sound effects",
    };
    const answer = read.tasks
      .map((task, index) => {
        const { title } = task;
        return `${index + 1}. ${title}: ${said[title] ?? (isLate(task) ? "all" : "unknown")}`;
      })
      .join("\n");
    const marked = editPlan(old, parseMarks(answer, old, read, true), context).plan;
    const { steps, notNeeded = [] } = editPlan(
      marked,
      parseWithout(answer, read, marked),
      context,
    ).plan;
    const openOf = (title: string) => {
      const step = steps.find((candidate) => candidate.title === title);
      return step?.parts?.filter(({ status }) => status === "todo").map(({ name }) => name);
    };
    const left = notNeeded.map(({ title }) => title);
    expect(openOf("Camera")).toEqual([]);
    expect(openOf("Hit feedback")).toEqual(["Hit stop"]);
    expect(openOf("HUD")).not.toEqual([]);
    expect(openOf("Frog")).toEqual([]);
    // Nearly all of its launch is ready, but that does not tell whether anyone tested it.
    expect(steps.find(({ title }) => title === "Bug fixing")?.status).toBe("todo");
    expect(openOf("Final mix")).toEqual([]);
    expect(left).toEqual(
      expect.arrayContaining(["Comparable games", "Performance", "First enemy"]),
    );
  });

  it("asks an exported video for nothing that comes before the export", () => {
    const channel = startPlan({ kind: "video", name: "Harbor", pieces: ["Low Tide"] }, context);
    const read = outlinePlan(channel);
    // Small models leave out the dot after a number too.
    const answer = "1 Low Tide: Footage, Export | missing: Thumbnail";
    const marked = editPlan(channel, parseMarks(answer, channel, read, true), context).plan;
    const [video] = editPlan(marked, parseWithout(answer, read, marked), context).plan.steps;
    const open = video?.parts?.filter(({ status }) => status === "todo").map(({ name }) => name);
    expect(open).toEqual(["Thumbnail", "Title and description"]);
  });
});

describe("parseAbout", () => {
  it("knows a request for nothing whole, and gives a single song its row", () => {
    expect(parseAbout("kind: none\nname: A question")).toBeNull();
    expect(parseAbout("- **kind:** music\n- **name:** Rain")).toMatchObject({
      kind: "music",
      pieces: ["Rain"],
    });
  });
});
