import {
  GameAssetKind,
  GameAssetSort,
  GameReviewFilter,
  type GameAssetKindCounts,
} from "@t3tools/contracts/gameStudio";
import { T, useGT } from "gt-react";
import { House, Search, SlidersHorizontal, Upload, X } from "lucide-react";
import { useRef } from "react";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { isFlat, type AssetsView, type TileSize } from "./viewState";

const TILE_SIZES: ReadonlyArray<TileSize> = ["small", "medium", "large"];

export function AssetsToolbar({
  view,
  homeLabel,
  counts,
  reviewed,
  scanning,
  pixelated,
  tileSize,
  onChange,
  onPixelated,
  onTileSize,
  onImport,
}: {
  view: AssetsView;
  /** What the first page shows, when that is more than folders. */
  homeLabel: string | undefined;
  counts: GameAssetKindCounts | null;
  reviewed: Record<GameReviewFilter, number>;
  scanning: boolean;
  pixelated: boolean;
  tileSize: TileSize;
  onChange: (change: Partial<AssetsView>) => void;
  onPixelated: (pixelated: boolean) => void;
  onTileSize: (size: TileSize) => void;
  onImport: ((files: File[]) => void) | null;
}) {
  const gt = useGT();
  const picker = useRef<HTMLInputElement>(null);
  const folder = view.directory.slice(view.directory.lastIndexOf("/") + 1);
  return (
    <header className="flex shrink-0 flex-col gap-2 border-b px-3 pt-2.5 pb-2">
      <div className="flex items-center gap-1">
        <InputGroup>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            dir="ltr"
            size="sm"
            value={view.query}
            aria-label={gt`Search files`}
            placeholder={folder ? gt`Search in ${{ folder }}` : gt`Search files`}
            maxLength={200}
            onChange={(event) => onChange({ query: event.currentTarget.value })}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || view.query === "") return;
              event.stopPropagation();
              onChange({ query: "" });
            }}
          />
          {(view.query !== "" || scanning) && (
            <InputGroupAddon align="inline-end">
              {scanning && <Spinner size="sm" tone="muted" />}
              {view.query !== "" && (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Clear search`}
                  onClick={() => onChange({ query: "" })}
                >
                  <X />
                </Button>
              )}
            </InputGroupAddon>
          )}
        </InputGroup>
        <ViewMenu
          view={view}
          pixelated={pixelated}
          tileSize={tileSize}
          onChange={onChange}
          onPixelated={onPixelated}
          onTileSize={onTileSize}
        />
        {onImport && (
          <>
            <SharedTooltipTrigger
              label={gt`Add files`}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt`Add files`}
                  onClick={() => picker.current?.click()}
                />
              }
            >
              <Upload />
            </SharedTooltipTrigger>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const files = [...(event.currentTarget.files ?? [])];
                event.currentTarget.value = "";
                if (files.length > 0) onImport(files);
              }}
            />
          </>
        )}
      </div>
      {view.directory !== "" && (
        <Breadcrumbs directory={view.directory} onOpen={(directory) => onChange({ directory })} />
      )}
      <Filters
        view={view}
        homeLabel={view.directory === "" ? homeLabel : undefined}
        counts={counts}
        reviewed={reviewed}
        onChange={onChange}
      />
    </header>
  );
}

type Filter = "folders" | "all" | GameAssetKind | GameReviewFilter;

const isOneOf = <T extends string>(values: ReadonlyArray<T>, value: string): value is T =>
  (values as ReadonlyArray<string>).includes(value);

function filterChange(filter: string | undefined): Partial<AssetsView> {
  const none = { flat: false, kind: null, review: null };
  if (filter === "all") return { ...none, flat: true };
  if (filter && isOneOf(GameReviewFilter.literals, filter)) return { ...none, review: filter };
  if (filter && isOneOf(GameAssetKind.literals, filter)) return { ...none, kind: filter };
  // Pressing the active one again goes back to the folders, as the first one does.
  return { ...none, query: "" };
}

function Filters({
  view,
  homeLabel,
  counts,
  reviewed,
  onChange,
}: {
  view: AssetsView;
  homeLabel: string | undefined;
  counts: GameAssetKindCounts | null;
  reviewed: Record<GameReviewFilter, number>;
  onChange: (change: Partial<AssetsView>) => void;
}) {
  const gt = useGT();
  const active: Filter = view.review ?? view.kind ?? (isFlat(view) ? "all" : "folders");
  const kindLabels: Record<GameAssetKind, string> = {
    image: gt`Images`,
    video: gt`Videos`,
    audio: gt`Sounds`,
    model3d: gt`3D`,
    font: gt`Fonts`,
    data: gt({ context: "kind of file" })`Data`,
  };
  const kinds: ReadonlyArray<GameAssetKind> = [
    "image",
    "video",
    "audio",
    "model3d",
    "font",
    "data",
  ];
  const total = counts ? kinds.reduce((sum, kind) => sum + counts[kind], 0) : 0;
  const chip = (filter: Filter, label: string, count?: number) => (
    <Toggle key={filter} value={filter} variant="pill" size="compact">
      {label}
      {count !== undefined && (
        <span className="text-muted-foreground tabular-nums">{count.toLocaleString()}</span>
      )}
    </Toggle>
  );
  return (
    <div className="-mx-1.5 *:flex-wrap">
      <ToggleGroup
        variant="default"
        size="compact"
        aria-label={gt({ context: "label of a filter" })`Show`}
        value={[active]}
        onValueChange={([next]) => onChange(filterChange(next))}
      >
        {chip("folders", homeLabel ?? gt`Folders`)}
        {chip("all", gt({ context: "every file" })`All`, total)}
        {kinds.map((kind) => {
          const count = counts?.[kind] ?? 0;
          return count > 0 || active === kind ? chip(kind, kindLabels[kind], count) : null;
        })}
        {(reviewed.changes > 0 || active === "changes") &&
          chip("changes", gt`To change`, reviewed.changes)}
        {(reviewed.approved > 0 || active === "approved") &&
          chip("approved", gt`Approved`, reviewed.approved)}
      </ToggleGroup>
    </div>
  );
}

function ViewMenu({
  view,
  pixelated,
  tileSize,
  onChange,
  onPixelated,
  onTileSize,
}: {
  view: AssetsView;
  pixelated: boolean;
  tileSize: TileSize;
  onChange: (change: Partial<AssetsView>) => void;
  onPixelated: (pixelated: boolean) => void;
  onTileSize: (size: TileSize) => void;
}) {
  const gt = useGT();
  const sortLabels: Record<GameAssetSort, string> = {
    newest: gt`Newest first`,
    name: gt({ context: "sort files by name" })`Name`,
    size: gt`Largest first`,
  };
  const sizeLabels: Record<TileSize, string> = {
    small: gt({ context: "size of the pictures" })`Small`,
    medium: gt({ context: "size of the pictures" })`Medium`,
    large: gt({ context: "size of the pictures" })`Large`,
  };
  return (
    <Menu>
      <SharedTooltipTrigger
        label={gt`View options`}
        render={
          <MenuTrigger
            render={<Button size="icon-sm" variant="ghost" aria-label={gt`View options`} />}
          />
        }
      >
        <SlidersHorizontal />
      </SharedTooltipTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup value={view.sort} onValueChange={(sort) => onChange({ sort })}>
          <MenuGroupLabel>
            <T>Sort by</T>
          </MenuGroupLabel>
          {GameAssetSort.literals.map((sort) => (
            <MenuRadioItem key={sort} value={sort}>
              {sortLabels[sort]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuRadioGroup value={tileSize} onValueChange={onTileSize}>
          <MenuGroupLabel>
            <T>Picture size</T>
          </MenuGroupLabel>
          {TILE_SIZES.map((size) => (
            <MenuRadioItem key={size} value={size}>
              {sizeLabels[size]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuCheckboxItem checked={pixelated} onCheckedChange={onPixelated}>
            <T>Sharp pixels</T>
          </MenuCheckboxItem>
          <MenuCheckboxItem
            checked={view.showHidden}
            onCheckedChange={(showHidden) => onChange({ showHidden })}
          >
            <T>Show hidden folders</T>
          </MenuCheckboxItem>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

function Breadcrumbs({
  directory,
  onOpen,
}: {
  directory: string;
  onOpen: (directory: string) => void;
}) {
  const gt = useGT();
  const names = directory.split("/");
  return (
    <nav aria-label={gt`Folder`} className="-mx-1 min-w-0">
      <ol dir="ltr" className="flex min-w-0 items-center text-xs text-muted-foreground">
        <li className="flex shrink-0 items-center">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`All folders`}
            onClick={() => onOpen("")}
          >
            <House />
          </Button>
        </li>
        {names.map((name, index) => {
          const path = names.slice(0, index + 1).join("/");
          const current = index === names.length - 1;
          return (
            <li key={path} className="flex min-w-0 items-center last:shrink-0 last:max-w-3/5">
              <span aria-hidden className="px-0.5 text-muted-foreground/50">
                /
              </span>
              <button
                type="button"
                aria-current={current ? "page" : undefined}
                className="min-w-0 cursor-pointer truncate rounded-sm px-1 py-0.5 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current]:font-medium aria-[current]:text-foreground"
                onClick={() => onOpen(path)}
              >
                {name}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
