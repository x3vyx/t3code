import {
  GameStudioAssetSplitSpritesheetInput,
  GameStudioError,
  type GameAssetEntry,
  type GameStudioAssetsSaveConfigInput,
  type GameStudioAssetsSaveConfigResult,
  type GameStudioAssetCropInput,
  type GameStudioAssetCropResult,
  type GameStudioAssetDeleteInput,
  type GameStudioAssetDeleteResult,
  type GameStudioAssetsListInput,
  type GameStudioAssetsListResult,
  type GameStudioAssetSplitSpritesheetResult,
  type GameStudioAssetWriteInput,
  type GameStudioAssetWriteResult,
} from "@t3tools/contracts";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
} from "@t3tools/shared/imageDimensions";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { assetInventory, kinds } from "./assetInventory.ts";
import { projectConfig } from "./GameStudioProjectConfig.ts";
import { cropPngAsync, splitPngGridAsync } from "./pngTools.ts";
import { fileFailure, studioFailure, studioPaths } from "./studioPaths.ts";

const encodeAtlas = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeSplit = Schema.decodeEffect(GameStudioAssetSplitSpritesheetInput);
const maxBytes = 24 * 1024 * 1024;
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
  const project = yield* projectConfig;
  const inventory = yield* assetInventory;

  // Reading metadata runs once for each result in the enclosing list or write span.
  const entry = Effect.fnUntraced(
    function* ({ absolutePath, relativePath }: Target, metadata?: FileSystem.File.Info) {
      const extension = path.extname(relativePath).toLowerCase();
      const kind = kinds.get(extension);
      if (!kind)
        return yield* new GameStudioError({ operation: "assetEntry", code: "unsupported_format" });
      const info = metadata ?? (yield* fs.lstat(absolutePath));
      if (info.type !== "File")
        return yield* new GameStudioError({ operation: "assetEntry", code: "invalid_input" });
      let dimensions;
      if (kind === "image" && info.size > 0) {
        const file = yield* fs.open(absolutePath);
        const bytes = yield* file.readAlloc(
          Math.min(Number(info.size), IMAGE_DIMENSIONS_HEADER_BYTES),
        );
        if (Option.isSome(bytes)) dimensions = readImageDimensions(bytes.value);
      }
      return {
        relativePath,
        name: path.basename(relativePath),
        directory: relativePath.slice(0, Math.max(0, relativePath.lastIndexOf("/"))),
        kind,
        extension,
        sizeBytes: Number(info.size),
        modifiedAt: Option.isSome(info.mtime)
          ? info.mtime.value.toISOString()
          : "1970-01-01T00:00:00.000Z",
        ...(dimensions ? { dimensions } : {}),
      };
    },
    Effect.scoped,
    Effect.catchTags({ PlatformError: (cause) => Effect.fail(fileFailure("assetEntry")(cause)) }),
  );

  const list = Effect.fn("GameAssetsService.list")(function* (input: GameStudioAssetsListInput) {
    const cwd = yield* paths.root(input.cwd);
    const { settings } = yield* project.read(cwd);
    const config = yield* inventory
      .normalize(cwd, settings.assets ?? {})
      .pipe(Effect.orElseSucceed(() => ({})));
    return yield* inventory.list({ ...input, cwd }, config, entry);
  });

  const saveConfig = Effect.fn("GameAssetsService.saveConfig")(function* (
    input: GameStudioAssetsSaveConfigInput,
  ) {
    const cwd = yield* paths.root(input.cwd);
    const config = yield* inventory.normalize(cwd, input.config);
    yield* project.save(cwd, { assets: config });
    yield* inventory.invalidate(cwd);
    return { cwd, config };
  });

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
    function* (target: Target, bytes: Uint8Array, overwrite = false) {
      if (overwrite) return yield* paths.replace(target.absolutePath, bytes);
      yield* fs.makeDirectory(path.dirname(target.absolutePath), { recursive: true });
      yield* fs.writeFile(target.absolutePath, bytes, { flag: "wx" });
    },
    Effect.mapError(fileFailure("writeAsset")),
  );

  const cropImage = Effect.fn("GameAssetsService.cropImage")(function* (
    input: GameStudioAssetCropInput,
  ) {
    const cwd = yield* paths.root(input.cwd);
    const { bytes, name, dir } = yield* readPng(cwd, input.relativePath);
    const cropped = yield* Effect.tryPromise({
      try: () => cropPngAsync(bytes, input),
      catch: (cause) => studioFailure("cropImage", cause, "invalid_input"),
    });
    const stem = `${name}-crop-${input.x}x${input.y}`;
    for (let i = 1; ; i++) {
      const output = input.outputPath ?? path.join(dir, `${stem}${i === 1 ? "" : `-${i}`}.png`);
      const target = yield* paths.resolve(cwd, output);
      if (path.extname(output).toLowerCase() !== ".png") {
        return yield* new GameStudioError({ operation: "cropImage", code: "unsupported_format" });
      }
      const written = yield* write(target, cropped).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => !input.outputPath && error.code === "conflict",
          () => Effect.succeed(false),
        ),
      );
      if (written) {
        yield* inventory.invalidate(cwd);
        return { asset: yield* entry(target) };
      }
    }
  });

  const splitSpritesheet = Effect.fn("GameAssetsService.splitSpritesheet")(function* (
    input: GameStudioAssetSplitSpritesheetInput,
  ) {
    const operation = "splitSpritesheet";
    const request = yield* decodeSplit(input).pipe(
      Effect.mapError((cause) => studioFailure(operation, cause, "invalid_input")),
    );
    const { cols, rows } = request;
    const cwd = yield* paths.root(request.cwd);
    const { bytes, name, dir } = yield* readPng(cwd, request.relativePath);
    const prefix = request.prefix ?? name;
    if (/[\\/:\0]/u.test(prefix) || prefix === "." || prefix === "..") {
      return yield* new GameStudioError({ operation, code: "invalid_input" });
    }
    const outputDir = request.outputDir ?? path.join(dir, `${name}-frames`);
    const resolveOutput = (suffix: string) => paths.resolve(cwd, `${outputDir}/${prefix}${suffix}`);
    const cells = yield* Effect.tryPromise({
      try: () => splitPngGridAsync(bytes, cols, rows),
      catch: (cause) => studioFailure(operation, cause, "invalid_input"),
    });
    const digits = Math.max(2, String(cells.length).length);
    const assets: GameAssetEntry[] = [];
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
      Effect.gen(function* () {
        if (exit._tag !== "Success") {
          yield* Effect.forEach(created, (file) => fs.remove(file).pipe(Effect.ignore), {
            discard: true,
          });
        }
        yield* inventory.invalidate(cwd);
      }),
    );
    for (const { bytes: frameBytes, ...frame } of cells) {
      const fileName = `${prefix}-${String(frame.index + 1).padStart(digits, "0")}.png`;
      const target = yield* resolveOutput(`-${String(frame.index + 1).padStart(digits, "0")}.png`);
      yield* write(target, frameBytes);
      created.push(target.absolutePath);
      assets.push(yield* entry(target));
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
    if (request.writeAtlasJson === false) return { assets };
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
    return { assets, atlasRelativePath: atlas.relativePath };
  }, Effect.scoped);

  const writeAsset = Effect.fn("GameAssetsService.writeAsset")(function* (
    input: GameStudioAssetWriteInput,
  ) {
    const cwd = yield* paths.root(input.cwd);
    const target = yield* paths.resolve(cwd, input.relativePath);
    const operation = "writeAsset";
    if (!kinds.has(path.extname(target.relativePath).toLowerCase())) {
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
    yield* write(target, bytes, input.overwrite);
    yield* inventory.invalidate(cwd);
    return { asset: yield* entry(target) };
  });

  const deleteAsset = Effect.fn("GameAssetsService.deleteAsset")(function* (
    input: GameStudioAssetDeleteInput,
  ) {
    const cwd = yield* paths.root(input.cwd);
    const target = yield* paths.resolve(cwd, input.relativePath);
    if (!kinds.has(path.extname(target.relativePath).toLowerCase())) {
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
    yield* inventory.invalidate(cwd);
    return { deleted: true };
  });

  return GameAssetsService.of({
    list,
    saveConfig,
    cropImage,
    splitSpritesheet,
    writeAsset,
    deleteAsset,
  });
});

export const layer = Layer.effect(GameAssetsService, make);
