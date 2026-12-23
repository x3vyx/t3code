// oxlint-disable-next-line effecttsgo/node-builtin-import -- FileSystem.symlink cannot request a Windows junction without symlink privileges.
import * as NodeFSP from "node:fs/promises";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { StudioFolder } from "@t3tools/contracts/gameStudio";
import type { GameStudioCleanUpInput, GameStudioStorage } from "@t3tools/contracts/studioPieces";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";
import * as KnownWorkspaces from "../../workspace/KnownWorkspaces.ts";
import * as MediaLibrary from "../MediaLibrary.ts";
import * as StudioStorage from "./StudioStorage.ts";

const layer = StudioStorage.layer.pipe(
  Layer.provide(MediaLibrary.layer),
  Layer.provideMerge(ProcessRunner.layer),
  Layer.provide(
    Layer.succeed(KnownWorkspaces.KnownWorkspaces)({
      contains: () => Effect.succeed(true),
      assertContains: () => Effect.void,
    }),
  ),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-studio-storage-" })),
  Layer.provideMerge(NodeServices.layer),
);

const NOW = 1_800_000_000;
const HOUR = 3_600;

/** A project with these files, each with its own path as its text and written an hour ago. */
const project = Effect.fn("test.project")(function* (
  files: ReadonlyArray<string>,
  folders: ReadonlyArray<StudioFolder> = [],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const storage = yield* StudioStorage.StudioStorage;
  const cwd = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const write = Effect.fn("test.write")(function* (file: string, seconds = NOW - HOUR) {
    const target = path.join(cwd, file);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, file);
    yield* fs.utimes(target, seconds, seconds);
  });
  yield* write(".t3/game-studio.json");
  yield* fs.writeFileString(
    path.join(cwd, ".t3/game-studio.json"),
    JSON.stringify({ assets: { folders } }),
  );
  for (const file of files) yield* write(file);
  yield* TestClock.setTime(NOW * 1_000);
  return {
    cwd,
    fs,
    path,
    write,
    has: (file: string) => fs.exists(path.join(cwd, file)),
    cleanUp: (change: GameStudioCleanUpInput["change"]) => storage.cleanUp({ cwd, change }),
    stateWhen: (isReady: (state: GameStudioStorage) => boolean) =>
      storage
        .subscribe({ cwd })
        .pipe(Stream.filter(isReady), Stream.runHead, Effect.map(Option.getOrThrow)),
  };
});

it.layer(layer)("StudioStorage", (it) => {
  it.effect("puts drafts back as they were, and deletes for good only what was set aside", () =>
    Effect.gen(function* () {
      const files = ["work/clip/a.png", "work/clip/deep/b.txt", "work/loose.txt"];
      const kept = ["out/Clip/clip.mp4", "work/other/c.png", "notes.txt"];
      const { cleanUp, cwd, fs, has, path, stateWhen } = yield* project([...files, ...kept]);
      const outside = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(path.join(outside, "keep.txt"), "keep");
      yield* Effect.promise(() =>
        NodeFSP.symlink(outside, path.join(cwd, "work/clip/link"), "junction"),
      );
      const before = yield* stateWhen(({ measuring }) => !measuring);
      expect(before.drafts.map(({ path: at, loose, files: count }) => [at, loose, count])).toEqual(
        expect.arrayContaining([
          ["work/clip", undefined, 2],
          ["work/other", undefined, 1],
          ["work", true, 1],
        ]),
      );
      const drafts = [{ path: "work/clip" }, { path: "work", loose: true as const }];

      expect(yield* cleanUp({ op: "setAside", drafts })).toEqual({ stayed: [] });
      for (const file of files) expect(yield* has(file)).toBe(false);
      const [first] = (yield* stateWhen(({ setAside }) => setAside.length > 0)).setAside;
      expect(yield* cleanUp({ op: "putBack", id: first!.id })).toEqual({ stayed: [] });
      expect((yield* stateWhen(({ setAside }) => setAside.length === 0)).drafts).toEqual(
        before.drafts,
      );
      for (const file of [...files, ...kept]) {
        expect(yield* fs.readFileString(path.join(cwd, file))).toBe(file);
      }

      yield* TestClock.adjust("1 second");
      yield* cleanUp({ op: "setAside", drafts });
      const [second] = (yield* stateWhen(({ setAside }) => setAside.length > 0)).setAside;
      yield* cleanUp({ op: "delete", id: second!.id });
      const after = yield* stateWhen(({ setAside }) => setAside.length === 0);
      expect(after.files).toBe(before.files - files.length);
      for (const left of [second!.id, `${second!.id}.json`]) {
        expect(yield* has(`.t3/set-aside/${left}`)).toBe(false);
      }
      for (const file of kept) expect(yield* has(file)).toBe(true);
      expect(yield* fs.exists(path.join(outside, "keep.txt"))).toBe(true);
    }),
  );

  it.effect("moves nothing that is new, in git, finished, or where something else is now", () =>
    Effect.gen(function* () {
      const { cleanUp, cwd, has, stateWhen, write } = yield* project(
        ["work/old/a.txt", "work/tracked/b.txt", "work/cuts/final/c.mp4", "out/Clip/clip.mp4"],
        [{ path: "work/cuts/final", holds: "pieces" }],
      );
      const git = yield* ProcessRunner.ProcessRunner;
      yield* git.run({ command: "git", args: ["init", "-q"], cwd });
      yield* git.run({ command: "git", args: ["add", "-f", "work/tracked"], cwd });
      yield* write("work/new/d.txt", NOW - 60);

      const places = ["work/new", "work/tracked", "work/none", "work/old"];
      const drafts = places.map((place) => ({ path: place }));
      expect((yield* cleanUp({ op: "setAside", drafts })).stayed).toEqual([
        { path: "work/new", why: "recent" },
        { path: "work/tracked", why: "tracked" },
        { path: "work/none", why: "gone" },
      ]);
      expect(yield* has("work/old")).toBe(false);
      for (const place of ["out/Clip", "work/cuts", "work/cuts/final", ".git", "work/../out"]) {
        const change = { op: "setAside" as const, drafts: [{ path: place }] };
        expect((yield* Effect.flip(cleanUp(change))).code).toMatch(/invalid_input|outside/u);
      }

      yield* write("work/old/a.txt");
      const [saved] = (yield* stateWhen(({ setAside }) => setAside.length > 0)).setAside;
      expect((yield* cleanUp({ op: "putBack", id: saved!.id })).stayed).toEqual([
        { path: "work/old", why: "taken" },
      ]);
      expect((yield* stateWhen(() => true)).setAside).toEqual([saved]);
    }),
  );

  it.effect("keeps what someone else added to drafts that were set aside", () =>
    Effect.gen(function* () {
      const { cleanUp, has, stateWhen, write } = yield* project(["work/a.txt"]);
      const drafts = [{ path: "work", loose: true as const }];
      yield* cleanUp({ op: "setAside", drafts });
      const [saved] = (yield* stateWhen(({ setAside }) => setAside.length > 0)).setAside;
      const added = `.t3/set-aside/${saved!.id}/0/added/b.txt`;
      yield* write(added);
      const { stayed } = yield* cleanUp({ op: "putBack", id: saved!.id });
      expect(stayed).toEqual([{ path: "work", why: "inUse" }]);
      expect([yield* has("work/a.txt"), yield* has(added)]).toEqual([true, true]);
    }),
  );

  it.effect("deletes nothing outside of a project that came with a link in place of drafts", () =>
    Effect.gen(function* () {
      const { cwd, fs, path, stateWhen } = yield* project([".t3/set-aside/x.json"]);
      const outside = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(path.join(outside, "0"), "keep");
      yield* Effect.promise(() =>
        NodeFSP.symlink(outside, path.join(cwd, ".t3/set-aside/x"), "junction"),
      );
      const item = { path: "work", place: "0", sizeBytes: 4, files: 1, modifiedMs: 0 };
      yield* fs.writeFileString(
        path.join(cwd, ".t3/set-aside/x.json"),
        JSON.stringify({ at: "2026-12-01T00:00:00.000Z", deleting: true, items: [item] }),
      );
      yield* stateWhen(({ setAside }) => setAside.length === 0 || setAside[0]!.stuck === true);
      expect(yield* fs.exists(path.join(outside, "0"))).toBe(true);
    }),
  );
});
