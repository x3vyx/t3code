import type {
  StudioPlan,
  StudioPlanPart,
  StudioPlanStatus,
  StudioPlanStep,
  StudioPlanTable,
} from "@t3tools/contracts/studioPlan";
import {
  studioPlanProgress,
  type StudioPlanPhaseProgress,
} from "@t3tools/contracts/studioPlanProgress";

/** How much of a plan an answer holds, in characters. A chat pays for each one it reads. */
const MAX_LENGTH = { now: 8_000, missing: 8_000, all: 16_000 } as const;
const MARKS: Readonly<Record<StudioPlanStatus, string>> = {
  todo: "[ ]",
  making: "[>]",
  review: "[?]",
  done: "[x]",
};
const LEGEND = "[ ] to do, [>] being made, [?] waits for the user's eye, [x] done";

export interface PlanQuery {
  /** A phase, a table or a step. */
  readonly find?: string | undefined;
  readonly show?: "now" | "missing" | "all" | undefined;
}

type ChatOf = (step: StudioPlanStep) => string | undefined;

const isSame = (wanted: string, { id, name }: { readonly id: string; readonly name: string }) =>
  wanted === id || wanted === name.toLowerCase();

const isLeftOver = ({ status }: StudioPlanPart) => status !== "done" && status !== "notNeeded";

function describeParts(parts: ReadonlyArray<StudioPlanPart>, isShort: boolean) {
  const needed = parts.filter(({ status }) => status !== "notNeeded");
  const named = (status: StudioPlanPart["status"]) =>
    needed.filter((part) => part.status === status).map(({ name }) => name);
  const count = `${needed.filter((part) => !isLeftOver(part)).length} of ${needed.length} parts`;
  if (isShort) return count;
  const lists = (
    [
      ["being made", named("making")],
      ["waits for the user's eye", named("review")],
      ["to do", named("todo")],
    ] as const
  ).flatMap(([label, names]) => (names.length > 0 ? [`${label}: ${names.join(", ")}`] : []));
  return [count, ...lists].join("; ");
}

function describeStep(plan: StudioPlan, step: StudioPlanStep, chatOf: ChatOf, isWhole: boolean) {
  const { id, title, tableId, status, why, parts, byUser, files, note } = step;
  const isDone = status === "done";
  // Its table already says what it needs.
  const isUntouchedRow = tableId !== undefined && !parts?.some(({ status: at }) => at !== "todo");
  const isAmbiguous = plan.steps.some((other) => other.id !== id && other.title === title);
  const chat = status === "making" ? chatOf(step) : undefined;
  const details = [
    ...(byUser ? ["only the user can do it"] : []),
    ...(chat ? [chat] : []),
    ...(parts?.length ? [describeParts(parts, (isDone || isUntouchedRow) && !isWhole)] : []),
  ];
  const shown = [
    ...files,
    ...(parts ?? []).flatMap(({ name, file }) => (file ? [`${name}: ${file}`] : [])),
  ];
  return [
    `- ${MARKS[status]} ${title}${isAmbiguous ? ` (id ${id})` : ""}`,
    details.length > 0 ? ` (${details.join("; ")})` : "",
    why && (!isDone || isWhole) ? ` | ${why}` : "",
    note && (isWhole || !isDone) ? ` | Note: ${note}` : "",
    shown.length > 0 && (isWhole || !isDone) ? ` | Files: ${shown.join(", ")}` : "",
  ].join("");
}

const heading = (plan: StudioPlan, { phase, steps, done, state }: StudioPlanPhaseProgress) => {
  const place = `${plan.phases.indexOf(phase) + 1}. ${phase.name}`;
  const count = steps.length > 0 ? `${done} of ${steps.length} done` : "nothing in it";
  return `## ${place} (${count}${state === "now" ? ", here now" : ""})`;
};

function describeTable(plan: StudioPlan, table: StudioPlanTable, chatOf: ChatOf, isWhole: boolean) {
  const rows = plan.steps.filter(({ tableId }) => tableId === table.id);
  const columns = table.parts.map(({ name, why }) => (isWhole && why ? `${name} (${why})` : name));
  return [
    `- ${table.name}: each row needs ${columns.join(", ") || "nothing yet"}. ${rows.length} rows.`,
    ...(isWhole ? rows.map((row) => describeStep(plan, row, chatOf, true)) : []),
  ];
}

/** Where the project is and what comes next, in a line. */
export function describeNow(plan: StudioPlan) {
  const { now, phases } = studioPlanProgress(plan);
  const isNext = ({ status, byUser }: StudioPlanStep) => status === "todo" && !byUser;
  const open = (now?.steps ?? plan.steps).filter(isNext);
  const next = open.slice(0, 3).map(({ title, parts }) => {
    const left = parts?.filter(({ status }) => status === "todo").map(({ name }) => name) ?? [];
    return left.length > 0 && left.length < parts!.length
      ? `${title} (${left.slice(0, 4).join(", ")})`
      : title;
  });
  const waiting = plan.steps.filter(({ status }) => status === "review").length;
  return [
    now
      ? `Here now: ${phases.indexOf(now) + 1}. ${now.phase.name}, ${now.done} of ${now.steps.length} done.`
      : `${plan.steps.filter(({ status }) => status === "done").length} of ${plan.steps.length} done.`,
    ...(next.length > 0 ? [`Next: ${next.join("; ")}.`] : []),
    ...(waiting > 0 ? [`${waiting} wait for the user's eye.`] : []),
  ].join(" ");
}

const MOST_NAMES = 2;

/** What an agent began and finished with one change, which its chat shows to the user. */
export function describeChange(before: StudioPlan, after: StudioPlan) {
  const known = new Map(before.steps.map((step) => [step.id, step]));
  const words = [
    ["done", "Finished"],
    ["review", "Ready to look at:"],
    ["making", "Began"],
  ] as const;
  const say = (word: string, names: ReadonlyArray<string>) => {
    if (names.length === 0) return [];
    const more = names.length - MOST_NAMES;
    return [
      `${word} ${names.slice(0, MOST_NAMES).join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
    ];
  };
  const leftOut = (after.notNeeded ?? []).filter(({ id }) => known.has(id));
  return [
    ...words.flatMap(([status, word]) =>
      say(
        word,
        after.steps.flatMap((step) => {
          const old = known.get(step.id);
          if (step.status === status && old?.status !== status) return [step.title];
          const parts = (step.parts ?? []).filter(
            ({ name, status: at }) =>
              at === status && old?.parts?.find((part) => part.name === name)?.status !== at,
          );
          return step.status !== "done" && parts.length > 0
            ? [`${step.title} (${parts.map(({ name }) => name).join(", ")})`]
            : [];
        }),
      ),
    ),
    ...say(
      "Left out",
      leftOut.map(({ title }) => title),
    ),
  ].join(". ");
}

const MOST_LISTED = 12;
const NO_PLAN =
  "This project has no plan. The app writes one when the user asks for something whole, such as a game or a video, or presses Scan project in the Plan tab.";

function fit(lines: ReadonlyArray<string>, limit: number) {
  let length = 0;
  const count = lines.findIndex((line) => (length += line.length + 1) > limit);
  if (count < 0) return lines;
  return [
    ...lines.slice(0, count),
    `… ${lines.length - count} more lines. Ask for one phase or table with find.`,
  ];
}

/** What an agent reads of a plan: where it is in full, and the rest in a line each. */
export function describePlan(
  plan: StudioPlan | null,
  { find, show = "now" }: PlanQuery,
  chatOf: ChatOf,
) {
  if (!plan) return NO_PLAN;
  const { phases, isBehind } = studioPlanProgress(plan);
  const about = [plan.kind, ...plan.tags].join(", ");
  const head = [
    `# ${plan.name ?? "The plan"} (${about})`,
    ...(plan.goal ? [plan.goal] : []),
    describeNow(plan),
    LEGEND,
  ];

  const notNeeded = (plan.notNeeded ?? []).map(({ title }) => title);
  const wanted = find?.trim().toLowerCase();
  if (wanted) {
    const phase = phases.find((candidate) => isSame(wanted, candidate.phase));
    const table = plan.tables.find((candidate) => isSame(wanted, candidate));
    const steps = plan.steps.filter(
      ({ id, title }) => wanted === id || title.toLowerCase().includes(wanted),
    );
    const found = phase
      ? [
          heading(plan, phase),
          ...(phase.phase.goal ? [phase.phase.goal] : []),
          ...phase.steps.map((step) => describeStep(plan, step, chatOf, true)),
        ]
      : table
        ? describeTable(plan, table, chatOf, true)
        : [
            ...steps.map((step) => describeStep(plan, step, chatOf, true)),
            ...notNeeded
              .filter((title) => title.toLowerCase().includes(wanted))
              .map((title) => `- ${title}: not needed in this project`),
          ];
    return fit(
      [
        head[0]!,
        ...(found.length > 0 ? found : [`There is nothing called "${find}" in the plan.`]),
      ],
      MAX_LENGTH.all,
    ).join("\n");
  }

  const lines = (steps: ReadonlyArray<StudioPlanStep>) =>
    steps.map((step) => describeStep(plan, step, chatOf, false));
  const isOpen = ({ status }: StudioPlanStep) => status !== "done";
  if (show === "missing") {
    const forgotten = plan.steps.filter((step) => isBehind(step) && isOpen(step));
    const count = `${forgotten.length} steps were left behind`;
    return fit([...head, `## ${count}`, ...lines(forgotten)], MAX_LENGTH.missing).join("\n");
  }
  const body = phases.flatMap((phase) => {
    const { state, steps } = phase;
    const isShown = show === "all" || state === "now";
    const shown = isShown ? steps : state === "behind" ? steps.filter(isOpen) : [];
    const goal = state === "now" && phase.phase.goal ? [phase.phase.goal] : [];
    return [heading(plan, phase), ...goal, ...lines(shown)];
  });
  const loose = phases.length > 0 ? [] : lines(plan.steps);
  const tables =
    plan.tables.length > 0
      ? ["## Tables", ...plan.tables.flatMap((table) => describeTable(plan, table, chatOf, false))]
      : [];
  const leftOut =
    notNeeded.length > 0
      ? [
          `Not needed in this project: ${(show === "all" ? notNeeded : notNeeded.slice(0, MOST_LISTED)).join(", ")}.`,
        ]
      : [];
  return fit([...head, ...leftOut, ...body, ...loose, ...tables], MAX_LENGTH[show]).join("\n");
}
