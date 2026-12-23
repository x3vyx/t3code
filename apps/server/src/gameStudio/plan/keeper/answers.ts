import {
  StudioPlanDiscipline,
  StudioPlanGenre,
  StudioPlanKind,
  StudioPlanPlace,
  type StudioPlan,
  type StudioPlanAbout,
  type StudioPlanEdit,
  type StudioPlanPart,
  type StudioPlanStep,
} from "@t3tools/contracts/studioPlan";
import { studioPlanPhaseId, studioPlanProgress } from "@t3tools/contracts/studioPlanProgress";
import * as Schema from "effect/Schema";

import { isDecision, placeholdersOf, type PlanOutline } from "./outline.ts";

const MAX_NAME = 120;
const MAX_LINE = 400;
const MAX_ADDED = 12;
/** A folder of videos or songs has many from the start. */
const MAX_FOUND = 80;
const MAX_REVIEWS = 3;
const MAX_DOING = 8;
const PAST = "The project was past this before its plan was written.";
const REPLACED = "The project has its own.";

const isKind = Schema.is(StudioPlanKind);
const isGenre = Schema.is(StudioPlanGenre);
const isPlayers = Schema.is(Schema.Literals(["one", "together", "online"]));
const isPlace = Schema.is(StudioPlanPlace);
const isDiscipline = Schema.is(StudioPlanDiscipline);

interface AnswerLine {
  readonly word: string;
  readonly rest: string;
}

/** Models add bullets, bold and code marks around the lines they were asked for. */
const LINE = /^[\s\-*•]*[`*]*([a-z]+)[`*]*\s*:[`*]*\s*(.*?)[\s`*]*$/iu;

const linesOf = (answer: string): ReadonlyArray<AnswerLine> =>
  answer.split(/\r?\n/u).flatMap((line) => {
    const [, word, rest] = LINE.exec(line) ?? [];
    return word && rest ? [{ word: word.toLowerCase(), rest }] : [];
  });

const listOf = (text: string) => [
  ...new Set(
    text
      .split(/[;|]/u)
      .map((name) => name.trim().slice(0, MAX_NAME))
      .filter((name) => name && !/^(?:none|unknown|n\/a|-)$/iu.test(name)),
  ),
];

/** What the project is, or null when nothing whole is made. */
export function parseAbout(answer: string): StudioPlanAbout | null {
  const given = new Map(linesOf(answer).map(({ word, rest }) => [word, rest]));
  const one = <A extends string>(word: string, is: (value: unknown) => value is A) => {
    const value = given.get(word)?.toLowerCase();
    return is(value) ? value : undefined;
  };
  const list = (word: string) => listOf(given.get(word) ?? "");
  const kind = one("kind", isKind);
  if (!kind) return null;
  const genre = one("genre", isGenre);
  const players = one("players", isPlayers);
  const where = (given.get("platforms") ?? "")
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter(isPlace);
  const name = given.get("name")?.slice(0, MAX_NAME);
  const goal = given.get("pitch")?.slice(0, MAX_LINE);
  const story = given.get("story");
  const pieces = list("pieces");
  const isPiece = kind === "video" || kind === "music" || kind === "art";
  return {
    kind,
    size: given.get("size")?.toLowerCase().startsWith("small") ? "small" : "full",
    ...(name ? { name } : {}),
    ...(goal ? { goal } : {}),
    tags: list("tags").slice(0, 4),
    ...(genre ? { genre } : {}),
    ...(where.length > 0 ? { where } : {}),
    ...(players ? { players } : {}),
    ...(story ? { story: /^y/iu.test(story) } : {}),
    characters: list("characters"),
    places: list("levels"),
    things: list("items"),
    pieces: pieces.length === 0 && isPiece && name ? [name] : pieces,
  };
}

function split(text: string, at: string) {
  const index = text.indexOf(at);
  return index < 0
    ? ([text.trim(), ""] as const)
    : ([text.slice(0, index).trim(), text.slice(index + at.length).trim()] as const);
}

type StepEdit = NonNullable<StudioPlanEdit["steps"]>[number];

const plain = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
const isNothing = (text: string) => /^(?:none|no|nothing|n\/a|unknown|-)?\b[.\s]*$/iu.test(text);
/** What the user finds out by watching someone play. No model can. */
const isForPeople = (part: string) => plain(part) === "playtested";
const isAll = (text: string) => /^(?:all|done|yes)\b/iu.test(text);
/** Tasks and parts of which the files do not tell whether they are missing. */
const UNSEEN = new Set([
  "balance",
  "balancing",
  "concept art",
  "mixed",
  "never gets stuck",
  "performance",
  "placeholder sweep",
  "playtest fixes",
  "references",
  "style check",
  "user test fixes",
]);
const isUnseen = (name: string) => UNSEEN.has(plain(name));
/** Such as in `Attack | missing: Dodge | out: Swim`. The word alone stands for all parts. */
const SORTED = /^(all|none|unknown|missing|out)\b[\s:]*(.*)$/iu;

/** What follows the title: its parts again, a real name in brackets, and what is made of it. */
const SAID = /^(?:\s*\{[^}]*\})?(?:\s*[([]([^\])]*)[\])])?[^:]*:\s*(.*)$/u;
/** What the plan itself puts in brackets after a title. */
const LABEL = /^(?:decision|placeholder|only the owner|waits for|in progress|has )/iu;
const TASK_LINE = /^[\s\-*•]*(\d+)[.):\s]\s*(.*)$/u;

/** The task a line is about. Its title tells when a model lost count. */
function taskAt(tasks: ReadonlyArray<StudioPlanStep>, number: number, text: string) {
  const starts = (step: StudioPlanStep | undefined) =>
    step !== undefined && plain(text).startsWith(plain(step.title));
  const [counted] = [tasks[number - 1]].filter(starts);
  return counted ?? tasks.find(starts);
}

/** The parts a text names, by the names they have. */
function partsIn(step: StudioPlanStep, text: string) {
  const known = (step.parts ?? []).filter(
    ({ name, status }) => status !== "notNeeded" && !isForPeople(name),
  );
  if (isAll(text)) return known.map(({ name }) => name);
  const words = text.split(/[,;]/u).map(plain);
  return known.map(({ name }) => name).filter((name) => words.includes(plain(name)));
}

interface TaskLine {
  readonly step: StudioPlanStep;
  readonly realName: string | undefined;
  readonly made: string;
  /** What is not there, what makes no sense there, and what files do not tell. */
  readonly missing?: string;
  readonly out?: string;
  readonly unknown?: string;
}

/** What an answer says of each task. */
const taskLinesOf = (answer: string, plan: StudioPlan, { tasks }: PlanOutline) =>
  answer.split(/\r?\n/u).flatMap((line): TaskLine[] => {
    const [, number, text = ""] = TASK_LINE.exec(line) ?? [];
    const step = number ? taskAt(tasks, Number(number), text) : undefined;
    // Nobody but the user can say that friends liked it.
    if (!step || step.byUser) return [];
    const [, realName, said = ""] = SAID.exec(text.slice(step.title.length)) ?? [];
    // A sentence about the game can begin with such a word too.
    const isSentence = isDecision(plan, step) && said.includes(" ");
    if (isSentence) return [{ step, realName, made: said }];
    const sorted = said.split("|").flatMap((given) => {
      const text = given.trim();
      const [, word, names = text] = SORTED.exec(text) ?? [];
      return isNothing(names) ? [] : [[word?.toLowerCase() ?? "made", names] as const];
    });
    const { all, none, made = "", missing = none, ...others } = Object.fromEntries(sorted);
    return [
      {
        step,
        realName,
        made: all === undefined ? made : all || "all",
        ...others,
        ...(missing === undefined ? {} : { missing }),
      },
    ];
  });

const numbersIn = (text: string) => [...text.matchAll(/\d+/gu)].map(([number]) => Number(number));

const asDone = (parts: ReadonlyArray<string>, status: "done" | "review") =>
  parts.map((name) => ({ name, status }));
const isOpen = ({ status }: StudioPlanPart) => status === "todo";

/** Such as drawCat, race_track or start(). */
const CODE_NAME = /^[a-z]\w*[A-Z]|_|\(\)/u;

/** What changes in a plan, from the lines a model answered with. */
export function parseMarks(
  answer: string,
  plan: StudioPlan,
  outline: PlanOutline,
  /** Later on a chat is about a part of the project, which is no name for all of it. */
  isNew: boolean,
): StudioPlanEdit {
  const { tasks } = outline;
  const edits = new Map<string, StepEdit>();
  const added: StepEdit[] = [];
  const about: { name?: string; goal?: string } = {};
  const change = ({ id }: StudioPlanStep, edit: StepEdit) =>
    edits.set(id, { ...edits.get(id), ...edit, id });

  const taken = new Set(
    [...plan.steps, ...(plan.notNeeded ?? [])].map(({ title }) => plain(title)),
  );
  /** The name to show, unless it is one from the code or something else has it already. */
  const freeName = (written: string) => {
    const name = `${written.charAt(0).toUpperCase()}${written.slice(1)}`.slice(0, MAX_NAME);
    if (!name || CODE_NAME.test(written) || taken.has(plain(name))) return undefined;
    taken.add(plain(name));
    return name;
  };

  const lines = linesOf(answer);
  const reviews = lines
    .filter(({ word }) => word === "review")
    .flatMap(({ rest }) => numbersIn(rest))
    .slice(0, MAX_REVIEWS);
  for (const line of taskLinesOf(answer, plan, outline)) {
    const { step, realName, made, missing = "", out = "", unknown = "" } = line;
    if (step.tableId && realName && !LABEL.test(realName) && !isNothing(realName)) {
      const title = freeName(realName);
      const role = [step.title, step.why].filter(Boolean).join(". ");
      if (title) change(step, { title, why: role.slice(0, MAX_LINE) });
    }
    if (!made || isNothing(made)) continue;
    const status = reviews.includes(tasks.indexOf(step) + 1) ? "review" : "done";
    if (step.parts?.length) {
      const others = [missing, out, unknown].flatMap((names) => partsIn(step, names));
      const parts = partsIn(step, made).filter((name) => !others.includes(name));
      if (parts.length > 0) change(step, { parts: asDone(parts, status) });
    } else if (isAll(made)) change(step, { status });
    else if (isDecision(plan, step)) {
      change(step, { status: "done", note: made.slice(0, MAX_LINE) });
    }
  }
  for (const { word, rest } of lines) {
    if (isNothing(rest)) continue;
    const [before, after] = split(rest, "=");
    const [step] = numbersIn(before).flatMap((number) => tasks[number - 1] ?? []);
    if (word === "name" && isNew) about.name = rest.slice(0, MAX_NAME);
    if (word === "pitch" && isNew) about.goal = rest.slice(0, MAX_LINE);
    if (word === "doing") {
      for (const number of numbersIn(rest).slice(0, MAX_DOING)) {
        const task = tasks[number - 1];
        if (task && !task.byUser && !edits.has(task.id)) change(task, { status: "making" });
      }
    }
    if (word === "out" && step && !edits.has(step.id)) {
      change(step, { status: "notNeeded", note: after.slice(0, MAX_LINE) });
    }
    if (added.length >= (isNew ? MAX_FOUND : MAX_ADDED)) continue;
    const cells = rest.split("|").map((cell) => cell.trim());
    if (word === "row") {
      const [name = "", written = "", why = "", has = ""] = cells;
      const table = plan.tables.find((candidate) => plain(candidate.name) === plain(name));
      const title = table && freeName(written);
      if (!title) continue;
      const made = has.split(",").map(plain);
      const parts = table.parts
        .map((part) => part.name)
        .filter((part) => made.includes(plain(part)) && !isForPeople(part));
      added.push({
        table: table.id,
        title,
        why: why.slice(0, MAX_LINE),
        ...(parts.length > 0 ? { parts: asDone(parts, "done") } : {}),
      });
    }
    if (word === "add") {
      const [phase = "", discipline = "", written = "", why = "", has = ""] = cells;
      // Without its milestone the other columns are not what they should be either.
      const isPlaced =
        plan.phases.length === 0 || plan.phases.some(({ name }) => plain(name) === plain(phase));
      const title = isPlaced && freeName(written);
      if (!title) continue;
      const who = discipline.toLowerCase();
      added.push({
        phase,
        title,
        why: why.slice(0, MAX_LINE),
        ...(isDiscipline(who) ? { discipline: who } : {}),
        ...(isAll(has) ? { status: "done" } : {}),
      });
    }
  }
  return { ...about, steps: [...edits.values(), ...added] };
}

/**
 * What a project that was there before its plan does without: what makes no sense in it, the usual
 * names it has its own for, and what nobody misses of the milestones it is past. Files do not tell
 * whether somebody found it fun, and whoever is two milestones further does not need to know.
 */
export function parseWithout(
  answer: string,
  outline: PlanOutline,
  plan: StudioPlan,
): StudioPlanEdit {
  const said = new Map(taskLinesOf(answer, plan, outline).map((line) => [line.step.id, line]));
  const known = new Set(outline.tasks.map(({ id }) => id));
  const placeholders = placeholdersOf(plan);
  const named = new Set(
    plan.steps.flatMap(({ title, tableId }) => (placeholders.has(title) ? [] : (tableId ?? []))),
  );
  const isReplaced = ({ title, status, tableId = "", parts = [] }: StudioPlanStep) =>
    status === "todo" && parts.every(isOpen) && placeholders.has(title) && named.has(tableId);
  const { isBehind } = studioPlanProgress({
    ...plan,
    steps: plan.steps.filter((step) => !isReplaced(step)),
  });
  /** What is there was decided, with or without a document that says so. */
  const isDecided = (step: StudioPlanStep) =>
    isBehind(step) && studioPlanPhaseId(plan, step) === plan.phases[0]?.id;
  const canMiss = (step: StudioPlanStep) =>
    step.discipline !== "qa" && !isUnseen(step.title) && !isDecided(step);

  const steps = plan.steps.flatMap((step): StepEdit[] => {
    const { id, status, parts = [] } = step;
    const { missing, out } = said.get(id) ?? {};
    const leaveOut = (note?: string): StepEdit[] => [
      { id, status: "notNeeded", ...(note ? { note } : {}) },
    ];
    if (status !== "todo") return [];
    if (isReplaced(step)) return leaveOut(REPLACED);
    const lastMade = parts.findLastIndex((part) => part.status === "done");
    const hasSome = lastMade >= 0;
    // Only what is there was asked of a row that the plan did not have.
    const isFound = !known.has(id) && hasSome;
    const isPast = isBehind(step) || isFound;
    const isMissed = missing !== undefined && canMiss(step);
    const note = out === undefined ? PAST : undefined;
    if (parts.length === 0) {
      return out !== undefined || (isPast && !isMissed) ? leaveOut(note) : [];
    }
    const open = parts.filter(isOpen).map(({ name }) => name);
    const namedIn = (text: string) => (text ? partsIn(step, text) : open);
    const pointless = out === undefined ? [] : namedIn(out);
    const missed = isMissed ? namedIn(missing).filter((name) => !isUnseen(name)) : [];
    // The parts of a video or a song come one after another, and the export is the end of it.
    const before =
      plan.phases.length === 0 && hasSome ? parts.slice(0, lastMade).map(({ name }) => name) : [];
    // Nobody draws the concept art of something that is in the game already.
    const without = open.filter(
      (name) =>
        pointless.includes(name) ||
        ((isPast || before.includes(name)) && !missed.includes(name)) ||
        (hasSome && isUnseen(name)),
    );
    if (without.length === parts.length) return leaveOut(note);
    return without.length > 0
      ? [{ id, parts: without.map((name) => ({ name, status: "notNeeded" })) }]
      : [];
  });
  return { steps };
}

/** The tasks a request is about. */
export const parseBegin = (answer: string, { tasks }: PlanOutline): StudioPlanEdit => ({
  steps: linesOf(answer)
    .flatMap(({ word, rest }) => (word === "doing" ? numbersIn(rest) : []))
    .flatMap((number) => tasks[number - 1] ?? [])
    .filter(({ byUser }) => !byUser)
    .slice(0, MAX_DOING)
    .map(({ id }) => ({ id, status: "making" })),
});
