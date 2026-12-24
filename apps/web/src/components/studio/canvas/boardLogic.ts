import type {
  GameAssetEntry,
  GameCanvasBoard,
  GameCanvasNode,
  GameCanvasNodePatch,
  GameCanvasOp,
} from "@t3tools/contracts/gameStudio";

import { middleOf, moved, nearest, overlaps, type Box, type Point, type Size } from "./geometry";
import type { StoryLayout } from "./storyLayout";

const CARD_WIDTH = 320;
/** The name below a file's picture, with the card's borders. */
export const CAPTION = 28;
const CARD_CHROME = CAPTION + 2;

/** A card in the shape of the file's picture. */
export function assetCardSize({ kind, dimensions }: GameAssetEntry): Size {
  if (kind === "audio") return { width: CARD_WIDTH, height: 112 };
  const ratio = dimensions ? dimensions.width / dimensions.height : 4 / 3;
  const width = Math.max(192, Math.min(CARD_WIDTH, CARD_WIDTH * ratio));
  return { width, height: Math.max(96, width / ratio) + CARD_CHROME };
}

const CARD_GAP = 32;

/** Where something new covers nothing, as near as possible to being centered on a point. */
export function freeSpot(taken: ReadonlyArray<Box>, size: Size, center: Point): Point {
  const wanted = { x: center.x - size.width / 2, y: center.y - size.height / 2 };
  const isFree = (at: Point) => taken.every((box) => !overlaps({ ...at, ...size }, box, CARD_GAP));
  if (isFree(wanted)) return wanted;
  const away = ({ x, y }: Point) => Math.hypot(x - wanted.x, y - wanted.y);
  return taken
    .flatMap((box) => [
      { x: box.x + box.width + CARD_GAP, y: box.y },
      { x: box.x, y: box.y + box.height + CARD_GAP },
      { x: box.x - size.width - CARD_GAP, y: box.y },
      { x: box.x, y: box.y - size.height - CARD_GAP },
    ])
    .filter(isFree)
    .reduce((best, spot) => (away(spot) < away(best) ? spot : best), {
      x: Math.max(...taken.map((box) => box.x + box.width)) + CARD_GAP,
      y: wanted.y,
    });
}

const GRID = 8;

export const snapped = (length: number) => Math.round(length / GRID) * GRID;

/** Where a connection leaves one node and enters another: on the sides that face each other. */
export function edgeEnds(from: Box, to: Box) {
  const [a, b] = [middleOf(from), middleOf(to)];
  const across =
    Math.abs(b.x - a.x) * (from.height + to.height) >=
    Math.abs(b.y - a.y) * (from.width + to.width);
  const forward = across ? b.x >= a.x : b.y >= a.y;
  const side = (box: Box, middle: Point, far: boolean): Point =>
    across
      ? { x: far ? box.x + box.width : box.x, y: middle.y }
      : { x: middle.x, y: far ? box.y + box.height : box.y };
  return { start: side(from, a, forward), end: side(to, b, !forward), across, forward };
}

/** A curve between two nodes. Its middle is halfway between the ends. */
export function edgePath(from: Box, to: Box) {
  const { start, end, across, forward } = edgeEnds(from, to);
  const length = across ? Math.abs(end.x - start.x) : Math.abs(end.y - start.y);
  const bend = Math.max(32, length * 0.45) * (forward ? 1 : -1);
  const [x, y] = across ? [bend, 0] : [0, bend];
  return `M${start.x} ${start.y}C${start.x + x} ${start.y + y} ${end.x - x} ${end.y - y} ${end.x} ${end.y}`;
}

/** Things put closer than this to a step belong to it: it holds their place and takes them along. */
const ANCHOR_REACH = 480;

/** What was put beside each step. Lengths count from the step's corner. */
export function nodesBeside(nodes: ReadonlyArray<GameCanvasNode>): Map<string, Box[]> {
  const beside = new Map<string, Box[]>();
  for (const node of nodes) {
    if (node.anchorId === undefined) continue;
    const others = beside.get(node.anchorId);
    if (others) others.push(node);
    else beside.set(node.anchorId, [node]);
  }
  return beside;
}

/** Nodes where they show: beside their step, or from `origin` when they belong to none. */
export const placeNodes = (
  nodes: ReadonlyArray<GameCanvasNode>,
  cards: StoryLayout["cards"],
  origin: Point,
): GameCanvasNode[] =>
  nodes.flatMap((node) => {
    const from = node.anchorId === undefined ? origin : cards.get(node.anchorId);
    // The step is in another chat of the project, or before the first one shown.
    return from ? [moved(node, from)] : [];
  });

/** The opposite of `placeNodes`: how a node is kept that shows at `box`. */
export function anchorAt(
  box: Box,
  cards: StoryLayout["cards"],
  origin: Point,
): { readonly anchorId: string | null } & Point {
  const card = nearest(cards, box);
  const isNear = card !== null && card.away < ANCHOR_REACH;
  const from = isNear ? card.box : origin;
  return { anchorId: isNear ? card.id : null, x: box.x - from.x, y: box.y - from.y };
}

const NOTE_GAP = 24;

/** The nearest free place at a card's side for something that belongs to it. */
export function spotBeside(card: Box, { width, height }: Size, taken: ReadonlyArray<Box>): Point {
  const near = taken.toSorted((a, b) => a.y - b.y);
  const spotAt = (x: number) => {
    let { y } = card;
    for (const box of near) {
      if (overlaps({ x, y, width, height }, box, NOTE_GAP / 2)) {
        y = box.y + box.height + NOTE_GAP / 2;
      }
    }
    return { x, y };
  };
  const right = spotAt(card.x + card.width + NOTE_GAP);
  const left = spotAt(card.x - width - NOTE_GAP);
  return left.y < right.y ? left : right;
}

const SMALLEST: Size = { width: 96, height: 64 };

/** What the pointer moves, or where the connection it draws has got to. */
export type BoardDrag =
  | { readonly kind: "move" | "resize"; readonly ids: ReadonlySet<string>; readonly by: Point }
  | { readonly kind: "connect"; readonly from: Box; readonly to: Box };

/** A node as it is while the pointer moves it. */
export function dragged(node: GameCanvasNode, drag: BoardDrag | null): GameCanvasNode {
  if (!drag || drag.kind === "connect" || !drag.ids.has(node.id)) return node;
  if (drag.kind === "move") return moved(node, drag.by);
  return {
    ...node,
    width: Math.max(SMALLEST.width, node.width + drag.by.x),
    height: Math.max(SMALLEST.height, node.height + drag.by.y),
  };
}

const without = <T extends { readonly id: string }>(items: ReadonlyArray<T>, id: string) =>
  items.filter((item) => item.id !== id);

function applyOp(board: GameCanvasBoard, op: GameCanvasOp): GameCanvasBoard {
  const { nodes, edges } = board;
  switch (op.op) {
    case "add-node":
      return { ...board, nodes: [...without(nodes, op.node.id), op.node] };
    case "update-node":
      return {
        ...board,
        nodes: nodes.map((node) =>
          node.id === op.nodeId
            ? (Object.fromEntries(
                Object.entries({ ...node, ...op.patch }).filter(([, value]) => value !== null),
              ) as GameCanvasNode)
            : node,
        ),
      };
    case "remove-node":
      return {
        ...board,
        nodes: without(nodes, op.nodeId),
        edges: edges.filter(
          ({ fromNodeId, toNodeId }) => fromNodeId !== op.nodeId && toNodeId !== op.nodeId,
        ),
      };
    case "add-edge":
      return { ...board, edges: [...without(edges, op.edge.id), op.edge] };
    case "remove-edge":
      return { ...board, edges: without(edges, op.edgeId) };
    case "rename-board":
      return { ...board, title: op.title };
  }
}

/** The board as it will be. Edits show before the server confirms them, and again after. */
export const applyOps = (board: GameCanvasBoard, ops: ReadonlyArray<GameCanvasOp>) =>
  ops.reduce(applyOp, board);

/** What each optional part of a node is when it is missing. */
const DEFAULTS: { readonly [Key in keyof GameCanvasNodePatch]?: false | 0 } = {
  pixelated: false,
  loop: false,
  muted: false,
  zIndex: 0,
};

function invertOp({ title, nodes, edges }: GameCanvasBoard, op: GameCanvasOp): GameCanvasOp[] {
  switch (op.op) {
    case "add-node":
      return [{ op: "remove-node", nodeId: op.node.id }];
    case "update-node": {
      const node: GameCanvasNodePatch | undefined = nodes.find(({ id }) => id === op.nodeId);
      if (!node) return [];
      const keys = Object.keys(op.patch) as (keyof GameCanvasNodePatch)[];
      const patch = Object.fromEntries(
        keys.map((key) => [key, node[key] ?? DEFAULTS[key] ?? null]),
      );
      return [{ op: "update-node", nodeId: op.nodeId, patch }];
    }
    case "remove-node": {
      const node = nodes.find(({ id }) => id === op.nodeId);
      if (!node) return [];
      return [
        { op: "add-node", node },
        ...edges
          .filter(({ fromNodeId, toNodeId }) => fromNodeId === node.id || toNodeId === node.id)
          .map((edge) => ({ op: "add-edge" as const, edge })),
      ];
    }
    case "add-edge":
      return [{ op: "remove-edge", edgeId: op.edge.id }];
    case "remove-edge": {
      const edge = edges.find(({ id }) => id === op.edgeId);
      return edge ? [{ op: "add-edge", edge }] : [];
    }
    case "rename-board":
      return [{ op: "rename-board", title }];
  }
}

/** Takes a batch back. Each inverse sees the edits before it, and what they removed along. */
export function invertOps(board: GameCanvasBoard, ops: ReadonlyArray<GameCanvasOp>) {
  const inverse: GameCanvasOp[] = [];
  let before = board;
  for (const op of ops) {
    inverse.unshift(...invertOp(before, op));
    before = applyOp(before, op);
  }
  return inverse;
}
