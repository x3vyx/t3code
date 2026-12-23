import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import type { StudioPlan } from "@t3tools/contracts/studioPlan";
import { useState } from "react";

import { gameStudioEnvironment as studio, useStudioLibrary } from "~/state/gameStudio";
import { useEnvironmentQuery } from "~/state/query";
import { filesOf } from "./planModel";

/** What one request may ask about. */
const MOST_FILES = 500;

/** The files that show what is done, by their path. */
export type PlanFiles = ReadonlyMap<string, GameAssetEntry>;

const NO_FILES: PlanFiles = new Map();

export function usePlanFiles(
  environmentId: EnvironmentId,
  cwd: string,
  plan: StudioPlan | null,
  /** Whether a chat may have made something to show. */
  isRunning: boolean,
) {
  const paths = [...new Set((plan?.steps ?? []).flatMap(filesOf))].slice(0, MOST_FILES);
  // Without a file to show, nobody has to look through the whole project.
  const isNeeded = paths.length > 0 || (plan !== null && isRunning);
  const { library } = useStudioLibrary(environmentId, isNeeded ? cwd : null);
  const { data } = useEnvironmentQuery(
    paths.length > 0 && library.revision !== null
      ? revisionedQuery(
          studio.resolveAssets({ environmentId, input: { cwd, paths } }),
          library.revision,
        )
      : null,
  );
  /** Asking about one more file starts over, and the others stay on screen meanwhile. */
  const [known, setKnown] = useState<{ readonly data: unknown; readonly files: PlanFiles }>({
    data: null,
    files: NO_FILES,
  });
  if (data && data !== known.data) {
    setKnown({
      data,
      files: new Map(data.assets.map((asset) => [asset.relativePath, asset])),
    });
  }
  return { files: known.files, library };
}
