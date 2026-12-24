import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { GameStudioError, type GameAssetEntry } from "@t3tools/contracts/gameStudio";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { readMediaBlob } from "~/components/media/mediaContent";
import { Button } from "~/components/ui/button";
import { gameStudioEnvironment, studioMediaUrl, type StudioMedia } from "~/state/gameStudio";
import { formatEnvironmentQueryError } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { useStudio } from "../assets/studioContext";
import { Notice } from "../StudioControls";
import { CropBox, type Rect } from "./CropBox";
import { OptionMenu } from "./OptionMenu";
import { Picture } from "./Picture";
import { StageControls, StageFrame } from "./StageFrame";
import type { Size } from "./zoom";
import { useZoom, ZoomStage } from "./ZoomStage";

const SHAPES = {
  free: null,
  "1:1": 1,
  "4:5": 4 / 5,
  "3:4": 3 / 4,
  "9:16": 9 / 16,
  "16:9": 16 / 9,
} as const;
type Shape = keyof typeof SHAPES;

const isStudioError = Schema.is(GameStudioError);

async function croppedBase64(url: string, box: Rect, type: string): Promise<string | null> {
  const bitmap = await createImageBitmap(
    await readMediaBlob(url),
    box.x,
    box.y,
    box.width,
    box.height,
  );
  const canvas = document.createElement("canvas");
  canvas.width = box.width;
  canvas.height = box.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  const data = canvas.toDataURL(type, 0.95);
  return data.startsWith(`data:${type}`) ? data.slice(data.indexOf(",") + 1) : null;
}

export function CropTool({
  asset,
  media,
  size,
  onDone,
  onCreated,
}: {
  asset: GameAssetEntry;
  media: StudioMedia;
  size: Size;
  onDone: () => void;
  onCreated: (asset: GameAssetEntry) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, cwd } = useStudio();
  const zoom = useZoom();
  const crop = useAtomCommand(gameStudioEnvironment.cropAsset, { reportFailure: false });
  const write = useAtomCommand(gameStudioEnvironment.writeAsset, { reportFailure: false });
  const [shape, setShape] = useState<Shape>("free");
  const [box, setBox] = useState<Rect>({ x: 0, y: 0, ...size });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changeShape = (next: Shape) => {
    setShape(next);
    const ratio = SHAPES[next];
    if (!ratio) return;
    const width = Math.min(size.width, size.height * ratio);
    const height = width / ratio;
    setBox({
      x: Math.round((size.width - width) / 2),
      y: Math.round((size.height - height) / 2),
      width: Math.round(width),
      height: Math.round(height),
    });
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    const { relativePath, extension } = asset;
    const dot = relativePath.length - extension.length;
    const type = /webp$/iu.test(extension)
      ? "image/webp"
      : /jpe?g$/iu.test(extension)
        ? "image/jpeg"
        : "image/png";
    // A browser writes these three. A copy of any other format is a PNG.
    const written = type === "image/png" ? ".png" : relativePath.slice(dot);
    const stem = `${relativePath.slice(0, dot)}-${box.width}x${box.height}`;
    if (/png$/iu.test(extension)) {
      const cropTo = (outputPath: string) =>
        crop({ environmentId, input: { cwd, relativePath, ...box, outputPath } });
      let result = await cropTo(`${stem}${written}`);
      // Another part of the picture may have been cut out at this size before.
      for (let copy = 2; result._tag === "Failure"; copy++) {
        const error = squashAtomCommandFailure(result);
        if (!isStudioError(error) || error.code !== "conflict") break;
        result = await cropTo(`${stem}-${copy}${written}`);
      }
      setBusy(false);
      if (result._tag === "Success") onCreated(result.value.asset);
      else setError(formatEnvironmentQueryError(result.cause, m));
      return;
    }
    const url = studioMediaUrl(media, "file", relativePath, asset.modifiedAt);
    const base64Data = await croppedBase64(url, box, type).catch(() => null);
    if (base64Data === null) {
      setBusy(false);
      setError(gt`This picture could not be cropped.`);
      return;
    }
    const result = await write({
      environmentId,
      input: { cwd, relativePath: `${stem}${written}`, base64Data, whenTaken: "rename" },
    });
    setBusy(false);
    if (result._tag === "Success") onCreated(result.value.asset);
    else setError(formatEnvironmentQueryError(result.cause, m));
  };

  return (
    <StageFrame
      controls={
        <>
          <Notice message={error} />
          <StageControls>
            <OptionMenu
              label={gt({ context: "proportions of the crop" })`Shape`}
              value={shape}
              options={(Object.keys(SHAPES) as Shape[]).map((value) => ({
                value,
                label: value === "free" ? gt`Any shape` : value,
              }))}
              onChange={changeShape}
            />
            <span dir="ltr" className="px-1 text-xs text-muted-foreground tabular-nums">
              {box.width}×{box.height}
            </span>
            <span className="flex-1" />
            <Button size="xs" variant="ghost" onClick={onDone}>
              <T>Cancel</T>
            </Button>
            <Button size="xs" disabled={busy} onClick={() => void save()}>
              <T>Save a copy</T>
            </Button>
          </StageControls>
        </>
      }
    >
      <ZoomStage
        picture={size}
        control={zoom}
        overlay={<CropBox box={box} size={size} ratio={SHAPES[shape]} onChange={setBox} />}
      >
        <Picture asset={asset} media={media} />
      </ZoomStage>
    </StageFrame>
  );
}
