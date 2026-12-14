import type { GameAssetConfig, GameAssetFolderSummary } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Folder,
  FolderPlus,
  MoreHorizontal,
  RotateCcw,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

export interface AssetFoldersProps {
  directory: string;
  folders: readonly GameAssetFolderSummary[];
  foldersTruncated?: boolean | undefined;
  config: GameAssetConfig;
  showExcluded: boolean;
  foldersCollapsed: boolean;
  canConfigure: boolean;
  total: number;
  rangeLabel: string | null;
  onNavigate: (directory: string) => void;
  onToggleCollapsed: () => void;
  onToggleShowExcluded: () => void;
  onUpdateConfig: (next: GameAssetConfig) => void;
}

function addUnique(items: readonly string[] | undefined, value: string): string[] {
  const next = new Set(items ?? []);
  next.add(value);
  return [...next].toSorted();
}

function removeItem(items: readonly string[] | undefined, value: string): string[] {
  return (items ?? []).filter((entry) => entry !== value);
}

function buildConfig(
  current: GameAssetConfig,
  patch: {
    roots?: readonly string[];
    excludeDirs?: readonly string[];
    useDefaultExcludes?: boolean;
    importDir?: string | null;
  },
): GameAssetConfig {
  const roots = patch.roots !== undefined ? patch.roots : current.roots;
  const excludeDirs = patch.excludeDirs !== undefined ? patch.excludeDirs : current.excludeDirs;
  const useDefaultExcludes =
    patch.useDefaultExcludes !== undefined ? patch.useDefaultExcludes : current.useDefaultExcludes;
  const importDir = patch.importDir !== undefined ? patch.importDir : current.importDir;
  return {
    ...(roots && roots.length > 0 ? { roots: [...roots] } : {}),
    ...(excludeDirs && excludeDirs.length > 0 ? { excludeDirs: [...excludeDirs] } : {}),
    ...(useDefaultExcludes !== undefined ? { useDefaultExcludes } : {}),
    ...(importDir ? { importDir } : {}),
  };
}

export function AssetFolders(props: AssetFoldersProps) {
  const gt = useGT();
  const segments = props.directory ? props.directory.split("/").filter(Boolean) : [];
  const roots = props.config.roots ?? [];
  const excludeDirs = props.config.excludeDirs ?? [];
  const useDefaultExcludes = props.config.useDefaultExcludes !== false;
  const hasCustomScope =
    roots.length > 0 ||
    excludeDirs.length > 0 ||
    !useDefaultExcludes ||
    props.config.importDir !== undefined;

  return (
    <div className="border-b px-2 py-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <nav aria-label={gt`Asset folders`} className="flex min-w-0 flex-wrap items-center gap-0.5">
          <Button
            size="xs"
            variant={segments.length === 0 ? "secondary" : "ghost"}
            onClick={() => props.onNavigate("")}
          >
            <T>All assets</T>
          </Button>
          {segments.map((segment, index) => {
            const path = segments.slice(0, index + 1).join("/");
            const isCurrent = index === segments.length - 1;
            return (
              <span key={path} className="inline-flex min-w-0 items-center gap-0.5">
                <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                <Button
                  size="xs"
                  variant={isCurrent ? "secondary" : "ghost"}
                  onClick={() => props.onNavigate(path)}
                >
                  {segment}
                </Button>
              </span>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-1">
          {props.rangeLabel ? (
            <span className="text-muted-foreground">{props.rangeLabel}</span>
          ) : (
            <span className="text-muted-foreground">
              {gt`${{ count: props.total.toLocaleString() }} assets`}
            </span>
          )}
          {props.showExcluded && (
            <Badge size="sm" variant="secondary">
              <T>Excluded shown</T>
            </Badge>
          )}
          {roots.length > 0 && !props.showExcluded && (
            <Badge size="sm" variant="outline">
              {gt`${{ count: roots.length }} roots`}
            </Badge>
          )}
          <Menu>
            <SharedTooltipTrigger
              render={
                <MenuTrigger
                  render={
                    <Button
                      aria-label={gt`Manage asset folders`}
                      size="icon-xs"
                      variant={props.showExcluded || hasCustomScope ? "secondary" : "ghost-muted"}
                    />
                  }
                />
              }
              label={gt`Manage asset folders`}
              side="bottom"
            >
              <SlidersHorizontal className="size-3.5" />
            </SharedTooltipTrigger>
            <MenuPopup align="end" side="bottom" sideOffset={6} className="max-w-72">
              <MenuItem onClick={props.onToggleShowExcluded}>
                {props.showExcluded ? <EyeOff /> : <Eye />}
                {props.showExcluded ? <T>Hide excluded folders</T> : <T>Show excluded folders</T>}
              </MenuItem>
              {props.canConfigure && (
                <MenuItem
                  onClick={() =>
                    props.onUpdateConfig(
                      buildConfig(props.config, { useDefaultExcludes: !useDefaultExcludes }),
                    )
                  }
                >
                  {useDefaultExcludes ? <Eye /> : <EyeOff />}
                  {useDefaultExcludes ? (
                    <T>Include build &amp; tool folders</T>
                  ) : (
                    <T>Skip build &amp; tool folders</T>
                  )}
                </MenuItem>
              )}
              {props.canConfigure && props.directory && (
                <>
                  <MenuSeparator />
                  <MenuItem
                    onClick={() =>
                      props.onUpdateConfig(
                        buildConfig(props.config, {
                          roots: addUnique(props.config.roots, props.directory),
                        }),
                      )
                    }
                  >
                    <FolderPlus />
                    {gt`Add "${{ folder: props.directory }}" as root`}
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      props.onUpdateConfig(
                        buildConfig(props.config, {
                          excludeDirs: addUnique(props.config.excludeDirs, props.directory),
                        }),
                      );
                      props.onNavigate("");
                    }}
                  >
                    <EyeOff />
                    {gt`Hide "${{ folder: props.directory }}"`}
                  </MenuItem>
                  <MenuItem
                    onClick={() =>
                      props.onUpdateConfig(
                        buildConfig(props.config, { importDir: props.directory }),
                      )
                    }
                  >
                    <Upload />
                    {gt`Upload here by default`}
                  </MenuItem>
                </>
              )}
              {props.canConfigure && roots.length > 0 && (
                <>
                  <MenuSeparator />
                  <MenuGroup>
                    <MenuGroupLabel>
                      <T>Asset roots (click to remove)</T>
                    </MenuGroupLabel>
                    {roots.map((root) => (
                      <MenuItem
                        key={root}
                        onClick={() =>
                          props.onUpdateConfig(
                            buildConfig(props.config, { roots: removeItem(roots, root) }),
                          )
                        }
                      >
                        <Folder />
                        <span className="min-w-0 flex-1 truncate">{root}</span>
                      </MenuItem>
                    ))}
                  </MenuGroup>
                </>
              )}
              {props.canConfigure && excludeDirs.length > 0 && (
                <>
                  <MenuSeparator />
                  <MenuGroup>
                    <MenuGroupLabel>
                      <T>Hidden folders (click to restore)</T>
                    </MenuGroupLabel>
                    {excludeDirs.map((dir) => (
                      <MenuItem
                        key={dir}
                        onClick={() =>
                          props.onUpdateConfig(
                            buildConfig(props.config, {
                              excludeDirs: removeItem(excludeDirs, dir),
                            }),
                          )
                        }
                      >
                        <RotateCcw />
                        <span className="min-w-0 flex-1 truncate">{dir}</span>
                      </MenuItem>
                    ))}
                  </MenuGroup>
                </>
              )}
              {props.canConfigure && hasCustomScope && (
                <>
                  <MenuSeparator />
                  <MenuItem
                    onClick={() =>
                      props.onUpdateConfig({
                        useDefaultExcludes: true,
                      })
                    }
                  >
                    <RotateCcw />
                    <T>Reset folder scope</T>
                  </MenuItem>
                </>
              )}
            </MenuPopup>
          </Menu>
        </div>
      </div>

      {props.folders.length > 0 && (
        <div className="mt-1.5">
          <Button size="xs" variant="ghost" onClick={props.onToggleCollapsed}>
            {props.foldersCollapsed ? (
              <ChevronRight className="size-3.5" />
            ) : (
              <ChevronDown className="size-3.5" />
            )}
            <span>{gt`Folders (${{ count: props.folders.length }})`}</span>
          </Button>
          {!props.foldersCollapsed && (
            <div className="mt-1 grid grid-cols-[repeat(auto-fill,minmax(145px,1fr))] gap-1">
              {props.folders.map((folder) => (
                <div
                  key={folder.relativePath}
                  className="flex min-w-0 items-center gap-1 rounded-md border border-border/60 bg-muted/25 pr-0.5 pl-1.5"
                >
                  <SharedTooltipTrigger
                    render={
                      <button
                        type="button"
                        className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left hover:text-foreground"
                        onClick={() => props.onNavigate(folder.relativePath)}
                      >
                        <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                        <Badge size="sm" variant="secondary">
                          {folder.count.toLocaleString()}
                        </Badge>
                      </button>
                    }
                    label={folder.relativePath}
                    side="bottom"
                  />
                  {props.canConfigure && (
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            aria-label={gt`Folder actions for ${{ folder: folder.name }}`}
                            size="icon-xs"
                            variant="ghost-muted"
                          />
                        }
                      >
                        <MoreHorizontal className="size-3.5" />
                      </MenuTrigger>
                      <MenuPopup align="end" side="bottom" sideOffset={4}>
                        <MenuItem onClick={() => props.onNavigate(folder.relativePath)}>
                          <Folder />
                          <T>Open folder</T>
                        </MenuItem>
                        <MenuItem
                          onClick={() =>
                            props.onUpdateConfig(
                              buildConfig(props.config, {
                                excludeDirs: addUnique(
                                  props.config.excludeDirs,
                                  folder.relativePath,
                                ),
                              }),
                            )
                          }
                        >
                          <EyeOff />
                          <T>Hide folder</T>
                        </MenuItem>
                        <MenuItem
                          onClick={() =>
                            props.onUpdateConfig(
                              buildConfig(props.config, {
                                roots: addUnique(props.config.roots, folder.relativePath),
                              }),
                            )
                          }
                        >
                          <FolderPlus />
                          <T>Add as asset root</T>
                        </MenuItem>
                        <MenuItem
                          onClick={() => {
                            props.onUpdateConfig(
                              buildConfig(props.config, { roots: [folder.relativePath] }),
                            );
                            props.onNavigate("");
                          }}
                        >
                          <Folder />
                          <T>Use only this folder</T>
                        </MenuItem>
                        <MenuItem
                          onClick={() =>
                            props.onUpdateConfig(
                              buildConfig(props.config, { importDir: folder.relativePath }),
                            )
                          }
                        >
                          <Upload />
                          <T>Set as upload folder</T>
                        </MenuItem>
                      </MenuPopup>
                    </Menu>
                  )}
                </div>
              ))}
            </div>
          )}
          {!props.foldersCollapsed && props.foldersTruncated && (
            <p className="mt-1 text-muted-foreground">
              <T>Showing the first group of subfolders. Search or navigate to narrow down.</T>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
