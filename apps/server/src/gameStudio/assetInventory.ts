import {
  GameAssetConfig,
  type GameAssetEntry,
  type GameAssetKind,
  type GameAssetFolderSummary,
  type GameStudioAssetsListInput,
  type GameStudioAssetsListResult,
  GameStudioError,
} from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Hash from "effect/Hash";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";

import { studioPaths } from "./studioPaths.ts";

const extensions: Record<GameAssetKind, string[]> = {
  image: ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp", "ico"],
  audio: ["mp3", "wav", "ogg", "oga", "flac", "m4a", "aac", "opus"],
  video: ["mp4", "webm", "m4v", "ogv", "mov"],
  model3d: ["glb", "gltf", "obj", "mtl", "fbx"],
  font: ["ttf", "otf", "woff", "woff2"],
  data: ["tmx", "tmj", "atlas", "aseprite", "ase"],
};
export const kinds = new Map<string, GameAssetKind>();
for (const kind of Object.keys(extensions) as GameAssetKind[]) {
  for (const ext of extensions[kind]) kinds.set(`.${ext}`, kind);
}

const internal = new Set([".git", ".t3", "node_modules", ".vite-plus", ".turbo", ".next", ".venv"]);
const generated = new Set([
  "builds",
  "build",
  "dist",
  "out",
  "release",
  "releases",
  "tools",
  "shots",
  "vendor",
  "tmp",
  "temp",
  "coverage",
  "target",
  "obj",
  "library",
]);
const caches = new Set([".godot", ".import", ".cache"]);
const maxEntries = 50_000;
const pageBytes = 128 * 1024;
const encodedBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const decodeConfig = Schema.decodeUnknownEffect(GameAssetConfig);

type Item = Pick<GameAssetEntry, "relativePath" | "directory" | "name" | "kind" | "extension">;
type Match = Item & { info?: FileSystem.File.Info };
type ScanKey = { cwd: string; config: GameAssetConfig; showExcluded: boolean };
type Hydrate = (
  target: { absolutePath: string; relativePath: string },
  info?: FileSystem.File.Info,
) => Effect.Effect<GameAssetEntry, GameStudioError>;

function comparePath(a: Item, b: Item) {
  return (
    a.relativePath.localeCompare(b.relativePath) ||
    (a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0)
  );
}

const inDirectory = (directory: string, root: string) =>
  directory === root || directory.startsWith(root + "/");

function filterInventory(
  items: Item[],
  roots: readonly string[],
  input: GameStudioAssetsListInput,
) {
  const {
    directory = "",
    recursive = true,
    kind,
    includeFolders = input.cursor === undefined,
  } = input;
  const query = input.query?.trim().toLowerCase();
  const counts = new Map<string, number>();
  const start = directory ? directory.length + 1 : 0;
  const matches: Match[] = [];
  for (const item of items) {
    if (
      (kind && kind !== item.kind) ||
      (query && !item.relativePath.toLowerCase().includes(query)) ||
      (directory && !inDirectory(item.directory, directory))
    )
      continue;
    if (includeFolders && item.directory !== directory) {
      const slash = item.directory.indexOf("/", start);
      const child =
        directory || !roots.length
          ? slash === -1
            ? item.directory
            : item.directory.slice(0, slash)
          : roots.find((root) => inDirectory(item.directory, root));
      if (child) counts.set(child, (counts.get(child) ?? 0) + 1);
    }
    if (recursive || item.directory === directory) matches.push(item);
  }
  const folders: GameAssetFolderSummary[] = Array.from(counts.keys())
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 200)
    .map((relativePath) => ({
      relativePath,
      name: relativePath.slice(relativePath.lastIndexOf("/") + 1),
      count: counts.get(relativePath)!,
    }));
  return { matches, folders, includeFolders, foldersTruncated: counts.size > folders.length };
}

function fitPage(
  base: GameStudioAssetsListResult,
  page: Array<GameAssetEntry | undefined>,
  offset: number,
  signature: string,
) {
  const assets: GameAssetEntry[] = [];
  const folders = base.folders?.slice();
  const result = (end: number): GameStudioAssetsListResult => ({
    ...base,
    assets,
    ...(folders && {
      folders,
      foldersTruncated: base.foldersTruncated || folders.length < (base.folders?.length ?? 0),
    }),
    ...(end < base.total && { nextCursor: signature + "." + end }),
    truncated: end < base.total || !!base.scanIncomplete,
  });
  // Reserve room for the longest cursor and at least one asset, even with long folder paths.
  let remaining = pageBytes - encodedBytes(result(offset)) - 16;
  while (folders?.length && remaining < 16 * 1024) {
    remaining += encodedBytes(folders.pop()) + (folders.length ? 1 : 0);
  }
  let end = offset;
  for (const asset of page) {
    if (asset) {
      remaining -= encodedBytes(asset) + (assets.length ? 1 : 0);
      if (remaining < 0) break;
      assets.push(asset);
    }
    end++;
  }
  return result(end);
}

export const assetInventory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths;
  const keyFor = (dir: string) => (path.sep === "\\" ? dir.toLowerCase() : dir);

  const normalize = Effect.fn("GameAssetsService.normalizeConfig")(function* (
    cwd: string,
    value: unknown,
  ) {
    const invalid = new GameStudioError({
      operation: "assetConfig",
      code: "invalid_input",
      detail: "Use up to 64 workspace-relative directories per list.",
    });
    const config = yield* decodeConfig(value).pipe(Effect.mapError(() => invalid));
    if (
      (config.roots?.length ?? 0) > 64 ||
      (config.excludeDirs?.length ?? 0) > 64 ||
      encodedBytes(config) > 64 * 1024
    )
      return yield* invalid;
    const normalized = new Map<string, string>();
    const values = [
      ...(config.roots ?? []),
      ...(config.excludeDirs ?? []),
      ...(config.importDir ? [config.importDir] : []),
    ];
    yield* Effect.forEach(
      new Set(values),
      (value) =>
        Effect.gen(function* () {
          const dir = value.replaceAll("\\", "/").replace(/\/+$/u, "");
          if (
            dir
              .split("/")
              .some(
                (part) =>
                  !part ||
                  part === "." ||
                  part === ".." ||
                  part.length > 255 ||
                  /[<>:"|?*]/u.test(part),
              )
          )
            return yield* invalid;
          const target = yield* paths.resolve(cwd, dir, { directory: true });
          normalized.set(value, target.relativePath);
        }),
      { concurrency: 8, discard: true },
    );
    const dirs = (list: readonly string[]) =>
      [...new Set(list.map((dir) => normalized.get(dir)!))].sort();
    return {
      ...(config.roots && { roots: dirs(config.roots) }),
      ...(config.excludeDirs && { excludeDirs: dirs(config.excludeDirs) }),
      ...(config.useDefaultExcludes !== undefined && {
        useDefaultExcludes: config.useDefaultExcludes,
      }),
      ...(config.importDir && { importDir: normalized.get(config.importDir)! }),
    };
  });

  const scan = Effect.fn("GameAssetsService.scan")(function* ({
    cwd,
    config,
    showExcluded,
  }: ScanKey) {
    const roots = showExcluded ? [] : (config.roots ?? []);
    const defaults = !showExcluded && config.useDefaultExcludes !== false;
    const excluded = showExcluded ? [] : (config.excludeDirs ?? []).map(keyFor);
    const visited = new Set<string>();
    const pending: string[] = [];
    const enqueue = (dir: string) => {
      const key = keyFor(dir);
      if (visited.has(key) || excluded.some((prefix) => inDirectory(key, prefix))) return;
      visited.add(key);
      pending.push(dir);
    };
    if (!roots.length) enqueue("");
    for (const root of roots) {
      if (!root.split("/").some((part) => internal.has(part.toLowerCase()))) enqueue(root);
    }
    const items: Item[] = [];
    let scanned = 0;
    let scanIncomplete = false;
    while (pending.length && scanned < maxEntries) {
      const batch = pending.splice(-8);
      const listings = yield* Effect.forEach(
        batch,
        (dir) =>
          fs.readDirectoryEntries(path.join(cwd, dir)).pipe(
            Effect.orElseSucceed((error) => {
              if (error.reason._tag !== "NotFound") scanIncomplete = true;
              return [];
            }),
          ),
        { concurrency: 8 },
      );
      for (const [index, children] of listings.entries()) {
        const directory = batch[index]!;
        for (const child of children) {
          if (++scanned > maxEntries) break;
          const name = child.name;
          const relativePath = directory ? directory + "/" + name : name;
          if (
            relativePath.length > 1024 ||
            name.length > 255 ||
            name.includes("\\") ||
            name.trim() !== name
          )
            continue;
          if (child.type === "Directory") {
            const lower = name.toLowerCase();
            if (
              internal.has(lower) ||
              (defaults && (caches.has(lower) || (!directory && generated.has(lower))))
            )
              continue;
            enqueue(relativePath);
          } else if (child.type === "File") {
            const extension = path.extname(name).toLowerCase();
            const kind = kinds.get(extension);
            if (kind) items.push({ relativePath, directory, name, kind, extension });
          }
        }
      }
    }
    return {
      items,
      generation: yield* Random.nextInt,
      scanIncomplete: scanIncomplete || scanned > maxEntries || pending.length > 0,
    };
  });

  const cache = yield* Cache.make({ lookup: scan, capacity: 16, timeToLive: "15 seconds" });
  const invalidate = Effect.fn("GameAssetsService.invalidate")(function* (cwd: string) {
    for (const key of Array.from(yield* Cache.keys(cache))) {
      if (keyFor(key.cwd) === keyFor(cwd)) yield* Cache.invalidate(cache, key);
    }
  });

  const list = Effect.fn("GameAssetsService.page")(function* (
    input: GameStudioAssetsListInput,
    config: GameAssetConfig,
    hydrate: Hydrate,
  ) {
    const { cwd, showExcluded = false, sort = "name", directory = "", recursive = true } = input;
    const key = { cwd, config, showExcluded };
    const roots = showExcluded ? [] : (config.roots ?? []);
    if (input.refresh) yield* invalidate(cwd);
    const { items, generation, scanIncomplete } = yield* Cache.get(cache, key);
    const signature = (
      Hash.hash([key, generation, directory, recursive, input.kind, input.query, sort]) >>> 0
    ).toString(16);
    let offset = 0;
    if (input.cursor !== undefined) {
      const cursor = /^([a-f0-9]{1,8})\.(\d{1,5})$/u.exec(input.cursor);
      if (!cursor)
        return yield* new GameStudioError({ operation: "listAssets", code: "invalid_input" });
      if (cursor[1] === signature) offset = Number(cursor[2]);
    }
    const { matches, folders, includeFolders, foldersTruncated } = filterInventory(
      items,
      roots,
      input,
    );
    if (sort === "name") {
      matches.sort((a, b) => a.name.localeCompare(b.name) || comparePath(a, b));
    } else {
      const stats = yield* Effect.forEach(
        matches,
        (item) =>
          fs.lstat(path.join(cwd, item.relativePath)).pipe(Effect.orElseSucceed(() => undefined)),
        { concurrency: 16 },
      );
      for (const [i, info] of stats.entries()) {
        if (info?.type === "File") matches[i] = { ...matches[i]!, info };
      }
      const rank = ({ info }: Match) =>
        !info
          ? -Infinity
          : sort === "size"
            ? Number(info.size)
            : (Option.getOrUndefined(info.mtime)?.getTime() ?? 0);
      matches.sort((a, b) => rank(b) - rank(a) || comparePath(a, b));
    }
    const total = matches.length;
    if (offset >= total) offset = 0;
    const slice = matches.slice(offset, offset + Math.min(200, input.limit ?? 96));
    // Cached directories may have been replaced with links since the walk.
    const safe = new Set<string>([""]);
    yield* Effect.forEach(
      new Set(slice.map((item) => item.directory).filter(Boolean)),
      (dir) =>
        paths.resolve(cwd, dir, { directory: true }).pipe(
          Effect.tap(() => Effect.sync(() => safe.add(dir))),
          Effect.ignore,
        ),
      { concurrency: 16, discard: true },
    );
    const page = yield* Effect.forEach(
      slice,
      ({ relativePath, directory, info }) =>
        safe.has(directory)
          ? hydrate({ relativePath, absolutePath: path.join(cwd, relativePath) }, info).pipe(
              Effect.orElseSucceed(() => undefined),
            )
          : Effect.undefined,
      { concurrency: 16 },
    );
    return fitPage(
      {
        cwd,
        total,
        assets: [],
        truncated: false,
        ...(scanIncomplete && { scanIncomplete }),
        ...(includeFolders && { folders, foldersTruncated, config }),
      },
      page,
      offset,
      signature,
    );
  });
  return { list, normalize, invalidate };
});
