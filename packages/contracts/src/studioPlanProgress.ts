import type {
  StudioPlan,
  StudioPlanPartStatus,
  StudioPlanPhase,
  StudioPlanStep,
} from "./studioPlan.ts";

/** `behind` is a phase the project went past with something left in it. */
export type StudioPlanPhaseState = "done" | "behind" | "now" | "later";

export interface StudioPlanPhaseProgress {
  readonly phase: StudioPlanPhase;
  readonly state: StudioPlanPhaseState;
  readonly steps: ReadonlyArray<StudioPlanStep>;
  readonly done: number;
}

export interface StudioPlanProgress {
  readonly phases: ReadonlyArray<StudioPlanPhaseProgress>;
  readonly now: StudioPlanPhaseProgress | null;
  /** Whether the project is past the phase of a step, so what is open in it was forgotten. */
  readonly isBehind: (step: StudioPlanStep) => boolean;
}

export const studioPlanPhaseId = (
  plan: Pick<StudioPlan, "tables">,
  { phaseId, tableId }: Pick<StudioPlanStep, "phaseId" | "tableId">,
) => phaseId ?? plan.tables.find(({ id }) => id === tableId)?.phaseId;

/** How many things of a step nobody has begun, which is its parts when it has some. */
export const studioPlanOpenParts = ({ parts, status }: Pick<StudioPlanStep, "parts" | "status">) =>
  parts?.length ? parts.filter((part) => part.status === "todo").length : status === "todo" ? 1 : 0;

const isMade = (status: StudioPlanPartStatus) => status === "done" || status === "review";
function madeOf({ parts = [], status }: StudioPlanStep) {
  const wanted = parts.filter((part) => part.status !== "notNeeded");
  if (wanted.length === 0) return isMade(status) ? 1 : 0;
  return wanted.filter((part) => isMade(part.status)).length / wanted.length;
}

/** How much of some steps is made, from 0 to 1. A step with half of its parts is half a step. */
export const studioPlanShare = (steps: ReadonlyArray<StudioPlanStep>) =>
  steps.length > 0 ? steps.reduce((sum, step) => sum + madeOf(step), 0) / steps.length : 0;

/** A store page and a trailer are often made while the project is still tested. */
const PREPARED_EARLY = new Set(["Launch", "Release"]);

export function studioPlanProgress(plan: StudioPlan): StudioPlanProgress {
  const steps = new Map(plan.phases.map(({ id }) => [id, [] as StudioPlanStep[]]));
  const phaseIds = new Map<string, string>();
  for (const step of plan.steps) {
    const phaseId = studioPlanPhaseId(plan, step);
    if (phaseId === undefined) continue;
    steps.get(phaseId)?.push(step);
    phaseIds.set(step.id, phaseId);
  }
  // Someone who made half of a phase went past the ones before it, even if nobody said so.
  const reached = plan.phases.findLastIndex(({ id, name }) => {
    const share = studioPlanShare(steps.get(id)!.filter(({ byUser }) => !byUser));
    return share > 0 && share >= (PREPARED_EARLY.has(name) ? 1 : 0.5);
  });
  const said = Math.max(
    plan.phases.findIndex(({ id }) => id === plan.phaseId),
    reached,
    0,
  );
  const first = (from: number, isWanted: (step: StudioPlanStep) => boolean) =>
    plan.phases.findIndex(({ id }, index) => index >= from && steps.get(id)!.some(isWanted));
  const isOpen = ({ status }: StudioPlanStep) => status !== "done";
  // What only the user can do never holds the project back.
  const forAgents = (step: StudioPlanStep) => isOpen(step) && !step.byUser;
  const index =
    [first(said, forAgents), first(0, forAgents), first(said, isOpen), first(0, isOpen)].find(
      (found) => found >= 0,
    ) ?? -1;
  const phases = plan.phases.map((phase, position): StudioPlanPhaseProgress => {
    const inside = steps.get(phase.id)!;
    const done = inside.filter(({ status }) => status === "done").length;
    const isPassed = index < 0 || position < index;
    const state =
      position === index
        ? "now"
        : done < inside.length
          ? isPassed
            ? "behind"
            : "later"
          : isPassed || inside.length > 0
            ? "done"
            : "later";
    return { phase, state, steps: inside, done };
  });
  const behind = new Set(
    phases.flatMap(({ phase, state }) => (state === "behind" ? [phase.id] : [])),
  );
  return {
    phases,
    now: phases[index] ?? null,
    isBehind: ({ id }) => behind.has(phaseIds.get(id) ?? ""),
  };
}
