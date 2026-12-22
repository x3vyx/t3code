import {
  GameStudioAssetSplitSpritesheetInput,
  GameStudioError,
  type GameAssetEntry,
  type GameAssetText,
  type GameReview,
  type GameStudioAssetCropInput,
  type GameStudioAssetCropResult,
  type GameStudioAssetDeleteInput,
  type GameStudioAssetDeleteResult,
  type GameStudioAssetDetailsInput,
  type GameStudioAssetDetailsResult,
  type GameStudioAssetsListInput,
  type GameStudioAssetsListResult,
  type GameStudioAssetSplitSpritesheetResult,
  type GameStudioAssetsResolveInput,
  type GameStudioAssetsResolveResult,
  type GameStudioAssetsSaveConfigInput,
  type GameStudioAssetsSaveConfigResult,
  type GameStudioAssetWriteInput,
  type GameStudioAssetWriteResult,
  type GameStudioLibraryEvent,
  type GameStudioLibrarySubscribeInput,
  type GameStudioReviewUpdateInput,
  type GameStudioReviewUpdateResult,
} from "@t3tools/contracts/gameStudio";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  locate,
  nameOf,
  parentOf,
  sequenceFrames,
  versionNumber,
  versionStem,
} from "./mediaIndex.ts";
import { readSprite } from "./aseprite.ts";
import { extensionOf, isSpriteFile, mediaTypeOf } from "./mediaKinds.ts";
import * as MediaLibrary from "./MediaLibrary.ts";
import * as MediaPreviews from "./MediaPreviews.ts";
import { cropPng, splitPngGrid } from "./pngTools.ts";
import { StudioMediaUrls } from "./studioMedia.ts";
import { fileFailure, studioFailure, studioPaths } from "./studioPaths.ts";

const encodeAtlas = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeSplit = Schema.decodeEffect(GameStudioAssetSplitSpritesheetInput);
const maxBytes = 24 * 1024 * 1024;
/** Older folders are listed without files, so a folder with hundreds of them stays cheap. */
const MAX_FILLED_FOLDERS = 40;
const MAX_VERSIONS = 60;
const MAX_FRAMES = 20_000;
/** Beyond this many text files a folder keeps data, not the notes of one deliverable. */
const MAX_TEXTS = 12;
const MAX_TEXT_BYTES = 64 * 1024;
const TEXT_FILE = /\.(?:txt|md|srt|vtt)$/iu;

/** What a file name starts with, a word longer each time. */
function beginnings(name: string) {
  const words = versionStem(name).split(" ");
  return words.map((_, index) => words.slice(0, index + 1).join(" "));
}

interface Target {
  absolutePath: string;
  relativePath: string;
}

export class GameAssetsService extends Context.Service<
  GameAssetsService,
  {
    readonly list: (
      input: GameStudioAssetsListInput,
    ) => Effect.Effect<GameStudioAssetsListResult, GameStudioError>;
    /** A listing for an agent: it waits for the whole project, and has what the user decided. */
    readonly listReviewed: (
      input: GameStudioAssetsListInput,
    ) => Effect.Effect<
      GameStudioAssetsListResult & { readonly reviews: ReadonlyArray<GameReview> },
      GameStudioError
    >;
    /** The files of a workspace that these paths name, such as the ones a message links. */
    readonly resolve: (
      input: GameStudioAssetsResolveInput,
    ) => Effect.Effect<GameStudioAssetsResolveResult, GameStudioError>;
    readonly details: (
      input: GameStudioAssetDetailsInput,
    ) => Effect.Effect<GameStudioAssetDetailsResult, GameStudioError>;
    readonly subscribe: (
      input: GameStudioLibrarySubscribeInput,
    ) => Stream.Stream<GameStudioLibraryEvent, GameStudioError>;
    readonly updateReview: (
      input: GameStudioReviewUpdateInput,
    ) => Effect.Effect<GameStudioReviewUpdateResult, GameStudioError>;
    readonly saveConfig: (
      input: GameStudioAssetsSaveConfigInput,
    ) => Effect.Effect<GameStudioAssetsSaveConfigResult, GameStudioError>;
    readonly cropImage: (
      input: GameStudioAssetCropInput,
    ) => Effect.Effect<GameStudioAssetCropResult, GameStudioError>;
    readonly splitSpritesheet: (
      input: GameStudioAssetSplitSpritesheetInput,
    ) => Effect.Effect<GameStudioAssetSplitSpritesheetResult, GameStudioError>;
    readonly writeAsset: (
      input: GameStudioAssetWriteInput,
    ) => Effect.Effect<GameStudioAssetWriteResult, GameStudioError>;
    readonly deleteAsset: (
      input: GameStudioAssetDeleteInput,
    ) => Effect.Effect<GameStudioAssetDeleteResult, GameStudioError>;
  }
>()("t3/gameStudio/GameAssetsService") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths;
  const libraries = yield* MediaLibrary.MediaLibrary;
  const previews = yield* MediaPreviews.MediaPreviews;
  const urls = yield* StudioMediaUrls;

  const open = Effect.fn("GameAssetsService.open")(function* (cwd: string) {
    return yield* libraries.open(yield* paths.root(cwd));
  });

  const list = Effect.fn("GameAssetsService.list")(function* (input: GameStudioAssetsListInput) {
    const library = yield* open(input.cwd);
    // Most projects are read within this, and then the first listing is already the whole one.
    yield* library.scanned.pipe(Effect.timeoutOption("1200 millis"));
    const { config, scanning } = yield* SubscriptionRef.get(library.state);
    const { review } = input;
    const only = review
      ? new Set(
          (yield* SubscriptionRef.get(library.reviews))
            .filter(({ verdict }) => verdict === review)
            .map(({ relativePath }) => relativePath),
        )
      : undefined;
    const query = {
      directory: (input.directory ?? "").replaceAll("\\", "/").replace(/^\/+|\/+$/gu, ""),
      recursive: input.recursive ?? true,
      kind: input.kind,
      query: input.query,
      // A file the user judged is always worth finding again.
      showHidden: input.showHidden === true || only !== undefined,
      sort: input.sort ?? "newest",
      config,
      only,
    };
    const { items, counts } = library.index.list(query);
    const offset = input.offset ?? 0;
    const folders =
      input.folderAssets === undefined
        ? undefined
        : yield* Effect.forEach(library.index.folders(query, input.folderAssets), (folder, at) =>
            Effect.map(library.entries(at < MAX_FILLED_FOLDERS ? folder.items : []), (assets) => ({
              relativePath: folder.path,
              name: nameOf(folder.path),
              count: folder.count,
              modifiedAt: DateTime.formatIso(DateTime.makeUnsafe(folder.modifiedMs)),
              ...(folder.hidden ? { hidden: true } : {}),
              assets,
            })),
          );
    return {
      cwd: library.root,
      assets: yield* library.entries(items.slice(offset, offset + (input.limit ?? 100))),
      total: items.length,
      counts,
      ...(folders ? { folders } : {}),
      ...(scanning || library.index.incomplete ? { incomplete: true } : {}),
    };
  }, Effect.scoped);

  const listReviewed = Effect.fn("GameAssetsService.listReviewed")(function* (
    input: GameStudioAssetsListInput,
  ) {
    const library = yield* open(input.cwd);
    yield* library.scanned.pipe(Effect.timeoutOption("30 seconds"));
    const listing = yield* list(input);
    const listed = new Set(listing.assets.map(({ relativePath }) => relativePath));
    const reviews = yield* SubscriptionRef.get(library.reviews);
    return {
      ...listing,
      reviews: reviews.filter(({ relativePath }) => listed.has(relativePath)),
    };
  }, Effect.scoped);

  const itemsAt = Effect.fn("GameAssetsService.itemsAt")(function* (
    library: MediaLibrary.OpenLibrary,
    relativePaths: ReadonlyArray<string>,
  ) {
    const items = yield* Effect.forEach(
      relativePaths,
      (relativePath) => Effect.promise(() => library.index.item(relativePath)),
      { concurrency: 8 },
    );
    return yield* library.entries(items.filter((item) => item !== null));
  });

  const assetAt = Effect.fn("GameAssetsService.assetAt")(function* (
    library: MediaLibrary.OpenLibrary,
    relativePath: string,
  ) {
    const [asset] = yield* itemsAt(library, [relativePath]);
    return asset ?? (yield* new GameStudioError({ operation: "readAsset", code: "not_found" }));
  });

  const resolve = Effect.fn("GameAssetsService.resolve")(function* (
    input: GameStudioAssetsResolveInput,
  ) {
    const library = yield* open(input.cwd);
    const located = yield* Effect.forEach(
      input.paths.filter((candidate) => mediaTypeOf(candidate)),
      (candidate) => Effect.promise(() => locate(library.root, candidate)),
      { concurrency: 8 },
    );
    const unique = new Set(located.filter((candidate) => candidate !== null));
    return { assets: yield* itemsAt(library, [...unique]) };
  }, Effect.scoped);

  /** The texts named like a file, and those that are about the whole folder. */
  const readTexts = Effect.fn("GameAssetsService.readTexts")(function* (
    root: string,
    relativePath: string,
    siblings: ReadonlyArray<string>,
  ) {
    const directory = parentOf(relativePath);
    const names = (yield* fs
      .readDirectory(path.join(root, directory))
      .pipe(Effect.orElseSucceed(() => []))).filter((name) => TEXT_FILE.test(name));
    const own = new Set(beginnings(nameOf(relativePath)));
    const others = new Set(siblings.flatMap(beginnings));
    // A text goes with the file whose name it shares the most words with.
    const near = names
      .map((name) => {
        const starts = beginnings(name);
        return {
          name,
          common: starts.filter((start) => own.has(start)).length,
          closest: starts.filter((start) => others.has(start)).length,
        };
      })
      .filter(
        ({ common, closest }) => closest <= common && (common > 0 || names.length <= MAX_TEXTS),
      )
      .toSorted((a, b) => b.common - a.common);
    const texts = yield* Effect.forEach(
      near.slice(0, MAX_TEXTS),
      ({ name }) =>
        Effect.gen(function* () {
          const target = yield* paths.resolve(root, directory ? `${directory}/${name}` : name);
          const info = yield* fs.stat(target.absolutePath);
          if (info.type !== "File" || Number(info.size) > MAX_TEXT_BYTES) return null;
          const text = yield* fs.readFileString(target.absolutePath);
          return {
            relativePath: target.relativePath,
            name,
            text: text.replace(/^\uFEFF/u, "").slice(0, 20_000),
          } satisfies GameAssetText;
        }).pipe(Effect.orElseSucceed(() => null)),
      { concurrency: 4 },
    );
    return texts.filter((text) => text !== null);
  });

  /** A file that cannot be read keeps its still picture. */
  const readMotion = (root: string, { relativePath, durationSeconds }: GameAssetEntry) =>
    durationSeconds === undefined || !isSpriteFile(extensionOf(relativePath))
      ? Effect.succeed(null)
      : fs.readFile(path.join(root, relativePath)).pipe(
          Effect.flatMap((file) =>
            Effect.try({
              try: () => readSprite(file),
              catch: (cause) => studioFailure("readSprite", cause),
            }),
          ),
          Effect.map(({ frames, tags }) => ({
            durationsMs: frames.map(({ durationMs }) => durationMs),
            tags,
          })),
          Effect.orElseSucceed(() => null),
        );

  const details = Effect.fn("GameAssetsService.details")(function* (
    input: GameStudioAssetDetailsInput,
  ) {
    const library = yield* open(input.cwd);
    const { relativePath } = yield* paths.resolve(library.root, input.relativePath);
    const asset = yield* assetAt(library, relativePath);
    const stem = versionStem(asset.name);
    const siblings = library.index.siblings(relativePath);
    const versions = siblings
      .filter((item) => item.kind === asset.kind && versionStem(item.name) === stem)
      .toSorted(
        (a, b) =>
          versionNumber(a.name) - versionNumber(b.name) ||
          a.name.localeCompare(b.name, undefined, { numeric: true }),
      )
      .slice(-MAX_VERSIONS);
    const frames = asset.sequence
      ? yield* Effect.promise(() => sequenceFrames(library.root, relativePath))
      : null;
    const motion = yield* readMotion(library.root, asset);
    return {
      asset,
      ...(frames ? { frames: frames.slice(0, MAX_FRAMES) } : {}),
      ...(motion ? { motion } : {}),
      versions: versions.length > 1 ? yield* library.entries(versions) : [asset],
      texts: yield* readTexts(
        library.root,
        relativePath,
        siblings.map(({ name }) => name),
      ),
    };
  }, Effect.scoped);

  const subscribe = Effect.fn("GameAssetsService.subscribe")(function* (
    input: GameStudioLibrarySubscribeInput,
  ) {
    const library = yield* open(input.cwd);
    const media = Effect.gen(function* () {
      const { relativeUrl, expiresAt } = yield* urls.issue(library.root);
      return {
        _tag: "Media" as const,
        relativeUrl,
        expiresAt,
        previews: yield* previews.available,
      };
    });
    // The next address is ready while the last one still works, so nothing on screen breaks.
    const renewals = Stream.unfold(undefined, () =>
      Effect.gen(function* () {
        const { renewAt } = yield* urls.issue(library.root);
        const now = yield* Clock.currentTimeMillis;
        yield* Effect.sleep(Duration.millis(Math.max(1_000, renewAt - now)));
        return [yield* media, undefined] as const;
      }),
    );
    return Stream.mergeAll(
      Array.of<Stream.Stream<GameStudioLibraryEvent>>(
        Stream.fromEffect(media),
        renewals,
        SubscriptionRef.changes(library.state).pipe(
          Stream.map((state) => ({ _tag: "Library" as const, ...state })),
        ),
        SubscriptionRef.changes(library.reviews).pipe(
          Stream.map((reviews) => ({ _tag: "Reviews" as const, reviews })),
        ),
      ),
      { concurrency: "unbounded" },
    );
  });

  const updateReview = Effect.fn("GameAssetsService.updateReview")(function* (
    input: GameStudioReviewUpdateInput,
  ) {
    const library = yield* open(input.cwd);
    const { relativePath } = yield* paths.resolve(library.root, input.relativePath);
    return { review: yield* library.updateReview({ ...input, relativePath }) };
  }, Effect.scoped);

  const saveConfig = Effect.fn("GameAssetsService.saveConfig")(function* (
    input: GameStudioAssetsSaveConfigInput,
  ) {
    const library = yield* open(input.cwd);
    const folder = (candidate: string) =>
      paths
        .resolve(library.root, candidate, { directory: true })
        .pipe(Effect.map(({ relativePath }) => relativePath));
    const hidden = yield* Effect.forEach(input.config.hiddenDirs ?? [], folder);
    const { importDir, scene } = input.config;
    const config = {
      ...(hidden.length > 0 ? { hiddenDirs: [...new Set(hidden)].toSorted() } : {}),
      ...(importDir ? { importDir: yield* folder(importDir) } : {}),
      ...(scene ? { scene: (yield* paths.resolve(library.root, scene)).relativePath } : {}),
    };
    yield* library.saveConfig(config);
    return { cwd: library.root, config };
  }, Effect.scoped);

  const readPng = Effect.fn("GameAssetsService.readPng")(function* (
    cwd: string,
    relativePath: string,
  ) {
    const target = yield* paths.resolve(cwd, relativePath);
    const { name, dir, ext } = path.parse(target.relativePath);
    if (ext.toLowerCase() !== ".png") {
      return yield* new GameStudioError({
        operation: "readPng",
        code: "unsupported_format",
        detail: "Only PNG images are supported for server-side crop and grid split.",
      });
    }
    const info = yield* fs.stat(target.absolutePath).pipe(Effect.mapError(fileFailure("readPng")));
    if (Number(info.size) > maxBytes) {
      return yield* new GameStudioError({
        operation: "readPng",
        code: "invalid_input",
        detail: "PNG image exceeds the 24 MiB processing limit.",
      });
    }
    const bytes = yield* fs
      .readFile(target.absolutePath)
      .pipe(Effect.mapError(fileFailure("readPng")));
    return { bytes, name, dir };
  });

  const write = Effect.fn("GameAssetsService.write")(
    function* (target: Target, bytes: Uint8Array) {
      yield* fs.makeDirectory(path.dirname(target.absolutePath), { recursive: true });
      yield* fs.writeFile(target.absolutePath, bytes, { flag: "wx" });
    },
    Effect.mapError(fileFailure("writeAsset")),
  );

  const hasBytes = Effect.fn("GameAssetsService.hasBytes")(
    function* ({ absolutePath }: Target, bytes: Uint8Array) {
      const { size } = yield* fs.stat(absolutePath);
      return (
        Number(size) === bytes.length &&
        Buffer.compare(yield* fs.readFile(absolutePath), bytes) === 0
      );
    },
    Effect.orElseSucceed(() => false),
  );

  /** Writes a file under the first name that is free: `a.png`, then `a-2.png`. */
  const writeFree = Effect.fn("GameAssetsService.writeFree")(function* (
    root: string,
    relativePath: string,
    bytes: Uint8Array,
    options: { readonly keepSame: boolean },
  ) {
    const { dir, name, ext } = path.parse(relativePath);
    for (let i = 1; ; i++) {
      const target = yield* paths.resolve(
        root,
        path.join(dir, `${name}${i === 1 ? "" : `-${i}`}${ext}`),
      );
      const isWritten = yield* write(target, bytes).pipe(
        Effect.as(true),
        Effect.catchIf(
          ({ code }) => code === "conflict",
          () => Effect.succeed(false),
        ),
      );
      if (isWritten || (options.keepSame && (yield* hasBytes(target, bytes)))) return target;
    }
  });

  const cropImage = Effect.fn("GameAssetsService.cropImage")(function* (
    input: GameStudioAssetCropInput,
  ) {
    const library = yield* open(input.cwd);
    const cwd = library.root;
    const { bytes, name, dir } = yield* readPng(cwd, input.relativePath);
    const cropped = yield* Effect.tryPromise({
      try: () => cropPng(bytes, input),
      catch: (cause) => studioFailure("cropImage", cause, "invalid_input"),
    });
    let target: Target;
    if (input.outputPath === undefined) {
      const output = path.join(dir, `${name}-crop-${input.x}x${input.y}.png`);
      target = yield* writeFree(cwd, output, cropped, { keepSame: false });
    } else {
      target = yield* paths.resolve(cwd, input.outputPath);
      if (path.extname(input.outputPath).toLowerCase() !== ".png") {
        return yield* new GameStudioError({ operation: "cropImage", code: "unsupported_format" });
      }
      yield* write(target, cropped);
    }
    yield* library.wrote(target.relativePath);
    return { asset: yield* assetAt(library, target.relativePath) };
  }, Effect.scoped);

  const splitSpritesheet = Effect.fn("GameAssetsService.splitSpritesheet")(function* (
    input: GameStudioAssetSplitSpritesheetInput,
  ) {
    const operation = "splitSpritesheet";
    const request = yield* decodeSplit(input).pipe(
      Effect.mapError((cause) => studioFailure(operation, cause, "invalid_input")),
    );
    const { cols, rows } = request;
    const library = yield* open(request.cwd);
    const cwd = library.root;
    const { bytes, name, dir } = yield* readPng(cwd, request.relativePath);
    const prefix = request.prefix ?? name;
    if (/[\\/:\0]/u.test(prefix) || prefix === "." || prefix === "..") {
      return yield* new GameStudioError({ operation, code: "invalid_input" });
    }
    const outputDir = request.outputDir ?? path.join(dir, `${name}-frames`);
    const resolveOutput = (suffix: string) => paths.resolve(cwd, `${outputDir}/${prefix}${suffix}`);
    const cells = yield* Effect.tryPromise({
      try: () => splitPngGrid(bytes, cols, rows),
      catch: (cause) => studioFailure(operation, cause, "invalid_input"),
    });
    const digits = Math.max(2, String(cells.length).length);
    const written: string[] = [];
    const frames: Record<
      string,
      {
        frame: { x: number; y: number; w: number; h: number };
        rotated: false;
        trimmed: false;
        spriteSourceSize: { x: 0; y: 0; w: number; h: number };
        sourceSize: { w: number; h: number };
        col: number;
        row: number;
        index: number;
        relativePath: string;
      }
    > = {};
    const created: string[] = [];
    yield* Effect.addFinalizer((exit) =>
      exit._tag === "Success"
        ? Effect.void
        : Effect.forEach(created, (file) => fs.remove(file).pipe(Effect.ignore), {
            discard: true,
          }),
    );
    for (const { bytes: frameBytes, ...frame } of cells) {
      const fileName = `${prefix}-${String(frame.index + 1).padStart(digits, "0")}.png`;
      const target = yield* resolveOutput(`-${String(frame.index + 1).padStart(digits, "0")}.png`);
      yield* write(target, frameBytes);
      created.push(target.absolutePath);
      written.push(target.relativePath);
      const x = frame.col * cells[0]!.width;
      const y = frame.row * cells[0]!.height;
      frames[fileName] = {
        frame: { x, y, w: frame.width, h: frame.height },
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: frame.width, h: frame.height },
        sourceSize: { w: frame.width, h: frame.height },
        col: frame.col,
        row: frame.row,
        index: frame.index,
        relativePath: target.relativePath,
      };
    }
    const assets = Effect.gen(function* () {
      yield* library.wrote(written[0]!);
      const items = yield* Effect.forEach(written, (file) => assetAt(library, file));
      return items satisfies ReadonlyArray<GameAssetEntry>;
    });
    if (request.writeAtlasJson === false) return { assets: yield* assets };
    const atlas = yield* resolveOutput(".atlas.json");
    const dimensions = readImageDimensions(bytes);
    yield* write(
      atlas,
      Buffer.from(
        yield* encodeAtlas({
          frames,
          meta: {
            app: "t3code-game-studio",
            image: request.relativePath,
            format: "RGBA8888",
            size: dimensions ? { w: dimensions.width, h: dimensions.height } : undefined,
            scale: "1",
            cols,
            rows,
          },
        }).pipe(Effect.mapError((cause) => studioFailure(operation, cause))),
      ),
    );
    return { assets: yield* assets, atlasRelativePath: atlas.relativePath };
  }, Effect.scoped);

  const writeAsset = Effect.fn("GameAssetsService.writeAsset")(function* (
    input: GameStudioAssetWriteInput,
  ) {
    const library = yield* open(input.cwd);
    let target = yield* paths.resolve(library.root, input.relativePath);
    const operation = "writeAsset";
    if (!mediaTypeOf(target.relativePath)) {
      return yield* new GameStudioError({ operation, code: "unsupported_format" });
    }
    const data = input.base64Data;
    if (
      !data ||
      data.length > (maxBytes / 3) * 4 ||
      data.length % 4 === 1 ||
      !/^[A-Za-z0-9+/]+={0,2}$/u.test(data) ||
      (data.endsWith("=") && data.length % 4 !== 0)
    ) {
      return yield* new GameStudioError({
        operation,
        code: "invalid_input",
        detail: "Expected base64 data up to 24 MiB decoded.",
      });
    }
    const bytes = Buffer.from(data, "base64");
    if (input.whenTaken === "rename") {
      target = yield* writeFree(library.root, target.relativePath, bytes, { keepSame: true });
    } else if (input.whenTaken === "replace") {
      yield* paths
        .replace(target.absolutePath, bytes)
        .pipe(Effect.mapError(fileFailure(operation)));
    } else yield* write(target, bytes);
    yield* library.wrote(target.relativePath);
    return { asset: yield* assetAt(library, target.relativePath) };
  }, Effect.scoped);

  const deleteAsset = Effect.fn("GameAssetsService.deleteAsset")(function* (
    input: GameStudioAssetDeleteInput,
  ) {
    const library = yield* open(input.cwd);
    const target = yield* paths.resolve(library.root, input.relativePath);
    if (!mediaTypeOf(target.relativePath)) {
      return yield* new GameStudioError({
        operation: "deleteAsset",
        code: "unsupported_format",
        detail: "Only recognized game asset files can be deleted from Assets.",
      });
    }
    const info = yield* fs
      .lstat(target.absolutePath)
      .pipe(Effect.mapError(fileFailure("deleteAsset")));
    if (info.type !== "File")
      return yield* new GameStudioError({ operation: "deleteAsset", code: "invalid_input" });
    yield* fs.remove(target.absolutePath).pipe(Effect.mapError(fileFailure("deleteAsset")));
    yield* library.wrote(target.relativePath);
    return { deleted: true };
  }, Effect.scoped);

  return GameAssetsService.of({
    list,
    listReviewed,
    resolve,
    details,
    subscribe: (input) => Stream.unwrap(subscribe(input)),
    updateReview,
    saveConfig,
    cropImage,
    splitSpritesheet,
    writeAsset,
    deleteAsset,
  });
});

export const layer = Layer.effect(GameAssetsService, make);
