import type { GameAssetEntry, GameReviewNote } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { Crop, Grid3x3, PenLine } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import type { StudioMedia } from "~/state/gameStudio";
import { isWebPicture } from "~/state/studioMedia";
import { CropTool } from "./CropTool";
import { NotePins, type Point } from "./NotePins";
import { Picture } from "./Picture";
import { SpriteTool } from "./SpriteTool";
import { StageControls, StageFrame } from "./StageFrame";
import { ZoomButtons, ZoomStage, type ZoomControl } from "./ZoomStage";
import type { Size } from "./zoom";

export interface StageProps {
  asset: GameAssetEntry;
  media: StudioMedia;
  zoom: ZoomControl;
  notes: ReadonlyArray<GameReviewNote>;
  /** The spot of the note being written. */
  draft: Point | null;
  /** Set while the user is choosing that spot. */
  onPick: ((point: Point) => void) | undefined;
  onSwipe: (direction: -1 | 1) => void;
}

export function ImageStage({
  asset,
  media,
  zoom,
  notes,
  draft,
  onPick,
  onSwipe,
  onDraw,
  onCreated,
}: StageProps & {
  onDraw: (() => void) | undefined;
  /** Opens a file made from this one. */
  onCreated: (asset: GameAssetEntry) => void;
}) {
  const gt = useGT();
  const stage = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"view" | "crop" | "sprite">("view");
  const [size, setSize] = useState<Size>(asset.dimensions ?? { width: 512, height: 512 });

  if (mode === "crop") {
    return (
      <CropTool
        asset={asset}
        media={media}
        size={size}
        onDone={() => setMode("view")}
        onCreated={onCreated}
      />
    );
  }
  if (mode === "sprite") {
    return (
      <SpriteTool
        asset={asset}
        media={media}
        size={size}
        onDone={() => setMode("view")}
        onCreated={onCreated}
      />
    );
  }
  return (
    <StageFrame
      controls={
        <StageControls>
          <ZoomButtons control={zoom} picture={size} stage={() => stage.current} />
          <span className="flex-1" />
          {onDraw && (
            <ToolButton
              label={gt({ context: "verb, draw on the picture" })`Draw`}
              icon={<PenLine />}
              onClick={onDraw}
            />
          )}
          {isWebPicture(asset.extension) && (
            <>
              <ToolButton
                label={gt`Sprite sheet`}
                icon={<Grid3x3 />}
                onClick={() => setMode("sprite")}
              />
              <ToolButton
                label={gt({ context: "verb, crop the picture" })`Crop`}
                icon={<Crop />}
                onClick={() => setMode("crop")}
              />
            </>
          )}
        </StageControls>
      }
    >
      <div ref={stage} className="absolute inset-0">
        <ZoomStage
          picture={size}
          control={zoom}
          onPick={onPick}
          onSwipe={onSwipe}
          overlay={<NotePins notes={notes} draft={draft} />}
        >
          <Picture asset={asset} media={media} onSize={setSize} />
        </ZoomStage>
      </div>
    </StageFrame>
  );
}

export function ToolButton({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <Button size="xs" variant="ghost-muted" title={label} onClick={onClick}>
      {icon}
      <span className="hidden @md/viewer:inline">{label}</span>
      <span className="sr-only @md/viewer:hidden">{label}</span>
    </Button>
  );
}
