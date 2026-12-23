import type { GameStudioPiecesListInput } from "@t3tools/contracts/studioPieces";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";

import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { useEnvironmentQuery } from "~/state/query";
import { useStudio } from "../assets/studioContext";
import { usePieces } from "./piecesContext";

/** The newest pieces of one shelf, read again whenever they may have changed. */
export function usePieceList(input: Omit<GameStudioPiecesListInput, "cwd"> | null) {
  const { environmentId, cwd } = useStudio();
  const { revision, verdicts } = usePieces();
  return useEnvironmentQuery(
    input && revision !== null
      ? revisionedQuery(studio.listPieces({ environmentId, input: { cwd, ...input } }), revision, {
          detail: verdicts,
        })
      : null,
  );
}
