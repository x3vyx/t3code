import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  GameAssetEntry,
  GameAssetKind,
  GameAssetSort,
  GameReviewFilter,
} from "@t3tools/contracts/gameStudio";

export type TileSize = "small" | "medium" | "large";

export interface AssetsView {
  readonly directory: string;
  /** Every file below the folder in one grid, instead of a shelf for each subfolder. */
  readonly flat: boolean;
  readonly kind: GameAssetKind | null;
  readonly review: GameReviewFilter | null;
  readonly query: string;
  readonly sort: GameAssetSort;
  readonly showHidden: boolean;
  /** What is on top of the folders, the page on screen last. */
  readonly pages: ReadonlyArray<StudioPage>;
  readonly open: OpenAsset | null;
}

export type StudioPage =
  | { readonly kind: "finished"; readonly shelf?: string }
  | { readonly kind: "piece"; readonly id: string }
  | { readonly kind: "cleanUp" };

/** The file in the viewer and where it was opened from, which Next and Previous go through. */
export interface OpenAsset {
  readonly asset: GameAssetEntry;
  readonly source: AssetSource;
}

export type AssetSource =
  | { readonly kind: "list"; readonly assets: ReadonlyArray<GameAssetEntry> }
  | { readonly kind: "listing"; readonly listing: AssetListing; readonly index: number };

/** The part of a listing request that pages of it share. */
export interface AssetListing {
  readonly directory: string;
  readonly recursive: boolean;
  readonly kind?: GameAssetKind;
  readonly review?: GameReviewFilter;
  readonly query?: string;
  readonly showHidden?: boolean;
  readonly sort: GameAssetSort;
}

export const PAGE_SIZE = 120;

const EMPTY_VIEW: AssetsView = {
  directory: "",
  flat: false,
  kind: null,
  review: null,
  query: "",
  sort: "newest",
  showHidden: false,
  pages: [],
  open: null,
};

/** A search or filter looks everywhere below the folder; browsing goes one level at a time. */
export const isFlat = (view: AssetsView) =>
  view.flat || view.kind !== null || view.review !== null || view.query !== "";

/** The project's own first page, with its finished pieces above the folders. */
export const isHome = (view: AssetsView) => view.directory === "" && !isFlat(view);

export function listingOf(view: AssetsView): AssetListing {
  return {
    directory: view.directory,
    recursive: isFlat(view),
    sort: view.sort,
    ...(view.kind ? { kind: view.kind } : {}),
    ...(view.review ? { review: view.review } : {}),
    ...(view.query ? { query: view.query } : {}),
    ...(view.showHidden ? { showHidden: true } : {}),
  };
}

const workspaceKey = (environmentId: EnvironmentId, cwd: string) => `${environmentId}\0${cwd}`;

interface RememberedWorkspace {
  view: AssetsView;
  /** Scroll offsets by place, so Back returns to the row it left. */
  readonly scroll: Map<string, number>;
  readonly opened: Set<string>;
  /** By file, the note that was being written when another file or tab took its place. */
  readonly drafts: Map<string, string>;
  seenAt: number;
}

// The panel unmounts whenever another tab is shown; coming back should not start over.
const workspaces = new Map<string, RememberedWorkspace>();

const seenKey = (key: string) => `t3code:studio-seen:${key}`;

function readSeenAt(key: string): number {
  try {
    const stored = Number(window.localStorage.getItem(seenKey(key)));
    return stored > 0 ? stored : Date.now();
  } catch {
    return Date.now();
  }
}

export function rememberedWorkspace(environmentId: EnvironmentId, cwd: string) {
  const key = workspaceKey(environmentId, cwd);
  let remembered = workspaces.get(key);
  if (!remembered) {
    remembered = {
      view: EMPTY_VIEW,
      scroll: new Map(),
      opened: new Set(),
      drafts: new Map(),
      seenAt: readSeenAt(key),
    };
    workspaces.set(key, remembered);
  }
  return remembered;
}

export function rememberView(environmentId: EnvironmentId, cwd: string, view: AssetsView) {
  rememberedWorkspace(environmentId, cwd).view = view;
}

/** The next visit marks only what was written after this one. */
export function markSeen(environmentId: EnvironmentId, cwd: string) {
  const now = Date.now();
  rememberedWorkspace(environmentId, cwd).seenAt = now;
  try {
    window.localStorage.setItem(seenKey(workspaceKey(environmentId, cwd)), String(now));
  } catch {
    // A full or blocked store only loses the "new" marks.
  }
}

export const placeKey = (view: AssetsView) => JSON.stringify(listingOf(view));

interface StudioPreferences {
  readonly pixelated: boolean;
  readonly tileSize: TileSize;
  readonly volume: number;
  readonly muted: boolean;
  readonly loop: boolean;
}

const PREFERENCES_KEY = "t3code:studio-preferences";
const DEFAULT_PREFERENCES: StudioPreferences = {
  pixelated: false,
  tileSize: "medium",
  volume: 0.8,
  muted: false,
  loop: true,
};

export function readPreferences(): StudioPreferences {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(PREFERENCES_KEY) ?? "{}");
    return { ...DEFAULT_PREFERENCES, ...(stored as Partial<StudioPreferences>) };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(change: Partial<StudioPreferences>) {
  try {
    window.localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({ ...readPreferences(), ...change }),
    );
  } catch {
    // Without storage the choice lasts until the panel closes.
  }
}
