/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { GameAssetFolderSummary, StudioFolderHolds } from "@t3tools/contracts/gameStudio";
import type { GameStudioPiecesListResult } from "@t3tools/contracts/studioPieces";
import { ListTree } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { FinishedMenu } from "./FinishedPage";
import { usePieces } from "./piecesContext";
import { counted, holdsOf, putInOrderPrompt } from "./piecesModel";
import { PieceGrid } from "./PieceTile";
import { StorageCard } from "./StorageCard";

function Heading({
  title,
  detail,
  children,
}: {
  title: string;
  detail: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-7 min-w-0 items-center gap-2">
      <h2 className="shrink-0 text-base font-semibold">{title}</h2>
      <span className="min-w-0 truncate pt-0.5 text-xs text-muted-foreground tabular-nums">
        {detail}
      </span>
      <span className="flex-1" />
      {children}
    </div>
  );
}

/** What the project weighs and its newest finished pieces, above the folders. */
export function FinishedPieces({ home }: { home: GameStudioPiecesListResult }) {
  const { onShow } = usePieces();
  return (
    <>
      <StorageCard />
      {home.total > 0 && (
        <div role="group" aria-label="Finished" className="flex min-w-0 flex-col gap-2">
          <Heading title="Finished" detail={counted(home.total, "piece")}>
            <FinishedMenu home={home} />
            <Button
              size="xs"
              variant="ghost-muted"
              aria-label="Show all finished pieces"
              onClick={() => onShow({ kind: "finished" })}
            >
              Show all
            </Button>
          </Heading>
          <PieceGrid pieces={home.pieces} rows={2} />
        </div>
      )}
    </>
  );
}

const GROUPS = [
  { holds: "source", title: "Source", detail: "footage, music, fonts, references" },
  { holds: "other", title: "Other folders", detail: "" },
  { holds: "drafts", title: "Drafts", detail: "tries and test renders" },
] as const satisfies ReadonlyArray<{ holds: StudioFolderHolds; title: string; detail: string }>;

/** The folders by what they hold. Finished pieces show above, without the folders they are in. */
export function FolderGroups({
  home,
  folders,
  children,
}: {
  home: GameStudioPiecesListResult;
  folders: ReadonlyArray<GameAssetFolderSummary>;
  children: (folder: GameAssetFolderSummary) => ReactNode;
}) {
  const { onShow } = usePieces();
  if (home.folders.length === 0) return folders.map(children);
  const groupOf = ({ relativePath }: GameAssetFolderSummary) => {
    const holds = holdsOf(home.folders, relativePath);
    return holds === "pieces" && home.total === 0 ? "other" : holds;
  };
  return GROUPS.map(({ holds, title, detail }) => {
    const inside = folders.filter((folder) => groupOf(folder) === holds);
    return inside.length === 0 ? null : (
      <div key={holds} role="group" aria-label={title} className="flex min-w-0 flex-col gap-2">
        <Heading title={title} detail={detail}>
          {holds === "drafts" && (
            <Button size="xs" variant="ghost-muted" onClick={() => onShow({ kind: "cleanUp" })}>
              Clean up
            </Button>
          )}
        </Heading>
        <div className="flex min-w-0 flex-col gap-4">{inside.map(children)}</div>
      </div>
    );
  });
}

/** For a project that nobody put in order yet. */
export function OrderHint({ home }: { home: GameStudioPiecesListResult }) {
  const { config, onAsk } = usePieces();
  const isSaid = config.folders?.some(({ holds }) => holds !== undefined);
  if (!onAsk || isSaid || home.folders.length === 0) return null;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-dashed p-3.5 text-xs">
      <p className="min-w-0 flex-1 text-pretty text-muted-foreground">
        Is something in the wrong place? An agent looks at the folders and shows you what it would
        move. Nothing moves without your OK.
      </p>
      <Button size="xs" variant="outline" onClick={() => onAsk(putInOrderPrompt)}>
        <ListTree />
        Put it in order
      </Button>
    </div>
  );
}
