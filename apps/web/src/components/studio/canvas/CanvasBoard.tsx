import type {
  GameAssetEntry,
  GameCanvasEdge,
  GameCanvasNode,
  GameCanvasNodePatch,
  GameCanvasNoteNode,
} from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { randomUUID } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { studioMediaUrl, useAssetImport } from "~/state/gameStudio";
import { usePreparedConnection } from "~/state/session";
import { rememberedWorkspace, rememberView } from "../assets/viewState";
import { PlayNode } from "../play/PlayNode";
import { Notice } from "../StudioControls";
import { BoardLayer } from "./BoardLayer";
import {
  anchorAt,
  assetCardSize,
  dragged,
  freeSpot,
  snapped,
  spotBeside,
  type BoardDrag,
} from "./boardLogic";
import { NOTE_COLOR, type NodeActions } from "./BoardNode";
import { fitBox, isFar, readBox, revealBox, shownBox, zoomAround } from "./camera";
import { CanvasControls, EmptyCanvas, LoadingCanvas } from "./CanvasControls";
import type { Overlay } from "./CanvasOverlay";
import type { CanvasPanelProps } from "./CanvasPanel";
import { CanvasStage, type StageDrag, type StageView } from "./CanvasStage";
import { CanvasToolbar, STORY_BOARD, type Addition } from "./CanvasToolbar";
import { mentionsOf, noteMessage } from "./chatMessages";
import { GameCard } from "./GameCard";
import {
  around,
  middleOf,
  moved,
  nearest,
  overlaps,
  type Box,
  type Point,
  type Size,
} from "./geometry";
import { showInChat } from "./showInChat";
import type { StepCard } from "./stepCard";
import { StoryContext, type StoryActions } from "./StoryContext";
import { CanvasHeading, StoryLayer } from "./StoryLayer";
import { nextCard } from "./storyView";
import { useBoard } from "./useBoard";
import { useBoardFiles } from "./useBoardFiles";
import { useCamera } from "./useCamera";
import { useScene } from "./useScene";

const NO_NODES: ReadonlyArray<GameCanvasNode> = [];
const NO_EDGES: ReadonlyArray<GameCanvasEdge> = [];
const NOTE: Size = { width: 240, height: 120 };
const FRAME: Size = { width: 480, height: 320 };
const GAME: Size = { width: 320, height: 160 };
/** What is drawn around the view, in steps of which it changes. */
const AREA_STEP = 640;
const ARROWS: Readonly<Record<string, Point>> = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
};

const isInside = (inner: Box, outer: Box) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

const idOf = (target: Element, name: "node" | "step" | "edge") =>
  target.closest<HTMLElement | SVGElement>(`[data-${name}]`)?.dataset[name];

/** One board: the chat's own, with its requests, or one that people and agents fill themselves. */
export function CanvasBoard({
  place,
  boardId,
  boards,
  revision,
  importDir,
  environmentId,
  cwd,
  threadRef,
  chat,
  sendAsset,
  pendingAssetDrop,
  onConsumePendingAssetDrop,
  onOverlay,
  onBoard,
  onBoardMenu,
  onNewBoard,
  onRenameBoard,
  onDeleteBoard,
}: CanvasPanelProps & {
  place: string;
  boardId: string;
  boards: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  revision: string | null;
  /** Where files from outside the project go. */
  importDir: string;
  sendAsset: (asset: GameAssetEntry) => void;
  onOverlay: (overlay: Overlay) => void;
  onBoard: (id: string) => void;
  onBoardMenu: () => void;
  onNewBoard: () => void;
  onRenameBoard: () => void;
  onDeleteBoard: () => void;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const isStory = boardId === STORY_BOARD;
  const { board, writable, submit, error, undo, redo } = useBoard(environmentId, cwd, boardId);
  const connection = usePreparedConnection(environmentId);
  const { upload } = useAssetImport(environmentId, cwd, importDir);
  const hostRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<StageView | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  /** A new note, until something is written in it. */
  const [draft, setDraft] = useState<GameCanvasNoteNode | null>(null);
  const [drag, setDrag] = useState<BoardDrag | null>(null);
  const [problem, setProblem] = useState("");

  const kept = board?.nodes ?? NO_NODES;
  const nodes = draft && editing === draft.id ? [...kept, draft] : kept;
  const {
    story,
    told,
    game,
    gameBox,
    settled,
    origin,
    loose,
    latest,
    latestBox,
    focus,
    everything,
  } = useScene({
    threadRef,
    cwd,
    isStory,
    nodes,
    fontFamily: stage?.fontFamily ?? "sans-serif",
  });
  const { boxes, cards } = told;

  const size = stage ?? { width: 1, height: 1 };
  const unit = stage?.unit ?? 1;
  const fitted = fitBox(everything, size, unit);
  const { camera, gliding, isFollowing, move, goTo, follow, showEverything, endGlide } = useCamera({
    place: `${place}\0${boardId}`,
    view: size,
    boxes,
    newest: latest?.id ?? null,
    target: JSON.stringify(focus ?? everything),
    following: focus && everything ? readBox(focus, everything, size, unit) : fitted,
    everything: fitted,
  });
  const area = shownBox(camera, size);
  const quantized = (from: number, length: number) => ({
    from: Math.floor(from / AREA_STEP - 0.5) * AREA_STEP,
    to: Math.ceil((from + length) / AREA_STEP + 0.5) * AREA_STEP,
  });
  const [across, down] = [quantized(area.x, area.width), quantized(area.y, area.height)];
  const isShown = (box: Box | null | undefined) => box != null && overlaps(box, area);
  const first = story.steps[0];
  const assets = useBoardFiles(environmentId, cwd, kept, revision);

  const taken = [
    ...settled.filter(({ kind }) => kind !== "frame"),
    ...boxes.values(),
    ...(gameBox ? [gameBox] : []),
  ];
  const center: Box = {
    x: area.x + area.width / 2,
    y: area.y + area.height / 2,
    width: 0,
    height: 0,
  };
  /** Where a node is kept that shows at a place: beside the request it is near, if any. */
  const keep = (node: Box & Pick<GameCanvasNode, "kind">) => {
    const isLoose = node.kind === "frame" || node.kind === "game";
    const at = isLoose
      ? { anchorId: null, x: node.x - origin.x, y: node.y - origin.y }
      : anchorAt(node, boxes, origin);
    return { anchorId: at.anchorId, x: snapped(at.x), y: snapped(at.y) };
  };
  /** A free place for something new: beside a request, or else near the middle of the view. */
  const spotFor = (kind: GameCanvasNode["kind"], what: Size, stepId?: string): Box => {
    const id = stepId ?? (selected !== null && boxes.has(selected) ? selected : undefined);
    const card = id === undefined ? nearest(boxes, center)?.box : boxes.get(id);
    const isTied = card && kind !== "frame" && kind !== "game";
    return { ...(isTied ? spotBeside(card, what, taken) : freeSpot(taken, what, center)), ...what };
  };
  const created = <K extends GameCanvasNode["kind"]>(kind: K, box: Box) => {
    const { anchorId, ...at } = keep({ ...box, kind });
    return {
      id: randomUUID(),
      kind,
      title: "",
      createdBy: "user" as const,
      width: snapped(box.width),
      height: snapped(box.height),
      ...at,
      ...(anchorId === null ? {} : { anchorId }),
    };
  };
  const reveal = (box: Box) => goTo((from) => revealBox(from, size, box));
  const readStep = (id: string) => {
    setSelected(id);
    goTo(() => readBox(boxes.get(id)!, everything!, size, unit));
  };
  // These follow the view. As they are, a move of the canvas would draw all cards again.
  const addNote = useStableCallback((stepId?: string) => {
    const box = spotFor("note", NOTE, stepId);
    const note = { ...created("note", box), body: "", color: NOTE_COLOR };
    setDraft(note);
    setEditing(note.id);
    setSelected(note.id);
    reveal(box);
  });
  const add = useStableCallback((addition: Addition) => {
    if (addition === "note") return addNote();
    const box = spotFor(addition, addition === "frame" ? FRAME : GAME);
    const node = {
      ...created(addition, box),
      title: addition === "frame" ? gt({ context: "a box that groups cards" })`Frame` : gt`Game`,
    };
    submit([{ op: "add-node", node }]);
    setSelected(node.id);
    if (addition === "frame") setEditing(node.id);
    reveal(box);
  });
  const addAssets = (files: ReadonlyArray<GameAssetEntry>, at?: Point) => {
    const placed: Box[] = [];
    const added = files.map((asset): GameCanvasNode => {
      const what = assetCardSize(asset);
      const box = at
        ? { ...freeSpot(placed, what, at), ...what }
        : { ...freeSpot([...taken, ...placed], what, middleOf(spotFor("asset", what))), ...what };
      placed.push(box);
      return {
        ...created("asset", box),
        assetKind: asset.kind,
        relativePath: asset.relativePath,
        title: asset.name.slice(0, 200),
      };
    });
    const last = added.at(-1);
    if (!last) return;
    submit(added.map((node) => ({ op: "add-node", node })));
    setSelected(last.id);
    reveal(around(placed)!);
  };
  const addFiles = useStableCallback(async (files: File[], at?: Point) => {
    const result = await upload(files);
    setProblem(result.error);
    addAssets(result.assets, at);
  });
  const receive = useStableCallback((asset: GameAssetEntry) => {
    onConsumePendingAssetDrop?.();
    addAssets([asset]);
  });
  const isReady = writable && stage !== null && !story.isLoading;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Takes a file the Assets panel handed over, once there is a board to put it on.
  useEffect(() => {
    if (pendingAssetDrop && isReady) receive(pendingAssetDrop);
  }, [isReady, pendingAssetDrop, receive]);

  const remove = useStableCallback((id: string) => {
    if (id === draft?.id) setEditing(null);
    else if (kept.some((node) => node.id === id)) submit([{ op: "remove-node", nodeId: id }]);
    else if (board?.edges.some((edge) => edge.id === id))
      submit([{ op: "remove-edge", edgeId: id }]);
    setSelected(null);
  });
  const insertText = chat.onInsertText;
  const patchNode = useStableCallback(({ id }: GameCanvasNode, patch: GameCanvasNodePatch) => {
    if (id === draft?.id) setDraft({ ...draft, ...patch } as GameCanvasNoteNode);
    else submit([{ op: "update-node", nodeId: id, patch }]);
  });
  const sendNode = useStableCallback((node: GameCanvasNode) => {
    const asset = node.kind === "asset" ? assets.get(node.relativePath) : undefined;
    if (asset) sendAsset(asset);
    else if (node.kind === "note") {
      insertText?.(noteMessage(node, nodes, board?.edges ?? NO_EDGES, cards));
    }
  });
  const openNode = useStableCallback((_: GameCanvasNode, asset: GameAssetEntry) => {
    const all = kept.flatMap((node) =>
      node.kind === "asset" ? (assets.get(node.relativePath) ?? []) : [],
    );
    onOverlay({ kind: "asset", open: { asset, source: { kind: "list", assets: all } } });
  });
  const write = useStableCallback((node: GameCanvasNoteNode, body: string, height: number) => {
    const isEmpty = body.trim() === "";
    const written = { body, height: Math.max(NOTE.height / 2, snapped(height / unit + 4)) };
    if (node.id === draft?.id) {
      if (!isEmpty) submit([{ op: "add-node", node: { ...draft, ...written } }]);
      setDraft(null);
    } else if (isEmpty && node.title === "") submit([{ op: "remove-node", nodeId: node.id }]);
    else submit([{ op: "update-node", nodeId: node.id, patch: written }]);
  });
  const nodeActions: NodeActions = {
    onPatch: writable ? patchNode : undefined,
    onRemove: writable ? ({ id }) => remove(id) : undefined,
    onSend: insertText && sendNode,
    onOpen: openNode,
    onEndEditing: () => setEditing(null),
    onWrite: write,
  };

  const openResult = (card: StepCard, index: number) => {
    const { asset, mediaUrl } = card.step.results[index]!;
    if (mediaUrl) {
      const base =
        connection._tag === "Some" ? resolveAssetUrl(connection.value.httpBaseUrl, mediaUrl) : null;
      if (!base) return;
      const url = studioMediaUrl({ base }, "file", asset.relativePath, asset.modifiedAt);
      onOverlay({ kind: "outside", url, name: asset.name, type: asset.kind });
      return;
    }
    const work = told.works.find(({ steps }) => steps.includes(card.step.id));
    const all = (work?.steps ?? []).flatMap((id) =>
      cards
        .get(id)!
        .step.results.flatMap(({ asset: made, mediaUrl: outside, variants }) =>
          outside ? [] : [made, ...variants],
        ),
    );
    onOverlay({ kind: "asset", open: { asset, source: { kind: "list", assets: all } } });
  };
  const storyActions: StoryActions = {
    onOpen: openResult,
    onOpenOthers: ({ step: { results } }) => {
      const { view: remembered } = rememberedWorkspace(environmentId, cwd);
      const directory = results.find((result) => !result.mediaUrl)?.asset.directory ?? "";
      rememberView(environmentId, cwd, { ...remembered, directory, open: null });
      useRightPanelStore.getState().open(threadRef, "assets");
    },
    onOpenAttachment: (url, name) => onOverlay({ kind: "outside", url, name, type: "image" }),
    onShowInChat: (message) => showInChat(threadRef, message, view),
    onContinue: insertText && ((card) => insertText(`${mentionsOf(card.step)} `)),
    onAddNote: writable ? (card) => addNote(card.step.id) : undefined,
    onCompare: (before, after) => onOverlay({ kind: "compare", assets: [before, after] }),
  };

  const grab = (target: Element, at: Point): StageDrag | null => {
    const node = settled.find(({ id }) => id === idOf(target, "node"));
    if (!writable || !node || node.id === editing || target.closest('[role="toolbar"]')) {
      return null;
    }
    // What is dragged would otherwise change what the canvas is fitted to.
    move((from) => from);
    const cancel = () => setDrag(null);
    if (target.closest("[data-connect]")) {
      const to = (by: Point) => ({ ...moved(at, by), width: 0, height: 0 });
      return {
        move: (by) => setDrag({ kind: "connect", from: node, to: to(by) }),
        drop: (_, over) => {
          setDrag(null);
          const other = over && idOf(over, "node");
          const isKnown = board?.edges.some(
            ({ fromNodeId, toNodeId }) => fromNodeId === node.id && toNodeId === other,
          );
          if (!other || other === node.id || isKnown) return;
          const edge = { id: randomUUID(), fromNodeId: node.id, toNodeId: other };
          submit([{ op: "add-edge", edge }]);
        },
        cancel,
      };
    }
    const kind = target.closest("[data-resize]") ? "resize" : "move";
    const along =
      kind === "move" && node.kind === "frame"
        ? settled.filter((other) => other === node || isInside(other, node))
        : [node];
    const ids = new Set(along.map(({ id }) => id));
    return {
      move: (by) => setDrag({ kind, ids, by }),
      drop: (by) => {
        setDrag(null);
        submit(
          along.map((each) => {
            const next = dragged(each, { kind, ids, by });
            const patch =
              kind === "move"
                ? keep(next)
                : { width: snapped(next.width), height: snapped(next.height) };
            return { op: "update-node", nodeId: each.id, patch };
          }),
        );
      },
      cancel,
    };
  };
  const press = (target: Element) => {
    if (target.closest('[role="toolbar"]')) return false;
    const node = settled.find(({ id }) => id === idOf(target, "node"));
    const step = idOf(target, "step");
    const id = node?.id ?? step ?? idOf(target, "edge") ?? null;
    const isText = node?.kind === "note" || node?.kind === "frame";
    setEditing(writable && isText && id === selected ? id : null);
    if (step !== undefined && isFar(camera, unit)) {
      readStep(step);
      return true;
    }
    setSelected(id);
    return false;
  };
  const key = (event: KeyboardEvent) => {
    const isSecond = event.ctrlKey || event.metaKey;
    const act = (action: (() => void) | undefined) => {
      event.preventDefault();
      event.stopPropagation();
      action?.();
    };
    if (isSecond && event.key.toLowerCase() === "z") return act(event.shiftKey ? redo : undo);
    if (isSecond || event.altKey) return;
    const node = settled.find(({ id }) => id === selected);
    const direction = ARROWS[event.key];
    if (direction && node) {
      if (!writable) return;
      const by = { x: direction.x * 8, y: direction.y * 8 };
      return act(() =>
        submit([{ op: "update-node", nodeId: node.id, patch: keep(moved(node, by)) }]),
      );
    }
    if (direction) {
      const next =
        selected !== null && cards.has(selected)
          ? nextCard(told, selected, direction)
          : (nearest(boxes, center)?.id ?? null);
      if (next === null) return;
      return act(() => {
        setSelected(next);
        reveal(boxes.get(next)!);
      });
    }
    const card = selected === null ? undefined : cards.get(selected);
    switch (event.key) {
      case "0":
        return act(showEverything);
      case "Enter":
        // On a button it presses that.
        if (event.target !== event.currentTarget) return;
        if (card && card.step.results.length > 0) return act(() => openResult(card, 0));
        if (card?.step.ask) return act(() => storyActions.onShowInChat(card.step.ask!));
        if (writable && (node?.kind === "note" || node?.kind === "frame")) {
          return act(() => setEditing(node.id));
        }
        return;
      case "Delete":
      case "Backspace":
        if (writable && selected !== null && !card) act(() => remove(selected));
        return;
      case "Escape":
        if (selected !== null) act(() => setSelected(null));
    }
  };

  const zoomTo = (zoomOf: (now: number) => number) =>
    goTo((from) => zoomAround(from, { x: size.width / 2, y: size.height / 2 }, zoomOf(from.zoom)));
  const zoomBy = useStableCallback((factor: number) => zoomTo((zoom) => zoom * factor));
  const showActualSize = useStableCallback(() => zoomTo(() => unit));
  const isEmpty = !everything && !story.isLoading && board !== undefined;
  return (
    <>
      <CanvasToolbar
        boardId={boardId}
        boards={boards}
        works={told.works}
        cards={cards}
        writable={writable}
        undo={undo}
        redo={redo}
        onBoard={onBoard}
        onBoardMenu={onBoardMenu}
        onNewBoard={onNewBoard}
        onRenameBoard={onRenameBoard}
        onDeleteBoard={onDeleteBoard}
        onWork={({ last }) => readStep(last.id)}
        onAdd={add}
        onAdded={() => {
          const host = hostRef.current;
          // A new note or frame is being written in already.
          if (!host?.contains(view.document.activeElement)) host?.focus({ preventScroll: true });
        }}
        onFiles={(files) => void addFiles(files)}
      />
      <Notice message={problem || error || story.error} />
      <CanvasStage
        hostRef={hostRef}
        label={gt`Canvas`}
        camera={camera}
        gliding={gliding}
        view={stage}
        onView={setStage}
        onCamera={move}
        onGlided={endGlide}
        onPress={press}
        onGrab={grab}
        onKey={key}
        onFiles={writable ? (files, at) => void addFiles(files, at) : null}
        overlay={
          everything ? (
            <CanvasControls
              percent={Math.round((camera.zoom / unit) * 100)}
              onZoom={zoomBy}
              onActualSize={showActualSize}
              onFit={showEverything}
              onNewest={isFollowing || !latestBox || isShown(latestBox) ? undefined : follow}
              onEarlier={
                first && isShown(boxes.get(first.id)) ? (story.showEarlier ?? undefined) : undefined
              }
              isLoadingEarlier={story.isLoadingEarlier}
            />
          ) : isEmpty ? (
            <EmptyCanvas isStory={isStory} />
          ) : (
            <LoadingCanvas />
          )
        }
      >
        <StoryContext value={storyActions}>
          <StoryLayer
            story={told}
            left={across.from}
            right={across.to}
            top={down.from}
            bottom={down.to}
            selected={selected}
          />
          {loose && (
            <CanvasHeading
              box={{ x: loose.x, y: Math.min(0, loose.y), width: 2_000 }}
              title={gt`Notes and files`}
            />
          )}
          <BoardLayer
            nodes={settled}
            drag={drag}
            edges={board?.edges ?? NO_EDGES}
            boxes={boxes}
            assets={assets}
            selected={selected}
            editing={editing}
            actions={nodeActions}
            onRemoveEdge={writable ? remove : undefined}
            game={<PlayNode environmentId={environmentId} cwd={cwd} threadRef={threadRef} />}
          />
        </StoryContext>
        {game && gameBox && (
          <GameCard
            environmentId={environmentId}
            game={game}
            box={gameBox}
            onShowAll={() => useRightPanelStore.getState().open(threadRef, "game-server")}
          />
        )}
      </CanvasStage>
    </>
  );
}
