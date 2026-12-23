import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  GameStudioPlanUpdateInput,
  StudioPlan,
  StudioPlanEdit,
  StudioPlanKeeping,
} from "@t3tools/contracts/studioPlan";
import { useMessages } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

const NOT_KEPT: StudioPlanKeeping = { isOn: false };

/** The plan of a project as it is now, and how to change it. */
export function usePlan(environmentId: EnvironmentId, cwd: string) {
  const m = useMessages();
  const { data, error } = useEnvironmentQuery(studio.plan({ environmentId, input: { cwd } }));
  const update = useAtomCommand(studio.updatePlan, { reportFailure: false });
  const canChange = useAtomValue(studio.updatePlan.permissionAtom(environmentId));

  /** Whether it worked. What went wrong is told to the user. */
  const change = async (wanted: GameStudioPlanUpdateInput["change"]) => {
    const result = await update({ environmentId, input: { cwd, change: wanted } });
    if (result._tag === "Success") return true;
    toastManager.add({ type: "error", title: formatEnvironmentQueryError(result.cause, m) });
    return false;
  };
  const plan = data?.plan ?? null;
  /** Something that takes away, with the way back. */
  const changeWithUndo = async (
    before: StudioPlan,
    wanted: GameStudioPlanUpdateInput["change"],
    done: { readonly title: string; readonly undo: string },
  ) => {
    if (!(await change(wanted))) return;
    toastManager.add({
      type: "success",
      title: done.title,
      actionProps: {
        children: done.undo,
        onClick: () => void change({ op: "restore", plan: before }),
      },
    });
  };
  return {
    plan,
    guess: data?.guess ?? null,
    keeping: data?.keeping ?? NOT_KEPT,
    isLoading: !data && !error,
    error,
    change: canChange ? change : undefined,
    edit: canChange ? (edit: StudioPlanEdit) => change({ op: "edit", edit }) : undefined,
    changeWithUndo: canChange ? changeWithUndo : undefined,
  };
}
