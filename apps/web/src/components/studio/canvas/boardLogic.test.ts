import type { GameCanvasBoard } from "@t3tools/contracts/gameStudio";
import { describe, expect, it } from "vite-plus/test";

import { anchorAt, applyOps, freeSpot, invertOps, placeNodes } from "./boardLogic";

const board: GameCanvasBoard = {
  id: "main",
  revision: 3,
  title: "Board",
  updatedAt: "2026-01-01T00:00:00.000Z",
  nodes: [
    { kind: "note", id: "a", x: -100, y: 100, width: 100, height: 100, title: "A", body: "Text" },
    { kind: "frame", id: "b", x: 200, y: 100, width: 100, height: 100, title: "B" },
  ],
  edges: [{ id: "ab", fromNodeId: "a", toNodeId: "b" }],
};

describe("board history", () => {
  it("restores both endpoints before their shared edge and only restores it once", () => {
    expect(
      invertOps(board, [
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
    const edits = [
      { op: "update-node", nodeId: "a", patch: { x: 0, color: "red" } },
      { op: "update-node", nodeId: "a", patch: { x: 99, anchorId: "step" } },
    ] as const;
    const inverse = invertOps(board, edits);
    expect(inverse).toEqual([
      { op: "update-node", nodeId: "a", patch: { x: 0, anchorId: null } },
      { op: "update-node", nodeId: "a", patch: { x: -100, color: null } },
    ]);
    expect(applyOps(applyOps(board, edits), inverse)).toEqual(board);
  });
});

describe("places on the canvas", () => {
  it("keeps a note beside its request when that moves, and shows none of another chat", () => {
    const at = (x: number) => new Map([["step", { x, y: 40, width: 340, height: 200, lane: 0 }]]);
    const origin = { x: 5000, y: 0 };
    const [note] = board.nodes;
    const kept = { ...note!, ...anchorAt({ ...note!, x: 400, y: 60 }, at(0), origin) } as const;
    expect(placeNodes([{ ...kept, anchorId: "step" }], at(900), origin)).toMatchObject([
      { x: 1300, y: 60 },
    ]);
    expect(placeNodes([{ ...kept, anchorId: "other chat" }], at(900), origin)).toEqual([]);
  });
  it("puts a new node beside the one that is in its way", () => {
    const size = { width: 100, height: 100 };
    expect(freeSpot(board.nodes, size, { x: -40, y: 150 })).toEqual({ x: 32, y: 100 });
  });
});
