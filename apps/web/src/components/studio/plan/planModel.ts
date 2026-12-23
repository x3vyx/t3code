import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type {
  StudioPlan,
  StudioPlanDiscipline,
  StudioPlanKind,
  StudioPlanPart,
  StudioPlanPartStatus,
  StudioPlanStatus,
  StudioPlanStep,
  StudioPlanTable,
} from "@t3tools/contracts/studioPlan";
import {
  studioPlanOpenParts,
  type StudioPlanProgress,
} from "@t3tools/contracts/studioPlanProgress";

export type PlanView = "roadmap" | "content" | "board";

export const KIND_NAMES: Readonly<Record<StudioPlanKind, string>> = {
  game: "Game",
  video: "Videos",
  music: "Music",
  art: "Art",
  app: "App",
};

const STATUSES: ReadonlyArray<readonly [status: StudioPlanStatus, label: string]> = [
  ["todo", "To do"],
  ["making", "In progress"],
  ["review", "In review"],
  ["done", "Done"],
];

/** What is going on with a step or a part. A chat knows better than the plan whether it goes on. */
export type PlanState = StudioPlanPartStatus | "paused" | "missing";

export const STATE_LABELS: Readonly<Record<PlanState, string>> = {
  todo: "To do",
  making: "In progress",
  paused: "Paused",
  review: "In review",
  done: "Done",
  missing: "Missing",
  notNeeded: "Out of scope",
};

export type PlanChats = ReadonlyMap<string, EnvironmentThreadShell>;

export function chatState(chat: EnvironmentThreadShell): "making" | "asking" | "stopped" {
  switch (resolveThreadListStatus(chat)) {
    case "approval":
    case "input":
    case "action":
    case "request":
      return "asking";
    case "preparing":
    case "working":
    case "waiting":
      return "making";
    default:
      return "stopped";
  }
}

export function stateOf(
  { byUser, threadId }: StudioPlanStep,
  status: StudioPlanPartStatus,
  chats: PlanChats,
  isBehind: boolean,
): PlanState {
  if (status === "todo") return isBehind && !byUser ? "missing" : "todo";
  if (status !== "making" || byUser) return status;
  const chat = threadId ? chats.get(threadId) : undefined;
  return !chat || chatState(chat) === "stopped" ? "paused" : "making";
}

export const isDone = ({ status }: Pick<StudioPlanStep, "status">) => status === "done";

export const neededParts = ({ parts = [] }: StudioPlanStep) =>
  parts.filter(({ status }) => status !== "notNeeded");

/** How many things nobody made in the steps the project went past. */
export function missingIn(steps: ReadonlyArray<StudioPlanStep>) {
  let forAgents = 0;
  let forUser = 0;
  for (const step of steps) {
    if (step.byUser) forUser += isDone(step) ? 0 : 1;
    else forAgents += studioPlanOpenParts(step);
  }
  return { forAgents, forUser };
}

export const inReview = ({ parts = [] }: StudioPlanStep) =>
  parts.filter(({ status }) => status === "review");

/** What only the user can do by now. The rest of it can wait until its phase begins. */
export const stepsForUser = ({ phases, now }: StudioPlanProgress) =>
  phases
    .filter((phase) => phase === now || phase.state === "behind")
    .flatMap(({ steps }) =>
      steps.filter((step) => step.byUser && !isDone(step) && step.status !== "review"),
    );

/** What an agent does next, in the order of the plan. */
export function nextSteps({ steps }: StudioPlan, { phases, now }: StudioPlanProgress) {
  const isOpen = (step: StudioPlanStep) => step.status === "todo" && !step.byUser;
  if (!now) return steps.filter(isOpen);
  const index = phases.indexOf(now);
  return phases.slice(index).flatMap((phase) => phase.steps.filter(isOpen));
}

/** What an agent began and nobody goes on with, the newest first. */
export const pausedSteps = ({ steps }: StudioPlan, chats: PlanChats) =>
  steps
    .filter((step) => stateOf(step, step.status, chats, false) === "paused")
    .toSorted(newestFirst);

const newestFirst = (a: StudioPlanStep, b: StudioPlanStep) =>
  Date.parse(b.changedAt) - Date.parse(a.changedAt);

export function boardColumns(steps: ReadonlyArray<StudioPlanStep>) {
  return STATUSES.map(([status, label]) => {
    const inside = steps.filter((step) => step.status === status);
    return { status, label, steps: status === "done" ? inside.toSorted(newestFirst) : inside };
  });
}

/** In the order a studio works through them. */
const DISCIPLINES: ReadonlyArray<StudioPlanDiscipline> = [
  "design",
  "writing",
  "code",
  "art",
  "audio",
  "ui",
  "qa",
  "marketing",
  "business",
];

/** In the order each key first came up. */
function groupsOf<Item, Key>(items: ReadonlyArray<Item>, keyOf: (item: Item) => Key) {
  const groups = new Map<Key, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

export interface DisciplineGroup {
  readonly discipline: StudioPlanDiscipline | null;
  readonly steps: ReadonlyArray<StudioPlanStep>;
}

/** A row of a table is the work of whoever the table is for. */
export function byDiscipline(
  steps: ReadonlyArray<StudioPlanStep>,
  tables: ReadonlyArray<StudioPlanTable>,
): ReadonlyArray<DisciplineGroup> {
  const groups = groupsOf(
    steps,
    ({ discipline, tableId }) =>
      discipline ?? tables.find(({ id }) => id === tableId)?.discipline ?? null,
  );
  return [...DISCIPLINES, null].flatMap((discipline) => {
    const inside = groups.get(discipline);
    return inside ? [{ discipline, steps: inside }] : [];
  });
}

export interface PipelineStage {
  readonly name: string;
  readonly parts: ReadonlyArray<StudioPlanPart>;
}

/** The parts of a video, song or picture, by the stretch of the work they are in. */
export function pipelineOf(
  step: StudioPlanStep,
  table: StudioPlanTable | undefined,
): ReadonlyArray<PipelineStage> {
  const stages = groupsOf(
    neededParts(step),
    ({ name }) => table?.parts.find((part) => part.name === name)?.stage ?? "",
  );
  return [...stages].map(([name, parts]) => ({ name, parts }));
}

/** The picture that stands for a step, and what it can open. */
export const filesOf = ({ files, parts = [] }: StudioPlanStep) => [
  ...new Set([...files, ...parts.flatMap(({ file }) => file ?? [])]),
];

export const whyOf = (
  { why }: StudioPlanStep,
  part: StudioPlanPart | undefined,
  table: StudioPlanTable | undefined,
) => (part ? table?.parts.find(({ name }) => name === part.name)?.why : why);

export const nameOf = ({ title }: StudioPlanStep, part?: StudioPlanPart) =>
  part ? `${title}: ${part.name}` : title;

export const openParts = (step: StudioPlanStep) =>
  neededParts(step).filter(({ status }) => status === "todo");

/** The last thing that was said says best what is going on now. */
export function lastWords(text: string) {
  const parts = text.split(/\n{2,}/u).filter((part) => part.trim() !== "");
  return parts.at(-1) ?? "";
}

export const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** What the Games panel calls a result that runs, such as a page. Undefined for any other file. */
export function playTargetId(path: string) {
  const name = fileName(path);
  const isPage = /\.html?$/iu.test(name) && (name.toLowerCase() === "index.html" || name === path);
  if (isPage) return `page:${path}`;
  if (name === "project.godot") return `godot:${path.slice(0, -name.length - 1)}`;
  return /\.exe$/iu.test(name) ? `program:${path}` : undefined;
}

/** The newest result that runs, which is the game or the page itself. */
export const playTargetOf = ({ steps }: StudioPlan) =>
  steps
    .toSorted(newestFirst)
    .flatMap(filesOf)
    .map(playTargetId)
    .find((id) => id !== undefined);
