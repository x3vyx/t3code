import type {
  GameAssetEntry,
  GameCanvasAssetNode,
  GameCanvasNode,
  GameCanvasNodePatch,
  GameCanvasNoteNode,
} from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { Bot, FileQuestionMark, Grid2x2, MessageSquarePlus, Trash2 } from "lucide-react";
import { useRef, type ReactNode, type RefObject } from "react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { SoundRow } from "../assets/SoundRow";
import { CAPTION } from "./boardLogic";
import { placed, rem } from "./geometry";
import { SpriteFrames } from "./SpriteFrames";
import { StoryTile } from "./StoryTile";

export const NOTE_COLOR = "#e8ad30";
const COLORS = [NOTE_COLOR, "#5aa6e8", "#54bb93", "#c692eb", "#dc7c7c"];

export interface NodeActions {
  /** Missing where the board can only be read. */
  readonly onPatch: ((node: GameCanvasNode, patch: GameCanvasNodePatch) => void) | undefined;
  readonly onRemove: ((node: GameCanvasNode) => void) | undefined;
  readonly onSend: ((node: GameCanvasNode) => void) | undefined;
  readonly onOpen: (node: GameCanvasAssetNode, asset: GameAssetEntry) => void;
  readonly onEndEditing: () => void;
  /** `height` is what the text takes on screen, in pixels. */
  readonly onWrite: (node: GameCanvasNoteNode, body: string, height: number) => void;
}

/** A note, a file, a frame or a game that someone put on the canvas. */
export function BoardNode({
  node,
  asset,
  selected,
  editing,
  actions,
  game,
}: {
  node: GameCanvasNode;
  /** The file of an asset node. Null when it was moved or deleted, undefined until that is known. */
  asset: GameAssetEntry | null | undefined;
  selected: boolean;
  editing: boolean;
  actions: NodeActions;
  game: ReactNode;
}) {
  const gt = useGT();
  const { kind } = node;
  const color = kind === "note" || kind === "frame" ? node.color : undefined;
  const { onPatch } = actions;
  const removedRef = useRef(false);
  return (
    <div
      data-node={node.id}
      data-selected={selected || undefined}
      className={cn(
        "group/node absolute flex flex-col rounded-xl border text-sm",
        kind === "frame" ? "border-dashed bg-muted/30" : "bg-card shadow-sm/5",
        selected && "ring-2 ring-primary/60",
      )}
      style={{
        ...placed(node),
        zIndex: node.zIndex,
        ...(color && {
          borderColor: `color-mix(in srgb, ${color} 60%, transparent)`,
          backgroundColor: `color-mix(in srgb, ${color} 16%, ${kind === "frame" ? "transparent" : "var(--card)"})`,
        }),
      }}
    >
      {kind === "note" ? (
        editing ? (
          <NoteEditor node={node} actions={actions} removedRef={removedRef} />
        ) : (
          <Note node={node} />
        )
      ) : kind === "asset" ? (
        <BoardAsset node={node} asset={asset} onOpen={actions.onOpen} />
      ) : kind === "game" ? (
        <div className="min-h-0 overflow-auto">{game}</div>
      ) : (
        <FrameTitle node={node} editing={editing} actions={actions} />
      )}
      {node.createdBy === "agent" && kind !== "frame" && (
        <SharedTooltipTrigger
          render={
            <span
              role="img"
              aria-label={gt`Added by an agent`}
              className="absolute -end-2 -top-2 grid size-5 place-items-center rounded-full border bg-background text-muted-foreground"
            />
          }
          label={gt`Added by an agent`}
        >
          <Bot className="size-3" />
        </SharedTooltipTrigger>
      )}
      {selected && (
        <NodeBar
          node={node}
          asset={asset}
          editing={editing}
          actions={actions}
          removedRef={removedRef}
        />
      )}
      {selected && onPatch && !editing && (
        <>
          <SharedTooltipTrigger
            render={
              <span
                data-connect
                className="absolute top-1/2 right-0 size-4 translate-x-1/2 -translate-y-1/2 scale-(--steady) cursor-crosshair rounded-full border-2 border-background bg-primary"
              />
            }
            label={gt`Drag to connect`}
          />
          <span
            data-resize
            className="absolute right-0 bottom-0 size-4 translate-x-1/3 translate-y-1/3 scale-(--steady) cursor-nwse-resize rounded-full border-2 border-primary bg-background"
          />
        </>
      )}
    </div>
  );
}

function Note({ node: { body, title } }: { node: GameCanvasNoteNode }) {
  const gt = useGT();
  return (
    <div
      dir="auto"
      data-scroll
      className="min-h-0 flex-1 cursor-pointer overflow-y-auto p-3 wrap-anywhere whitespace-pre-wrap"
    >
      {title && <strong className="block pb-1 font-semibold">{title}</strong>}
      {body || <span className="text-muted-foreground">{gt`Write a note…`}</span>}
    </div>
  );
}

function NoteEditor({
  node,
  actions,
  removedRef,
}: {
  node: GameCanvasNoteNode;
  actions: NodeActions;
  removedRef: RefObject<boolean>;
}) {
  const gt = useGT();
  const attach = useStableCallback((field: HTMLTextAreaElement) => {
    removedRef.current = false;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    // However the editing ends, even with the panel, what was typed is kept, unless it is thrown away.
    return () => {
      if (removedRef.current || field.value === node.body) return;
      actions.onWrite(node, field.value, field.scrollHeight);
    };
  });
  return (
    <>
      {node.title && <strong className="block px-3 pt-3 font-semibold">{node.title}</strong>}
      <textarea
        ref={attach}
        dir="auto"
        aria-label={gt`Note text`}
        placeholder={gt`Write a note…`}
        defaultValue={node.body}
        maxLength={64_000}
        className="field-sizing-content w-full resize-none rounded-[inherit] bg-inherit p-3 outline-none wrap-anywhere"
        style={{ minHeight: rem(node.height - 2) }}
        onBlur={actions.onEndEditing}
      />
    </>
  );
}

function FrameTitle({
  node,
  editing,
  actions,
}: {
  node: GameCanvasNode;
  editing: boolean;
  actions: NodeActions;
}) {
  const gt = useGT();
  const attach = useStableCallback((field: HTMLInputElement) => {
    field.select();
    return () => {
      const title = field.value.trim();
      if (title !== node.title) actions.onPatch?.(node, { title });
    };
  });
  const place = "absolute inset-x-0 -top-1.5 -translate-y-full text-sm font-medium";
  if (!editing) {
    return (
      <span dir="auto" className={cn(place, "cursor-pointer truncate")}>
        {node.title || gt`Untitled`}
      </span>
    );
  }
  return (
    <input
      ref={attach}
      dir="auto"
      autoFocus
      aria-label={gt`Title`}
      defaultValue={node.title}
      maxLength={200}
      className={cn(place, "rounded-sm bg-background outline-2 outline-ring")}
      onBlur={actions.onEndEditing}
    />
  );
}

function BoardAsset({
  node,
  asset,
  onOpen,
}: {
  node: GameCanvasAssetNode;
  asset: GameAssetEntry | null | undefined;
  onOpen: NodeActions["onOpen"];
}) {
  if (!asset) {
    return (
      <div className="grid min-h-0 flex-1 place-content-center justify-items-center gap-1.5 p-3 text-xs text-muted-foreground">
        {asset === null && <FileQuestionMark className="size-5" />}
        <span dir="ltr" className="text-center wrap-anywhere">
          {node.relativePath}
        </span>
      </div>
    );
  }
  const { frameGrid, height, pixelated = false, title, width } = node;
  const open = () => onOpen(node, asset);
  if (asset.kind === "audio") {
    return (
      <div className="my-auto w-full px-1.5" data-interactive>
        <SoundRow asset={asset} width={width - 12} onOpen={open} onSelect={open} />
      </div>
    );
  }
  return (
    <>
      <div
        className={cn(
          "relative min-h-0 flex-1",
          pixelated && "[&_img]:[image-rendering:pixelated]",
        )}
      >
        {frameGrid ? (
          <SpriteFrames asset={asset} grid={frameGrid} pixelated={pixelated} />
        ) : (
          <StoryTile
            result={{ asset, role: "made", variants: [] }}
            box={{ x: 0, y: 0, width: width - 2, height: height - CAPTION - 2 }}
            onOpen={open}
          />
        )}
      </div>
      <span
        dir="ltr"
        className="flex h-7 shrink-0 items-center px-2.5 text-xs text-muted-foreground"
      >
        <span className="truncate">{title || asset.name}</span>
      </span>
    </>
  );
}

/** What can be done with the selected node. Keeps the size it has on screen. */
function NodeBar({
  node,
  asset,
  editing,
  actions: { onPatch, onRemove, onSend },
  removedRef,
}: {
  node: GameCanvasNode;
  asset: GameAssetEntry | null | undefined;
  editing: boolean;
  actions: NodeActions;
  removedRef: RefObject<boolean>;
}) {
  const gt = useGT();
  const isColored = node.kind === "note" || node.kind === "frame";
  const isPixelated = node.kind === "asset" && node.pixelated === true;
  return (
    <div
      role="toolbar"
      aria-label={gt`Actions`}
      className={cn(
        "absolute start-0 flex origin-bottom-left scale-(--steady) items-center gap-0.5 rounded-lg border bg-popover p-0.5 shadow-sm/10 rtl:origin-bottom-right",
        node.kind === "frame" ? "bottom-[calc(100%+2rem)]" : "bottom-[calc(100%+0.375rem)]",
      )}
      onMouseDown={(event) => {
        // A color is picked without leaving the text.
        event.preventDefault();
      }}
    >
      {onPatch && isColored && (
        <span className="flex gap-1.5 px-1.5">
          {COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-pressed={node.color === color}
              aria-label={gt`Color ${{ color }}`}
              className="size-3.5 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:ring-2 aria-pressed:ring-foreground/70 aria-pressed:ring-inset"
              style={{ backgroundColor: color }}
              onClick={() => onPatch(node, { color: node.color === color ? null : color })}
            />
          ))}
        </span>
      )}
      {onPatch && asset?.kind === "image" && (
        <NodeAction
          label={gt`Sharp pixels`}
          pressed={isPixelated}
          onClick={() => onPatch(node, { pixelated: !isPixelated })}
        >
          <Grid2x2 />
        </NodeAction>
      )}
      {onSend && !editing && (node.kind === "note" || node.kind === "asset") && (
        <NodeAction label={gt`Send to chat`} onClick={() => onSend(node)}>
          <MessageSquarePlus />
        </NodeAction>
      )}
      {onRemove && (
        <NodeAction
          label={gt`Remove from the canvas`}
          onClick={() => {
            removedRef.current = true;
            onRemove(node);
          }}
        >
          <Trash2 />
        </NodeAction>
      )}
    </div>
  );
}

function NodeAction({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-xs"
          variant={pressed ? "secondary" : "ghost"}
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
        >
          {children}
        </Button>
      }
      label={label}
    />
  );
}
