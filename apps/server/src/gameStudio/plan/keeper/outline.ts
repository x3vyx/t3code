import type { StudioPlan, StudioPlanPart, StudioPlanStep } from "@t3tools/contracts/studioPlan";
import { studioPlanPhaseId } from "@t3tools/contracts/studioPlanProgress";

import type { NeedTable } from "../needs/need.ts";
import { needsOf } from "../needs/needsOf.ts";

export interface PlanOutline {
  readonly text: string;
  /** The open tasks, each at its number less one. */
  readonly tasks: ReadonlyArray<StudioPlanStep>;
}

const isOver = ({ status }: StudioPlanPart) => status === "done" || status === "notNeeded";
const openPartsOf = ({ parts = [] }: StudioPlanStep) =>
  parts.filter((part) => !isOver(part)).map(({ name }) => name);

/** Whether a task is over once somebody decides, such as the art direction. */
export const isDecision = (plan: StudioPlan, step: StudioPlanStep) =>
  step.tableId === undefined &&
  step.parts === undefined &&
  !step.byUser &&
  plan.phases[0] !== undefined &&
  step.phaseId === plan.phases[0].id;

/** The names rows have before the project has its own, such as First rival. */
export function placeholdersOf({ kind, size, brief }: StudioPlan) {
  const { phases, tables } = needsOf({ kind, size: size ?? "full", ...brief });
  // A main menu or a theme for the final level is called just that.
  const isNamed = ({ discipline }: NeedTable) => discipline !== "ui" && discipline !== "audio";
  const named = new Set(tables.filter(isNamed).map(({ name }) => name));
  return new Set(
    phases.flatMap(({ needs }) =>
      needs.flatMap(({ table, title }) => (table && named.has(table) ? title : [])),
    ),
  );
}

/** The plan as a model reads it. Open tasks have a number, which its answer names them by. */
export function outlinePlan(plan: StudioPlan): PlanOutline {
  const { name, goal, tags, kind, phases, tables, steps, notNeeded = [] } = plan;
  const tasks: StudioPlanStep[] = [];
  const placeholders = placeholdersOf(plan);
  const describe = (step: StudioPlanStep) => {
    const { title, why, byUser, status, parts = [] } = step;
    tasks.push(step);
    const open = openPartsOf(step);
    const made = parts.filter((part) => part.status === "done").map((part) => part.name);
    return [
      `${tasks.length}. ${title}`,
      ...(open.length > 0 ? [` {${open.join(", ")}}`] : []),
      ...(made.length > 0 ? [` (has ${made.join(", ")})`] : []),
      ...(isDecision(plan, step) ? [" (decision)"] : []),
      ...(step.tableId && placeholders.has(title) ? [" (placeholder)"] : []),
      ...(byUser ? [" (only the owner can do it)"] : []),
      ...(status === "review" ? [" (waits for the owner)"] : []),
      ...(status === "making" ? [" (in progress)"] : []),
      ...(why ? [` - ${why}`] : []),
    ].join("");
  };
  const section = (heading: string, all: ReadonlyArray<StudioPlanStep>) => {
    if (all.length === 0) return [];
    const done = all.filter(({ status }) => status === "done");
    return [
      "",
      heading,
      ...all.filter((step) => !done.includes(step)).map(describe),
      ...(done.length > 0 ? [`Done: ${done.map(({ title }) => title).join(", ")}`] : []),
    ];
  };
  const loose = steps.filter(({ tableId }) => tableId === undefined);
  const inPhase = (id: string | undefined) =>
    loose.filter((step) => studioPlanPhaseId(plan, step) === id);
  const text = [
    `${name ?? "The project"} (${[kind, ...tags].join(", ")})${goal ? `: ${goal}` : ""}`,
    ...phases.flatMap((phase) => section(`## ${phase.name}`, inPhase(phase.id))),
    ...section("## Other tasks", inPhase(undefined)),
    ...tables.flatMap((table) =>
      section(
        `## Table ${table.name}${table.does ? `: ${table.does}` : ""}`,
        steps.filter(({ tableId }) => tableId === table.id),
      ),
    ),
    ...(notNeeded.length > 0
      ? ["", `Out of scope: ${notNeeded.map(({ title }) => title).join(", ")}`]
      : []),
  ].join("\n");
  return { text, tasks };
}
