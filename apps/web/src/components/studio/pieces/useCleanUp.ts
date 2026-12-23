/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { useAtomValue } from "@effect/atom-react";
import type {
  GameStudioCleanUpInput,
  GameStudioCleanUpResult,
} from "@t3tools/contracts/studioPieces";
import { useMessages } from "gt-react";
import { useState } from "react";

import { toastManager } from "~/components/ui/toast";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { formatEnvironmentQueryError } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { useStudio } from "../assets/studioContext";
import { counted } from "./piecesModel";

type Stayed = GameStudioCleanUpResult["stayed"][number];

const WHY: Readonly<Record<Stayed["why"], string>> = {
  recent: "was changed in the last minutes",
  tracked: "has files that git keeps",
  inUse: "is used by another program",
  taken: "has something new in its place",
  gone: "is gone",
};
const MOST_TOLD = 5;

/** Clears drafts away or brings them back, and says what stayed and why. */
export function useCleanUp() {
  const m = useMessages();
  const { environmentId, cwd } = useStudio();
  const run = useAtomCommand(studio.cleanUp, { reportFailure: false });
  const isAllowed = useAtomValue(studio.cleanUp.permissionAtom(environmentId));
  const [isBusy, setIsBusy] = useState(false);
  /** Whether it was done, at least for a part. */
  const cleanUp = async (change: GameStudioCleanUpInput["change"]) => {
    setIsBusy(true);
    const result = await run({ environmentId, input: { cwd, change } });
    setIsBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: "That did not work",
        description: formatEnvironmentQueryError(result.cause, m),
      });
      return false;
    }
    const { stayed } = result.value;
    if (stayed.length > 0) {
      const more = stayed.length - MOST_TOLD;
      toastManager.add({
        type: "warning",
        title: `${counted(stayed.length, "folder")} stayed`,
        description: [
          ...stayed.slice(0, MOST_TOLD).map(({ path, why }) => `${path} ${WHY[why]}.`),
          ...(more > 0 ? [`And ${more} more.`] : []),
        ].join("\n"),
      });
    }
    return true;
  };
  return { cleanUp: isAllowed ? cleanUp : undefined, isBusy };
}
