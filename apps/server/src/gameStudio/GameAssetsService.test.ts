// oxlint-disable-next-line effecttsgo/node-builtin-import -- FileSystem.symlink cannot request a Windows junction without symlink privileges.
import * as NodeFSP from "node:fs/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { GameStudioEntityId, type GameStudioError } from "@t3tools/contracts/gameStudio";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as Assets from "./GameAssetsService.ts";
import * as MediaLibrary from "./MediaLibrary.ts";
import * as MediaPreviews from "./MediaPreviews.ts";
import { encodePng } from "./pngTools.ts";
import { StudioMediaUrls } from "./studioMedia.ts";

const layer = Assets.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      MediaLibrary.layer,
      Layer.succeed(MediaPreviews.MediaPreviews)({
        available: Effect.succeed(false),
        picture: () => Effect.succeed(null),
        peaks: () => Effect.succeed(null),
        made: () => Effect.succeed(null),
      }),
      Layer.succeed(StudioMediaUrls)({
        issue: (root) => Effect.succeed({ relativeUrl: root, expiresAt: 2, renewAt: 1 }),
        claimsOf: () => Effect.succeed(null),
      }),
    ),
  ),
  Layer.provide(
    Layer.succeed(KnownWorkspaces.KnownWorkspaces)({
      contains: (cwd) => Effect.succeed(!cwd.includes("unregistered-studio-")),
      assertContains: (cwd) =>
        cwd.includes("unregistered-studio-")
          ? Effect.fail(new KnownWorkspaces.UnknownWorkspaceError({ cwd }))
          : Effect.void,
    }),
  ),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-studio-assets-" })),
  Layer.provideMerge(NodeServices.layer),
);

const png = await encodePng({
  width: 5,
  height: 3,
  rgba: Uint8Array.from({ length: 60 }, (_, i) => i),
});
const base64Data = Buffer.from(png).toString("base64");
const relativePath = "images/sheet.png";

/** A project with these files, each a minute newer than the one before it. */
const project = Effect.fn("test.project")(function* (files: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fs.makeTempDirectoryScoped();
  for (const [index, file] of files.entries()) {
    const target = path.join(cwd, file);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* file.endsWith(".png") ? fs.writeFile(target, png) : fs.writeFileString(target, file);
    const time = 1_600_000_000 + index * 60;
    yield* fs.utimes(target, time, time);
  }
  return { cwd, fs, path, service: yield* Assets.GameAssetsService };
});

const names = (assets: ReadonlyArray<{ readonly relativePath: string }>) =>
  assets.map((asset) => asset.relativePath);

it.layer(layer)("GameAssetsService", (it) => {
  it.effect("lists media by folder, search and page, and hides build folders until asked", () =>
    Effect.gen(function* () {
      const { service, cwd } = yield* project([
        relativePath,
        "images/loops/deep/coração.wav",
        "a.OPUS",
        "b.glb",
        "c.woff2",
        "d.mov",
        "e.atlas",
        "source.tsx",
        "tools/package.json",
        "tools/dist/built.png",
        "images/node_modules/z.png",
        ".t3/y.png",
      ]);
      const all = yield* service.list({ cwd, folderAssets: 1 });
      expect(names(all.assets)).toEqual([
        "e.atlas",
        "d.mov",
        "c.woff2",
        "b.glb",
        "a.OPUS",
        "images/loops/deep/coração.wav",
        relativePath,
      ]);
      expect(all.counts).toEqual({ image: 1, audio: 2, video: 1, model3d: 1, font: 1, data: 1 });
      expect(all.incomplete).toBeUndefined();
      expect(all.assets.at(-1)).toMatchObject({
        dimensions: { width: 5, height: 3 },
        sizeBytes: png.length,
      });
      expect(all.folders).toMatchObject([
        { relativePath: "images", count: 2, assets: [{ kind: "audio" }] },
      ]);
      const page = yield* service.list({ cwd, offset: 5, limit: 1 });
      expect(page.total).toBe(7);
      expect(names(page.assets)).toEqual(["images/loops/deep/coração.wav"]);
      expect(names((yield* service.list({ cwd, query: "LOOPS/ CORACAO" })).assets)).toEqual([
        "images/loops/deep/coração.wav",
      ]);
      const direct = yield* service.list({ cwd, directory: "images", recursive: false });
      expect(names(direct.assets)).toEqual([relativePath]);
      expect(names((yield* service.list({ cwd, showHidden: true, kind: "image" })).assets)).toEqual(
        ["tools/dist/built.png", relativePath],
      );
    }),
  );

  it.effect("takes a WebM without a picture for the sound it is", () =>
    Effect.gen(function* () {
      const { service, cwd, fs, path } = yield* project(["clip.webm"]);
      // A segment with one track, of the type for sound, as music downloads are.
      const music = "1a45dfa380185380678a1654ae6b85ae83838102";
      yield* fs.writeFile(path.join(cwd, "music.webm"), Buffer.from(music, "hex"));
      yield* fs.utimes(path.join(cwd, "music.webm"), 1, 1);
      const { assets, counts } = yield* service.list({ cwd });
      expect(assets.map(({ name, kind }) => [name, kind])).toEqual([
        ["clip.webm", "video"],
        ["music.webm", "audio"],
      ]);
      expect(counts).toMatchObject({ video: 1, audio: 1 });
    }),
  );

  it.effect("groups numbered frames, and finds a file's versions and the texts about it", () =>
    Effect.gen(function* () {
      const frames = Array.from(
        { length: 12 },
        (_, index) => `fx/boom_${String(index + 1).padStart(3, "0")}.png`,
      );
      const { service, cwd } = yield* project([
        ...frames,
        "out/Teaser.mp4",
        "out/Teaser_V2.mp4",
        "out/Teaser_v10.mp4",
        "out/Teaser_capa.png",
        "out/Trailer.mp4",
        "out/Legenda.txt",
        "out/Teaser_prompt.txt",
        "out/Trailer_prompt.txt",
      ]);
      const [sequence] = (yield* service.list({ cwd, directory: "fx" })).assets;
      expect(sequence).toMatchObject({ relativePath: frames[0], sequence: { count: 12 } });
      expect((yield* service.details({ cwd, relativePath: frames[0]! })).frames).toEqual(frames);
      const { versions, texts } = yield* service.details({
        cwd,
        relativePath: "out/Teaser_V2.mp4",
      });
      expect(names(versions)).toEqual([
        "out/Teaser.mp4",
        "out/Teaser_V2.mp4",
        "out/Teaser_v10.mp4",
      ]);
      expect(names(texts)).toEqual(["out/Teaser_prompt.txt", "out/Legenda.txt"]);
    }),
  );

  it.effect("opens names with a tilde, but not the short names Windows gives other files", () =>
    Effect.gen(function* () {
      const copies = ["IMG_20240101_123456~2.png", "foto~2.png"];
      const { service, cwd } = yield* project(copies);
      for (const file of copies) {
        expect((yield* service.details({ cwd, relativePath: file })).asset.name).toBe(file);
      }
      expect(
        (yield* Effect.flip(service.details({ cwd, relativePath: "IMG_20~1.PNG" }))).code,
      ).toMatch(/outside_workspace|not_found/u);
    }),
  );

  it.effect("finds the files a message names, and none outside the workspace", () =>
    Effect.gen(function* () {
      const { service, cwd, path } = yield* project([relativePath, "notes.txt"]);
      const outside = yield* project(["secret.png"]);
      const paths = [
        path.join(cwd, relativePath),
        "images/../images/sheet.png",
        "gone.png",
        "notes.txt",
        path.join(outside.cwd, "secret.png"),
      ];
      expect(names((yield* service.resolve({ cwd, paths })).assets)).toEqual([relativePath]);
    }),
  );

  it.effect("keeps what the user decided in the project, and lists it for an agent", () =>
    Effect.gen(function* () {
      const { service, cwd, fs, path } = yield* project([relativePath, "dist/cut.mp4", "b.png"]);
      const id = GameStudioEntityId.make("note-1");
      yield* service.updateReview({ cwd, relativePath: "b.png", verdict: "approved" });
      yield* service.updateReview({ cwd, relativePath: "dist/cut.mp4", verdict: "approved" });
      const { review } = yield* service.updateReview({
        cwd,
        relativePath: "dist/cut.mp4",
        addNote: { id, text: "Cut on the drop", atSeconds: 2.5 },
      });
      expect(review).toMatchObject({ verdict: "changes", notes: [{ id, atSeconds: 2.5 }] });
      const wanted = yield* service.listReviewed({ cwd, review: "changes" });
      expect(names(wanted.assets)).toEqual(["dist/cut.mp4"]);
      expect(wanted.reviews).toEqual([review]);
      const resolved = yield* service.updateReview({
        cwd,
        relativePath: "dist/cut.mp4",
        resolveNotes: { ids: [id], resolved: true },
      });
      expect(resolved.review?.notes[0]?.resolvedAt).toBeDefined();

      const file = path.join(cwd, ".t3/studio-reviews.json");
      expect(JSON.parse(yield* fs.readFileString(file)).reviews).toHaveLength(2);
      yield* fs.writeFileString(file, "{broken");
      const refused = yield* Effect.flip(
        service.updateReview({ cwd, relativePath, verdict: "approved" }),
      );
      expect(refused.code).toBe("invalid_input");
      expect(yield* fs.readFileString(file)).toBe("{broken");
    }),
  );

  it.effect("preserves sibling settings and refuses to overwrite malformed project JSON", () =>
    Effect.gen(function* () {
      const { service, cwd, fs, path } = yield* project(["art/a.png", "art/refs/b.png"]);
      const file = path.join(cwd, ".t3", "game-studio.json");
      yield* fs.makeDirectory(path.dirname(file));
      const sibling = { play: { commands: [] }, custom: [1, 2] };
      yield* fs.writeFileString(file, JSON.stringify(sibling));
      const config = { hiddenDirs: ["art\\refs/", "art/refs"], importDir: "art\\new/" };
      const saved = yield* service.saveConfig({ cwd, config });
      expect(saved.config).toEqual({ hiddenDirs: ["art/refs"], importDir: "art/new" });
      expect(JSON.parse(yield* fs.readFileString(file))).toEqual({
        ...sibling,
        assets: saved.config,
      });
      expect(names((yield* service.list({ cwd })).assets)).toEqual(["art/a.png"]);
      yield* fs.writeFileString(file, "{broken");
      expect((yield* Effect.flip(service.saveConfig({ cwd, config }))).code).toBe("invalid_input");
      expect(yield* fs.readFileString(file)).toBe("{broken");
    }),
  );

  it.effect("replaces no file unasked, refuses broken data and reports missing deletions", () =>
    Effect.gen(function* () {
      const { service, cwd, fs, path } = yield* project([relativePath]);
      const input = { cwd, relativePath, base64Data: "YQ==" };
      expect((yield* Effect.flip(service.writeAsset(input))).code).toBe("conflict");
      for (const data of ["!bad", "A", "A".repeat(32 * 1024 * 1024 + 1)]) {
        expect(
          (yield* Effect.flip(
            service.writeAsset({ ...input, base64Data: data, whenTaken: "replace" }),
          )).code,
        ).toBe("invalid_input");
      }
      expect(Buffer.from(yield* fs.readFile(path.join(cwd, relativePath)))).toEqual(
        Buffer.from(png),
      );
      const beside = { ...input, whenTaken: "rename" as const };
      for (const _ of ["written", "there already"]) {
        expect((yield* service.writeAsset(beside)).asset.relativePath).toBe("images/sheet-2.png");
      }
      expect(Buffer.from(yield* fs.readFile(path.join(cwd, relativePath)))).toEqual(
        Buffer.from(png),
      );
      yield* service.deleteAsset({ cwd, relativePath: "images/sheet-2.png" });
      expect((yield* service.writeAsset({ ...input, whenTaken: "replace" })).asset.sizeBytes).toBe(
        1,
      );
      expect(yield* service.deleteAsset(input)).toEqual({ deleted: true });
      expect((yield* service.list({ cwd })).total).toBe(0);
      expect((yield* Effect.flip(service.deleteAsset(input))).code).toBe("not_found");
    }),
  );

  it.effect("disambiguates crop names and respects explicit output paths", () =>
    Effect.gen(function* () {
      const { service, cwd } = yield* project([relativePath]);
      const input = { cwd, relativePath, x: 1, y: 0, width: 2, height: 3 };
      const first = yield* service.cropImage(input);
      expect(first.asset).toMatchObject({
        relativePath: "images/sheet-crop-1x0.png",
        dimensions: { width: 2, height: 3 },
      });
      expect((yield* service.cropImage(input)).asset.relativePath).toBe(
        "images/sheet-crop-1x0-2.png",
      );
      expect(
        (yield* service.cropImage({ ...input, outputPath: "out/t.png" })).asset.relativePath,
      ).toBe("out/t.png");
      expect((yield* Effect.flip(service.cropImage({ ...input, x: 5 }))).code).toBe(
        "invalid_input",
      );
      expect(
        (yield* Effect.flip(service.cropImage({ ...input, relativePath: "file.webp" }))).code,
      ).toBe("unsupported_format");
    }),
  );

  it.effect("writes numbered frames with matching atlas bounds and rolls back on a collision", () =>
    Effect.gen(function* () {
      const { service, cwd, fs, path } = yield* project([relativePath]);
      const input = { cwd, relativePath, cols: 2, rows: 2, prefix: "walk", outputDir: "out" };
      const result = yield* service.splitSpritesheet(input);
      expect(result.assets.map((a) => a.name)).toEqual([
        "walk-01.png",
        "walk-02.png",
        "walk-03.png",
        "walk-04.png",
      ]);
      expect(result.atlasRelativePath).toBe("out/walk.atlas.json");
      const atlas = JSON.parse(yield* fs.readFileString(path.join(cwd, "out/walk.atlas.json")));
      expect(atlas).toMatchObject({
        meta: {
          app: "t3code-game-studio",
          size: { w: 5, h: 3 },
          cols: 2,
          rows: 2,
        },
        frames: {
          "walk-04.png": {
            frame: { x: 2, y: 1, w: 3, h: 2 },
            sourceSize: { w: 3, h: 2 },
            relativePath: "out/walk-04.png",
          },
        },
      });
      yield* service.deleteAsset({ cwd, relativePath: "out/walk-01.png" });
      expect((yield* Effect.flip(service.splitSpritesheet(input))).code).toBe("conflict");
      expect(yield* fs.exists(path.join(cwd, "out/walk-01.png"))).toBe(false);
      expect(yield* fs.exists(path.join(cwd, "out/walk-02.png"))).toBe(true);
      const frames = yield* service.splitSpritesheet({
        ...input,
        prefix: "run",
        writeAtlasJson: false,
      });
      expect(frames.atlasRelativePath).toBeUndefined();
      expect(yield* fs.exists(path.join(cwd, "out/run.atlas.json"))).toBe(false);
    }),
  );

  it.effect(
    "blocks unregistered roots, traversal, absolute paths and symlink escapes on reads and writes",
    () =>
      Effect.gen(function* () {
        const { service, cwd, fs, path } = yield* project([relativePath]);
        const outside = yield* fs.makeTempDirectoryScoped({ prefix: "unregistered-studio-" });
        yield* Effect.promise(() => NodeFSP.symlink(outside, path.join(cwd, "link"), "junction"));
        expect((yield* Effect.flip(service.list({ cwd: outside }))).code).toBe("outside_workspace");
        for (const file of [
          "../x.png",
          "..\\x.png",
          "link/sub/x.png",
          path.join(outside, "x.png"),
        ]) {
          const refused: ReadonlyArray<Effect.Effect<object, GameStudioError>> = [
            service.writeAsset({ cwd, relativePath: file, base64Data }),
            service.deleteAsset({ cwd, relativePath: file }),
            service.details({ cwd, relativePath: file }),
            service.updateReview({ cwd, relativePath: file, verdict: "approved" }),
          ];
          for (const request of refused) {
            expect((yield* Effect.flip(request)).code).toBe("outside_workspace");
          }
        }
        for (const config of [
          { hiddenDirs: ["../art"] },
          { hiddenDirs: [outside] },
          { importDir: "link/new" },
          { hiddenDirs: ["foo/CON"] },
          { hiddenDirs: ["PROGRA~1"] },
        ]) {
          expect((yield* Effect.flip(service.saveConfig({ cwd, config }))).code).toMatch(
            /invalid_input|outside_workspace/u,
          );
        }
        const crop = { cwd, relativePath, x: 0, y: 0, width: 2, height: 2 };
        expect(
          (yield* Effect.flip(service.cropImage({ ...crop, outputPath: "link/x.png" }))).code,
        ).toBe("outside_workspace");
        expect(
          (yield* Effect.flip(service.cropImage({ ...crop, relativePath: "link/x.png" }))).code,
        ).toBe("outside_workspace");
        const split = { cwd, relativePath, cols: 2, rows: 1 };
        expect(
          (yield* Effect.flip(service.splitSpritesheet({ ...split, outputDir: "link/out" }))).code,
        ).toBe("outside_workspace");
        expect(
          (yield* Effect.flip(service.splitSpritesheet({ ...split, prefix: "../x" }))).code,
        ).toBe("invalid_input");
        expect(yield* fs.readDirectory(outside)).toEqual([]);
      }),
  );
});

it.live("shows a file another program wrote", () =>
  Effect.gen(function* () {
    const { service, cwd, fs, path } = yield* project([relativePath]);
    const found = yield* service.subscribe({ cwd }).pipe(
      Stream.filter((event) => event._tag === "Library" && !event.scanning),
      Stream.mapEffect(() => service.list({ cwd })),
      Stream.filter(({ total }) => total === 2),
      Stream.runHead,
      Effect.forkChild({ startImmediately: true }),
    );
    expect((yield* service.list({ cwd })).total).toBe(1);
    yield* fs.makeDirectory(path.join(cwd, "render"));
    yield* fs.writeFileString(path.join(cwd, "render/new.wav"), "sound");
    expect((yield* Fiber.join(found))._tag).toBe("Some");
  }).pipe(Effect.scoped, Effect.provide(layer)),
);
