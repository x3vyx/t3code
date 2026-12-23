import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  STUDIO_PLAN_MAX_FILES,
  STUDIO_PLAN_MAX_PARTS,
  STUDIO_PLAN_MAX_PHASES,
  STUDIO_PLAN_MAX_STEPS,
  STUDIO_PLAN_MAX_TABLES,
  type StudioPlan,
  type StudioPlanAbout,
  type StudioPlanEdit,
  type StudioPlanPart,
  type StudioPlanPartStatus,
  type StudioPlanPhase,
  type StudioPlanStatus,
  type StudioPlanStep,
  type StudioPlanTable,
} from "@t3tools/contracts/studioPlan";
import { studioPlanPhaseId, studioPlanProgress } from "@t3tools/contracts/studioPlanProgress";

import { mediaTypeOf } from "../mediaKinds.ts";
import type { Need, NeedPhase } from "./needs/need.ts";
import { needsOf } from "./needs/needsOf.ts";

export interface PlanEditContext {
  readonly now: string;
  /** The chat whose agent makes the change. */
  readonly threadId?: ThreadId | undefined;
  /** Where a path someone wrote leads to in the project, or null when nothing is there. */
  readonly findFile: (written: string) => string | null;
}

export interface PlanEditOutcome {
  readonly plan: StudioPlan;
  readonly changed: ReadonlyArray<string>;
  /** What could not be done, for whoever asked. */
  readonly problems: ReadonlyArray<string>;
}

interface StepMeant {
  readonly step: StudioPlanStep;
  readonly rest: string;
}

/** A step that was called made, and which of its parts were when they were named. */
interface MadeStep {
  readonly id: string;
  readonly parts: ReadonlyArray<string>;
  readonly status: StudioPlanPartStatus;
}

type PartEdit = NonNullable<NonNullable<StudioPlanEdit["steps"]>[number]["parts"]>[number];

function idFrom(text: string, taken: { readonly has: (id: string) => boolean }) {
  const words = text
    .normalize("NFKD")
    .replaceAll(/['’\p{M}]/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu);
  const base = (words ?? ["step"]).join("-").slice(0, 48).replace(/-$/u, "");
  let id = base;
  for (let count = 2; taken.has(id); count++) id = `${base}-${count}`;
  return id;
}

const isSameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Only its words, to compare what was written with small differences. */
const plain = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");

/** What the user can look at, play or read. Agents also name the code that shows something is made. */
const isResult = (path: string) =>
  mediaTypeOf(path) !== null || /\.(?:html?|exe|apk|zip|pdf|docx|md|txt|godot)$/iu.test(path);

const wordsOf = (text: string) =>
  plain(
    text
      .normalize("NFKD")
      .replaceAll(/\p{M}/gu, "")
      .replaceAll(/(\p{Ll})(\p{Lu})/gu, "$1 $2"),
  )
    .split(" ")
    .filter((word) => word.length > 2);

/** How much of a title is in other words, from 0 to 1. `boss_final-2.png` has all of "Final boss". */
function shareOf(title: string, words: ReadonlyArray<string>) {
  const isAlike = (a: string, b: string) =>
    a === b || (Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a)));
  const shareIn = (text: string) => {
    const own = wordsOf(text);
    return own.filter((word) => words.some((other) => isAlike(word, other))).length / own.length;
  };
  // What stands in brackets only explains the name.
  return Math.max(shareIn(title) || 0, shareIn(title.replace(/\(.*$/u, "")) || 0);
}

/** What follows the name of a step, or undefined when the text is about something else. */
function restAfter(text: string, title: string) {
  if (!text.toLowerCase().startsWith(title.toLowerCase())) return undefined;
  const rest = text.slice(title.length);
  return /^[\p{L}\p{N}]/u.test(rest) ? undefined : rest.replaceAll(/^[\s\p{P}]+|[\s\p{P}]+$/gu, "");
}

/** Agents copy the whole line of a step, with why it matters and how far it is. */
function isAbout(rest: string, { why = "" }: StudioPlanStep) {
  const [words, reason] = [plain(rest), plain(why)];
  return (
    /^(\d+ of \d+|to do)\b/u.test(words) ||
    (reason !== "" && (reason.startsWith(words) || words.includes(reason)))
  );
}

/** An edit leaves out what stays, and empties what goes. */
function withText<K extends string>(key: K, given: string | undefined, current?: string) {
  const text = given === undefined ? current : given.trim();
  return (text ? { [key]: text } : {}) as { readonly [key in K]?: string };
}

const isOpenPart = ({ status }: StudioPlanPart) => status !== "done" && status !== "notNeeded";
const isMade = (status: StudioPlanPartStatus) => status === "done" || status === "review";

/** A step with parts is as far as they are. */
function statusOf(parts: ReadonlyArray<StudioPlanPart>): StudioPlanStatus {
  const has = (wanted: StudioPlanPart["status"]) => parts.some(({ status }) => status === wanted);
  if (has("review")) return "review";
  if (has("making")) return "making";
  return parts.some(isOpenPart) ? "todo" : "done";
}

/** Saying how far a whole step is says it of the parts that are still open. */
function partsWithStatus(parts: ReadonlyArray<StudioPlanPart>, status: StudioPlanStatus) {
  const isBegun = ({ status: at }: StudioPlanPart) => at === "making" || at === "review";
  const isBeingMade = parts.some((part) => part.status === "making");
  const concerns = (part: StudioPlanPart) => {
    if (status === "todo") return parts.some(isBegun) ? isBegun(part) : part.status === "done";
    if (status === "review" && isBeingMade) return part.status === "making";
    return isOpenPart(part);
  };
  return parts.map((part) => (concerns(part) ? { ...part, status } : part));
}

class Draft {
  readonly plan: StudioPlan;
  readonly context: PlanEditContext;
  readonly phases = new Map<string, StudioPlanPhase>();
  readonly tables = new Map<string, StudioPlanTable>();
  steps: StudioPlanStep[];
  notNeeded: ReadonlyArray<StudioPlanStep>;
  readonly changed = new Set<string>();
  readonly problems: string[] = [];
  /** Rows that were called made without saying which of their parts are. */
  readonly unsaid = new Map<StudioPlanTable, ReadonlyArray<string>>();
  /** Phases that a change names and the plan does not have, with the new steps meant for them. */
  readonly unknownPhases = new Map<string, ReadonlyArray<string>>();
  /** The ids a change gave to what it added, so the rest of it can use them. */
  readonly #aliases = new Map<string, string>();
  readonly #made: MadeStep[] = [];

  constructor(plan: StudioPlan, context: PlanEditContext) {
    this.plan = plan;
    this.context = context;
    for (const phase of plan.phases) this.phases.set(phase.id, phase);
    for (const table of plan.tables) this.tables.set(table.id, table);
    this.steps = [...plan.steps];
    this.notNeeded = plan.notNeeded ?? [];
  }

  #taken = {
    has: (id: string) =>
      this.phases.has(id) || this.tables.has(id) || this.#known.some((step) => step.id === id),
  };

  get #known() {
    return [...this.steps, ...this.notNeeded];
  }

  #idOf(given: string) {
    return this.#aliases.get(given) ?? given;
  }

  findPhase(given: string) {
    // A plan is read with its phases numbered and their progress after the name.
    const name = given.replaceAll(/^\s*\d+\.\s+|\s+\([^)]*\)\s*$/gu, "");
    return (
      this.phases.get(this.#idOf(given)) ??
      this.phases.values().find((phase) => isSameText(phase.name, given)) ??
      this.phases.values().find((phase) => isSameText(phase.name, name))
    );
  }

  findTable(given: string) {
    return (
      this.tables.get(this.#idOf(given)) ??
      this.tables.values().find(({ name }) => isSameText(name, given))
    );
  }

  /** By its id, or by its title when only one step has it. */
  findStep(given: string, table?: StudioPlanTable) {
    const byId = this.#known.find(({ id }) => id === this.#idOf(given));
    if (byId) return byId;
    const isNamed = ({ title, tableId }: StudioPlanStep) =>
      isSameText(title, given) && (!table || tableId === table.id);
    const inPlan = this.steps.filter(isNamed);
    const named = inPlan.length > 0 ? inPlan : this.notNeeded.filter(isNamed);
    return named.length === 1 ? named[0] : undefined;
  }

  addPhase({ name, about, goal, stage }: Partial<NeedPhase> & { readonly name: string }) {
    if (this.phases.size >= STUDIO_PLAN_MAX_PHASES) {
      this.problems.push(
        `"${name}" was not added: a plan has at most ${STUDIO_PLAN_MAX_PHASES} phases.`,
      );
      return undefined;
    }
    const phase = {
      id: idFrom(name, this.#taken),
      name,
      ...withText("about", about),
      ...withText("goal", goal),
      ...withText("stage", stage),
    };
    this.phases.set(phase.id, phase);
    this.changed.add(phase.id);
    return phase;
  }

  addTable(name: string, does?: string, phaseId?: string) {
    if (this.tables.size >= STUDIO_PLAN_MAX_TABLES) {
      this.problems.push(
        `"${name}" was not added: a plan has at most ${STUDIO_PLAN_MAX_TABLES} tables.`,
      );
      return undefined;
    }
    const table: StudioPlanTable = {
      id: idFrom(name, this.#taken),
      name,
      ...withText("does", does),
      ...(phaseId ? { phaseId } : {}),
      parts: [],
    };
    this.tables.set(table.id, table);
    this.changed.add(table.id);
    return table;
  }

  addStep({ title, discipline, why, parts, byUser }: Need, phaseId?: string, tableId?: string) {
    if (this.steps.length >= STUDIO_PLAN_MAX_STEPS) {
      this.problems.push(
        `"${title}" was not added: a plan has at most ${STUDIO_PLAN_MAX_STEPS} steps.`,
      );
      return undefined;
    }
    const step: StudioPlanStep = {
      id: idFrom(title, this.#taken),
      title,
      ...(phaseId ? { phaseId } : {}),
      ...(tableId ? { tableId } : {}),
      ...(discipline ? { discipline } : {}),
      ...withText("why", why),
      status: "todo",
      ...(parts?.length ? { parts: parts.map((name) => ({ name, status: "todo" })) } : {}),
      ...(byUser ? { byUser } : {}),
      files: [],
      changedAt: this.context.now,
    };
    this.steps.push(step);
    this.changed.add(step.id);
    return step;
  }

  editPhase(edit: NonNullable<StudioPlanEdit["phases"]>[number]) {
    const { id, name, about, goal, stage, before } = edit;
    const given = name?.trim() || id;
    if (!given) return void this.problems.push("A milestone needs a name.");
    const found = (id && this.findPhase(id)) || this.findPhase(given);
    const phase = found
      ? {
          id: found.id,
          name: name?.trim() || found.name,
          ...withText("about", about, found.about),
          ...withText("goal", goal, found.goal),
          ...withText("stage", stage, found.stage),
        }
      : this.addPhase({ ...edit, name: given });
    if (!phase) return;
    if (id) this.#aliases.set(id, phase.id);
    this.phases.set(phase.id, phase);
    this.changed.add(phase.id);
    if (before === undefined) return;
    const others = [...this.phases.values()].filter(({ id: other }) => other !== phase.id);
    const next = before === null ? undefined : this.findPhase(before);
    const index = next ? others.indexOf(next) : -1;
    const sorted = index < 0 ? [...others, phase] : others.toSpliced(index, 0, phase);
    this.phases.clear();
    for (const each of sorted) this.phases.set(each.id, each);
  }

  editTable(edit: NonNullable<StudioPlanEdit["tables"]>[number]) {
    const { id, name, does, phase: phaseName, parts = [], removeParts = [] } = edit;
    const discipline = edit.discipline;
    const given = name?.trim() || id;
    if (!given) return void this.problems.push("A table needs a name.");
    const phase = phaseName?.trim() ? this.findPhase(phaseName) : undefined;
    if (phaseName?.trim() && !phase) this.isUnknownPhase(phaseName);
    const found =
      (id && this.findTable(id)) || this.findTable(given) || this.addTable(given, does, phase?.id);
    if (!found) return;
    if (id) this.#aliases.set(id, found.id);
    const isRemoved = (part: string) => removeParts.some((removed) => isSameText(removed, part));
    const kept = found.parts.filter((part) => !isRemoved(part.name));
    for (const { name: written, why, stage } of parts) {
      const part = written.trim();
      if (!part) continue;
      const index = kept.findIndex((known) => isSameText(known.name, part));
      const next = {
        name: part,
        ...withText("why", why, kept[index]?.why),
        ...withText("stage", stage, kept[index]?.stage),
      };
      if (index >= 0) kept[index] = next;
      else if (kept.length < STUDIO_PLAN_MAX_PARTS) kept.push(next);
      else {
        this.problems.push(
          `"${part}" was not added: a table has at most ${STUDIO_PLAN_MAX_PARTS} parts.`,
        );
      }
    }
    const phaseId = phase?.id ?? found.phaseId;
    this.tables.set(found.id, {
      id: found.id,
      name: name?.trim() || found.name,
      ...withText("does", does, found.does),
      ...(phaseId ? { phaseId } : {}),
      ...((discipline ?? found.discipline) ? { discipline: discipline ?? found.discipline } : {}),
      parts: kept,
    });
    this.changed.add(found.id);
  }

  #fileOf(written: string) {
    const found = this.context.findFile(written);
    if (!found) this.problems.push(`There is no file ${written} in the project.`);
    return found;
  }

  /** What a step has to have: what its table says, or its own list. */
  #partsOf({ parts = [] }: StudioPlanStep, table: StudioPlanTable | undefined) {
    if (!table) return parts;
    return table.parts.map(({ name }): StudioPlanPart => ({
      name,
      status: "todo",
      ...parts.find((part) => isSameText(part.name, name)),
    }));
  }

  #editParts(
    title: string,
    current: ReadonlyArray<StudioPlanPart>,
    edits: ReadonlyArray<PartEdit>,
    table: StudioPlanTable | undefined,
  ) {
    const parts = [...current];
    for (const { name: written, status, file } of edits) {
      const name = written.trim();
      if (!name) continue;
      const index = parts.findIndex((part) => isSameText(part.name, name));
      if (index < 0 && table) {
        const known = table.parts.map((part) => part.name).join(", ") || "none yet";
        this.problems.push(
          `${table.name} has no part "${name}", only: ${known}. Add it to the table when every row needs it. Otherwise make it a step of its own.`,
        );
        continue;
      }
      if (index < 0 && parts.length >= STUDIO_PLAN_MAX_PARTS) {
        this.problems.push(
          `"${title}" already has ${STUDIO_PLAN_MAX_PARTS} parts, so "${name}" was not added.`,
        );
        continue;
      }
      const found = file ? this.#fileOf(file) : undefined;
      const part: StudioPlanPart = {
        ...(parts[index] ?? { name, status: "todo" }),
        ...(status ? { status } : {}),
        ...(found ? { file: found } : {}),
      };
      if (index < 0) parts.push(part);
      else parts[index] = part;
    }
    return parts;
  }

  editStep(given: NonNullable<StudioPlanEdit["steps"]>[number], fallbackPhaseId?: string): void {
    const { id, phase: phaseName, table: tableName, why, byUser, files, note } = given;
    const title = given.title?.trim();
    const wantedTable = tableName?.trim() ? this.findTable(tableName) : undefined;
    const wantedPhase = phaseName?.trim() ? this.findPhase(phaseName) : undefined;
    if (tableName?.trim() && !wantedTable) {
      this.problems.push(`There is no table "${tableName}". Add it first, with its parts.`);
      return;
    }
    let step =
      (id ? this.findStep(id, wantedTable) : undefined) ??
      (title ? this.findStep(title, wantedTable) : undefined);
    if (!step && id) {
      const meant = this.#meant(id, this.plan);
      const names = meant?.rest.split(/[,;]/u) ?? [];
      const wanted = (meant?.step.parts ?? []).filter(({ name }) =>
        names.some((written) => isSameText(written, name)),
      );
      if (meant && wanted.length > 0) {
        const { status: meantStatus, ...others } = given;
        const parts = [
          ...(given.parts ?? []),
          ...wanted.map(({ name }) => ({ name, ...(meantStatus ? { status: meantStatus } : {}) })),
        ];
        return this.editStep({ ...others, id: meant.step.id, parts }, fallbackPhaseId);
      }
      step = meant?.step;
    }
    if (given.status === "notNeeded") {
      return step ? this.#leaveOut(step, note) : this.#isUnknown(id ?? title ?? "");
    }
    const isBack = step !== undefined && this.notNeeded.includes(step);
    if (isBack) {
      this.notNeeded = this.notNeeded.filter((other) => other !== step);
      this.steps.push(step!);
    }
    // One that comes back still has what was made of it.
    const status = isBack && given.status === "todo" ? undefined : given.status;
    const isLost = phaseName !== undefined && phaseName.trim() !== "" && !wantedPhase;
    if (!step) {
      if (!title) return this.#isUnknown(id ?? "");
      const phaseId = wantedPhase?.id ?? (wantedTable ? undefined : fallbackPhaseId);
      step = this.addStep({ title }, phaseId, wantedTable?.id);
      if (!step) return;
      if (id) this.#aliases.set(id, step.id);
      if (isLost) this.isUnknownPhase(phaseName, step.id);
    } else if (isLost) this.isUnknownPhase(phaseName);
    const { note: _note, why: _why, byUser: _byUser, threadId, parts: _parts, ...rest } = step;
    const tableId = wantedTable?.id ?? step.tableId;
    const table = tableId ? this.tables.get(tableId) : undefined;
    const wholeStep = given.parts?.some((part) => part.status) ? undefined : status;
    const edited = this.#editParts(
      title || step.title,
      this.#partsOf(step, table),
      given.parts ?? [],
      table,
    );
    const parts = wholeStep ? partsWithStatus(edited, wholeStep) : edited;
    const next = parts.length > 0 ? statusOf(parts) : (status ?? step.status);
    const isWorkedOn = next !== "todo" && (status !== undefined || given.parts !== undefined);
    const worker = isWorkedOn ? (this.context.threadId ?? threadId) : threadId;
    const found = files?.flatMap((file) => this.#fileOf(file) ?? []);
    this.#replace({
      ...rest,
      title: title || step.title,
      ...(wantedPhase ? { phaseId: wantedPhase.id } : {}),
      ...(tableId ? { tableId } : {}),
      ...(given.discipline ? { discipline: given.discipline } : {}),
      status: next,
      ...(parts.length > 0 ? { parts } : {}),
      files: found ? [...new Set(found)] : step.files,
      ...withText("why", why, step.why),
      ...withText("note", note, step.note),
      ...((byUser ?? step.byUser) ? { byUser: true as const } : {}),
      ...(worker ? { threadId: worker } : {}),
      changedAt: this.context.now,
    });
    if (given.before !== undefined) this.#move(step.id, given.before);
  }

  /** Nobody works on what is not needed, but it keeps what was made of it. */
  #leaveOut({ id, status }: StudioPlanStep, note?: string): void {
    if (status === "making" || status === "review") this.editStep({ id, status: "todo" });
    const step = this.steps.find((candidate) => candidate.id === id);
    if (!step) return;
    this.steps = this.steps.filter((candidate) => candidate !== step);
    this.notNeeded = [
      ...this.notNeeded,
      { ...step, ...withText("note", note, step.note), changedAt: this.context.now },
    ];
  }

  /** The step a name in a call means, and what the call says after the name. */
  #meant(given: string, before: StudioPlan): StepMeant | undefined {
    const exact = this.findStep(given);
    if (exact) return { step: exact, rest: "" };
    // One call can give a step a new name and mark it by the one it had.
    const [longest] = [...this.#known, ...before.steps]
      .flatMap(({ id, title }) => {
        const rest = restAfter(given, title);
        return rest === undefined ? [] : [{ id, title, rest }];
      })
      .toSorted((one, other) => other.title.length - one.title.length);
    const named = longest && this.#known.find(({ id }) => id === longest.id);
    if (named) return { step: named, rest: longest.rest };
    for (const { name } of [...this.phases.values(), ...this.tables.values()]) {
      const isPlace = /^\s*\p{P}/u.test(given.slice(name.length));
      const inside = isPlace ? restAfter(given, name) : undefined;
      if (inside) return this.#meant(inside, before);
    }
    const last = this.findStep(given.slice(given.indexOf(":") + 1));
    if (last) return { step: last, rest: "" };
    const similar = this.steps.filter(({ title }) => plain(title).includes(plain(given)));
    return plain(given).length > 3 && similar.length === 1
      ? { step: similar[0]!, rest: "" }
      : undefined;
  }

  isUnknownPhase(name: string, stepId?: string) {
    const ids = this.unknownPhases.get(name) ?? [];
    this.unknownPhases.set(name, stepId ? [...ids, stepId] : ids);
  }

  #isUnknown(given: string) {
    const twins = this.steps.filter(({ title }) => isSameText(title, given));
    this.problems.push(
      twins.length > 1
        ? `${twins.length} steps are called "${given}". Use an id: ${twins.map(({ id }) => id).join(", ")}.`
        : this.findPhase(given) || this.findTable(given)
          ? `"${given}" is not a step. Name the steps in it.`
          : `There is no step "${given}" in the plan.`,
    );
  }

  /** Says how far a known step is, or some of its parts when their names come after its own. */
  mark(given: string, status: StudioPlanStatus, before: StudioPlan) {
    const isAmbiguous = this.steps.filter(({ title }) => isSameText(title, given)).length > 1;
    const meant = isAmbiguous ? undefined : this.#meant(given.trim(), before);
    if (!meant) return this.#isUnknown(given.trim());
    const { step, rest } = meant;
    const table = step.tableId ? this.tables.get(step.tableId) : undefined;
    const parts = this.#partsOf(step, table);
    const isPart = (name: string) => parts.some((part) => isSameText(part.name, name));
    const isAll = isSameText(rest, "all");
    if (isAll || (!isPart(rest) && (parts.length === 0 || !rest || isAbout(rest, step)))) {
      if (isMade(status) && table && !isAll && parts.some(isOpenPart)) {
        const rows = this.unsaid.get(table) ?? [];
        return void this.unsaid.set(table, [...rows, step.title]);
      }
      this.editStep({ id: step.id, status });
      if (isMade(status)) this.#made.push({ id: step.id, parts: [], status });
      return;
    }
    const names = isPart(rest) ? [rest] : rest.split(/[,;]/u).map((name) => name.trim());
    const known = names.filter(isPart);
    for (const name of names) {
      if (known.includes(name)) continue;
      const list = parts.map((part) => part.name).join(", ");
      this.problems.push(`"${step.title}" has no part "${name}", only: ${list}.`);
    }
    if (known.length === 0) return;
    // Whoever says which parts are made says that the others are not.
    const isOver = ({ name, status: at }: StudioPlanPart) =>
      at === "making" && !known.includes(name);
    const left = isMade(status) ? parts.filter(isOver) : [];
    this.editStep({
      id: step.id,
      parts: [
        ...left.map(({ name }) => ({ name, status: "todo" as const })),
        ...known.map((name) => ({ name, status })),
      ],
    });
    if (isMade(status)) this.#made.push({ id: step.id, parts: known, status });
  }

  /**
   * One call often marks many steps and names the files of all of them. Each goes to the steps its
   * name speaks of. A page or a document that speaks of none goes to what the user is asked to try,
   * while a picture beside the wrong step would only confuse.
   */
  showResults(written: ReadonlyArray<string>) {
    const hasMarks = this.#made.length > 0;
    const made = hasMarks
      ? this.#made
      : this.steps
          .filter(
            ({ status, parts = [] }) => isMade(status) || parts.some((part) => isMade(part.status)),
          )
          .map(({ id, status }): MadeStep => ({ id, parts: [], status }));
    const isOnly = hasMarks && new Set(made.map(({ id }) => id)).size === 1;
    const titles = new Map(this.steps.map(({ id, title }) => [id, title]));
    const shares = made.map((step) => ({ ...step, files: [] as string[] }));
    const others: string[] = [];
    for (const file of written.flatMap((path) => this.#fileOf(path) ?? []).filter(isResult)) {
      const words = wordsOf(file.slice(file.lastIndexOf("/") + 1));
      const scores = shares.map(({ id }) => (isOnly ? 1 : shareOf(titles.get(id) ?? "", words)));
      const best = Math.max(0, ...scores);
      if (best === 0) others.push(file);
      else {
        for (const [index, { files }] of shares.entries()) {
          if (scores[index]! >= Math.min(best, 1 / 3)) files.push(file);
        }
      }
    }
    const bare = shares.filter(({ files }) => files.length === 0);
    const toTry = bare.filter(({ status }) => status === "review");
    const first = (bare.length > 0 ? bare : shares).slice(0, 1);
    const general = hasMarks ? others.filter((file) => mediaTypeOf(file) === null) : [];
    for (const { files } of toTry.length > 0 ? toTry : first) files.push(...general);
    const left = others.filter((file) => !general.includes(file));
    if (left.length > 0) {
      this.problems.push(`Not shown, since no step is called like them: ${left.join(", ")}.`);
    }
    for (const { id, parts, files } of shares) this.#show(id, parts, files);
  }

  #show(id: string, parts: ReadonlyArray<string>, files: ReadonlyArray<string>) {
    const step = this.steps.find((candidate) => candidate.id === id);
    const [file] = files;
    if (!step || !file) return;
    const [part] = parts;
    if (part && parts.length === 1 && files.length === 1) {
      return this.editStep({ id, parts: [{ name: part, file }] });
    }
    // The newest result comes first, since it stands for the step.
    const all = [...new Set([...files, ...step.files])];
    this.#replace({ ...step, files: all.slice(0, STUDIO_PLAN_MAX_FILES) });
  }

  #replace(next: StudioPlanStep) {
    this.steps = this.steps.map((step) => (step.id === next.id ? next : step));
    this.changed.add(next.id);
  }

  #move(id: string, before: string | null) {
    const step = this.steps.find((candidate) => candidate.id === id)!;
    const others = this.steps.filter((candidate) => candidate !== step);
    const next = before === null ? undefined : this.findStep(before);
    const index = next ? others.indexOf(next) : -1;
    this.steps = index < 0 ? [...others, step] : others.toSpliced(index, 0, step);
  }

  remove(given: string) {
    const phase = this.findPhase(given);
    const table = this.findTable(given);
    const step = this.findStep(given);
    const drop = (isGone: (candidate: StudioPlanStep) => boolean) => {
      this.steps = this.steps.filter((candidate) => !isGone(candidate));
      this.notNeeded = this.notNeeded.filter((candidate) => !isGone(candidate));
    };
    if (step) drop((candidate) => candidate === step);
    else if (table) {
      this.tables.delete(table.id);
      drop(({ tableId }) => tableId === table.id);
    } else if (phase) {
      const tables = [...this.tables.values()];
      drop((candidate) => studioPlanPhaseId({ tables }, candidate) === phase.id);
      this.phases.delete(phase.id);
      for (const { phaseId, ...rest } of this.tables.values()) {
        if (phaseId === phase.id) this.tables.set(rest.id, rest);
      }
    } else {
      this.problems.push(`There is nothing called "${given}" in the plan.`);
    }
  }

  /** New steps for a phase the plan does not have go where they fit best, until someone says better. */
  #placeLost(plan: StudioPlan) {
    if (this.unknownPhases.size === 0) return;
    const phases = [...this.phases.values()];
    const lost = new Set([...this.unknownPhases.values()].flat());
    const here = studioPlanProgress({
      ...plan,
      phases,
      tables: [...this.tables.values()],
      steps: this.steps.filter(({ id }) => !lost.has(id)),
    }).now?.phase;
    const places = [...this.unknownPhases].flatMap(([name, ids]) => {
      const words = wordsOf(name);
      const [closest] = phases
        .map((phase) => ({ phase, score: shareOf(phase.name, words) }))
        .toSorted((one, other) => other.score - one.score);
      const place = closest && closest.score > 0 ? closest.phase : here;
      return ids.flatMap((id) => {
        const step = this.steps.find((candidate) => candidate.id === id);
        if (!step || step.tableId || !place) return [];
        this.#replace({ ...step, phaseId: place.id });
        return [`"${step.title}" is in ${place.name}`];
      });
    });
    const unknown = [...this.unknownPhases.keys()].map((name) => `"${name}"`).join(", ");
    this.problems.push(
      [
        `The plan has no phase ${unknown}. Its phases are: ${phases.map(({ name }) => name).join(", ")}.`,
        ...(places.length > 0 ? [`For now ${places.join(", ")}.`] : []),
      ].join(" "),
    );
  }

  finish(plan: StudioPlan): PlanEditOutcome {
    const { phaseId, notNeeded: _notNeeded, ...rest } = plan;
    this.#placeLost(plan);
    if (this.unsaid.size > 0) {
      const whole = [...this.unsaid.values()].flat().map((row) => `"${row}: all"`);
      const parts = [...this.unsaid.keys()].map(
        (table) => `${table.name} have ${table.parts.map(({ name }) => name).join(", ")}.`,
      );
      this.problems.push(
        `Not marked yet, since you did not say which of their parts are made. Pass them again as [${whole.join(", ")}]. When a part is not made, such as a sound, name those that are in place of "all". ${parts.join(" ")}`,
      );
    }
    return {
      plan: {
        ...rest,
        ...(phaseId && this.phases.has(phaseId) ? { phaseId } : {}),
        phases: [...this.phases.values()],
        tables: [...this.tables.values()],
        // A table that gained a part leaves something open in each of its rows.
        steps: this.steps.map((step) => {
          const table = step.tableId ? this.tables.get(step.tableId) : undefined;
          const parts = this.#partsOf(step, table);
          return table && parts.length > 0 ? { ...step, parts, status: statusOf(parts) } : step;
        }),
        ...(this.notNeeded.length > 0
          ? { notNeeded: this.notNeeded.slice(-STUDIO_PLAN_MAX_STEPS) }
          : {}),
        revision: plan.revision + 1,
      },
      changed: [...this.changed],
      problems: this.problems,
    };
  }
}

const tagsOf = (tags: ReadonlyArray<string>) => [
  ...new Set(tags.map((tag) => tag.trim()).filter(Boolean)),
];

export function startPlan(about: StudioPlanAbout, context: PlanEditContext): StudioPlan {
  const { kind, size, name, goal, tags = [], genre, where, players, story } = about;
  const hasMilestones = kind === "game" || kind === "app";
  const empty: StudioPlan = {
    kind,
    ...(size === "small" && hasMilestones ? { size } : {}),
    ...(hasMilestones
      ? {
          brief: {
            ...(genre ? { genre } : {}),
            ...(where?.length ? { where } : {}),
            ...(players ? { players } : {}),
            ...(story === undefined ? {} : { story }),
          },
        }
      : {}),
    ...withText("name", name),
    ...withText("goal", goal),
    tags: tagsOf(tags),
    phases: [],
    tables: [],
    steps: [],
    revision: 0,
  };
  const draft = new Draft(empty, context);
  const { phases, tables, rows = [] } = needsOf(about);
  for (const phase of phases) draft.addPhase(phase);
  for (const { parts, ...table } of tables) {
    draft.editTable({ ...table, parts: parts.map(({ isExtra: _isExtra, ...part }) => part) });
  }
  for (const phase of phases) {
    const phaseId = draft.findPhase(phase.name)!.id;
    for (const need of phase.needs) {
      draft.addStep(need, phaseId, need.table && draft.findTable(need.table)!.id);
    }
  }
  for (const need of rows) {
    if (need.title.trim()) {
      draft.addStep(
        { ...need, title: need.title.trim() },
        undefined,
        need.table && draft.findTable(need.table)!.id,
      );
    }
  }
  const [sentence] = draft.steps;
  if (goal?.trim() && sentence && phases.length > 0) {
    draft.editStep({ id: sentence.id, status: "done", note: goal });
  }
  return draft.finish(empty).plan;
}

/** Adds what a small plan left out. Everything it has stays as it is. */
export function growPlan(plan: StudioPlan, context: PlanEditContext): StudioPlan {
  const { size: _size, ...rest } = plan;
  const whole = startPlan(
    { ...plan.brief, tags: plan.tags, kind: plan.kind, size: "full" },
    context,
  );
  const known = <Item extends { readonly id: string }>(
    before: ReadonlyArray<Item>,
    { id }: { readonly id: string },
  ) => before.find((item) => item.id === id);
  const phases = whole.phases.map((phase) => known(plan.phases, phase) ?? phase);
  for (const [index, phase] of plan.phases.entries()) {
    if (known(phases, phase)) continue;
    const after = phases.findIndex(({ id }) => id === plan.phases[index - 1]?.id);
    phases.splice(after + 1, 0, phase);
  }
  const tables = [
    ...plan.tables.map((table) => {
      const larger = known(whole.tables, table);
      if (!larger) return table;
      const isNew = ({ name }: { readonly name: string }) =>
        !table.parts.some((part) => isSameText(part.name, name));
      return {
        ...larger,
        name: table.name,
        parts: [...table.parts, ...larger.parts.filter(isNew)],
      };
    }),
    ...whole.tables.filter((table) => !known(plan.tables, table)),
  ];
  const left = new Map(
    plan.tables.map(({ id }) => {
      const isOwn = (step: StudioPlanStep) => step.tableId === id && !known(whole.steps, step);
      return [id, plan.steps.filter(isOwn).length];
    }),
  );
  /** Its own rows stand for as many of the usual ones, such as Mochi for the player's character. */
  const isTaken = ({ tableId = "" }: StudioPlanStep) => {
    const count = left.get(tableId) ?? 0;
    left.set(tableId, count - 1);
    return count > 0;
  };
  const all = [...plan.steps, ...(plan.notNeeded ?? [])];
  const added = whole.steps.filter((step) => !known(all, step) && !isTaken(step));
  const draft = new Draft({ ...rest, phases, tables, steps: [...plan.steps, ...added] }, context);
  return draft.finish(rest).plan;
}

export function editPlan(
  plan: StudioPlan,
  edit: StudioPlanEdit,
  context: PlanEditContext,
): PlanEditOutcome {
  const draft = new Draft(plan, context);
  for (const phase of edit.phases ?? []) draft.editPhase(phase);
  for (const table of edit.tables ?? []) draft.editTable(table);
  const here = edit.phase?.trim() ? draft.findPhase(edit.phase) : undefined;
  if (edit.phase?.trim() && !here) draft.isUnknownPhase(edit.phase);
  const fallback = here?.id ?? studioPlanProgress(plan).now?.phase.id ?? plan.phases[0]?.id;
  for (const step of edit.steps ?? []) draft.editStep(step, fallback);
  // What is made and waits for the user is often called both.
  const done = edit.done?.filter((given) => !edit.review?.includes(given)) ?? [];
  const marks = [
    ["todo", edit.todo],
    ["done", done],
    ["review", edit.review],
    ["making", edit.making],
  ] as const;
  for (const [status, names = []] of marks) {
    for (const given of names) draft.mark(given, status, plan);
  }
  draft.showResults(edit.files ?? []);
  for (const id of edit.remove ?? []) draft.remove(id);
  const { goal: _goal, name: _name, ...rest } = plan;
  return draft.finish({
    ...rest,
    ...withText("name", edit.name, plan.name),
    ...withText("goal", edit.goal, plan.goal),
    ...(edit.tags ? { tags: tagsOf(edit.tags) } : {}),
    ...(here ? { phaseId: here.id } : {}),
  });
}
