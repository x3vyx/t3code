// oxlint-disable-next-line effecttsgo/node-builtin-import -- FileSystem.symlink cannot request a Windows junction without symlink privileges.
import * as NodeFSP from "node:fs/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { GameCanvasOp } from "@t3tools/contracts/gameStudio";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as Canvas from "./GameCanvasService.ts";

const layer = Canvas.layer.pipe(
  Layer.provide(
    Layer.succeed(KnownWorkspaces.KnownWorkspaces)({
      contains: () => Effect.succeed(true),
      assertContains: () => Effect.void,
    }),
  ),
  Layer.provideMerge(NodeServices.layer),
);

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped();
  return { fs, cwd, canvas: yield* Canvas.GameCanvasService, path: yield* Path.Path };
});

const note = (id: string): GameCanvasOp => ({
  op: "add-node",
  node: {
    kind: "note",
    id,
    title: id,
    x: 0,
    y: 10,
    width: 100,
    height: 80,
    body: "hello",
    color: "red",
  },
});
const edge: GameCanvasOp = { op: "add-edge", edge: { id: "ab", fromNodeId: "a", toNodeId: "b" } };

it.layer(layer)("GameCanvasService", (it) => {
  it.effect("persists default and named boards, summarizes them and protects existing IDs", () =>
    Effect.gen(function* () {
      const { fs, cwd, canvas, path } = yield* fixture;
      const { board } = yield* canvas.readBoard({ cwd });
      expect(board).toMatchObject({ id: "main", revision: 0, nodes: [], edges: [] });
      expect(yield* fs.exists(path.join(cwd, ".t3/canvas/main.json"))).toBe(false);
      const { board: named } = yield* canvas.createBoard({ cwd, title: "Boss Room!" });
      expect(named.id).toBe("boss-room");
      const input = { cwd, boardId: named.id };
      expect((yield* Effect.flip(canvas.createBoard({ ...input, title: "New" }))).code).toBe(
        "conflict",
      );
      yield* canvas.applyOps({ ...input, ops: [note("a"), note("b"), edge] });
      expect((yield* canvas.listBoards({ cwd })).boards).toMatchObject([
        { id: named.id, nodeCount: 2, edgeCount: 1, revision: 1 },
      ]);
      expect(yield* canvas.deleteBoard(input)).toEqual({ deleted: true });
      expect((yield* Effect.flip(canvas.readBoard(input))).code).toBe("not_found");
      expect((yield* Effect.flip(canvas.applyOps({ ...input, ops: [note("a")] }))).code).toBe(
        "not_found",
      );
    }),
  );

  it.effect("validates batches atomically and clears nullable fields and incident edges", () =>
    Effect.gen(function* () {
      const { cwd, canvas } = yield* fixture;
      const first = yield* canvas.applyOps({
        cwd,
        expectedRevision: 0,
        ops: [note("a"), note("b"), edge],
      });
      const invalid: Array<[GameCanvasOp, string]> = [
        [note("a"), "conflict"],
        [edge, "conflict"],
        [{ op: "remove-edge", edgeId: "x" }, "not_found"],
        [{ op: "remove-node", nodeId: "x" }, "not_found"],
        [{ op: "update-node", nodeId: "x", patch: { x: 2 } }, "not_found"],
        [{ op: "update-node", nodeId: "a", patch: { width: 5 } }, "invalid_input"],
        [{ op: "add-edge", edge: { id: "bad", fromNodeId: "a", toNodeId: "x" } }, "invalid_input"],
      ];
      for (const [op, code] of invalid) {
        const error = yield* Effect.flip(
          canvas.applyOps({ cwd, ops: [{ op: "rename-board", title: "Wrong" }, op] }),
        );
        expect(error.code).toBe(code);
      }
      expect((yield* canvas.readBoard({ cwd })).board).toEqual(first.board);
      const result = yield* canvas.applyOps({
        cwd,
        expectedRevision: 1,
        ops: [
          { op: "update-node", nodeId: "a", patch: { body: "changed", color: null } },
          { op: "remove-node", nodeId: "b" },
          { op: "rename-board", title: "Scene" },
        ],
      });
      expect(result.board).toMatchObject({
        revision: 2,
        title: "Scene",
        nodes: [{ id: "a", body: "changed" }],
        edges: [],
      });
      expect(result.board.nodes[0]).not.toHaveProperty("color");
      expect((yield* canvas.readBoard({ cwd })).board).toEqual(result.board);
    }),
  );

  it.effect("serializes concurrent edits to the same board across normalized paths", () =>
    Effect.gen(function* () {
      const { cwd, canvas, path } = yield* fixture;
      const alias = cwd + path.sep + ".";
      const results = yield* Effect.forEach(
        [cwd, alias],
        (root, index) =>
          Effect.result(
            canvas.applyOps({ cwd: root, expectedRevision: 0, ops: [note(String(index))] }),
          ),
        { concurrency: "unbounded" },
      );
      expect(results.map((r) => (r._tag === "Failure" ? r.failure.code : "ok")).sort()).toEqual([
        "conflict",
        "ok",
      ]);
      const edits = yield* Effect.forEach(
        Array.from({ length: 10 }, (_, i) => i),
        (i) =>
          canvas.applyOps({ cwd: i % 2 ? cwd : alias, boardId: "main", ops: [note("edit-" + i)] }),
        { concurrency: "unbounded" },
      );
      expect(new Set(edits.map((edited) => edited.board.revision)).size).toBe(10);
      const { board } = yield* canvas.readBoard({ cwd });
      expect(board.revision).toBe(11);
      expect(board.nodes).toHaveLength(11);
    }),
  );

  it.effect("streams the board, then each edit of it and of no other board", () =>
    Effect.gen(function* () {
      const { cwd, canvas, path, fs } = yield* fixture;
      const other = yield* fs.makeTempDirectoryScoped();
      yield* canvas.createBoard({ cwd, title: "Map" });
      const started = yield* Deferred.make<void>();
      const seen = yield* canvas.subscribe({ cwd: cwd + path.sep, boardId: "main" }).pipe(
        Stream.tap(() => Deferred.succeed(started, undefined)),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild({ startImmediately: true }),
      );
      yield* Deferred.await(started);
      yield* canvas.applyOps({ cwd: other, ops: [note("a")] });
      yield* canvas.applyOps({ cwd, boardId: "map", ops: [note("b")] });
      yield* Effect.flip(canvas.applyOps({ cwd, ops: [edge] }));
      const { board } = yield* canvas.applyOps({ cwd, ops: [note("c")] });
      const [before, after] = yield* Fiber.join(seen);
      expect(before).toMatchObject({ id: "main", revision: 0, nodes: [] });
      expect(after).toEqual(board);
    }),
  );

  it.effect("rejects board traversal and linked canvas directories before creating files", () =>
    Effect.gen(function* () {
      const { cwd, canvas, path, fs } = yield* fixture;
      const other = yield* fs.makeTempDirectoryScoped();
      yield* Effect.flip(canvas.readBoard({ cwd, boardId: "../escape" }));
      yield* Effect.promise(() => NodeFSP.symlink(other, path.join(cwd, ".t3"), "junction"));
      expect((yield* Effect.flip(canvas.readBoard({ cwd }))).code).toBe("outside_workspace");
      expect(yield* fs.readDirectory(other)).toEqual([]);
    }),
  );
});
