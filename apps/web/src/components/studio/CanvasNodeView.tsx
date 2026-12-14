import type {
  EnvironmentId,
  GameCanvasAssetNode,
  GameCanvasNode,
  GameCanvasNodePatch,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ExternalLink, Pencil } from "lucide-react";
import { useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { useWorkspaceAssetUrl } from "~/state/gameStudio";
import { GameServerCard } from "./GameServerPanel";
import { SpritePreview } from "./ImageInspector";
import { Model3dPreview } from "./Model3dPreview";
import { Tool } from "./StudioControls";

interface ViewProps {
  node: GameCanvasNode;
  environmentId: EnvironmentId;
  cwd: string;
  selected: boolean;
  writable: boolean;
  onPatch: (patch: GameCanvasNodePatch) => void;
  onOpenAssetFile?: ((path: string) => void) | undefined;
  onOpenGamePreview?: ((url?: string) => void) | undefined;
}

function AssetContent({
  node,
  environmentId,
  cwd,
  onPatch,
  writable,
}: ViewProps & { node: GameCanvasAssetNode }) {
  const [showModel, setShowModel] = useState(false);
  const url = useWorkspaceAssetUrl(environmentId, cwd, node.relativePath);
  if (!url)
    return <p className="p-2">{url === null ? <T>Preview unavailable</T> : <T>Loading…</T>}</p>;
  switch (node.assetKind) {
    case "image":
      return (
        <>
          {node.frameGrid ? (
            <SpritePreview grid={node.frameGrid} url={url} pixelated={!!node.pixelated} />
          ) : (
            <img
              src={url}
              alt={node.title}
              draggable={false}
              className="min-h-0 w-full flex-1 object-contain"
              style={{ imageRendering: node.pixelated ? "pixelated" : "auto" }}
            />
          )}
          <div className="p-1">
            <Button
              size="micro"
              variant={node.pixelated ? "secondary" : "ghost"}
              aria-pressed={node.pixelated ?? false}
              disabled={!writable}
              onClick={() => onPatch({ pixelated: !node.pixelated })}
            >
              <T>Pixelated</T>
            </Button>
          </div>
        </>
      );
    case "audio":
      return (
        <audio
          className="m-auto w-full"
          controls
          preload="metadata"
          muted={node.muted}
          loop={node.loop}
          src={url}
        />
      );
    case "video":
      return (
        <video
          className="size-full"
          controls
          preload="metadata"
          muted={node.muted}
          loop={node.loop}
          src={url}
        />
      );
    case "model3d":
      return (
        <div data-interactive className="grid gap-1 p-2">
          <Button size="compact" variant="outline" onClick={() => setShowModel(!showModel)}>
            <Badge variant="secondary">3D</Badge>
            {showModel ? <T>Close preview</T> : <T>Quick preview</T>}
          </Button>
          {showModel && <Model3dPreview url={url} relativePath={node.relativePath} />}
        </div>
      );
    default:
      return <p className="break-all p-2">{node.relativePath}</p>;
  }
}

const swatches = ["#e8ad30", "#5aa6e8", "#54bb93", "#c692eb", "#dc7c7c"];

export function CanvasNodeView(props: ViewProps) {
  const {
    node,
    environmentId,
    cwd,
    selected,
    writable,
    onPatch,
    onOpenAssetFile,
    onOpenGamePreview,
  } = props;
  const gt = useGT();
  const frame = node.kind === "frame";
  const color = frame || node.kind === "note" ? node.color : undefined;
  const [editing, setEditing] = useState(false);
  return (
    <div
      data-node={node.id}
      className={cn(
        "absolute flex cursor-grab flex-col rounded-lg border text-xs shadow-sm",
        frame ? "border-dashed bg-muted/30" : "bg-card",
        selected && "ring-2 ring-primary",
      )}
      style={{
        left: node.x,
        top: node.y,
        width: node.width,
        height: node.height,
        zIndex: (frame ? 0 : 2000) + Math.max(-900, Math.min(900, node.zIndex ?? 0)),
        borderColor: color,
        backgroundColor: color
          ? "color-mix(in srgb, " + color + " 14%, " + (frame ? "transparent" : "var(--card)") + ")"
          : undefined,
      }}
    >
      <div className="flex shrink-0 items-center gap-1 px-2 py-1.5">
        {editing ? (
          <input
            autoFocus
            aria-label={gt`Node title`}
            className="min-w-0 flex-1 bg-transparent font-medium outline-none"
            defaultValue={node.title}
            maxLength={200}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                e.currentTarget.value = node.title;
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => {
              setEditing(false);
              if (e.currentTarget.value !== node.title) onPatch({ title: e.currentTarget.value });
            }}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate font-medium">{node.title || gt`Untitled`}</span>
        )}
        {writable && selected && !editing && (
          <Tool label={gt`Rename node`} onClick={() => setEditing(true)}>
            <Pencil />
          </Tool>
        )}
        {node.createdBy === "agent" && (
          <Badge size="sm" variant="info">
            <T>Agent</T>
          </Badge>
        )}
        {node.kind === "asset" && onOpenAssetFile && (
          <Tool label={gt`Open File`} onClick={() => onOpenAssetFile(node.relativePath)}>
            <ExternalLink />
          </Tool>
        )}
      </div>
      {node.kind === "note" && (
        <>
          <textarea
            key={node.body}
            aria-label={gt`Note text`}
            readOnly={!writable}
            defaultValue={node.body}
            maxLength={64000}
            placeholder={gt`Write a note…`}
            className="min-h-0 w-full flex-1 resize-none bg-transparent px-2 outline-none"
            onBlur={(e) => {
              if (e.currentTarget.value !== node.body) onPatch({ body: e.currentTarget.value });
            }}
          />
          {writable && (
            <div className="flex gap-2 p-2">
              {swatches.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  aria-pressed={color === swatch}
                  aria-label={swatch}
                  className="size-3 cursor-pointer rounded-full aria-pressed:ring-1 aria-pressed:ring-foreground aria-pressed:ring-inset"
                  style={{ backgroundColor: swatch }}
                  onClick={() => onPatch({ color: color === swatch ? null : swatch })}
                />
              ))}
            </div>
          )}
        </>
      )}
      {node.kind === "asset" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto">
          {node.assetKind === "data" || node.assetKind === "font" ? (
            <p className="break-all p-2">{node.relativePath}</p>
          ) : (
            <AssetContent {...props} node={node} />
          )}
        </div>
      )}
      {node.kind === "game" && (
        <div className="min-h-0 overflow-auto">
          <GameServerCard environmentId={environmentId} cwd={cwd} onOpen={onOpenGamePreview} />
        </div>
      )}
      {writable && (
        <>
          <span
            data-input={node.id}
            aria-label={gt`Input`}
            className="absolute top-1/2 left-0 size-4 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-primary bg-background"
          />
          <span
            data-output={node.id}
            aria-label={gt`Drag to connect`}
            className="absolute top-1/2 right-0 size-4 translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-background bg-primary"
          />
          <span
            data-resize
            aria-label={gt`Resize`}
            className="absolute right-0 bottom-0 size-4 cursor-nwse-resize rounded-br-md border-r-2 border-b-2 border-muted-foreground"
          />
        </>
      )}
    </div>
  );
}
