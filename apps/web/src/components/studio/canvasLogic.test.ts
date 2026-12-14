import type { GameCanvasBoard } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { fitBoard, invertCanvasOps, worldPoint, zoomAround } from "./canvasLogic";

const board: GameCanvasBoard = {
  id: "main",
  revision: 3,
  title: "Board",
  updatedAt: "2026-01-01T00:00:00.000Z",
  nodes: [
    { kind: "note", id: "a", x: -100, y: 100, width: 100, height: 100, title: "A", body: "Text" },
    { kind: "frame", id: "b", x: 200, y: 100, width: 100, height: 100, title: "B" },
  ],
  edges: [{ id: "ab", fromNodeId: "a", toNodeId: "b", kind: "flow" }],
};

describe("board history", () => {
  it("restores both endpoints before their shared edge and only restores it once", () => {
    expect(
      invertCanvasOps(board, [
        { op: "remove-node", nodeId: "a" },
        { op: "remove-node", nodeId: "b" },
      ]),
    ).toEqual([
      { op: "add-node", node: board.nodes[1] },
      { op: "add-node", node: board.nodes[0] },
      { op: "add-edge", edge: board.edges[0] },
    ]);
  });
  it("reverses overlapping edits without overwriting unrelated fields", () => {
    expect(
      invertCanvasOps(board, [
        { op: "update-node", nodeId: "a", patch: { x: 0, color: "red" } },
        { op: "update-node", nodeId: "a", patch: { x: 99 } },
      ]),
    ).toEqual([
      { op: "update-node", nodeId: "a", patch: { x: 0 } },
      { op: "update-node", nodeId: "a", patch: { x: -100, color: null } },
    ]);
  });
  it("keeps the same world point under the cursor when zoom is clamped", () => {
    const camera = { zoom: 0.5, x: -10, y: 150 },
      cursor = { x: 200, y: 40 };
    const next = zoomAround(camera, cursor, 50);
    expect(next.zoom).toBe(4);
    expect(worldPoint(next, cursor)).toEqual(worldPoint(camera, cursor));
  });
  it("fits and centers a board spanning negative coordinates", () => {
    expect(fitBoard(board.nodes, 264, 300)).toEqual({ zoom: 0.5, x: 82, y: 75 });
  });
});
