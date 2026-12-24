import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useState } from "react";

import { cancelDetachedImage } from "~/components/media/cancelDetachedImage";
import { cn } from "~/lib/utils";
import { studioMediaUrl, type StudioMedia } from "~/state/gameStudio";
import { isWebPicture, spriteUrl } from "~/state/studioMedia";
import { isSmallPicture } from "../assets/assetModel";
import { useStudio } from "../assets/studioContext";
import { Checkers, UnreadableNotice } from "./StageFrame";
import type { Size } from "./zoom";

const canHaveHoles = (extension: string) =>
  /^\.?(?:png|webp|gif|svg|avif|tga|exr|psd|ase|aseprite)$/iu.test(extension);

/** The picture itself over its small preview, which is on screen at once. */
export function Picture({
  asset,
  media,
  onSize,
}: {
  asset: GameAssetEntry;
  media: StudioMedia;
  onSize?: (size: Size) => void;
}) {
  const { pixelated } = useStudio();
  const { dimensions, durationSeconds, extension, modifiedAt, name, relativePath } = asset;
  // The address changes every hour, and a picture on screen has no reason to load again.
  const [urls] = useState(() => ({
    file: studioMediaUrl(media, "file", relativePath, modifiedAt),
    preview:
      durationSeconds === undefined
        ? studioMediaUrl(media, "preview", relativePath, modifiedAt)
        : spriteUrl(media, asset, "all"),
  }));
  const [state, setState] = useState<"loading" | "loaded" | "failed">(
    isWebPicture(extension) ? "loading" : "failed",
  );
  const [previewFailed, setPreviewFailed] = useState(false);
  const sharp = pixelated || isSmallPicture(asset) ? "[image-rendering:pixelated]" : "";
  if (state === "failed" && previewFailed) return <UnreadableNotice />;
  return (
    <>
      {canHaveHoles(extension) && <Checkers />}
      {state !== "loaded" && (
        <img
          src={urls.preview}
          alt=""
          draggable={false}
          className={cn("absolute size-full", sharp)}
          onLoad={({ currentTarget: image }) => {
            if (!dimensions) onSize?.({ width: image.naturalWidth, height: image.naturalHeight });
          }}
          onError={() => setPreviewFailed(true)}
        />
      )}
      {state !== "failed" && (
        <img
          ref={cancelDetachedImage}
          src={urls.file}
          alt={name}
          draggable={false}
          className={cn("absolute size-full", sharp, state === "loading" && "opacity-0")}
          onLoad={({ currentTarget: image }) => {
            setState("loaded");
            onSize?.({ width: image.naturalWidth, height: image.naturalHeight });
          }}
          onError={() => setState("failed")}
        />
      )}
    </>
  );
}
