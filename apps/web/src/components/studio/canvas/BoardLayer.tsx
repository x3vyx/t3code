import type { GameCanvasEdge, GameCanvasNode } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { X } from "lucide-react";
import { useId, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { BoardNode, type NodeActions } from "./BoardNode";
import { dragged, edgeEnds, edgePath, type BoardDrag } from "./boardLogic";
import { distance, rem, type Box } from "./geometry";
import { CanvasLines, lineWidth } from "./StoryLayer";
import type { BoardFiles } from "./useBoardFiles";

/** What people and agents put on the canvas, where it shows. */
export function BoardLayer({
  nodes: settled,
  drag,
  edges,
  boxes,
  assets,
  selected,
  editing,
  actions,
  onRemoveEdge,
  game,
}: {
  nodes: ReadonlyArray<GameCanvasNode>;
  drag: BoardDrag | null;
  edges: ReadonlyArray<GameCanvasEdge>;
  /** The steps' cards, for what was put beside one. */
  boxes: ReadonlyMap<string, Box>;
  assets: BoardFiles;
  /** The id of a node or an edge. */
  selected: string | null;
  editing: string | null;
  actions: NodeActions;
  onRemoveEdge: ((id: string) => void) | undefined;
  game: ReactNode;
}) {
  const arrow = useId();
  const nodes = settled.map((node) => dragged(node, drag));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const connections = edges.flatMap((edge) => {
    const [from, to] = [byId.get(edge.fromNodeId), byId.get(edge.toNodeId)];
    return from && to ? [{ edge, from, to }] : [];
  });
  const shown = nodes.toSorted((a, b) => Number(b.kind === "frame") - Number(a.kind === "frame"));
  return (
    <>
      <CanvasLines>
        <defs>
          <marker
            id={arrow}
            viewBox="0 0 8 8"
            markerWidth="5"
            markerHeight="5"
            refX="7"
            refY="4"
            orient="auto"
          >
            <path d="M0 0L8 4L0 8Z" fill="context-stroke" />
          </marker>
        </defs>
        {nodes.map(({ anchorId, ...node }) => {
          const card = anchorId === undefined ? undefined : boxes.get(anchorId);
          return card && <Tie key={node.id} from={card} to={node} />;
        })}
        {connections.map(({ edge, from, to }) => (
          <g key={edge.id} data-edge={edge.id} fill="none">
            <path
              d={edgePath(from, to)}
              markerEnd={`url(#${arrow})`}
              className={cn(
                lineWidth,
                selected === edge.id ? "stroke-primary" : "stroke-muted-foreground",
              )}
            />
            <path
              d={edgePath(from, to)}
              pointerEvents="stroke"
              className="cursor-pointer stroke-transparent [stroke-width:max(14px,calc(10px/var(--zoom)))]"
            />
          </g>
        ))}
      </CanvasLines>
      {shown.map((node) => (
        <BoardNode
          key={node.id}
          node={node}
          asset={node.kind === "asset" ? assets.get(node.relativePath) : undefined}
          selected={node.id === selected}
          editing={node.id === editing}
          actions={actions}
          game={game}
        />
      ))}
      {connections.map(
        ({ edge, from, to }) =>
          (edge.label || edge.id === selected) && (
            <EdgeLabel
              key={edge.id}
              edge={edge}
              from={from}
              to={to}
              onRemove={
                edge.id === selected && onRemoveEdge ? () => onRemoveEdge(edge.id) : undefined
              }
            />
          ),
      )}
      {drag?.kind === "connect" && (
        <CanvasLines onTop>
          <path
            d={edgePath(drag.from, drag.to)}
            markerEnd={`url(#${arrow})`}
            strokeDasharray="6 5"
            fill="none"
            className={cn("stroke-primary", lineWidth)}
          />
        </CanvasLines>
      )}
    </>
  );
}

/** A dotted line says which step something belongs to, unless it touches it. */
function Tie({ from, to }: { from: Box; to: Box }) {
  if (distance(from, to) < 12) return null;
  const { start, end } = edgeEnds(from, to);
  return (
    <path
      d={`M${start.x} ${start.y}L${end.x} ${end.y}`}
      strokeDasharray="0 7"
      strokeLinecap="round"
      className={cn("stroke-muted-foreground/70", lineWidth)}
    />
  );
}

function EdgeLabel({
  edge: { label },
  from,
  to,
  onRemove,
}: {
  edge: GameCanvasEdge;
  from: Box;
  to: Box;
  onRemove: (() => void) | undefined;
}) {
  const gt = useGT();
  const { start, end } = edgeEnds(from, to);
  return (
    <span
      className="absolute flex -translate-1/2 items-center gap-1 rounded-md bg-background/90 px-1.5 py-0.5 text-xs whitespace-nowrap"
      style={{ left: rem((start.x + end.x) / 2), top: rem((start.y + end.y) / 2) }}
    >
      {label}
      {onRemove && (
        <Button
          size="icon-micro"
          variant="ghost"
          aria-label={gt`Remove the connection`}
          title={gt`Remove the connection`}
          onClick={onRemove}
        >
          <X />
        </Button>
      )}
    </span>
  );
}
