import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  GameAssetConfig,
  GameAssetEntry,
  GameAssetFolderSummary,
  GameReview,
} from "@t3tools/contracts/gameStudio";
import type { GameStudioPiecesListResult } from "@t3tools/contracts/studioPieces";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import { T, useGT } from "gt-react";
import { Ellipsis, Images, SearchX } from "lucide-react";
import { useEffect, useLayoutEffect, useState, type DragEvent } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { Skeleton } from "~/components/ui/skeleton";
import { toastManager } from "~/components/ui/toast";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useFileContextMenu } from "~/fileContextMenu";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  resolveThreadDetailRef,
  useQuietThreadShell,
  useTimelineVisibleTurnItems,
} from "~/state/entities";
import {
  gameStudioEnvironment,
  resolveAssetImportDir,
  useAssetImport,
  useStudioLibrary,
  useStudioListing,
} from "~/state/gameStudio";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { AssetGrid } from "./assets/AssetGrid";
import { isMostlySound } from "./assets/assetModel";
import { AssetShelf } from "./assets/AssetShelf";
import { AssetsToolbar } from "./assets/AssetsToolbar";
import { chatMediaPaths } from "./assets/chatMedia";
import { useWidth } from "./assets/layout";
import { SelectionBar } from "./assets/SelectionBar";
import { SoundPlayer } from "./assets/soundPlayer";
import { StudioContext, useStudio, type StudioContextValue } from "./assets/studioContext";
import { useAssetActions, type StudioChat } from "./assets/useAssetActions";
import {
  isFlat,
  isHome,
  listingOf,
  markSeen,
  PAGE_SIZE,
  placeKey,
  readPreferences,
  rememberedWorkspace,
  rememberView,
  savePreferences,
  type AssetSource,
  type AssetsView,
} from "./assets/viewState";
import { showInChat } from "./canvas/showInChat";
import { useStudioRequest } from "./openInStudio";
import { CleanUpPage } from "./pieces/CleanUpPage";
import { FinishedPage } from "./pieces/FinishedPage";
import { FolderHoldsItems } from "./pieces/FolderHoldsItems";
import { FinishedPieces, FolderGroups, OrderHint } from "./pieces/HomeSections";
import { PiecePage } from "./pieces/PiecePage";
import { PiecesContext, usePieces, type PiecesContextValue } from "./pieces/piecesContext";
import { homeLabelOf } from "./pieces/piecesModel";
import { Notice } from "./StudioControls";
import { useOpenChat } from "./useOpenChat";
import { AssetViewer } from "./viewer/AssetViewer";
import { CompareView } from "./viewer/CompareView";

const SHELF_ASSETS = 12;
const HOME_PIECES = 24;
const NO_PIECES: GameStudioPiecesListResult = { pieces: [], total: 0, shelves: [], folders: [] };

/** Moves when the user approved another file, which can be the final one of its piece. */
function verdictsOf(reviews: ReadonlyMap<string, GameReview>) {
  const approved = [...reviews.values()].filter(({ verdict }) => verdict === "approved");
  const [latest = ""] = approved
    .map(({ reviewedAt }) => reviewedAt)
    .toSorted((a, b) => (a < b ? 1 : -1));
  return `${approved.length} ${latest}`;
}

export interface AssetsPanelProps {
  environmentId: EnvironmentId;
  cwd: string;
  threadRef: ScopedThreadRef;
  chat: StudioChat;
  onAddToCanvas?: ((asset: GameAssetEntry) => void) | undefined;
}

export function AssetsPanel(props: AssetsPanelProps) {
  return <AssetBrowser key={`${props.environmentId}\0${props.cwd}`} {...props} />;
}

function AssetBrowser({ environmentId, cwd, threadRef, chat, onAddToCanvas }: AssetsPanelProps) {
  const [remembered] = useState(() => {
    const { view, opened, seenAt } = rememberedWorkspace(environmentId, cwd);
    return { view, opened: new Set(opened), seenAt };
  });
  const [view, setView] = useState(remembered.view);
  const [opened, setOpened] = useState<ReadonlySet<string>>(remembered.opened);
  const [selected, setSelected] = useState<ReadonlyMap<string, GameAssetEntry>>(() => new Map());
  const [preferences, setPreferences] = useState(readPreferences);
  const [sounds] = useState(() => new SoundPlayer());
  const [compared, setCompared] = useState<ReadonlyArray<GameAssetEntry> | null>(null);
  const [pickedDrafts, setPickedDrafts] = useState<ReadonlySet<string>>(() => new Set());
  const { library, error } = useStudioLibrary(environmentId, cwd);
  const { config, media, revision, reviews, scanning } = library;
  const verdicts = verdictsOf(reviews);
  const found = useEnvironmentQuery(
    revision === null
      ? null
      : revisionedQuery(
          gameStudioEnvironment.listPieces({ environmentId, input: { cwd, limit: HOME_PIECES } }),
          revision,
          { detail: verdicts },
        ),
  );
  const home = found.data ?? (found.error ? NO_PIECES : null);
  const page = view.pages.at(-1);
  // Counting a large project takes the disk a while, so only what shows it asks for it.
  const showsStorage = home !== null && home.folders.length > 0 && (page || isHome(view));
  const storage = useEnvironmentQuery(
    showsStorage ? gameStudioEnvironment.storage({ environmentId, input: { cwd } }) : null,
  );

  const changeView = (change: Partial<AssetsView>) => {
    const next = { ...view, ...change };
    rememberView(environmentId, cwd, next);
    setView(next);
  };
  const open = (asset: GameAssetEntry, source: AssetSource) => {
    rememberedWorkspace(environmentId, cwd).opened.add(asset.relativePath);
    setOpened((previous) => new Set(previous).add(asset.relativePath));
    sounds.stop();
    setCompared(null);
    changeView({ open: { asset, source } });
  };
  const compare = (assets: ReadonlyArray<GameAssetEntry>) => {
    sounds.stop();
    setCompared(assets);
  };
  const deselect = (asset: GameAssetEntry) =>
    setSelected((previous) => {
      const next = new Map(previous);
      next.delete(asset.relativePath);
      return next;
    });
  const actions = useAssetActions({
    environmentId,
    cwd,
    media,
    scene: config.scene,
    reviews,
    chat,
    onAddToCanvas,
    onDeleted: deselect,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Leaving the panel ends what it plays and starts the next visit's "new" marks.
  useEffect(
    () => () => {
      sounds.stop();
      markSeen(environmentId, cwd);
    },
    [cwd, environmentId, sounds],
  );

  useChatRequest({ environmentId, cwd, threadRef, revision, onOpen: open });

  const targetDir = resolveAssetImportDir(config, view.directory);
  const { allowed: canImport, upload } = useAssetImport(environmentId, cwd, targetDir);
  const importFiles = async (files: File[]) => {
    const { assets, error: failure } = await upload(files);
    if (failure) toastManager.add({ type: "error", title: failure });
    if (assets.length > 0) changeView({ directory: targetDir, flat: false, kind: null, pages: [] });
  };
  const { dragging, dropHandlers } = useFileDrop(canImport, importFiles);

  const context: StudioContextValue = {
    environmentId,
    cwd,
    media,
    reviews,
    sounds,
    seenAt: remembered.seenAt,
    opened,
    pixelated: preferences.pixelated,
    selected,
    onSelect: (assets, adding) =>
      setSelected((previous) => {
        const next = new Map(previous);
        for (const asset of assets) {
          if (adding) next.set(asset.relativePath, asset);
          else next.delete(asset.relativePath);
        }
        return next;
      }),
    onContextMenu: (asset, event) => void actions.showMenu(asset, event),
  };

  const ownerWindow = useOwnerWindow();
  const { openChat } = useOpenChat(threadRef, "assets");
  const saveConfig = useAtomCommand(gameStudioEnvironment.saveAssetsConfig);
  const canSaveConfig = useAtomValue(
    gameStudioEnvironment.saveAssetsConfig.permissionAtom(environmentId),
  );
  const pieces: PiecesContextValue = {
    threadRef,
    revision,
    verdicts,
    config,
    home,
    storage: storage.data,
    actions,
    tileSize: preferences.tileSize,
    onAsk: chat.onInsertText,
    onOpen: open,
    onCompare: compare,
    onOpenChat: (threadId, message) => {
      openChat(threadId);
      if (message) showInChat(scopeThreadRef(environmentId, threadId), message, ownerWindow);
    },
    onShow: (next) => {
      const place = JSON.stringify(next);
      const at = view.pages.findIndex((known) => JSON.stringify(known) === place);
      // Only the way back leads to where a page was scrolled to.
      if (at === -1) rememberedWorkspace(environmentId, cwd).scroll.delete(place);
      changeView({ pages: at === -1 ? [...view.pages, next] : view.pages.slice(0, at + 1) });
    },
    onBack: () => {
      sounds.stop();
      changeView({ pages: view.pages.slice(0, -1) });
    },
    onSetHolds: canSaveConfig
      ? (path, holds) => {
          const { folders = [] } = config;
          const said = folders.find((folder) => folder.path === path);
          const others = folders.filter((folder) => folder !== said);
          void saveConfig({
            environmentId,
            input: {
              cwd,
              config: { ...config, folders: [...others, { ...said, path, holds }] },
            },
          });
        }
      : undefined,
    pickedDrafts,
    onPickDrafts: setPickedDrafts,
  };

  return (
    <StudioContext value={context}>
      <PiecesContext value={pieces}>
        <section
          className="@container relative flex h-full min-h-0 flex-col bg-background text-sm"
          {...dropHandlers}
        >
          {compared ? (
            <CompareView
              assets={compared}
              actions={actions}
              onOpen={(asset) => open(asset, { kind: "list", assets: compared })}
              onClose={() => setCompared(null)}
            />
          ) : view.open ? (
            <AssetViewer
              open={view.open}
              revision={revision}
              actions={actions}
              chat={chat}
              onOpen={open}
              onClose={() => changeView({ open: null })}
              onCompare={compare}
            />
          ) : (
            <>
              {page?.kind === "finished" ? (
                <FinishedPage key={page.shelf} shelf={page.shelf} />
              ) : page?.kind === "piece" ? (
                <PiecePage key={page.id} id={page.id} />
              ) : page?.kind === "cleanUp" ? (
                <CleanUpPage />
              ) : (
                <Browse
                  view={view}
                  revision={revision}
                  scanning={scanning}
                  config={config}
                  preferences={preferences}
                  threadRef={threadRef}
                  onChange={changeView}
                  onPreferences={(change) => {
                    savePreferences(change);
                    setPreferences((previous) => ({ ...previous, ...change }));
                  }}
                  onImport={canImport ? (files) => void importFiles(files) : null}
                  onOpen={open}
                />
              )}
              {selected.size > 0 && (
                <SelectionBar
                  assets={[...selected.values()]}
                  actions={actions}
                  onCompare={compare}
                  onClear={() => setSelected(new Map())}
                />
              )}
            </>
          )}
          <Notice message={error ?? (page ? storage.error : null)} />
          {dragging && (
            <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-xl border-2 border-dashed border-primary bg-background/85 text-center">
              <T>Drop files to add them to the project</T>
            </div>
          )}
        </section>
      </PiecesContext>
    </StudioContext>
  );
}

/** Opens the file the chat asked to see, or hands it to the file panel when it is not media here. */
function useChatRequest({
  environmentId,
  cwd,
  threadRef,
  revision,
  onOpen,
}: {
  environmentId: EnvironmentId;
  cwd: string;
  threadRef: ScopedThreadRef;
  revision: string | null;
  onOpen: (asset: GameAssetEntry, source: AssetSource) => void;
}) {
  const threadKey = scopedThreadKey(threadRef);
  const path = useStudioRequest(({ request }) =>
    request?.threadKey === threadKey ? request.path : null,
  );
  const { data, error, isPending } = useEnvironmentQuery(
    path !== null && revision !== null
      ? gameStudioEnvironment.resolveAssets({ environmentId, input: { cwd, paths: [path] } })
      : null,
  );
  const answered = path !== null && !isPending && (data !== null || error !== null);
  const show = useStableCallback((requested: string) => {
    useStudioRequest.setState({ request: null });
    const asset = data?.assets[0];
    if (asset) onOpen(asset, { kind: "list", assets: [asset] });
    else useRightPanelStore.getState().openFile(threadRef, requested, undefined, "preview");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Takes a request from the chat, which can come before or after this panel opens.
  useEffect(() => {
    if (answered) show(path);
  }, [answered, path, show]);
}

function useFileDrop(enabled: boolean, onFiles: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false);
  const hasFiles = (event: DragEvent) => enabled && event.dataTransfer.types.includes("Files");
  return {
    dragging,
    dropHandlers: {
      onDragOver: (event: DragEvent) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setDragging(true);
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      },
      onDrop: (event: DragEvent) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        onFiles([...event.dataTransfer.files]);
      },
    },
  };
}

function Browse({
  view,
  revision,
  scanning,
  config,
  preferences,
  threadRef,
  onChange,
  onPreferences,
  onImport,
  onOpen,
}: {
  view: AssetsView;
  revision: string | null;
  scanning: boolean;
  config: GameAssetConfig;
  preferences: ReturnType<typeof readPreferences>;
  threadRef: ScopedThreadRef;
  onChange: (change: Partial<AssetsView>) => void;
  onPreferences: (change: Partial<ReturnType<typeof readPreferences>>) => void;
  onImport: ((files: File[]) => void) | null;
  onOpen: (asset: GameAssetEntry, source: AssetSource) => void;
}) {
  const { environmentId, cwd, reviews } = useStudio();
  const { home } = usePieces();
  const query = useDebouncedValue(view.query.trim(), 150);
  const shown = { ...view, query };
  const flat = isFlat(shown);
  const listing = listingOf(shown);
  const place = placeKey(shown);
  // Nothing is asked before the library answers, or the first listing would be read twice.
  const ready = revision !== null;
  const first = useStudioListing(
    environmentId,
    ready
      ? {
          cwd,
          ...listing,
          offset: 0,
          limit: PAGE_SIZE,
          ...(flat ? {} : { folderAssets: SHELF_ASSETS }),
        }
      : null,
    revision,
  );
  const counts = useStudioListing(
    environmentId,
    ready
      ? {
          cwd,
          directory: view.directory,
          recursive: true,
          sort: "newest",
          limit: 0,
          ...(query ? { query } : {}),
          ...(view.showHidden ? { showHidden: true } : {}),
        }
      : null,
    revision,
  );
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const { width, ref: widthRef } = useWidth();
  const atHome = isHome(shown);
  // The pieces come first, and folders that are there before them would jump down.
  const data = atHome && home === null ? null : first.data;
  const laidOut = data !== null && width > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Puts each place back where it was scrolled to, once it is tall enough again.
  useLayoutEffect(() => {
    if (!scroller || !laidOut) return;
    scroller.scrollTo({ top: rememberedWorkspace(environmentId, cwd).scroll.get(place) ?? 0 });
  }, [cwd, environmentId, laidOut, place, scroller]);

  const reviewed = { approved: 0, changes: 0 };
  for (const { verdict } of reviews.values()) if (verdict) reviewed[verdict]++;

  const openListed = (asset: GameAssetEntry, index: number) =>
    onOpen(asset, { kind: "listing", listing, index });
  const files = data?.assets ?? [];
  const folders = data?.folders ?? [];
  const empty = data !== null && data.total === 0 && folders.length === 0;
  const shelfOf = (folder: GameAssetFolderSummary) => (
    <FolderShelf
      key={folder.relativePath}
      folder={folder}
      width={width}
      tileSize={preferences.tileSize}
      config={config}
      onOpen={onOpen}
      onOpenFolder={() => onChange({ directory: folder.relativePath })}
    />
  );
  return (
    <>
      <AssetsToolbar
        view={view}
        homeLabel={homeLabelOf(home)}
        counts={counts.data?.counts ?? null}
        reviewed={reviewed}
        scanning={scanning}
        pixelated={preferences.pixelated}
        tileSize={preferences.tileSize}
        onChange={onChange}
        onPixelated={(pixelated) => onPreferences({ pixelated })}
        onTileSize={(tileSize) => onPreferences({ tileSize })}
        onImport={onImport}
      />
      <Notice message={first.error} />
      <div
        ref={setScroller}
        tabIndex={-1}
        data-workspace-focus-default
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-3 pb-6 outline-none"
        onScroll={(event) => {
          if (laidOut) {
            rememberedWorkspace(environmentId, cwd).scroll.set(
              place,
              event.currentTarget.scrollTop,
            );
          }
        }}
      >
        <div ref={widthRef} className="flex min-h-full min-w-0 flex-col gap-4">
          {atHome && (
            <ChatShelf
              threadRef={threadRef}
              revision={revision}
              width={width}
              tileSize={preferences.tileSize}
              onOpen={onOpen}
            />
          )}
          {atHome && data && home ? (
            <>
              <FinishedPieces home={home} />
              <FolderGroups home={home} folders={folders}>
                {shelfOf}
              </FolderGroups>
            </>
          ) : (
            folders.map(shelfOf)
          )}
          {!data && !first.error && <LoadingGrid />}
          {empty &&
            (query || view.kind || view.review ? (
              <NoMatches onClear={() => onChange({ query: "", kind: null, review: null })} />
            ) : scanning ? (
              <LoadingGrid />
            ) : (
              <NoFiles onImport={onImport} />
            ))}
          {data !== null && data.total > 0 && (
            <div className="flex min-w-0 flex-col gap-2">
              {folders.length > 0 && (
                <h3 className="text-sm font-medium">
                  {view.directory === "" ? <T>Project folder</T> : <T>In this folder</T>}
                </h3>
              )}
              <AssetGrid
                key={place}
                listing={listing}
                firstPage={files}
                total={data.total}
                revision={revision}
                sound={view.kind === "audio" || isMostlySound(files)}
                width={width}
                tileSize={preferences.tileSize}
                scroller={scroller}
                onOpen={openListed}
              />
            </div>
          )}
          {atHome && data && home && <OrderHint home={home} />}
        </div>
      </div>
    </>
  );
}

function ChatShelf({
  threadRef,
  revision,
  width,
  tileSize,
  onOpen,
}: {
  threadRef: ScopedThreadRef;
  revision: string | null;
  width: number;
  tileSize: ReturnType<typeof readPreferences>["tileSize"];
  onOpen: (asset: GameAssetEntry, source: AssetSource) => void;
}) {
  const { environmentId, cwd } = useStudio();
  // Asked about a chat that is not sent yet, the client takes it for deleted and looks again up to
  // 30 seconds later, which would hold back the first messages.
  const waitForShell = useComposerDraftStore(
    (store) => store.getDraftSessionByRef(threadRef) !== null,
  );
  const shellExists = useQuietThreadShell(threadRef) !== null;
  const detailRef = resolveThreadDetailRef(threadRef, { shellExists, waitForShell });
  const paths = chatMediaPaths(useTimelineVisibleTurnItems(detailRef));
  const resolved = useEnvironmentQuery(
    paths.length > 0 && revision !== null
      ? revisionedQuery(
          gameStudioEnvironment.resolveAssets({ environmentId, input: { cwd, paths } }),
          revision,
        )
      : null,
  );
  const assets = resolved.data?.assets ?? [];
  if (assets.length === 0) return null;
  return (
    <AssetShelf
      title={<T>From this chat</T>}
      count={assets.length}
      assets={assets}
      width={width}
      tileSize={tileSize}
      onOpen={(asset) => onOpen(asset, { kind: "list", assets })}
    />
  );
}

function FolderShelf({
  folder,
  width,
  tileSize,
  config,
  onOpen,
  onOpenFolder,
}: {
  folder: GameAssetFolderSummary;
  width: number;
  tileSize: ReturnType<typeof readPreferences>["tileSize"];
  config: GameAssetConfig;
  onOpen: (asset: GameAssetEntry, source: AssetSource) => void;
  onOpenFolder: () => void;
}) {
  const { count, hidden, modifiedAt, name, relativePath, assets } = folder;
  const listing = {
    directory: relativePath,
    recursive: true,
    sort: "newest" as const,
    ...(hidden ? { showHidden: true } : {}),
  };
  return (
    <AssetShelf
      title={<span dir="ltr">{name}</span>}
      detail={
        <span className="flex items-center gap-1.5">
          <span className="tabular-nums">{count.toLocaleString()}</span>
          <span aria-hidden>·</span>
          <RelativeTime timestamp={modifiedAt} />
          {hidden && (
            <Badge size="sm" variant="outline">
              <T>Hidden</T>
            </Badge>
          )}
        </span>
      }
      count={count}
      assets={assets}
      width={width}
      tileSize={tileSize}
      actions={<FolderMenu relativePath={relativePath} hidden={hidden === true} config={config} />}
      onOpen={(asset) => onOpen(asset, { kind: "listing", listing, index: assets.indexOf(asset) })}
      onOpenAll={onOpenFolder}
    />
  );
}

function FolderMenu({
  relativePath,
  hidden,
  config,
}: {
  relativePath: string;
  hidden: boolean;
  config: GameAssetConfig;
}) {
  const gt = useGT();
  const { environmentId, cwd } = useStudio();
  const files = useFileContextMenu(environmentId);
  const saveConfig = useAtomCommand(gameStudioEnvironment.saveAssetsConfig);
  const { revealLabel } = files.capabilities;
  const { hiddenDirs = [] } = config;
  const configured = hiddenDirs.includes(relativePath);
  const save = (next: ReadonlyArray<string>) =>
    void saveConfig({
      environmentId,
      input: { cwd, config: { ...config, hiddenDirs: next } },
    });
  if (!revealLabel && hidden && !configured) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Folder options`}>
            <Ellipsis />
          </Button>
        }
      />
      <MenuPopup align="end">
        {revealLabel && (
          <MenuItem
            onClick={() =>
              void files.activate("reveal-in-folder", {
                environmentId,
                filePath: relativePath,
                workspaceRoot: cwd,
                isDirectory: true,
              })
            }
          >
            {revealLabel}
          </MenuItem>
        )}
        {configured ? (
          <MenuItem onClick={() => save(hiddenDirs.filter((dir) => dir !== relativePath))}>
            <T>Stop hiding this folder</T>
          </MenuItem>
        ) : (
          !hidden && (
            <MenuItem onClick={() => save([...hiddenDirs, relativePath])}>
              <T>Hide this folder</T>
            </MenuItem>
          )
        )}
        <FolderHoldsItems path={relativePath} />
      </MenuPopup>
    </Menu>
  );
}

function LoadingGrid() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-2.5">
      {Array.from({ length: 12 }, (_, index) => (
        <Skeleton key={index} shape="card" className="aspect-square" />
      ))}
    </div>
  );
}

function NoFiles({ onImport }: { onImport: ((files: File[]) => void) | null }) {
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Images />
        </EmptyMedia>
        <EmptyTitle>
          <T>No images, videos or sounds yet</T>
        </EmptyTitle>
        <EmptyDescription>
          {onImport ? (
            <T>They show up here as soon as they are made. You can also drop files here.</T>
          ) : (
            <T>They show up here as soon as they are made.</T>
          )}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function NoMatches({ onClear }: { onClear: () => void }) {
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX />
        </EmptyMedia>
        <EmptyTitle>
          <T>Nothing matches</T>
        </EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" variant="outline" onClick={onClear}>
          <T>Clear filters</T>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
