import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  GameAssetConfig,
  GameAssetEntry,
  GameAssetKind,
  GameAssetSort,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpDown,
  Box,
  ChevronLeft,
  ChevronRight,
  FileJson,
  Grid2x2,
  ImageIcon,
  List,
  Music,
  RefreshCw,
  Type,
  Upload,
  Video,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import FontViewer from "~/components/files/FontViewer";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { formatBytes } from "~/lib/formatBytes";
import { cn } from "~/lib/utils";
import {
  gameStudioEnvironment as studio,
  readAssetsViewState,
  rememberAssetConfig,
  resolveAssetImportDir,
  saveAssetsViewState,
  useAssetImport,
  useWorkspaceAssetUrl,
} from "~/state/gameStudio";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { AssetFolders } from "./AssetFolders";
import { ImageInspector } from "./ImageInspector";
import { Model3dPreview } from "./Model3dPreview";
import { Notice, Tool } from "./StudioControls";

export interface AssetsPanelProps {
  environmentId: EnvironmentId;
  cwd: string;
  onAddToCanvas?: ((asset: GameAssetEntry) => void) | undefined;
  onInsertPathInChat?: ((relativePath: string) => void) | undefined;
  onOpenFile?: ((relativePath: string) => void) | undefined;
}

const PAGE_LIMIT = 96;

type PreviewProps = Pick<AssetsPanelProps, "environmentId" | "cwd"> & {
  asset: GameAssetEntry;
  pixelated: boolean;
};

function Thumbnail({ environmentId, cwd, asset, pixelated }: PreviewProps) {
  const url = useWorkspaceAssetUrl(environmentId, cwd, asset.relativePath, asset.modifiedAt);
  return url ? (
    <img
      className="size-full object-contain"
      alt=""
      loading="lazy"
      src={url}
      style={{ imageRendering: pixelated ? "pixelated" : "auto" }}
    />
  ) : (
    <ImageIcon />
  );
}

const icons = {
  image: ImageIcon,
  audio: Music,
  video: Video,
  model3d: Box,
  font: Type,
  data: FileJson,
};

function AssetRow({
  compact,
  selected,
  onClick,
  ...props
}: PreviewProps & { compact: boolean; selected: boolean; onClick: () => void }) {
  const { asset } = props;
  const Icon = icons[asset.kind];
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Mint the thumbnail only once its row enters the viewport.
  useEffect(() => {
    if (asset.kind !== "image" || !ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "150px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [asset.kind]);
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={selected}
      aria-label={asset.relativePath}
      onClick={onClick}
      className={cn(
        "flex min-w-0 cursor-pointer gap-2 rounded-lg border p-2 text-left hover:bg-accent/50 focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "border-primary bg-accent" : "border-transparent",
        compact ? "items-center" : "flex-col",
      )}
    >
      <span
        className={cn(
          "grid shrink-0 place-items-center overflow-hidden rounded bg-muted/60 text-muted-foreground",
          compact ? "size-8" : "h-20 w-full",
        )}
      >
        {visible && asset.kind === "image" ? <Thumbnail {...props} /> : <Icon className="size-5" />}
      </span>
      <span className="min-w-0 flex-1 truncate">{asset.name}</span>
      <span className="flex flex-wrap gap-1 text-muted-foreground">
        {asset.dimensions && (
          <Badge size="sm" variant="secondary">
            {asset.dimensions.width}×{asset.dimensions.height}
          </Badge>
        )}
        <Badge size="sm" variant="outline">
          {formatBytes(asset.sizeBytes)}
        </Badge>
      </span>
    </button>
  );
}

function MediaPreview({
  environmentId,
  cwd,
  asset,
  pixelated,
  togglePixels,
  onSaved,
}: PreviewProps & { togglePixels: () => void; onSaved: (asset: GameAssetEntry) => void }) {
  const url = useWorkspaceAssetUrl(environmentId, cwd, asset.relativePath, asset.modifiedAt);
  const [loop, setLoop] = useState(false);
  if (url === undefined)
    return (
      <p>
        <T>Loading preview…</T>
      </p>
    );
  if (!url)
    return (
      <p>
        <T>Preview unavailable. Check file access.</T>
      </p>
    );
  switch (asset.kind) {
    case "image":
      return (
        <ImageInspector {...{ environmentId, cwd, asset, url, pixelated, togglePixels, onSaved }} />
      );
    case "audio":
      return (
        <>
          <audio controls preload="metadata" loop={loop} className="w-full" src={url} />
          <div>
            <Button
              size="xs"
              variant={loop ? "secondary" : "outline"}
              aria-pressed={loop}
              onClick={() => setLoop(!loop)}
            >
              <T>Loop</T>
            </Button>
          </div>
        </>
      );
    case "video":
      return <video controls preload="metadata" className="max-h-64 w-full" src={url} />;
    case "font":
      return (
        <div className="flex h-64 shrink-0 flex-col">
          <FontViewer key={url} src={url} name={asset.name} />
        </div>
      );
    case "model3d":
      return <Model3dPreview url={url} relativePath={asset.relativePath} />;
    case "data":
      return null;
  }
}

function Inspector({
  asset,
  environmentId,
  cwd,
  onAddToCanvas,
  onInsertPathInChat,
  onOpenFile,
  onClose,
  onSaved,
  pixelated,
  togglePixels,
}: AssetsPanelProps &
  PreviewProps & {
    onClose: () => void;
    onSaved: (asset: GameAssetEntry | null) => void;
    togglePixels: () => void;
  }) {
  const gt = useGT();
  const m = useMessages();
  const [confirm, setConfirm] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const remove = useAtomCommand(studio.deleteAsset);
  const allowed = useAtomValue(studio.deleteAsset.permissionAtom(environmentId));
  const { relativePath } = asset;
  async function deleteAsset() {
    const result = await remove({ environmentId, input: { cwd, relativePath } });
    if (result._tag === "Failure") setError(formatEnvironmentQueryError(result.cause, m));
    else onSaved(null);
  }
  return (
    <aside className="flex max-h-[60%] min-w-0 flex-col gap-3 overflow-auto border-t p-3 @2xl:max-h-full @2xl:w-80 @2xl:shrink-0 @2xl:border-t-0 @2xl:border-l">
      <div className="flex items-center justify-between gap-2">
        <strong className="break-all">{relativePath}</strong>
        <Tool label={gt`Close inspector`} onClick={onClose}>
          <X />
        </Tool>
      </div>
      {asset.kind !== "data" && (
        <MediaPreview {...{ environmentId, cwd, asset, pixelated, togglePixels, onSaved }} />
      )}
      <div className="flex flex-wrap gap-1">
        {onAddToCanvas && allowed && (
          <Button size="compact" onClick={() => onAddToCanvas(asset)}>
            <T>Add to Canvas</T>
          </Button>
        )}
        {onInsertPathInChat && (
          <Button size="compact" variant="outline" onClick={() => onInsertPathInChat(relativePath)}>
            <T>Mention in Chat</T>
          </Button>
        )}
        <Button
          size="compact"
          variant="outline"
          onClick={() =>
            void navigator.clipboard.writeText(relativePath).then(
              () => setCopied(true),
              () => setError(gt`Could not copy path.`),
            )
          }
        >
          {copied ? <T>Copied</T> : <T>Copy Path</T>}
        </Button>
        {onOpenFile && (
          <Button size="compact" variant="outline" onClick={() => onOpenFile(relativePath)}>
            <T>Open File</T>
          </Button>
        )}
        {allowed && (
          <Button
            size="compact"
            variant={confirm ? "destructive" : "ghost-destructive"}
            onClick={() => (confirm ? void deleteAsset() : setConfirm(true))}
          >
            {confirm ? <T>Confirm delete</T> : <T>Delete</T>}
          </Button>
        )}
        {confirm && (
          <Button size="compact" variant="ghost" onClick={() => setConfirm(false)}>
            <T>Cancel</T>
          </Button>
        )}
      </div>
      <Notice message={error} />
    </aside>
  );
}

export function AssetsPanel(props: AssetsPanelProps) {
  return <AssetBrowser key={JSON.stringify([props.environmentId, props.cwd])} {...props} />;
}

function AssetBrowser(props: AssetsPanelProps) {
  const { environmentId, cwd } = props;
  const gt = useGT();
  const m = useMessages();
  const initialView = readAssetsViewState(environmentId, cwd);
  const [directory, setDirectory] = useState(initialView.directory);
  const [kind, setKind] = useState<GameAssetKind | "all">(initialView.kind);
  const [sort, setSort] = useState<GameAssetSort>(initialView.sort);
  const [showExcluded, setShowExcluded] = useState(initialView.showExcluded);
  const [compact, setCompact] = useState(initialView.compact);
  const [pixelated, setPixelated] = useState(initialView.pixelated);
  const [foldersCollapsed, setFoldersCollapsed] = useState(initialView.foldersCollapsed);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [refreshRequested, setRefreshRequested] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Persist per-workspace browser view state across Studio tab switches.
  useEffect(() => {
    saveAssetsViewState(environmentId, cwd, {
      directory,
      kind,
      sort,
      showExcluded,
      compact,
      pixelated,
      foldersCollapsed,
    });
  }, [
    environmentId,
    cwd,
    directory,
    kind,
    sort,
    showExcluded,
    compact,
    pixelated,
    foldersCollapsed,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Debounce server-side asset search queries by 200ms.
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
      setCursorStack([]);
      setRefreshRequested(false);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query, debouncedQuery]);

  const activeCursor = cursorStack.at(-1);
  const listing = useEnvironmentQuery(
    studio.listAssets({
      environmentId,
      input: {
        cwd,
        ...(directory ? { directory } : {}),
        ...(kind !== "all" ? { kind } : {}),
        ...(debouncedQuery ? { query: debouncedQuery } : {}),
        ...(showExcluded ? { showExcluded: true } : {}),
        sort,
        limit: PAGE_LIMIT,
        ...(activeCursor ? { cursor: activeCursor } : {}),
        includeFolders: true,
        ...(refreshRequested ? { refresh: true } : {}),
      },
    }),
  );

  const config = listing.data?.config ?? {};
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Share loaded workspace asset config with Canvas drag-and-drop imports.
  useEffect(() => {
    rememberAssetConfig(environmentId, cwd, listing.data?.config);
  }, [environmentId, cwd, listing.data?.config]);

  const saveConfigCommand = useAtomCommand(studio.saveAssetsConfig);
  const canConfigure = useAtomValue(studio.saveAssetsConfig.permissionAtom(environmentId));
  const uploadDir = resolveAssetImportDir(config, directory);
  const { allowed, upload } = useAssetImport(environmentId, cwd, uploadDir);

  const filters = {
    all: gt`All`,
    image: gt`Images`,
    audio: gt`Audio`,
    video: gt`Video`,
    model3d: "3D",
    font: gt`Fonts`,
    data: gt`Data`,
  };
  const sortLabels: Record<GameAssetSort, string> = {
    name: gt`Name`,
    newest: gt`Newest`,
    size: gt`Size`,
  };

  const assets = listing.data?.assets ?? [];
  const folders = listing.data?.folders ?? [];
  const total = listing.data?.total ?? assets.length;
  const pageIndex = cursorStack.length;
  const rangeStart = assets.length > 0 ? pageIndex * PAGE_LIMIT + 1 : 0;
  const rangeEnd = pageIndex * PAGE_LIMIT + assets.length;
  const rangeLabel =
    total > PAGE_LIMIT && assets.length > 0
      ? gt`${{ start: rangeStart.toLocaleString() }}–${{ end: rangeEnd.toLocaleString() }} of ${{ total: total.toLocaleString() }}`
      : null;

  const current = assets.find((asset) => asset.relativePath === selected);
  const togglePixels = () => setPixelated(!pixelated);

  function resetPagination() {
    setCursorStack([]);
    setRefreshRequested(false);
  }

  function navigateDirectory(nextDirectory: string) {
    setDirectory(nextDirectory);
    resetPagination();
  }

  async function updateConfig(nextConfig: GameAssetConfig) {
    if (!canConfigure) return;
    setError("");
    const result = await saveConfigCommand({
      environmentId,
      input: { cwd, config: nextConfig },
    });
    if (result._tag === "Failure") {
      setError(formatEnvironmentQueryError(result.cause, m));
      return;
    }
    rememberAssetConfig(environmentId, cwd, result.value.config);
    resetPagination();
    listing.refresh();
  }

  function saved(asset: GameAssetEntry | null) {
    listing.refresh();
    setSelected(asset?.relativePath ?? null);
    if (asset) {
      setKind("all");
      setQuery("");
      setDebouncedQuery("");
      resetPagination();
    }
  }

  async function importFiles(files: File[]) {
    if (!allowed || busy || !files.length) return;
    setBusy(true);
    const result = await upload(files, uploadDir);
    setBusy(false);
    setError(result.error);
    if (result.assets.length) {
      const first = result.assets[0]!;
      if (first.directory && first.directory !== directory) {
        setDirectory(first.directory);
      }
      saved(first);
    }
  }

  return (
    <div
      className="@container flex h-full min-h-0 flex-col text-xs"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        void importFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="flex flex-wrap items-center gap-1 p-2">
        <div className="min-w-28 flex-1">
          <Input
            type="search"
            size="compact"
            placeholder={gt`Search assets…`}
            aria-label={gt`Search assets`}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
        </div>
        <Menu>
          <MenuTrigger
            render={
              <Button size="xs" variant="ghost" aria-label={gt`Sort assets`}>
                <ArrowUpDown className="size-3.5" />
                <span className="hidden @sm:inline">{sortLabels[sort]}</span>
              </Button>
            }
          />
          <MenuPopup align="end" side="bottom" sideOffset={4}>
            {(["name", "newest", "size"] as const).map((option) => (
              <MenuItem
                key={option}
                onClick={() => {
                  setSort(option);
                  resetPagination();
                }}
              >
                {sortLabels[option]}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
        <Tool label={compact ? gt`Grid view` : gt`List view`} onClick={() => setCompact(!compact)}>
          {compact ? <Grid2x2 /> : <List />}
        </Tool>
        <Button
          size="xs"
          variant={pixelated ? "secondary" : "ghost"}
          aria-pressed={pixelated}
          onClick={togglePixels}
        >
          <T>Pixel art</T>
        </Button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void importFiles(Array.from(e.currentTarget.files ?? []));
            e.currentTarget.value = "";
          }}
        />
        <Button
          size="compact"
          variant="outline"
          disabled={!allowed || busy}
          onClick={() => picker.current?.click()}
        >
          <Upload />
          {busy ? <T>Uploading…</T> : <T>Upload</T>}
        </Button>
        <Tool
          label={gt`Refresh`}
          onClick={() => {
            setRefreshRequested(true);
            listing.refresh();
          }}
        >
          <RefreshCw />
        </Tool>
      </div>
      <div className="flex flex-wrap gap-1 border-b px-2 pb-2">
        {(Object.keys(filters) as (keyof typeof filters)[]).map((key) => (
          <Button
            key={key}
            size="sm-pill"
            variant={kind === key ? "secondary" : "ghost-muted"}
            aria-pressed={kind === key}
            onClick={() => {
              setKind(key);
              resetPagination();
            }}
          >
            {filters[key]}
          </Button>
        ))}
      </div>
      <AssetFolders
        directory={directory}
        folders={folders}
        foldersTruncated={listing.data?.foldersTruncated}
        config={config}
        showExcluded={showExcluded}
        foldersCollapsed={foldersCollapsed}
        canConfigure={canConfigure}
        total={total}
        rangeLabel={rangeLabel}
        onNavigate={navigateDirectory}
        onToggleCollapsed={() => setFoldersCollapsed(!foldersCollapsed)}
        onToggleShowExcluded={() => {
          setShowExcluded(!showExcluded);
          resetPagination();
        }}
        onUpdateConfig={(next) => void updateConfig(next)}
      />
      <Notice message={error || listing.error} />
      {listing.data?.scanIncomplete && (
        <p className="border-b px-2 py-1 text-muted-foreground">
          <T>
            Large workspace scan hit its safety limit. Open a subfolder or configure asset roots to
            browse everything.
          </T>
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col @2xl:flex-row">
        <div className="min-h-0 min-w-0 flex-1 overflow-auto p-2">
          <div
            className={
              compact
                ? "grid grid-cols-1"
                : "grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-1"
            }
          >
            {assets.map((asset) => (
              <AssetRow
                key={asset.relativePath}
                {...{ asset, cwd, environmentId, compact, pixelated }}
                selected={selected === asset.relativePath}
                onClick={() => setSelected(asset.relativePath)}
              />
            ))}
          </div>
          {!assets.length && (
            <p className="p-6 text-center text-muted-foreground">
              {listing.isPending
                ? gt`Loading assets…`
                : debouncedQuery || kind !== "all" || directory
                  ? gt`No matching assets in this view.`
                  : gt`Drop files here or upload them to the assets folder.`}
            </p>
          )}
          {(pageIndex > 0 || listing.data?.nextCursor) && (
            <div className="mt-3 flex items-center justify-between border-t pt-2">
              <Button
                size="xs"
                variant="outline"
                disabled={pageIndex === 0}
                onClick={() => {
                  setCursorStack((stack) => stack.slice(0, -1));
                  setRefreshRequested(false);
                }}
              >
                <ChevronLeft className="size-3.5" />
                <T>Previous</T>
              </Button>
              <span className="text-muted-foreground">{rangeLabel}</span>
              <Button
                size="xs"
                variant="outline"
                disabled={!listing.data?.nextCursor}
                onClick={() => {
                  const next = listing.data?.nextCursor;
                  if (!next) return;
                  setCursorStack((stack) => [...stack, next]);
                  setRefreshRequested(false);
                }}
              >
                <T>Next</T>
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          )}
        </div>
        {current && (
          <Inspector
            key={current.relativePath + current.modifiedAt}
            {...props}
            asset={current}
            pixelated={pixelated}
            togglePixels={togglePixels}
            onClose={() => setSelected(null)}
            onSaved={saved}
          />
        )}
      </div>
    </div>
  );
}
