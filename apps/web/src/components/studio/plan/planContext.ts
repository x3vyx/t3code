import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { StudioPlan, StudioPlanEdit, StudioPlanStep } from "@t3tools/contracts/studioPlan";
import type { StudioPlanProgress } from "@t3tools/contracts/studioPlanProgress";
import { createContext, use } from "react";

import type { PlanChats } from "./planModel";
import type { PlanFiles } from "./usePlanFiles";

/** A step, or one part of it, and where on the screen it was chosen. */
export interface PlanSelection {
  readonly stepId: string;
  readonly part?: string | undefined;
  readonly anchor: HTMLElement;
}

export interface PlanContextValue {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly threadRef: ScopedThreadRef;
  readonly plan: StudioPlan;
  readonly progress: StudioPlanProgress;
  readonly files: PlanFiles;
  readonly chats: PlanChats;
  readonly onSelect: (selection: PlanSelection) => void;
  /** Writes in the chat beside the plan. Missing where nobody can write. */
  readonly onAsk: ((text: string) => void) | undefined;
  readonly onAskNewChat: ((text: string) => void) | undefined;
  /** Whether it worked. */
  readonly onEdit: ((edit: StudioPlanEdit) => Promise<boolean>) | undefined;
  readonly onLeaveOut: ((step: StudioPlanStep) => void) | undefined;
  readonly onOpenChat: (threadId: ThreadId, text?: string) => void;
  readonly onOpenFile: (path: string) => void;
}

export const PlanContext = createContext<PlanContextValue | null>(null);

export function usePlanContext(): PlanContextValue {
  const value = use(PlanContext);
  if (!value) throw new Error("Plan components need a PlanContext.");
  return value;
}
