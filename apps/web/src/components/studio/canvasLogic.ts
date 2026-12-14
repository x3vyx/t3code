import type {
  GameCanvasBoard,
  GameCanvasNode,
  GameCanvasNodePatch,
  GameCanvasOp,
} from "@t3tools/contracts";

export interface Point {
  x: number;
  y: number;
}
export interface Camera extends Point {
  zoom: number;
}
export const initialCamera = { x: 0, y: 0, zoom: 1 };

export function worldPoint(camera: Camera, point: Point) {
  return { x: (point.x - camera.x) / camera.zoom, y: (point.y - camera.y) / camera.zoom };
}
export function zoomAround(camera: Camera, point: Point, nextZoom: number) {
  const zoom = Math.max(0.05, Math.min(4, nextZoom));
  const world = worldPoint(camera, point);
  return { zoom, x: point.x - world.x * zoom, y: point.y - world.y * zoom };
}
export function fitBoard(
  nodes: ReadonlyArray<GameCanvasNode>,
  width: number,
  height: number,
): Camera {
  if (!nodes.length) return initialCamera;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const n of nodes) {
    left = Math.min(left, n.x);
    top = Math.min(top, n.y);
    right = Math.max(right, n.x + n.width);
    bottom = Math.max(bottom, n.y + n.height);
  }
  const zoom = Math.max(
    0.05,
    Math.min(1, (width - 64) / (right - left), (height - 64) / (bottom - top)),
  );
  return { zoom, x: (width - (left + right) * zoom) / 2, y: (height - (top + bottom) * zoom) / 2 };
}
export function edgePath(a: Point, b: Point) {
  const dx = Math.max(48, Math.abs(b.x - a.x) * 0.45);
  return (
    "M" +
    a.x +
    " " +
    a.y +
    " C" +
    (a.x + dx) +
    " " +
    a.y +
    " " +
    (b.x - dx) +
    " " +
    b.y +
    " " +
    b.x +
    " " +
    b.y
  );
}
export function snapCoordinate(n: number, snap: boolean) {
  return snap ? Math.round(n / 16) * 16 : Math.round(n);
}

function previousPatch(node: GameCanvasNode, patch: GameCanvasNodePatch): GameCanvasNodePatch {
  const entries = Object.keys(patch).map((key) => {
    const current = Object.getOwnPropertyDescriptor(node, key)?.value;
    const fallback =
      key === "pixelated" || key === "loop" || key === "muted"
        ? false
        : key === "zIndex"
          ? 0
          : key === "preset"
            ? "free"
            : null;
    return [key, current ?? fallback];
  });
  return Object.fromEntries(entries);
}

// Simulate the batch in order so each inverse sees earlier edits and cascading removals.
export function invertCanvasOps(
  board: GameCanvasBoard,
  ops: readonly GameCanvasOp[],
): GameCanvasOp[] {
  const nodes = new Map(board.nodes.map((n) => [n.id, n]));
  const edges = new Map(board.edges.map((e) => [e.id, e]));
  const inverse: GameCanvasOp[] = [];
  let title = board.title;
  for (const op of ops) {
    switch (op.op) {
      case "add-node":
        nodes.set(op.node.id, op.node);
        inverse.unshift({ op: "remove-node", nodeId: op.node.id });
        break;
      case "remove-node": {
        const node = nodes.get(op.nodeId);
        if (!node) break;
        for (const edge of edges.values())
          if (edge.fromNodeId === node.id || edge.toNodeId === node.id) {
            inverse.unshift({ op: "add-edge", edge });
            edges.delete(edge.id);
          }
        inverse.unshift({ op: "add-node", node });
        nodes.delete(node.id);
        break;
      }
      case "update-node": {
        const node = nodes.get(op.nodeId);
        if (!node) break;
        inverse.unshift({
          op: "update-node",
          nodeId: node.id,
          patch: previousPatch(node, op.patch),
        });
        const updated = { ...node, ...op.patch };
        nodes.set(
          node.id,
          Object.fromEntries(
            Object.entries(updated).filter(([, value]) => value !== null),
          ) as GameCanvasNode,
        );
        break;
      }
      case "add-edge":
        edges.set(op.edge.id, op.edge);
        inverse.unshift({ op: "remove-edge", edgeId: op.edge.id });
        break;
      case "remove-edge": {
        const edge = edges.get(op.edgeId);
        if (edge) inverse.unshift({ op: "add-edge", edge });
        edges.delete(op.edgeId);
        break;
      }
      case "rename-board":
        inverse.unshift({ op: "rename-board", title });
        title = op.title;
        break;
    }
  }
  return inverse;
}
