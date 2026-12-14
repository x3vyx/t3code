import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  GameAssetEntry,
  GameCanvasBoard,
  GameCanvasNode,
  GameCanvasOp,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { Grid2x2, MessageSquarePlus, Minus, Plus, Redo2, Trash2, Undo2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useStableCallback } from "~/hooks/useStableCallback";
import { randomUUID } from "~/lib/utils";
import { gameStudioEnvironment as studio, useAssetImport } from "~/state/gameStudio";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { CanvasNodeView } from "./CanvasNodeView";
import { Choice, Notice, Tool } from "./StudioControls";
import {
  edgePath,
  fitBoard,
  initialCamera,
  invertCanvasOps,
  snapCoordinate,
  worldPoint,
  zoomAround,
  type Point,
} from "./canvasLogic";

export interface CanvasPanelProps {
  environmentId: EnvironmentId;
  cwd: string;
  onOpenGamePreview?: ((url?: string) => void) | undefined;
  onOpenAssetFile?: ((relativePath: string) => void) | undefined;
  onSendSelectionToChat?: ((contextText: string) => void) | undefined;
  pendingAssetDrop?: GameAssetEntry | null;
  onConsumePendingAssetDrop?: (() => void) | undefined;
}

interface BoardProps extends CanvasPanelProps {
  boardId: string;
  changeBoard: (id: string) => void;
}

interface HistoryEntry {
  forward: GameCanvasOp[];
  backward: GameCanvasOp[];
}
type Action = "edit" | "undo" | "redo";

function newest(a: GameCanvasBoard | undefined, b: GameCanvasBoard | undefined) {
  return !a || (b && b.revision > a.revision) ? b : a;
}

function useBoard({ environmentId, cwd, boardId }: BoardProps) {
  const m = useMessages();
  const target = { environmentId, input: { cwd, boardId } };
  const initial = useEnvironmentQuery(studio.readCanvasBoard(target));
  const events = useEnvironmentQuery(studio.canvasEvents(target));
  const writable = useAtomValue(studio.applyCanvasOps.permissionAtom(environmentId));
  const apply = useAtomCommand(studio.applyCanvasOps);
  const [committed, setCommitted] = useState<GameCanvasBoard>();
  const [error, setError] = useState("");
  const [history, setHistory] = useState<{
    revision: number;
    undo: HistoryEntry[];
    redo: HistoryEntry[];
  }>({ revision: 0, undo: [], redo: [] });
  const board = newest(newest(initial.data?.board, events.data?.board), committed);
  const queue = useRef(Promise.resolve<GameCanvasBoard | undefined>(undefined));
  const execute = useStableCallback(
    async (prior: GameCanvasBoard | undefined, batch: GameCanvasOp[], action: Action) => {
      const base = newest(board, prior);
      if (!base || !writable || !batch.length) return base;
      const inverse = invertCanvasOps(base, batch);
      const result = await apply({
        environmentId,
        input: { cwd, boardId, ops: batch, expectedRevision: base.revision },
      });
      if (result._tag === "Failure") {
        setError(formatEnvironmentQueryError(result.cause, m));
        initial.refresh();
        return base;
      }
      const next = result.value.board;
      setCommitted(next);
      setError("");
      setHistory((previous) => {
        if (action === "edit") {
          const priorEdits = previous.revision === base.revision ? previous.undo.slice(-49) : [];
          return {
            revision: next.revision,
            undo: [...priorEdits, { forward: batch, backward: inverse }],
            redo: [],
          };
        }
        const other = action === "undo" ? "redo" : "undo";
        const entry = previous[action].at(-1);
        return entry
          ? {
              ...previous,
              revision: next.revision,
              [action]: previous[action].slice(0, -1),
              [other]: [...previous[other], entry],
            }
          : previous;
      });
      return next;
    },
  );
  function submit(ops: GameCanvasOp[], action: Action = "edit") {
    queue.current = queue.current.then((prior) => execute(prior, ops, action));
    return queue.current;
  }
  return {
    board,
    writable,
    submit,
    error: error || initial.error || events.error,
    history: history.revision === board?.revision ? history : { undo: [], redo: [] },
  };
}

export function CanvasPanel(props: CanvasPanelProps) {
  return <Boards key={JSON.stringify([props.environmentId, props.cwd])} {...props} />;
}

function Boards(props: CanvasPanelProps) {
  const gt = useGT();
  const { environmentId, cwd } = props;
  const [boardId, setBoardId] = useState("main");
  const boards = useEnvironmentQuery(studio.listCanvasBoards({ environmentId, input: { cwd } }));
  const changeBoard = (id: string) => {
    setBoardId(id);
    boards.refresh();
  };
  const items = (boards.data?.boards ?? []).map((b) => ({ value: b.id, label: b.title }));
  const list = items.some((item) => item.value === "main")
    ? items
    : [{ value: "main", label: gt`Main` }, ...items];
  return (
    <BoardEditor
      key={boardId}
      {...props}
      boardId={boardId}
      changeBoard={changeBoard}
      items={list}
      listError={boards.error}
    />
  );
}

type Selection = { kind: "node" | "edge"; id: string };
type Gesture =
  | { kind: "pan"; origin: Point; start: Point }
  | { kind: "connect"; node: GameCanvasNode; end: Point }
  | { kind: "move" | "resize"; node: GameCanvasNode; start: Point; draft: GameCanvasNode };

function localPoint(element: HTMLElement, event: { clientX: number; clientY: number }) {
  const bounds = element.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}
function output(n: GameCanvasNode) {
  return { x: n.x + n.width, y: n.y + n.height / 2 };
}

function BoardEditor(
  props: BoardProps & { items: { value: string; label: string }[]; listError: string | null },
) {
  const gt = useGT();
  const m = useMessages();
  const {
    environmentId,
    cwd,
    boardId,
    changeBoard,
    items,
    pendingAssetDrop,
    onConsumePendingAssetDrop,
  } = props;
  const { board, writable, submit, history, error } = useBoard(props);
  const create = useAtomCommand(studio.createCanvasBoard);
  const remove = useAtomCommand(studio.deleteCanvasBoard);
  const { upload } = useAssetImport(environmentId, cwd);
  const [dialog, setDialog] = useState<"create" | "rename" | "delete" | null>(null);
  const [problem, setProblem] = useState("");
  const [camera, setCamera] = useState(initialCamera);
  const [snap, setSnap] = useState(true);
  const [selection, select] = useState<Selection | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const space = useRef(false);
  const marker = useId();
  const consumed = useRef<GameAssetEntry | null>(null);
  const draft = gesture && "draft" in gesture ? gesture.draft : null;
  const nodes = (board?.nodes ?? []).map((node) => (node.id === draft?.id ? draft : node));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const undo = history.undo.at(-1),
    redo = history.redo.at(-1);
  const center = () => ({
    x: (viewport.current?.clientWidth ?? 0) / 2,
    y: (viewport.current?.clientHeight ?? 0) / 2,
  });
  const quantize = (n: number) => snapCoordinate(n, snap);
  const spacing = 16 * camera.zoom * 2 ** Math.max(0, Math.ceil(Math.log2(0.5 / camera.zoom)));

  async function manageBoard(title: string) {
    if (dialog === "rename") {
      await submit([{ op: "rename-board", title }]);
      changeBoard(boardId);
    } else if (dialog === "create") {
      const result = await create({ environmentId, input: { cwd, title } });
      if (result._tag === "Failure") {
        setProblem(formatEnvironmentQueryError(result.cause, m));
        return;
      }
      changeBoard(result.value.board.id);
    } else if (dialog === "delete" && boardId !== "main") {
      const result = await remove({ environmentId, input: { cwd, boardId } });
      if (result._tag === "Failure") {
        setProblem(formatEnvironmentQueryError(result.cause, m));
        return;
      }
      changeBoard("main");
    }
    setDialog(null);
    setProblem("");
  }
  function add(kind: GameCanvasNode["kind"], asset?: GameAssetEntry, point?: Point) {
    const width = kind === "frame" ? 480 : kind === "note" ? 240 : 300;
    const height = kind === "frame" ? 320 : kind === "asset" ? 240 : 180;
    const anchor = point ?? worldPoint(camera, center());
    const offset = point ? 0 : (nodes.length % 5) * 16;
    const base = {
      id: randomUUID(),
      x: quantize(anchor.x - width / 2 + offset),
      y: quantize(anchor.y - height / 2 + offset),
      width,
      height,
      createdBy: "user" as const,
    };
    const node: GameCanvasNode = asset
      ? {
          ...base,
          kind: "asset",
          assetKind: asset.kind,
          relativePath: asset.relativePath,
          title: asset.name.slice(0, 200),
        }
      : kind === "note"
        ? { ...base, kind, title: gt`Note`, body: "" }
        : kind === "game"
          ? { ...base, kind, title: gt`Live Game` }
          : { ...base, kind: "frame", title: gt`Frame` };
    select({ kind: "node", id: node.id });
    void submit([{ op: "add-node", node }]);
  }
  const receive = useStableCallback((asset: GameAssetEntry) => {
    add("asset", asset);
    onConsumePendingAssetDrop?.();
  });
  const ready = !!board && writable;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Consume each drop from the external panel once the subscribed board is ready.
  useEffect(() => {
    if (!pendingAssetDrop) {
      consumed.current = null;
      return;
    }
    if (!ready || consumed.current === pendingAssetDrop) return;
    consumed.current = pendingAssetDrop;
    receive(pendingAssetDrop);
  }, [pendingAssetDrop, ready, receive]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React wheel events are passive, so use a native listener to prevent page zoom.
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    function zoom(e: WheelEvent) {
      if (
        !element ||
        (e.target instanceof Element && e.target.closest("textarea,[data-interactive]"))
      )
        return;
      e.preventDefault();
      const anchor = localPoint(element, e);
      setCamera((previous) =>
        zoomAround(previous, anchor, previous.zoom * Math.exp(-e.deltaY * 0.0015)),
      );
    }
    element.addEventListener("wheel", zoom, { passive: false });
    return () => element.removeEventListener("wheel", zoom);
  }, []);
  function deleteSelection() {
    if (!selection || !writable) return;
    void submit([
      selection.kind === "edge"
        ? { op: "remove-edge", edgeId: selection.id }
        : { op: "remove-node", nodeId: selection.id },
    ]);
    select(null);
  }
  const beginGesture = (e: PointerEvent<HTMLDivElement>) => {
    const target = e.target;
    if (!(target instanceof Element) || e.button > 1) return;
    const pan = e.button === 1 || space.current;
    if (!pan && target.closest("input,textarea,button,audio,video,[data-interactive]")) return;
    e.preventDefault();
    const host = e.currentTarget;
    host.focus({ preventScroll: true });
    const start = localPoint(host, e);
    const node = byId.get(target.closest<HTMLElement>("[data-node]")?.dataset.node ?? "");
    const edge = target.closest<SVGElement>("[data-edge]")?.dataset.edge;
    if (!pan && edge) {
      if (selection?.kind === "edge" && selection.id === edge) deleteSelection();
      else select({ kind: "edge", id: edge });
      return;
    }
    host.setPointerCapture(e.pointerId);
    if (pan || !node) {
      if (!pan) select(null);
      setGesture({ kind: "pan", start, origin: camera });
      return;
    }
    select({ kind: "node", id: node.id });
    if (!writable) return;
    if (target.hasAttribute("data-output"))
      setGesture({ kind: "connect", node, end: worldPoint(camera, start) });
    else
      setGesture({
        kind: target.hasAttribute("data-resize") ? "resize" : "move",
        node,
        start,
        draft: node,
      });
  };
  function move(e: PointerEvent<HTMLDivElement>) {
    if (!gesture || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const cursor = localPoint(e.currentTarget, e);
    if (gesture.kind === "connect") {
      setGesture({ ...gesture, end: worldPoint(camera, cursor) });
      return;
    }
    const dx = cursor.x - gesture.start.x,
      dy = cursor.y - gesture.start.y;
    if (gesture.kind === "pan") {
      setCamera({ ...camera, x: gesture.origin.x + dx, y: gesture.origin.y + dy });
      return;
    }
    const { node } = gesture;
    const patch =
      gesture.kind === "move"
        ? { x: quantize(node.x + dx / camera.zoom), y: quantize(node.y + dy / camera.zoom) }
        : {
            width: Math.max(96, quantize(node.width + dx / camera.zoom)),
            height: Math.max(64, quantize(node.height + dy / camera.zoom)),
          };
    setGesture({ ...gesture, draft: { ...node, ...patch } });
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    if (gesture?.kind === "connect") {
      const to = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>("[data-input]")?.dataset.input;
      if (to && to !== gesture.node.id && byId.has(to))
        void submit([
          {
            op: "add-edge",
            edge: { id: randomUUID(), fromNodeId: gesture.node.id, toNodeId: to, kind: "flow" },
          },
        ]);
    } else if (gesture && "draft" in gesture && gesture.draft !== gesture.node) {
      const { x, y, width, height, id } = gesture.draft;
      const patch = gesture.kind === "move" ? { x, y } : { width, height };
      void submit([{ op: "update-node", nodeId: id, patch }]).then(() =>
        setGesture((current) => (current === gesture ? null : current)),
      );
      return;
    }
    setGesture(null);
  }
  async function drop(files: File[], point: Point) {
    if (!ready) return;
    const result = await upload(files.filter((file) => /^(image|video|audio)\//.test(file.type)));
    setProblem(result.error);
    result.assets.forEach((asset, i) =>
      add("asset", asset, { x: point.x + i * 32, y: point.y + i * 32 }),
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col text-xs">
      <div className="flex flex-wrap items-center gap-1 border-b p-1.5">
        <Choice
          label={gt`Board`}
          value={boardId}
          items={items.map((item) =>
            item.value === boardId && board ? { ...item, label: board.title } : item,
          )}
          onChange={changeBoard}
        />
        <Button size="xs" variant="ghost" disabled={!writable} onClick={() => setDialog("create")}>
          <T>New board</T>
        </Button>
        <Button size="xs" variant="ghost" disabled={!ready} onClick={() => setDialog("rename")}>
          <T>Rename</T>
        </Button>
        {boardId !== "main" && (
          <Button
            size="xs"
            variant="ghost-destructive"
            disabled={!ready}
            onClick={() => setDialog("delete")}
          >
            <T>Delete board</T>
          </Button>
        )}
        <Button size="xs" variant="outline" disabled={!ready} onClick={() => add("note")}>
          <Plus />
          <T>Note</T>
        </Button>
        <Button size="xs" variant="outline" disabled={!ready} onClick={() => add("frame")}>
          <Plus />
          <T>Frame</T>
        </Button>
        <Button size="xs" variant="outline" disabled={!ready} onClick={() => add("game")}>
          <Plus />
          <T>Live Game</T>
        </Button>
        <Tool label={gt`Snap to grid`} active={snap} onClick={() => setSnap(!snap)}>
          <Grid2x2 />
        </Tool>
        <Tool
          label={gt`Undo`}
          disabled={!ready || !undo}
          onClick={() => {
            if (undo) void submit(undo.backward, "undo");
          }}
        >
          <Undo2 />
        </Tool>
        <Tool
          label={gt`Redo`}
          disabled={!ready || !redo}
          onClick={() => {
            if (redo) void submit(redo.forward, "redo");
          }}
        >
          <Redo2 />
        </Tool>
        <Tool
          label={gt`Delete selection`}
          disabled={!selection || !ready}
          onClick={deleteSelection}
        >
          <Trash2 />
        </Tool>
        {props.onSendSelectionToChat && (
          <Tool
            label={gt`Send selection to chat`}
            disabled={!selection || selection.kind !== "node"}
            onClick={() => {
              if (!selection || selection.kind !== "node") return;
              const selected = nodes.find((node) => node.id === selection.id);
              if (!selected) return;
              const connected = (board?.edges ?? [])
                .filter((edge) => edge.fromNodeId === selected.id || edge.toNodeId === selected.id)
                .map(
                  (edge) =>
                    `${edge.fromNodeId} -> ${edge.toNodeId}${edge.label ? ` (${edge.label})` : ""}`,
                );
              const details = [
                `Canvas board "${board?.title ?? props.boardId}" selected ${selected.kind} node "${selected.title || selected.id}" (id: ${selected.id}):`,
                selected.kind === "asset"
                  ? `Asset: @${selected.relativePath} (${selected.assetKind})`
                  : null,
                selected.kind === "asset" && selected.frameGrid
                  ? `Spritesheet grid: ${selected.frameGrid.cols}x${selected.frameGrid.rows} @ ${selected.frameGrid.fps}fps`
                  : null,
                selected.kind === "note" && selected.filePath
                  ? `File: @${selected.filePath}`
                  : null,
                selected.kind === "note" && selected.body ? `Notes:\n${selected.body}` : null,
                connected.length > 0 ? `Connections: ${connected.join(", ")}` : null,
              ]
                .filter(Boolean)
                .join("\n");
              props.onSendSelectionToChat?.(details);
            }}
          >
            <MessageSquarePlus />
          </Tool>
        )}
        <Tool
          label={gt`Zoom out`}
          onClick={() => setCamera(zoomAround(camera, center(), camera.zoom / 1.25))}
        >
          <Minus />
        </Tool>
        <span className="tabular-nums">{Math.round(camera.zoom * 100)}%</span>
        <Tool
          label={gt`Zoom in`}
          onClick={() => setCamera(zoomAround(camera, center(), camera.zoom * 1.25))}
        >
          <Plus />
        </Tool>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => setCamera(fitBoard(nodes, center().x * 2, center().y * 2))}
        >
          <T>Fit</T>
        </Button>
      </div>
      {dialog && (
        <form
          key={dialog}
          className="flex items-center gap-2 border-b p-2"
          onSubmit={(e) => {
            e.preventDefault();
            void manageBoard(String(new FormData(e.currentTarget).get("title") ?? "").trim());
          }}
        >
          {dialog === "delete" ? (
            <T>Delete this board and all its contents?</T>
          ) : (
            <Input
              size="compact"
              name="title"
              autoFocus
              required
              pattern=".*\S.*"
              maxLength={200}
              placeholder={gt`Board title`}
              defaultValue={dialog === "rename" ? board?.title : ""}
            />
          )}
          <Button
            size="compact"
            type="submit"
            variant={dialog === "delete" ? "destructive" : "default"}
          >
            {dialog === "delete" ? gt`Delete` : gt`Save`}
          </Button>
          <Button size="compact" variant="ghost" onClick={() => setDialog(null)}>
            <T>Cancel</T>
          </Button>
        </form>
      )}
      <Notice message={problem || error || props.listError} />
      <div
        ref={viewport}
        tabIndex={0}
        role="application"
        aria-label={gt`Game canvas`}
        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden outline-none select-none active:cursor-grabbing"
        style={{
          backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1px)",
          backgroundSize: spacing + "px " + spacing + "px",
          backgroundPosition: camera.x + "px " + camera.y + "px",
        }}
        onPointerDown={beginGesture}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={() => setGesture(null)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.code === "Space") {
            e.preventDefault();
            space.current = true;
          }
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            e.stopPropagation();
            deleteSelection();
          }
        }}
        onKeyUp={(e) => {
          if (e.code === "Space") space.current = false;
        }}
        onBlur={() => {
          space.current = false;
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          void drop(
            Array.from(e.dataTransfer.files),
            worldPoint(camera, localPoint(e.currentTarget, e)),
          );
        }}
      >
        {!nodes.length && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center p-4 text-center text-muted-foreground">
            {board ? gt`Add a note or drop images, audio, or video here.` : gt`Loading board…`}
          </div>
        )}
        <div
          className="absolute origin-top-left"
          style={{
            transform:
              "translate3d(" + camera.x + "px," + camera.y + "px,0) scale(" + camera.zoom + ")",
          }}
        >
          <svg
            className="pointer-events-none absolute size-px overflow-visible text-muted-foreground"
            style={{ zIndex: 1000 }}
          >
            <defs>
              <marker
                id={marker}
                markerWidth="7"
                markerHeight="7"
                refX="7"
                refY="3.5"
                orient="auto"
              >
                <path d="M0 0L7 3.5L0 7Z" fill="currentColor" />
              </marker>
            </defs>
            {board?.edges.map((edge) => {
              const from = byId.get(edge.fromNodeId),
                to = byId.get(edge.toNodeId);
              if (!from || !to) return null;
              const d = edgePath(output(from), { x: to.x - 8, y: to.y + to.height / 2 });
              const selected = selection?.kind === "edge" && selection.id === edge.id;
              return (
                <g key={edge.id}>
                  <path
                    d={d}
                    fill="none"
                    strokeWidth={selected ? 3 : 2}
                    stroke={selected ? "var(--primary)" : "currentColor"}
                    markerEnd={"url(#" + marker + ")"}
                  />
                  <path
                    data-edge={edge.id}
                    d={d}
                    stroke="transparent"
                    strokeWidth={14}
                    fill="none"
                    className="pointer-events-auto cursor-pointer"
                  />
                </g>
              );
            })}
            {gesture?.kind === "connect" && (
              <path
                d={edgePath(output(gesture.node), gesture.end)}
                stroke="currentColor"
                strokeWidth={2}
                strokeDasharray="4 3"
                fill="none"
              />
            )}
          </svg>
          {nodes.map((node) => (
            <CanvasNodeView
              key={node.id}
              {...{ node, environmentId, cwd, writable }}
              selected={selection?.kind === "node" && selection.id === node.id}
              onPatch={(patch) => void submit([{ op: "update-node", nodeId: node.id, patch }])}
              onOpenAssetFile={props.onOpenAssetFile}
              onOpenGamePreview={props.onOpenGamePreview}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
