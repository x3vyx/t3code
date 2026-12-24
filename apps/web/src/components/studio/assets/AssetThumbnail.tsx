import type { GameAssetEntry, GameAssetKind } from "@t3tools/contracts/gameStudio";
import { AudioLines, Box, FileJson, Film, ImageIcon, Type } from "lucide-react";
import { useState } from "react";

import { cancelDetachedImage } from "~/components/media/cancelDetachedImage";
import { cn } from "~/lib/utils";
import { studioMediaUrl } from "~/state/gameStudio";
import { spriteUrl } from "~/state/studioMedia";
import { isMoving, isSmallPicture } from "./assetModel";
import { FontThumbnail } from "./FontThumbnail";
import { useModelPicture } from "./modelPictures";
import { useStudio } from "./studioContext";
import { usePeaks, Waveform } from "./Waveform";

const KIND_ICONS: Record<GameAssetKind, typeof ImageIcon> = {
  image: ImageIcon,
  audio: AudioLines,
  video: Film,
  model3d: Box,
  font: Type,
  data: FileJson,
};

export type ThumbnailFit = "contain" | "cover";

const fitClassName = { contain: "object-contain", cover: "object-cover" };

/** A preview is made on demand, and the server can be restarting or busy with a hundred others. */
const RETRIES = 2;
const RETRY_AFTER_MS = 1_500;

interface Retry {
  readonly url: string;
  readonly times: number;
  /** Until a retry is drawn, the file's icon stands in for the browser's broken picture. */
  readonly step: "waiting" | "loading" | "drawn";
}

/** The picture that stands for a file. `playing` swaps a video's still for the moving picture. */
export function AssetThumbnail({
  asset,
  fit,
  width = 160,
  playing = false,
}: {
  asset: GameAssetEntry;
  fit: ThumbnailFit;
  /** Only the waveform of a sound needs to know. */
  width?: number;
  playing?: boolean;
}) {
  const { media, pixelated } = useStudio();
  const [failure, setFailure] = useState<Retry | null>(null);
  const { kind, modifiedAt, relativePath, sequence } = asset;
  if (kind === "audio") return <SoundThumbnail asset={asset} width={width} />;
  if (kind === "model3d") return <ModelThumbnail asset={asset} />;
  if (kind === "font") {
    return <FontThumbnail asset={asset} fallback={<KindPlaceholder asset={asset} />} />;
  }

  const pictured = kind === "image" || kind === "video";
  // Without ffmpeg an image's preview is the image itself, but a video has no still.
  const hasStill = pictured && media !== null && (kind === "image" || media.previews);
  const url = hasStill
    ? studioMediaUrl(media, "preview", sequence?.coverPath ?? relativePath, modifiedAt)
    : null;
  const retry = failure?.url === url ? failure : null;
  // A sprite has holes, so its frames take the place of the still instead of covering it.
  const moving = playing && kind === "image" && isMoving(asset) && media !== null;
  return (
    <>
      {url && retry?.step !== "waiting" && (
        <img
          ref={cancelDetachedImage}
          key={`${url}#${retry?.times ?? 0}`}
          src={
            moving ? spriteUrl(media, asset, "all") : retry ? `${url}&retry=${retry.times}` : url
          }
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className={cn(
            "size-full",
            fitClassName[fit],
            (pixelated || isSmallPicture(asset)) && "[image-rendering:pixelated]",
            retry?.step === "loading" && "invisible absolute",
          )}
          onLoad={
            retry?.step === "loading" ? () => setFailure({ ...retry, step: "drawn" }) : undefined
          }
          onError={() => {
            if (moving) return;
            const next: Retry = { url, times: (retry?.times ?? 0) + 1, step: "waiting" };
            setFailure(next);
            if (next.times > RETRIES) return;
            setTimeout(
              () => setFailure((now) => (now === next ? { ...next, step: "loading" } : now)),
              RETRY_AFTER_MS * next.times,
            );
          }}
        />
      )}
      {(!url || (retry && retry.step !== "drawn")) && <KindPlaceholder asset={asset} />}
      {playing && kind === "video" && media && (
        <video
          src={studioMediaUrl(media, "file", relativePath, modifiedAt)}
          autoPlay
          muted
          loop
          playsInline
          aria-hidden
          className={cn("absolute inset-0 size-full", fitClassName[fit])}
        />
      )}
    </>
  );
}

function KindPlaceholder({ asset }: { asset: GameAssetEntry }) {
  const Icon = KIND_ICONS[asset.kind];
  return (
    <span className="flex size-full flex-col items-center justify-center gap-1.5 text-muted-foreground">
      <Icon className="size-6" strokeWidth={1.5} />
      <span
        dir="ltr"
        className="max-w-full truncate px-2 text-2xs uppercase group-data-small/thumb:hidden"
      >
        {asset.extension.replace(/^\./u, "")}
      </span>
    </span>
  );
}

function ModelThumbnail({ asset }: { asset: GameAssetEntry }) {
  const picture = useModelPicture(asset);
  if (!picture) return <KindPlaceholder asset={asset} />;
  return <img src={picture} alt="" draggable={false} className="size-full object-contain" />;
}

function SoundThumbnail({ asset, width }: { asset: GameAssetEntry; width: number }) {
  const peaks = usePeaks(asset);
  if (!peaks) return <KindPlaceholder asset={asset} />;
  return (
    <span className="flex size-full items-center px-3">
      <Waveform peaks={peaks} width={width - 24} progress={null} className="h-1/2 w-full" />
    </span>
  );
}
