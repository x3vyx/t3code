import type { StudioPlanDiscipline } from "@t3tools/contracts/studioPlan";

/** Titles are the words studios use. Each `why` says it to someone who never made one. */
export interface Need {
  readonly title: string;
  readonly why?: string;
  readonly discipline?: StudioPlanDiscipline;
  readonly parts?: ReadonlyArray<string>;
  readonly byUser?: true;
  /** The table it is a row of, which gives it its parts. */
  readonly table?: string;
}

export interface NeedPart {
  readonly name: string;
  readonly why?: string;
  readonly stage?: string;
  /** A small game or app does without. With all of them nobody would read its plan. */
  readonly isExtra?: true;
}

export interface NeedTable {
  readonly name: string;
  readonly does: string;
  readonly discipline: StudioPlanDiscipline;
  /** The name of the milestone that finishes its rows. */
  readonly phase?: string;
  readonly parts: ReadonlyArray<NeedPart>;
}

export interface NeedPhase {
  readonly name: string;
  readonly stage?: string;
  readonly about: string;
  readonly goal: string;
  readonly needs: ReadonlyArray<Need>;
}

export interface Needs {
  readonly phases: ReadonlyArray<NeedPhase>;
  readonly tables: ReadonlyArray<NeedTable>;
  /** Rows of a project that has no milestones. */
  readonly rows?: ReadonlyArray<Need>;
}

const taskOf =
  (discipline: StudioPlanDiscipline) =>
  (title: string, why?: string, ...parts: ReadonlyArray<string>): Need => ({
    title,
    discipline,
    ...(why ? { why } : {}),
    ...(parts.length > 0 ? { parts } : {}),
  });

export const design = taskOf("design");
export const writing = taskOf("writing");
export const code = taskOf("code");
export const art = taskOf("art");
export const audio = taskOf("audio");
export const ui = taskOf("ui");
export const qa = taskOf("qa");
export const marketing = taskOf("marketing");
export const business = taskOf("business");

/** What no agent can do for the user. */
export const forUser = (task: Need): Need => ({ ...task, byUser: true });

export const row = (table: string, title: string, why?: string): Need => ({
  title,
  table,
  ...(why ? { why } : {}),
});

export const part = (name: string, why?: string): NeedPart => ({ name, ...(why ? { why } : {}) });
export const extra = (name: string, why?: string): NeedPart => ({
  ...part(name, why),
  isExtra: true,
});

export const smallTable = (table: NeedTable): NeedTable => ({
  ...table,
  parts: table.parts.filter(({ isExtra }) => !isExtra),
});

type Rows = ReadonlyArray<readonly [title: string, why?: string]>;

/**
 * The rows of a table with the names a project has. A whole project keeps the usual ones it did not
 * name, since those may be what it forgot.
 */
export function named(
  given: ReadonlyArray<string> | undefined,
  usual: { readonly first: Rows; readonly later: Rows },
  isSmall: boolean,
): { readonly first: Rows; readonly later: Rows } {
  const names = [...new Set((given ?? []).map((name) => name.trim()).filter(Boolean))];
  const rows = names.map((name) => [name] as const);
  if (rows.length === 0) return usual;
  if (isSmall) return { first: rows, later: [] };
  const all = [...rows, ...[...usual.first, ...usual.later].slice(rows.length)];
  return { first: all.slice(0, usual.first.length), later: all.slice(usual.first.length) };
}

/** Leaves out what comes twice, such as a store step that two places ask for. */
export const unique = (needs: ReadonlyArray<Need>) => [
  ...new Map(needs.map((given) => [given.title, given])).values(),
];
