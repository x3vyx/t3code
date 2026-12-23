/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type {
  GameStudioStorage,
  StudioDraft,
  StudioSetAside,
} from "@t3tools/contracts/studioPieces";
import {
  ArchiveRestore,
  ChevronDown,
  FolderOpen,
  ListChecks,
  ScanSearch,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button, InlineButton } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { Skeleton } from "~/components/ui/skeleton";
import { Spinner } from "~/components/ui/spinner";
import { useFileContextMenu } from "~/fileContextMenu";
import { useNowMinute } from "~/hooks/useNowMinute";
import { formatBytes } from "~/lib/formatBytes";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { useStudioListing } from "~/state/gameStudio";
import { AssetShelf } from "../assets/AssetShelf";
import { useWidth } from "../assets/layout";
import { useStudio } from "../assets/studioContext";
import { FolderHoldsItems } from "./FolderHoldsItems";
import { Page } from "./Page";
import { usePieces } from "./piecesContext";
import {
  counted,
  draftKey,
  HOLDS,
  isOlderThan,
  sizeOf,
  weightsOf,
  whatCanGoPrompt,
} from "./piecesModel";
import { WeightBar } from "./StorageCard";
import { useCleanUp } from "./useCleanUp";

const ROWS_SHOWN = 15;
const SHELF_FILES = 12;
/** A folder smaller than this is not what fills a disk. */
const WORTH_A_LOOK = 50_000_000;
/** These have their own rules, so nobody says what they hold. */
const OWN_NAMES: Readonly<Record<string, string>> = {
  ".git": "The project's history",
  ".t3": "This app's own files",
  node_modules: "Packages of code",
};

/** Something in it was approved, or an agent found out that it is still needed. */
const shouldStay = ({ canGo, wanted }: StudioDraft) => canGo === false || wanted !== undefined;

/** The newest pictures, videos and sounds of a draft, to see what it was. */
function DraftFiles({ draft }: { draft: StudioDraft }) {
  const { environmentId, cwd } = useStudio();
  const { onOpen, revision } = usePieces();
  const { width, ref } = useWidth();
  const files = useFileContextMenu(environmentId);
  const { revealLabel } = files.capabilities;
  const listing = {
    directory: draft.path,
    recursive: !draft.loose,
    sort: "newest" as const,
    showHidden: true,
  };
  const { data } = useStudioListing(
    environmentId,
    revision === null ? null : { cwd, ...listing, offset: 0, limit: SHELF_FILES },
    revision,
  );
  return (
    <div ref={ref} className="flex min-w-0 flex-col gap-1 pb-2">
      {data && data.assets.length > 0 ? (
        <AssetShelf
          title="Newest in it"
          count={data.total}
          assets={data.assets}
          width={width}
          tileSize="small"
          onOpen={(asset) =>
            onOpen(asset, { kind: "listing", listing, index: data.assets.indexOf(asset) })
          }
          actions={
            revealLabel && (
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() =>
                  void files.activate("reveal-in-folder", {
                    environmentId,
                    filePath: draft.path,
                    workspaceRoot: cwd,
                    isDirectory: true,
                  })
                }
              >
                <FolderOpen />
                Open the folder
              </Button>
            )
          }
        />
      ) : data ? (
        <p className="text-xs text-muted-foreground">No pictures, videos or sounds in it.</p>
      ) : (
        <Skeleton className="h-20" />
      )}
    </div>
  );
}

function DraftRow({
  draft,
  isPicked,
  onPick,
}: {
  draft: StudioDraft;
  isPicked: boolean;
  onPick: ((isPicked: boolean) => void) | undefined;
}) {
  const { onShow } = usePieces();
  const [isOpen, setIsOpen] = useState(false);
  const { canGo, files, finished, loose, modifiedAt, note, path, sizeBytes, wanted } = draft;
  return (
    <li className={cn("rounded-lg px-2", isPicked && "bg-accent/50")}>
      <div className="flex min-w-0 items-start gap-2">
        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 py-2">
          {onPick && (
            <span className="pt-0.5">
              <Checkbox checked={isPicked} onCheckedChange={onPick} aria-label={draftKey(draft)} />
            </span>
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm" dir="ltr">
              {loose ? `Loose files in ${path}` : path}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {counted(files, "file")}, last changed <RelativeTime timestamp={modifiedAt} />
            </span>
          </span>
          <span className="shrink-0 pt-px text-sm font-medium tabular-nums">
            {formatBytes(sizeBytes)}
          </span>
        </label>
        <span className="pt-1.5">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={isOpen ? "Hide what is in it" : "Show what is in it"}
            aria-expanded={isOpen}
            onClick={() => setIsOpen(!isOpen)}
          >
            <ChevronDown className={cn("transition-transform", isOpen && "rotate-180")} />
          </Button>
        </span>
      </div>
      {(finished || note || wanted !== undefined || canGo !== undefined) && (
        <div className={cn("flex flex-col gap-1 pb-2 text-xs", onPick && "ps-6.5")}>
          {finished && (
            <p className="text-muted-foreground">
              Finished:{" "}
              <InlineButton
                onClick={() =>
                  onShow(
                    finished.piece
                      ? { kind: "piece", id: finished.piece }
                      : { kind: "finished", shelf: finished.shelf },
                  )
                }
              >
                <bdi>{finished.name}</bdi>
              </InlineButton>
            </p>
          )}
          {wanted !== undefined && (
            <p className="text-warning-foreground">
              {counted(wanted, "file")} you approved or use behind the chats{" "}
              {wanted === 1 ? "is" : "are"} in it.
            </p>
          )}
          {(note || canGo !== undefined) && (
            <p className="text-pretty" dir="auto">
              {canGo !== undefined && (
                <Badge size="sm" variant={canGo ? "success" : "warning"} className="me-1.5">
                  {canGo ? "Can go" : "Keep"}
                </Badge>
              )}
              {note}
            </p>
          )}
        </div>
      )}
      {isOpen && <DraftFiles draft={draft} />}
    </li>
  );
}

/** Picks many at once, only by what is known about them. */
function PickMenu({ drafts }: { drafts: ReadonlyArray<StudioDraft> }) {
  const { onPickDrafts } = usePieces();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const safe = drafts.filter((draft) => !shouldStay(draft));
  // Someone may still work on what changed today.
  const rested = safe.filter(isOlderThan(1, now));
  const choices = [
    ["Whose piece is finished", rested.filter(({ finished }) => finished !== undefined)],
    ["That an agent says can go", safe.filter(({ canGo }) => canGo === true)],
    ["Not changed for a week", rested.filter(isOlderThan(7, now))],
    ["Not changed for a month", rested.filter(isOlderThan(30, now))],
    [safe.length < drafts.length ? "All but the ones to keep" : "All of them", safe],
  ] as const;
  return (
    <Menu>
      <MenuTrigger render={<Button size="xs" variant="outline" />}>
        <ListChecks />
        Pick
      </MenuTrigger>
      <MenuPopup align="end">
        {choices.map(([label, picked]) => (
          <MenuItem
            key={label}
            disabled={picked.length === 0}
            onClick={() => onPickDrafts(new Set(picked.map(draftKey)))}
          >
            {label}
            <MenuItemDetail>{formatBytes(sizeOf(picked))}</MenuItemDetail>
          </MenuItem>
        ))}
        <MenuItem onClick={() => onPickDrafts(new Set())}>None</MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function Drafts({ storage, canPick }: { storage: GameStudioStorage; canPick: boolean }) {
  const { onAsk, onPickDrafts, pickedDrafts } = usePieces();
  const [isWhole, setIsWhole] = useState(false);
  const { measuring } = storage;
  // They are sorted by size, so the rows would jump while they are counted.
  const drafts = measuring ? [] : storage.drafts;
  const shown = isWhole ? drafts : drafts.slice(0, ROWS_SHOWN);
  const pick = (draft: StudioDraft, isPicked: boolean) => {
    const next = new Set(pickedDrafts);
    if (isPicked) next.add(draftKey(draft));
    else next.delete(draftKey(draft));
    onPickDrafts(next);
  };
  return (
    <div role="group" aria-label="Drafts" className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <h3 className="text-base font-semibold">Drafts</h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          {formatBytes(sizeOf(storage.drafts))}
        </span>
        <span className="flex-1" />
        {drafts.length > 0 && onAsk && (
          <Button size="xs" variant="outline" onClick={() => onAsk(whatCanGoPrompt(storage))}>
            <ScanSearch />
            Ask an agent what can go
          </Button>
        )}
        {drafts.length > 1 && canPick && <PickMenu drafts={drafts} />}
      </div>
      <p className="text-xs text-pretty text-muted-foreground">
        {drafts.length > 0
          ? "Tries and test renders. What you set aside leaves the project at once, and you can put it back until you delete it for good."
          : measuring
            ? "Counting what is in your folders. A large project takes a moment the first time."
            : "Nothing to clean up. Folders named work, drafts or tmp count as drafts. If another folder is full of tries, say so below."}
      </p>
      {measuring && (
        <div className="flex flex-col gap-2" aria-busy>
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      )}
      {shown.length > 0 && (
        <ul className="-mx-2 flex flex-col gap-0.5">
          {shown.map((draft) => (
            <DraftRow
              key={draftKey(draft)}
              draft={draft}
              isPicked={pickedDrafts.has(draftKey(draft))}
              onPick={canPick ? (isPicked) => pick(draft, isPicked) : undefined}
            />
          ))}
        </ul>
      )}
      {drafts.length > shown.length && (
        <span className="self-start text-xs">
          <InlineButton tone="muted" onClick={() => setIsWhole(true)}>
            Show all {drafts.length}
          </InlineButton>
        </span>
      )}
    </div>
  );
}

function SetAsideRow({
  setAside: { at, deleting, id, items, stuck },
  cleanUp,
  isBusy,
}: {
  setAside: StudioSetAside;
  cleanUp: ReturnType<typeof useCleanUp>["cleanUp"];
  isBusy: boolean;
}) {
  const size = formatBytes(sizeOf(items));
  const deleteForGood = async () => {
    const isSure = await readLocalApi()?.dialogs.confirm(
      `Delete ${size} of drafts for good? This frees the space and cannot be undone.`,
      { variant: "destructive" },
    );
    if (isSure) await cleanUp?.({ op: "delete", id });
  };
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3.5">
      <div className="flex min-w-40 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium tabular-nums">{size}</span>
        <span className="line-clamp-2 text-xs text-muted-foreground" dir="ltr">
          {items.map(draftKey).join(", ")}
        </span>
        <span className="text-xs text-muted-foreground">
          {stuck ? (
            <span className="text-warning-foreground">
              Another program still uses some of it. Close it and try again.
            </span>
          ) : (
            <>
              Set aside <RelativeTime timestamp={at} />
            </>
          )}
        </span>
      </div>
      {deleting && !stuck ? (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Spinner size="sm" />
          Deleting
        </span>
      ) : (
        cleanUp && (
          <div className="flex gap-1.5">
            {!deleting && (
              <Button
                size="xs"
                variant="outline"
                disabled={isBusy}
                onClick={() => void cleanUp({ op: "putBack", id })}
              >
                <ArchiveRestore />
                Put back
              </Button>
            )}
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={isBusy}
              onClick={() => void deleteForGood()}
            >
              <Trash2 />
              {stuck ? "Delete the rest" : "Delete for good"}
            </Button>
          </div>
        )
      )}
    </li>
  );
}

function HoldsMenu({ path, label }: { path: string; label: string }) {
  return (
    <Menu>
      <MenuTrigger render={<Button size="xs" variant="ghost-muted" />}>
        {label}
        <ChevronDown />
      </MenuTrigger>
      <MenuPopup align="end">
        <FolderHoldsItems path={path} />
      </MenuPopup>
    </Menu>
  );
}

function FolderSize({
  path,
  sizeBytes,
  label,
}: {
  path: string;
  sizeBytes: number;
  label: string;
}) {
  const { onSetHolds } = usePieces();
  const own = path.split("/").flatMap((name) => OWN_NAMES[name] ?? [])[0];
  return (
    <div className="flex h-8 min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 truncate" dir="ltr">
        {path}
      </span>
      {own || !onSetHolds ? (
        <span className="shrink-0 px-1.5 text-xs text-muted-foreground">{own ?? label}</span>
      ) : (
        <HoldsMenu path={path} label={label} />
      )}
      <span className="w-18 shrink-0 text-end font-medium tabular-nums">
        {formatBytes(sizeBytes)}
      </span>
    </div>
  );
}

/** Large folders nobody called drafts, so that the user can. */
function OtherFolders({ storage }: { storage: GameStudioStorage }) {
  const large = storage.folders.filter(
    ({ holds, sizeBytes }) => holds !== "drafts" && sizeBytes >= WORTH_A_LOOK,
  );
  if (large.length === 0) return null;
  return (
    <div role="group" aria-label="Other large folders" className="flex min-w-0 flex-col gap-2">
      <h3 className="text-base font-semibold">Other large folders</h3>
      <p className="text-xs text-pretty text-muted-foreground">
        If one of them is only tries and test renders, say that it holds drafts. Then you can clear
        it away here too.
      </p>
      <ul className="flex flex-col text-sm">
        {large.map(({ holds, parts, path, sizeBytes }) => (
          <li key={path} className="border-b py-1 last:border-b-0">
            <FolderSize
              path={path}
              sizeBytes={sizeBytes}
              label={HOLDS.find(([candidate]) => candidate === holds)![1]}
            />
            {parts.length > 1 && (
              <ul className="ps-4 text-xs text-muted-foreground">
                {parts.slice(0, 5).map((part) => (
                  <li key={part.path}>
                    <FolderSize path={part.path} sizeBytes={part.sizeBytes} label="Change" />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What takes space in a project, and a way to get rid of what nobody needs any more. */
export function CleanUpPage() {
  const { onPickDrafts, pickedDrafts, storage } = usePieces();
  const { cleanUp, isBusy } = useCleanUp();
  const picked = storage?.drafts.filter((draft) => pickedDrafts.has(draftKey(draft))) ?? [];
  const size = formatBytes(sizeOf(picked));

  const setAside = async () => {
    const kept = picked.filter(shouldStay).length;
    const isSure = await readLocalApi()?.dialogs.confirm(
      `Set ${size} of drafts aside? They leave the project at once, and you can put them back until you delete them for good.${
        kept > 0 ? ` ${counted(kept, "of them has", "of them have")} something to keep.` : ""
      }`,
      { initialFocus: "confirm" },
    );
    if (!isSure || !cleanUp) return;
    const isDone = await cleanUp({
      op: "setAside",
      drafts: picked.map(({ path, loose }) => ({ path, ...(loose ? { loose } : {}) })),
    });
    if (isDone) onPickDrafts(new Set());
  };

  return (
    <Page
      page={{ kind: "cleanUp" }}
      title="Clean up"
      detail={
        storage?.freeBytes === undefined
          ? undefined
          : `${formatBytes(storage.freeBytes)} free on this disk`
      }
      isReady={storage !== null}
      footer={
        picked.length > 0 && (
          <div
            role="toolbar"
            aria-label="Picked drafts"
            className="flex shrink-0 flex-wrap items-center gap-1 border-t bg-background px-3 py-2"
          >
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Pick none"
              onClick={() => onPickDrafts(new Set())}
            >
              <X />
            </Button>
            <span className="me-auto px-1 text-xs text-muted-foreground tabular-nums">
              {counted(picked.length, "folder")} picked
            </span>
            <Button size="sm" disabled={isBusy} onClick={() => void setAside()}>
              {isBusy ? "Setting aside…" : `Set ${size} aside`}
            </Button>
          </div>
        )
      }
    >
      {storage ? (
        <div className="mx-auto flex max-w-4xl flex-col gap-6">
          <div className="flex flex-col gap-3">
            <p className="flex items-center gap-2 text-2xl leading-none font-semibold tabular-nums">
              {formatBytes(storage.sizeBytes)}
              {storage.measuring && <Spinner size="sm" tone="muted" aria-label="Still counting" />}
            </p>
            <WeightBar weights={weightsOf(storage)} />
          </div>
          {storage.setAside.length > 0 && (
            <div role="group" aria-label="Set aside" className="flex min-w-0 flex-col gap-2">
              <h3 className="text-base font-semibold">Set aside</h3>
              <ul className="divide-y rounded-xl border bg-card/60">
                {storage.setAside.map((setAsideNow) => (
                  <SetAsideRow
                    key={setAsideNow.id}
                    setAside={setAsideNow}
                    cleanUp={cleanUp}
                    isBusy={isBusy}
                  />
                ))}
              </ul>
            </div>
          )}
          <Drafts storage={storage} canPick={cleanUp !== undefined} />
          <OtherFolders storage={storage} />
        </div>
      ) : (
        <div className="mx-auto flex max-w-4xl flex-col gap-3" aria-busy>
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-2" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      )}
    </Page>
  );
}
