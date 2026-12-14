// oxlint-disable-next-line effecttsgo/node-builtin-import -- FileSystem.symlink cannot request a Windows junction without symlink privileges.
import * as NodeFSP from "node:fs/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as Assets from "./GameAssetsService.ts";
import { encodePng } from "./pngTools.ts";

const layer = Assets.layer.pipe(
  Layer.provide(
    Layer.succeed(KnownWorkspaces.KnownWorkspaces)({
      contains: (cwd) => Effect.succeed(!cwd.includes("unregistered-studio-")),
      assertContains: (cwd) =>
        cwd.includes("unregistered-studio-")
          ? Effect.fail(new KnownWorkspaces.UnknownWorkspaceError({ cwd }))
          : Effect.void,
    }),
  ),
  Layer.provideMerge(NodeServices.layer),
);
const png = encodePng(
  5,
  3,
  Uint8Array.from({ length: 60 }, (_, i) => i),
);
const base64Data = Buffer.from(png).toString("base64");
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped();
  const path = yield* Path.Path;
  const service = yield* Assets.GameAssetsService;
  const relativePath = "images/sheet.png";
  yield* service.writeAsset({ cwd, relativePath, base64Data });
  return { cwd, fs, path, service, relativePath };
});

it.layer(layer)("GameAssetsService", (it) => {
  it.effect(
    "classifies, filters and normalizes paths while skipping generated and source files",
    () =>
      Effect.gen(function* () {
        const { service, cwd, fs, path, relativePath } = yield* fixture;
        for (const file of [
          "dist/x.png",
          ".t3/y.png",
          "images/node_modules/z.png",
          "ui.tsx",
          "a.OPUS",
          "b.glb",
          "c.woff2",
          "d.mov",
          "e.atlas",
        ]) {
          yield* fs.makeDirectory(path.dirname(path.join(cwd, file)), { recursive: true });
          yield* fs.writeFileString(path.join(cwd, file), "data");
        }
        const result = yield* service.list({ cwd });
        expect(result.truncated).toBe(false);
        expect(result.assets.map((a) => a.kind).sort()).toEqual([
          "audio",
          "data",
          "font",
          "image",
          "model3d",
          "video",
        ]);
        expect((yield* service.list({ cwd, kind: "image", query: "GES/SH" })).assets).toMatchObject(
          [
            {
              relativePath,
              name: "sheet.png",
              directory: "images",
              dimensions: { width: 5, height: 3 },
              sizeBytes: png.length,
            },
          ],
        );
        expect((yield* service.list({ cwd, kind: "audio", query: "sheet" })).assets).toEqual([]);
      }),
  );

  it.effect("paginates past 2,000 matches without repeating or dropping files", () =>
    Effect.gen(function* () {
      const { service, cwd, fs, path, relativePath } = yield* fixture;
      yield* Effect.forEach(
        Array.from({ length: 200 }, (_, i) => i),
        (i) => fs.makeDirectory(path.join(cwd, String(i))),
        { concurrency: 16, discard: true },
      );
      yield* Effect.forEach(
        Array.from({ length: 2000 }, (_, i) => i),
        (i) => fs.writeFileString(path.join(cwd, String(i % 200), `${i}.wav`), ""),
        { concurrency: 16, discard: true },
      );
      const first = yield* service.list({ cwd, limit: 200 });
      expect(first).toMatchObject({ total: 2001, truncated: true, config: {} });
      expect(first.foldersTruncated).toBe(true);
      expect(first.folders).toHaveLength(200);
      expect(first.assets).toHaveLength(200);
      const seen = new Set(first.assets.map((asset) => asset.relativePath));
      let cursor = first.nextCursor;
      for (let i = 1; i <= 10; i++) {
        expect(cursor).toBeDefined();
        const page = yield* service.list({ cwd, limit: 200, cursor: cursor! });
        expect(page.folders).toBeUndefined();
        expect(page.config).toBeUndefined();
        expect(page.truncated).toBe(i !== 10);
        expect(page.assets).toHaveLength(i === 10 ? 1 : 200);
        for (const asset of page.assets) seen.add(asset.relativePath);
        cursor = page.nextCursor;
      }
      expect(cursor).toBeUndefined();
      expect(seen.size).toBe(2001);
      expect(seen.has(relativePath)).toBe(true);
      const filtered = yield* service.list({ cwd, cursor: first.nextCursor!, kind: "image" });
      expect(filtered.assets[0]?.relativePath).toBe(relativePath);
      expect((yield* Effect.flip(service.list({ cwd, cursor: "bad" }))).code).toBe("invalid_input");
    }),
  );

  it.effect("scopes default, project and permanent exclusions independently", () =>
    Effect.gen(function* () {
      const { service, cwd, fs, path, relativePath } = yield* fixture;
      for (const dir of [
        "tools/lib",
        "builds",
        "art/target",
        "art/.cache",
        "art/hidden/sub",
        ".git",
        ".t3",
        "art/node_modules",
      ]) {
        yield* fs.makeDirectory(path.join(cwd, dir), { recursive: true });
        yield* fs.writeFileString(path.join(cwd, dir, "foo.png"), "");
      }
      const visible = Effect.fn("test.visible")(function* (showExcluded = false) {
        const { assets } = yield* service.list({ cwd, showExcluded });
        return assets.map((a) => a.relativePath).sort();
      });
      expect(yield* visible()).toEqual([
        "art/hidden/sub/foo.png",
        "art/target/foo.png",
        relativePath,
      ]);
      const saved = yield* service.saveConfig({
        cwd,
        config: {
          roots: ["tools\\lib", "art", "art/"],
          excludeDirs: ["art/hidden", "art/hidden"],
          importDir: "art\\new/",
        },
      });
      expect(saved.config).toEqual({
        roots: ["art", "tools/lib"],
        excludeDirs: ["art/hidden"],
        importDir: "art/new",
      });
      expect(yield* visible()).toEqual(["art/target/foo.png", "tools/lib/foo.png"]);
      expect((yield* service.list({ cwd, recursive: false })).folders).toEqual([
        { name: "art", relativePath: "art", count: 1 },
        { name: "lib", relativePath: "tools/lib", count: 1 },
      ]);
      const all = [
        "art/.cache/foo.png",
        "art/hidden/sub/foo.png",
        "art/target/foo.png",
        "builds/foo.png",
        relativePath,
        "tools/lib/foo.png",
      ];
      expect(yield* visible(true)).toEqual(all);
      yield* service.saveConfig({ cwd, config: { useDefaultExcludes: false } });
      expect(yield* visible()).toEqual(all);
    }),
  );

  it.effect(
    "counts matching descendants while navigating direct children and sorting by metadata",
    () =>
      Effect.gen(function* () {
        const { service, cwd, fs, path } = yield* fixture;
        const files = [
          "images/b.wav",
          "images/loops/a.wav",
          "images/loops/deep/c.wav",
          "elsewhere/d.wav",
        ];
        for (const [i, file] of files.entries()) {
          const target = path.join(cwd, file);
          yield* fs.makeDirectory(path.dirname(target), { recursive: true });
          yield* fs.writeFileString(target, "x".repeat(i + 1));
          const time = 1_600_000_000 - i;
          yield* fs.utimes(target, time, time);
        }
        const filter = { cwd, directory: "images", kind: "audio" as const };
        const direct = yield* service.list({ ...filter, recursive: false });
        expect(direct.total).toBe(1);
        expect(direct.assets[0]?.name).toBe("b.wav");
        expect(direct.folders).toEqual([{ name: "loops", relativePath: "images/loops", count: 2 }]);
        expect((yield* service.list({ ...filter, query: "DEEP" })).folders?.[0]?.count).toBe(1);
        for (const [sort, names] of [
          ["name", ["a.wav", "b.wav", "c.wav"]],
          ["newest", ["b.wav", "a.wav", "c.wav"]],
          ["size", ["c.wav", "a.wav", "b.wav"]],
        ] as const) {
          const result = yield* service.list({ ...filter, sort });
          expect(result.assets.map((asset) => asset.name)).toEqual(names);
        }
      }),
  );

  it.effect("bounds encoded pages and resumes at the first trimmed asset", () =>
    Effect.gen(function* () {
      const { service, cwd, fs, path } = yield* fixture;
      const directory = "d".repeat(180);
      yield* fs.makeDirectory(path.join(cwd, directory));
      yield* Effect.forEach(
        Array.from({ length: 200 }, (_, i) => i),
        (i) =>
          fs.writeFileString(
            path.join(cwd, directory, `${i.toString().padStart(3, "0")}-${"x".repeat(175)}.wav`),
            "",
          ),
        { concurrency: 16, discard: true },
      );
      const input = { cwd, directory, limit: 200 };
      const first = yield* service.list(input);
      expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThanOrEqual(128 * 1024);
      expect(first.assets.length).toBeGreaterThan(0);
      expect(first.assets.length).toBeLessThan(200);
      const second = yield* service.list({ ...input, cursor: first.nextCursor! });
      expect(Number(second.assets[0]?.name.slice(0, 3))).toBe(first.assets.length);
      expect(first.assets.length + second.assets.length).toBe(200);
    }),
  );

  it.effect("refreshes external changes and invalidates cached listings after mutations", () =>
    Effect.gen(function* () {
      const { service, cwd, fs, path, relativePath } = yield* fixture;
      expect((yield* service.list({ cwd })).total).toBe(1);
      yield* fs.writeFileString(path.join(cwd, "new.wav"), "abc");
      expect((yield* service.list({ cwd })).total).toBe(1);
      expect((yield* service.list({ cwd, refresh: true })).total).toBe(2);
      yield* service.writeAsset({ cwd, relativePath: "new.png", base64Data });
      expect((yield* service.list({ cwd })).total).toBe(3);
      yield* service.cropImage({ cwd, relativePath, x: 0, y: 0, width: 1, height: 1 });
      expect((yield* service.list({ cwd })).total).toBe(4);
      yield* service.splitSpritesheet({ cwd, relativePath, cols: 2, rows: 1 });
      expect((yield* service.list({ cwd })).total).toBe(6);
      yield* service.deleteAsset({ cwd, relativePath });
      expect((yield* service.list({ cwd })).total).toBe(5);
      yield* fs.remove(path.join(cwd, "new.png"));
      expect((yield* service.list({ cwd })).assets).toHaveLength(4);
    }),
  );

  it.effect("preserves sibling settings and refuses to overwrite malformed project JSON", () =>
    Effect.gen(function* () {
      const { service, cwd, fs, path } = yield* fixture;
      const file = path.join(cwd, ".t3", "game-studio.json");
      yield* fs.makeDirectory(path.dirname(file));
      const sibling = { server: { mode: "auto" }, custom: [1, 2] };
      yield* fs.writeFileString(file, JSON.stringify(sibling));
      const config = { roots: ["images"] };
      yield* service.saveConfig({ cwd, config });
      expect(JSON.parse(yield* fs.readFileString(file))).toEqual({ ...sibling, assets: config });
      yield* fs.writeFileString(file, "{broken");
      expect((yield* service.list({ cwd })).config).toEqual({});
      expect((yield* Effect.flip(service.saveConfig({ cwd, config }))).code).toBe("invalid_input");
      expect(yield* fs.readFileString(file)).toBe("{broken");
    }),
  );

  it.effect("requires valid base64 and explicit overwrite, and reports missing deletions", () =>
    Effect.gen(function* () {
      const { service, cwd, relativePath, fs, path } = yield* fixture;
      const input = { cwd, relativePath, base64Data: "YQ==" };
      expect((yield* Effect.flip(service.writeAsset(input))).code).toBe("conflict");
      for (const data of ["!bad", "A", "A".repeat(32 * 1024 * 1024 + 1)]) {
        expect(
          (yield* Effect.flip(service.writeAsset({ ...input, base64Data: data, overwrite: true })))
            .code,
        ).toBe("invalid_input");
      }
      expect(Buffer.from(yield* fs.readFile(path.join(cwd, relativePath)))).toEqual(
        Buffer.from(png),
      );
      expect((yield* service.writeAsset({ ...input, overwrite: true })).asset.sizeBytes).toBe(1);
      expect(yield* service.deleteAsset(input)).toEqual({ deleted: true });
      expect((yield* Effect.flip(service.deleteAsset(input))).code).toBe("not_found");
    }),
  );

  it.effect("disambiguates crop names and respects explicit output paths", () =>
    Effect.gen(function* () {
      const { service, cwd, relativePath } = yield* fixture;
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
      const { service, cwd, relativePath, fs, path } = yield* fixture;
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
        const { service, cwd, relativePath, fs, path } = yield* fixture;
        const outside = yield* fs.makeTempDirectoryScoped({ prefix: "unregistered-studio-" });
        yield* Effect.promise(() => NodeFSP.symlink(outside, path.join(cwd, "link"), "junction"));
        expect((yield* Effect.flip(service.list({ cwd: outside }))).code).toBe("outside_workspace");
        for (const file of [
          "../x.png",
          "..\\x.png",
          "link/sub/x.png",
          path.join(outside, "x.png"),
        ]) {
          expect(
            (yield* Effect.flip(service.writeAsset({ cwd, relativePath: file, base64Data }))).code,
          ).toBe("outside_workspace");
          expect((yield* Effect.flip(service.deleteAsset({ cwd, relativePath: file }))).code).toBe(
            "outside_workspace",
          );
        }
        for (const config of [
          { roots: ["../art"] },
          { roots: [outside] },
          { importDir: "link/new" },
          { excludeDirs: ["foo/CON"] },
          { roots: ["PROGRA~1"] },
          { roots: Array.from({ length: 65 }, (_, i) => String(i)) },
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
