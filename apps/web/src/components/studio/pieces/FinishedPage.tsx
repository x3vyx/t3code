/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { GameStudioPiecesListResult, StudioShelf } from "@t3tools/contracts/studioPieces";
import { Ellipsis, FolderOpen, ListTree } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { Skeleton } from "~/components/ui/skeleton";
import { useFileContextMenu } from "~/fileContextMenu";
import { observeIntersection } from "~/lib/observeIntersection";
import { useStudio } from "../assets/studioContext";
import { Page } from "./Page";
import { usePieces } from "./piecesContext";
import { counted, putInOrderPrompt } from "./piecesModel";
import { PieceGrid } from "./PieceTile";
import { usePieceList } from "./usePieceList";

const FIRST = 24;
const ROWS = 2;
/** A row has two at least. */
const ALWAYS_SHOWN = ROWS * 2;
const MORE = 60;
const MOST = 1_000;

/** What someone can do with the folders the finished pieces are in. */
export function FinishedMenu({ home }: { home: GameStudioPiecesListResult }) {
  const { environmentId, cwd } = useStudio();
  const { onAsk } = usePieces();
  const files = useFileContextMenu(environmentId);
  const { revealLabel } = files.capabilities;
  const folders = revealLabel ? home.folders.filter(({ holds }) => holds === "pieces") : [];
  if (!onAsk && folders.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="icon-xs" variant="ghost-muted" aria-label="More for finished ones" />}
      >
        <Ellipsis />
      </MenuTrigger>
      <MenuPopup align="end">
        {folders.map(({ path }) => (
          <MenuItem
            key={path}
            onClick={() =>
              void files.activate("reveal-in-folder", {
                environmentId,
                filePath: path,
                workspaceRoot: cwd,
                isDirectory: true,
              })
            }
          >
            <FolderOpen />
            Open the folder {path}
          </MenuItem>
        ))}
        {onAsk && (
          <MenuItem onClick={() => onAsk(putInOrderPrompt)}>
            <ListTree />
            Ask an agent to put them in order
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}

/** Reads the shelf once it is near the screen, since there can be many. */
function ShelfPreview({ shelf }: { shelf: StudioShelf }) {
  const { onShow } = usePieces();
  const [isNear, setIsNear] = useState(false);
  const { data } = usePieceList(isNear ? { shelf: shelf.path, limit: FIRST } : null);
  const showAll = () => onShow({ kind: "finished", shelf: shelf.path });
  return (
    <div
      ref={(element) => {
        if (!element) return;
        return observeIntersection(element, (entry) => entry.isIntersecting && setIsNear(true), {
          rootMargin: "600px",
        });
      }}
      className="flex min-w-0 flex-col gap-2"
    >
      <div className="flex h-7 min-w-0 items-center gap-2">
        <h3 className="min-w-0 truncate text-sm font-medium" dir="auto">
          {shelf.name}
        </h3>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {shelf.total.toLocaleString()}
        </span>
        <span className="flex-1" />
        {shelf.total > ALWAYS_SHOWN && (
          <Button size="xs" variant="ghost-muted" onClick={showAll}>
            Show all
          </Button>
        )}
      </div>
      {data ? (
        <PieceGrid pieces={data.pieces} rows={ROWS} isOneSet />
      ) : (
        <Skeleton shape="card" className="h-40" />
      )}
    </div>
  );
}

/** Every piece of one shelf, read further as it is scrolled. */
function WholeShelf({ shelf }: { shelf: StudioShelf }) {
  const [limit, setLimit] = useState(MORE);
  const { data } = usePieceList({ shelf: shelf.path, limit });
  /** Stays on screen while more is read. */
  const [shown, setShown] = useState(data);
  if (data && data !== shown) setShown(data);
  const pieces = shown?.pieces ?? [];
  const hasMore = shown !== null && pieces.length < Math.min(shown.total, MOST);
  if (!shown) return <Skeleton shape="card" className="h-64" />;
  return (
    <>
      <PieceGrid pieces={pieces} isOneSet />
      {hasMore && (
        <div
          key={pieces.length}
          ref={(element) => {
            if (!element) return;
            return observeIntersection(
              element,
              (entry) => entry.isIntersecting && setLimit(Math.min(MOST, pieces.length + MORE)),
              { rootMargin: "800px" },
            );
          }}
          className="h-px"
        />
      )}
    </>
  );
}

/** All finished pieces, set by set, or all of one set. */
export function FinishedPage({ shelf: path }: { shelf: string | undefined }) {
  const { home } = usePieces();
  const shelves = home?.shelves ?? [];
  const only = path === undefined && shelves.length === 1 ? shelves[0] : undefined;
  const shelf = only ?? shelves.find((candidate) => candidate.path === path);
  return (
    <Page
      page={{ kind: "finished", ...(path === undefined ? {} : { shelf: path }) }}
      title={shelf && !only ? shelf.name : "Finished"}
      detail={counted(shelf?.total ?? home?.total ?? 0, "piece")}
      actions={home && <FinishedMenu home={home} />}
      isReady={home !== null}
    >
      {shelf ? (
        <WholeShelf key={shelf.path} shelf={shelf} />
      ) : (
        <div className="flex flex-col gap-6">
          {shelves.map((candidate) => (
            <ShelfPreview key={candidate.path} shelf={candidate} />
          ))}
        </div>
      )}
    </Page>
  );
}
