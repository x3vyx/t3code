// oxlint-disable effecttsgo/node-builtin-import -- A listing reads names, types and times for a hundred thousand files; FileSystem returns names only, and one effect per file costs more than the read.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type {
  GameAssetKind,
  GameAssetKindCounts,
  GameAssetSort,
  GameAssetConfig,
} from "@t3tools/contracts/gameStudio";
import { isNetworkPath } from "@t3tools/shared/path";

import {
  extensionOf,
  hiddenByDefault,
  isShownMedia,
  isSpriteFile,
  isUnreadFolder,
  mediaTypeOf,
} from "./mediaKinds.ts";
import { probeFile } from "./mediaProbe.ts";

export interface MediaItem {
  /** Relative to the workspace, with forward slashes. A sequence uses its first frame's path. */
  readonly path: string;
  readonly name: string;
  readonly directory: string;
  readonly kind: GameAssetKind;
  readonly extension: string;
  readonly size: number;
  readonly modifiedMs: number;
  /** A copy keeps the older `modifiedMs`, and this says when it was made. */
  readonly createdMs: number;
  readonly sequence?: { readonly count: number; readonly cover: string };
}

interface Folder {
  readonly hidden: boolean;
  readonly items: ReadonlyArray<MediaItem>;
  readonly children: ReadonlyArray<string>;
  /** When a name in it last came or went, which a file that is written again does not move. */
  readonly namesMs: number;
}

/** A folder as it is kept between two runs, without what its path already says. */
export type SavedFolder = readonly [
  path: string,
  hidden: 0 | 1,
  files: ReadonlyArray<
    readonly [
      name: string,
      kind: GameAssetKind,
      size: number,
      modifiedMs: number,
      createdMs: number,
      sequence?: readonly [count: number, cover: string],
    ]
  >,
];

const MAX_FOLDERS = 120_000;
const MAX_FILES = 400_000;
/** Node reads files on four threads, so a longer queue only makes the rest of the server wait. */
const FOLDERS_AT_ONCE = 4;
const STATS_AT_ONCE = 4;
/** A file written this recently may still be growing, so it is read again before it is shown. */
const SETTLE_MS = 900;
/** An empty file older than this is not about to be written; it is left out. */
const EMPTY_MS = 30_000;
const MIN_SEQUENCE = 12;
const MAX_NAME = 255;
const MAX_PATH = 1_024;

const join = (directory: string, name: string) => (directory ? `${directory}/${name}` : name);
export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const isWithin = (path: string, directory: string) =>
  directory === "" || path === directory || path.startsWith(`${directory}/`);

const NUMBERED = /^(.*?)(\d+)(\D*)$/u;

/** What the frames of one numbered sequence share, or null for a name that is not a frame's. */
function framePattern(name: string) {
  const extension = extensionOf(name);
  const match = NUMBERED.exec(name.slice(0, name.length - extension.length));
  // `poster_v12` is a version of a poster, not frame 12 of one.
  if (!match || /(?:^|[^a-z])v$/iu.test(match[1]!)) return null;
  return {
    key: `${match[1]!}\0${match[3]!}\0${extension}`,
    index: Number(match[2]),
  };
}

function groupFrames(names: ReadonlyArray<string>) {
  const groups = new Map<string, Array<{ name: string; index: number }>>();
  const singles: string[] = [];
  for (const name of names) {
    const isFrame = mediaTypeOf(name)?.kind === "image" && !isSpriteFile(extensionOf(name));
    const pattern = isFrame ? framePattern(name) : null;
    if (!pattern) {
      singles.push(name);
      continue;
    }
    const group = groups.get(pattern.key);
    if (group) group.push({ name, index: pattern.index });
    else groups.set(pattern.key, [{ name, index: pattern.index }]);
  }
  const sequences: string[][] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.index - b.index || a.name.localeCompare(b.name));
    const span = group.at(-1)!.index - group[0]!.index + 1;
    const frames = group.map((frame) => frame.name);
    // Sparse numbers are takes or ids that only look like frames.
    if (group.length >= MIN_SEQUENCE && span <= group.length * 4) sequences.push(frames);
    else singles.push(...frames);
  }
  return { singles, sequences };
}

/** Where a path an agent wrote leads, spelled as it is on disk, or null when it leads nowhere. */
async function follow(root: string, path: string) {
  try {
    const inRoot = (target: string) => {
      const relative = NodePath.relative(root, target);
      const outside =
        relative === ".." ||
        relative.startsWith(`..${NodePath.sep}`) ||
        NodePath.isAbsolute(relative);
      return outside ? null : relative.replaceAll(NodePath.sep, "/");
    };
    const target = NodePath.resolve(root, path);
    // Windows signs in to the host of a network path, so an agent must not choose one.
    if (isNetworkPath(target) && inRoot(target) === null) return null;
    const absolutePath = await NodeFSP.realpath(target);
    return { absolutePath, relativePath: inRoot(absolutePath) };
  } catch {
    return null;
  }
}

/** Where such a path leads in the workspace, or null when it leads out of it or nowhere. */
export async function locate(root: string, path: string): Promise<string | null> {
  return (await follow(root, path))?.relativePath || null;
}

/** The media file such a path leads to, wherever it is. */
export async function findMedia(root: string, path: string) {
  const found = await follow(root, path);
  if (!found || !isShownMedia(found.absolutePath)) return null;
  const info = await NodeFSP.stat(found.absolutePath).catch(() => null);
  if (!info?.isFile()) return null;
  return {
    path: found.relativePath ?? found.absolutePath.replaceAll(NodePath.sep, "/"),
    outside: found.relativePath === null,
    size: info.size,
    modifiedMs: Math.floor(info.mtimeMs),
    createdMs: Math.floor(info.birthtimeMs),
  };
}

/** The frames of the sequence `path` starts, or null when it does not start one. */
export async function sequenceFrames(root: string, path: string): Promise<string[] | null> {
  const directory = parentOf(path);
  const names = await NodeFSP.readdir(NodePath.join(root, directory)).catch(() => []);
  const frames = groupFrames(names).sequences.find((sequence) => sequence[0] === nameOf(path));
  return frames?.map((name) => join(directory, name)) ?? null;
}

async function forEachAtOnce<A>(
  values: ReadonlyArray<A>,
  limit: number,
  run: (value: A) => Promise<void>,
) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, async () => {
      while (next < values.length) await run(values[next++]!);
    }),
  );
}

const compare: Readonly<Record<GameAssetSort, (a: MediaItem, b: MediaItem) => number>> = {
  newest: (a, b) => b.modifiedMs - a.modifiedMs || a.path.localeCompare(b.path),
  name: (a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) ||
    a.path.localeCompare(b.path),
  size: (a, b) => b.size - a.size || a.path.localeCompare(b.path),
};

const searchable = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .toLowerCase()
    .replaceAll("\\", "/");

const emptyCounts = (): Record<GameAssetKind, number> => ({
  image: 0,
  audio: 0,
  video: 0,
  model3d: 0,
  font: 0,
  data: 0,
});

export interface MediaQuery {
  readonly directory: string;
  readonly recursive: boolean;
  readonly kind?: GameAssetKind | undefined;
  readonly query?: string | undefined;
  readonly showHidden: boolean;
  readonly sort: GameAssetSort;
  readonly config: GameAssetConfig;
  /** Limits the listing to these paths, as a review filter does. */
  readonly only?: ReadonlySet<string> | undefined;
}

export interface MediaFolderSummary {
  readonly path: string;
  readonly count: number;
  readonly modifiedMs: number;
  readonly hidden: boolean;
  readonly items: ReadonlyArray<MediaItem>;
}

interface Listing {
  readonly items: ReadonlyArray<MediaItem>;
  readonly counts: GameAssetKindCounts;
}

interface MediaReadResult {
  readonly changed: boolean;
  /** How many names it went through, which is what a read costs on an idle computer. */
  readonly names: number;
  /** Folders with files still being written, to read once more in a moment. */
  readonly unsettled: ReadonlySet<string>;
}

/**
 * Every media file of one workspace, held in memory by folder. A change is read back one folder
 * at a time, so a large project costs its full scan once. Nothing here knows how to watch or when
 * to run; `MediaLibrary` owns that.
 */
export class MediaIndex {
  readonly #root: string;
  #folders = new Map<string, Folder>();
  #files = 0;
  /** The scan stopped at its limit, so some folders are missing. */
  incomplete = false;
  #listings = new Map<string, Listing>();
  /** What is already known about files that may not have changed. */
  readonly #before: ReadonlyMap<string, Folder> | undefined;

  constructor(root: string, before?: ReadonlyMap<string, Folder>) {
    this.#root = root;
    this.#before = before;
  }

  /** The folders that lead to media, to start with the next time. */
  save(): ReadonlyArray<SavedFolder> {
    const kept = new Set([""]);
    for (const [path, { items }] of this.#folders) {
      if (items.length === 0) continue;
      for (let at = path; !kept.has(at); at = parentOf(at)) kept.add(at);
    }
    return [...this.#folders].flatMap(([path, { hidden, items }]) => {
      if (!kept.has(path)) return [];
      const files = items.map(({ name, kind, size, modifiedMs, createdMs, sequence }) => {
        const file = [name, kind, size, modifiedMs, createdMs] as const;
        return sequence ? ([...file, [sequence.count, nameOf(sequence.cover)]] as const) : file;
      });
      return [[path, hidden ? 1 : 0, files] as const];
    });
  }

  /** Answers with what was saved, until it is read again. */
  load(saved: ReadonlyArray<SavedFolder>) {
    const children = Map.groupBy(
      saved.flatMap(([path]) => path || []),
      parentOf,
    );
    for (const [directory, hidden, files] of saved) {
      const items = files.map(([name, kind, size, modifiedMs, createdMs, sequence]) => ({
        path: join(directory, name),
        name,
        directory,
        kind,
        extension: extensionOf(name),
        size,
        modifiedMs,
        createdMs,
        ...(sequence
          ? { sequence: { count: sequence[0], cover: join(directory, sequence[1]) } }
          : {}),
      }));
      this.#files += items.length;
      this.#folders.set(directory, {
        hidden: hidden === 1,
        items,
        children: children.get(directory) ?? [],
        namesMs: 0,
      });
    }
  }

  /** Reads the whole workspace, nearest folders first. `onProgress` runs after each folder. */
  async scan(signal: AbortSignal, onProgress: () => void) {
    return this.#readTree([{ path: "", hidden: false }], signal, onProgress);
  }

  /** Reads the whole workspace again, and keeps answering from the last read until it is done. */
  async rescan(signal: AbortSignal) {
    const next = new MediaIndex(this.#root, this.#folders);
    const result = await next.scan(signal, () => {});
    if (signal.aborted) return result;
    this.#folders = next.#folders;
    this.#files = next.#files;
    this.incomplete = next.incomplete;
    this.#listings.clear();
    return result;
  }

  /**
   * Reads folders again, and whatever is new below them. `settled` says the files in them are
   * known to be complete, so one written a moment ago is shown at once.
   */
  async refresh(
    directories: Iterable<string>,
    signal: AbortSignal,
    options: { readonly settled?: boolean } = {},
  ) {
    const targets: Array<{ path: string; hidden: boolean }> = [];
    for (const directory of new Set(directories)) {
      const known = this.#folders.get(directory);
      // The project itself may come back after it was gone.
      if (!known && directory !== "") continue;
      targets.push({ path: directory, hidden: known?.hidden ?? false });
    }
    return this.#readTree(targets, signal, () => {}, options.settled);
  }

  /** Every folder of a branch: one at the top of the workspace, or only the workspace itself. */
  branch(top: string): ReadonlyArray<string> {
    if (top === "") return [""];
    const paths = this.#folders.has(top) ? [top] : [];
    for (const path of paths) paths.push(...this.foldersIn(path));
    return paths;
  }

  /** The folders of a branch where a name came or went, for a fraction of what reading it costs. */
  async moved(top: string, signal: AbortSignal): Promise<ReadonlyArray<string>> {
    const moved: string[] = [];
    await forEachAtOnce(this.branch(top), FOLDERS_AT_ONCE, async (path) => {
      if (signal.aborted) return;
      const namesMs = await this.#namesMs(path);
      if (namesMs !== this.#folders.get(path)?.namesMs) moved.push(path);
    });
    return moved;
  }

  async #namesMs(directory: string) {
    const info = await NodeFSP.stat(NodePath.join(this.#root, directory)).catch(() => null);
    return info?.mtimeMs ?? 0;
  }

  async #readTree(
    start: ReadonlyArray<{ path: string; hidden: boolean }>,
    signal: AbortSignal,
    onProgress: () => void,
    settled = false,
  ): Promise<MediaReadResult> {
    const unsettled = new Set<string>();
    let changed = false;
    let names = 0;
    // One level at a time: a deep build cache then uses up the limit after everything above it.
    let level = [...start];
    while (level.length > 0 && !signal.aborted) {
      const next: Array<{ path: string; hidden: boolean }> = [];
      await forEachAtOnce(level, FOLDERS_AT_ONCE, async (folder) => {
        if (signal.aborted) return;
        const isFull = this.#folders.size >= MAX_FOLDERS || this.#files >= MAX_FILES;
        if (isFull && !this.#folders.has(folder.path)) {
          this.incomplete = true;
          return;
        }
        const read = await this.#readFolder(folder.path, folder.hidden, settled);
        names += read?.names ?? 0;
        // Another read may have found meanwhile that the folder it is in is gone.
        const isListed =
          folder.path === "" ||
          this.#folders.get(parentOf(folder.path))?.children.includes(folder.path);
        if (!isListed) return;
        const known = this.#folders.get(folder.path);
        if (!read) {
          if (known) this.#drop(folder.path);
          changed ||= known !== undefined;
          return;
        }
        if (read.unsettled) unsettled.add(folder.path);
        const children = new Set(read.children.map((entry) => entry.path));
        const gone = known?.children.filter((child) => !children.has(child)) ?? [];
        for (const child of gone) this.#drop(child);
        this.#files += read.items.length - (known?.items.length ?? 0);
        this.#folders.set(folder.path, {
          hidden: folder.hidden,
          items: read.items,
          children: [...children],
          namesMs: read.namesMs,
        });
        if (gone.length > 0 || !sameItems(known?.items, read.items)) {
          changed = true;
          this.#listings.clear();
        }
        for (const child of read.children) if (!this.#folders.has(child.path)) next.push(child);
        onProgress();
      });
      level = next;
    }
    return { changed, names, unsettled };
  }

  #drop(path: string) {
    const folder = this.#folders.get(path);
    if (!folder) return;
    this.#folders.delete(path);
    this.#files -= folder.items.length;
    this.#listings.clear();
    for (const child of folder.children) this.#drop(child);
  }

  async #readFolder(directory: string, hidden: boolean, settled: boolean) {
    const absolute = NodePath.join(this.#root, directory);
    // Asked first, so a name that comes during the read still shows as a move afterwards.
    const namesMs = await this.#namesMs(directory);
    const entries = await NodeFSP.readdir(absolute, { withFileTypes: true }).catch(() => null);
    if (!entries) return null;
    const startsHidden = hiddenByDefault(entries.map((entry) => entry.name));
    const children: Array<{ path: string; hidden: boolean }> = [];
    const names: string[] = [];
    for (const entry of entries) {
      // The wire format trims names and bounds paths, so these could never be opened.
      if (
        entry.name !== entry.name.trim() ||
        entry.name.length > MAX_NAME ||
        directory.length + entry.name.length + 1 > MAX_PATH
      ) {
        continue;
      }
      // Links are skipped: they can point outside the workspace or back into it.
      if (entry.isDirectory()) {
        if (!isUnreadFolder(entry.name)) {
          children.push({
            path: join(directory, entry.name),
            hidden: hidden || startsHidden(entry.name),
          });
        }
      } else if (entry.isFile() && mediaTypeOf(entry.name)) {
        names.push(entry.name);
      }
    }
    const { singles, sequences } = groupFrames(names);
    const before = this.#folders.get(directory) ?? this.#before?.get(directory);
    const previous = new Map(before?.items.map((item) => [item.name, item]));
    const items: MediaItem[] = [];
    let unsettled = false;
    const add = async (name: string, frames?: ReadonlyArray<string>) => {
      const cover = frames?.[Math.floor(frames.length / 2)];
      const [info, last] = await Promise.all([
        NodeFSP.stat(NodePath.join(absolute, cover ?? name)).catch(() => null),
        frames ? NodeFSP.stat(NodePath.join(absolute, frames.at(-1)!)).catch(() => null) : null,
      ]);
      if (!info) return;
      const modifiedMs = Math.max(info.mtimeMs, last?.mtimeMs ?? 0);
      // oxlint-disable-next-line effecttsgo/global-date -- Compared with file times on disk, in a plain async function.
      const age = Math.abs(Date.now() - modifiedMs);
      if (info.size === 0 && age > EMPTY_MS) return;
      const known = previous.get(name);
      if (info.size === 0 || (!settled && age < SETTLE_MS)) {
        unsettled = true;
        if (known) items.push(known);
        return;
      }
      const extension = extensionOf(name);
      const time = Math.floor(modifiedMs);
      let { kind } = mediaTypeOf(name)!;
      if (known?.size === info.size && known.modifiedMs === time) kind = known.kind;
      else if (kind === "video") {
        const { soundOnly } = await probeFile(NodePath.join(absolute, name), extension, info.size);
        if (soundOnly) kind = "audio";
      }
      items.push({
        path: join(directory, name),
        name,
        directory,
        kind,
        extension,
        size: info.size,
        modifiedMs: time,
        createdMs: Math.floor(info.birthtimeMs),
        ...(frames && cover
          ? { sequence: { count: frames.length, cover: join(directory, cover) } }
          : {}),
      });
    };
    await forEachAtOnce(singles, STATS_AT_ONCE, (name) => add(name));
    await forEachAtOnce(sequences, STATS_AT_ONCE, (frames) => add(frames[0]!, frames));
    items.sort((a, b) => a.name.localeCompare(b.name));
    return { items, children, unsettled, namesMs, names: entries.length };
  }

  #isHidden(path: string, folder: Folder, config: GameAssetConfig) {
    return folder.hidden || (config.hiddenDirs ?? []).some((hidden) => isWithin(path, hidden));
  }

  list(query: MediaQuery): Listing {
    const key = JSON.stringify([
      query.directory,
      query.recursive,
      query.kind,
      query.query,
      query.showHidden,
      query.sort,
      query.config.hiddenDirs,
    ]);
    const cached = query.only ? undefined : this.#listings.get(key);
    if (cached) return cached;
    const words = searchable(query.query ?? "")
      .split(/\s+/u)
      .filter(Boolean);
    const counts = emptyCounts();
    const items: MediaItem[] = [];
    for (const [path, folder] of this.#folders) {
      if (query.recursive ? !isWithin(path, query.directory) : path !== query.directory) continue;
      // Opening a hidden folder shows what is in it.
      if (
        !query.showHidden &&
        this.#isHidden(path, folder, query.config) &&
        !this.#opensHidden(query)
      ) {
        continue;
      }
      for (const item of folder.items) {
        if (query.only && !query.only.has(item.path)) continue;
        if (words.length > 0) {
          const text = searchable(item.path);
          if (!words.every((word) => text.includes(word))) continue;
        }
        counts[item.kind]++;
        if (!query.kind || item.kind === query.kind) items.push(item);
      }
    }
    items.sort(compare[query.sort]);
    const listing = { items, counts };
    if (!query.only) {
      if (this.#listings.size >= 12) this.#listings.delete(this.#listings.keys().next().value!);
      this.#listings.set(key, listing);
    }
    return listing;
  }

  #opensHidden(query: Pick<MediaQuery, "directory" | "config">) {
    const folder = this.#folders.get(query.directory);
    return (
      query.directory !== "" &&
      folder !== undefined &&
      this.#isHidden(query.directory, folder, query.config)
    );
  }

  /** The folders directly inside one, newest first, each standing for everything below it. */
  folders(
    query: Pick<MediaQuery, "directory" | "kind" | "showHidden" | "config">,
    preview: number,
  ): ReadonlyArray<MediaFolderSummary> {
    const opened = this.#opensHidden(query);
    const summaries: MediaFolderSummary[] = [];
    for (const path of this.#folders.get(query.directory)?.children ?? []) {
      const child = this.#folders.get(path);
      if (!child) continue;
      const hidden = !opened && this.#isHidden(path, child, query.config);
      if (hidden && !query.showHidden) continue;
      const { items } = this.list({
        ...query,
        directory: path,
        recursive: true,
        sort: "newest",
        showHidden: query.showHidden || opened,
      });
      if (items.length === 0) continue;
      summaries.push({
        path,
        count: items.length,
        modifiedMs: items[0]!.modifiedMs,
        hidden,
        items: items.slice(0, preview),
      });
    }
    return summaries.sort((a, b) => b.modifiedMs - a.modifiedMs || a.path.localeCompare(b.path));
  }

  find(path: string): MediaItem | undefined {
    return this.#folders.get(parentOf(path))?.items.find((item) => item.path === path);
  }

  /** The file a path an agent wrote leads to, when it is spelled as on disk. */
  findWritten(path: string): MediaItem | undefined {
    const relative = NodePath.relative(this.#root, NodePath.resolve(this.#root, path));
    return this.find(relative.replaceAll(NodePath.sep, "/"));
  }

  /** One file, whether or not a listing has it: a frame of a sequence is only listed with it. */
  async item(path: string): Promise<MediaItem | null> {
    const known = this.find(path);
    if (known) return known;
    const type = mediaTypeOf(nameOf(path));
    const info = type && (await NodeFSP.stat(NodePath.join(this.#root, path)).catch(() => null));
    if (!type || !info?.isFile()) return null;
    return {
      path,
      name: nameOf(path),
      directory: parentOf(path),
      kind: type.kind,
      extension: extensionOf(nameOf(path)),
      size: info.size,
      modifiedMs: Math.floor(info.mtimeMs),
      createdMs: Math.floor(info.birthtimeMs),
    };
  }

  siblings(path: string): ReadonlyArray<MediaItem> {
    return this.#folders.get(parentOf(path))?.items ?? [];
  }

  hasFolder(path: string) {
    return this.#folders.has(path);
  }

  /** The folders directly inside one. With the settings, the hidden ones are left out. */
  foldersIn(path: string, config?: GameAssetConfig): ReadonlyArray<string> {
    const children = this.#folders.get(path)?.children ?? [];
    if (!config) return children;
    return children.filter((child) => {
      const folder = this.#folders.get(child);
      return folder !== undefined && !this.#isHidden(child, folder, config);
    });
  }

  /** Every file below a folder, without the ones in hidden folders. */
  below(path: string, config: GameAssetConfig): MediaItem[] {
    const items: MediaItem[] = [];
    const pending = [path];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      items.push(...(this.#folders.get(next)?.items ?? []));
      pending.push(...this.foldersIn(next, config));
    }
    return items;
  }

  /** How many files have each of these names, which are in lower case. */
  countNamed(names: ReadonlySet<string>): ReadonlyMap<string, number> {
    const counts = new Map<string, number>();
    for (const { items } of this.#folders.values()) {
      for (const item of items) {
        const name = item.name.toLowerCase();
        if (names.has(name)) counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    return counts;
  }

  /** The files written after a moment, newest first. Hidden folders are left out. */
  writtenSince(fromMs: number, config: GameAssetConfig): ReadonlyArray<MediaItem> {
    const written: MediaItem[] = [];
    for (const [path, folder] of this.#folders) {
      if (this.#isHidden(path, folder, config)) continue;
      written.push(...folder.items.filter(({ modifiedMs }) => modifiedMs >= fromMs));
    }
    return written.sort(compare.newest);
  }

  /** The nearest folder this index holds at or above a path, which is the one to read again. */
  nearestFolder(path: string) {
    let current = path;
    while (current !== "" && !this.#folders.has(current)) current = parentOf(current);
    return current;
  }

  get folderCount() {
    return this.#folders.size;
  }

  get fileCount() {
    return this.#files;
  }
}

function sameItems(
  a: ReadonlyArray<MediaItem> | undefined,
  b: ReadonlyArray<MediaItem> | undefined,
) {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.length === b.length &&
    a.every((item, index) => {
      const other = b[index]!;
      return (
        item.path === other.path &&
        item.size === other.size &&
        item.modifiedMs === other.modifiedMs &&
        item.sequence?.count === other.sequence?.count
      );
    })
  );
}

const VERSION = /(?<=[-_. ]|^)(?:v|ver|version|take|r)[-_. ]?(\d+)(?=[-_. ]|$)/giu;
const withoutExtension = (name: string) => name.slice(0, name.length - extensionOf(name).length);

/** A name with its version number taken out, so `intro_v2` and `intro-v3` read the same. */
export const versionStem = (name: string) =>
  withoutExtension(name)
    .replace(VERSION, "")
    .replace(/[-_. ]+/gu, " ")
    .trim()
    .toLowerCase();

/** Zero for a name without one, which is how a first version is usually saved. */
export const versionNumber = (name: string) =>
  Number([...withoutExtension(name).matchAll(VERSION)].at(-1)?.[1] ?? 0);
