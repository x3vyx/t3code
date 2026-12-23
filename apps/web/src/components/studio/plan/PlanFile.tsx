import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import type { StudioPlanStep } from "@t3tools/contracts/studioPlan";
import { FileText, Pause, Play } from "lucide-react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { studioMediaUrl } from "~/state/gameStudio";
import { AssetThumbnail } from "../assets/AssetThumbnail";
import { useSoundState } from "../assets/soundPlayer";
import { useStudio } from "../assets/studioContext";
import { usePlanContext } from "./planContext";
import { fileName, filesOf, playTargetId } from "./planModel";

/** Whether a file has a picture to show in place of an icon. */
export const isPictured = (asset: GameAssetEntry | undefined) =>
  asset !== undefined &&
  (asset.kind === "image" || asset.kind === "video" || asset.kind === "model3d");

/** The first file of a step that is a picture. */
export function usePicture(paths: ReadonlyArray<string>) {
  const { files } = usePlanContext();
  return paths.map((path) => files.get(path)).find(isPictured);
}

/** Fills its place with a picture. Of a tall one that is its top, where the face is. */
export function Cover({ asset }: { asset: GameAssetEntry }) {
  const { dimensions } = asset;
  const isTall = dimensions !== undefined && dimensions.height > dimensions.width;
  return (
    <span data-small className={cn("group/thumb absolute inset-0", isTall && "*:object-top")}>
      <AssetThumbnail asset={asset} fit="cover" />
    </span>
  );
}

/** The picture of a step, when it has one. */
export function StepPicture({ step, className }: { step: StudioPlanStep; className: string }) {
  const picture = usePicture(filesOf(step));
  if (!picture) return null;
  return (
    <span className={cn("relative block overflow-hidden bg-foreground/5", className)}>
      <Cover asset={picture} />
    </span>
  );
}

const tile =
  "group/thumb relative block shrink-0 cursor-pointer overflow-hidden rounded-md bg-foreground/5 outline-none -outline-offset-2 outline-ring focus-visible:outline-2";

/** A small picture of a file, which opens it. A sound plays in place. */
export function PlanFile({ path, className }: { path: string; className?: string }) {
  const { files, onOpenFile } = usePlanContext();
  const asset = files.get(path);
  if (asset?.kind === "audio") return <SoundButton asset={asset} className={className} />;
  const isPlayable = playTargetId(path) !== undefined;
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          data-small
          aria-label={fileName(path)}
          className={cn(tile, className)}
          onClick={(event) => {
            event.stopPropagation();
            onOpenFile(path);
          }}
        />
      }
      label={fileName(path)}
    >
      {asset ? (
        <Cover asset={asset} />
      ) : (
        <span
          className={cn(
            "grid size-full place-items-center",
            isPlayable ? "bg-primary/12 text-primary" : "text-muted-foreground",
          )}
        >
          {isPlayable ? <Play className="size-4 fill-current" /> : <FileText className="size-4" />}
        </span>
      )}
    </SharedTooltipTrigger>
  );
}

function SoundButton({
  asset,
  className,
}: {
  asset: GameAssetEntry;
  className: string | undefined;
}) {
  const { onOpenFile } = usePlanContext();
  const { media, sounds } = useStudio();
  const { playing } = useSoundState(sounds, asset.relativePath);
  const { modifiedAt, name, relativePath } = asset;
  const Icon = playing ? Pause : Play;
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-only copy stays out of the translation files
          aria-label={playing ? `Pause ${name}` : `Play ${name}`}
          className={cn(tile, "text-muted-foreground hover:text-foreground", className)}
          onClick={(event) => {
            event.stopPropagation();
            if (playing || !media) sounds.pause();
            else {
              sounds.play(asset, studioMediaUrl(media, "file", relativePath, modifiedAt), {
                onUnsupported: () => onOpenFile(relativePath),
              });
            }
          }}
        />
      }
      label={name}
    >
      <span className="grid size-full place-items-center">
        <Icon className="size-3.5 fill-current" />
      </span>
    </SharedTooltipTrigger>
  );
}
