import type { GameStoryResult } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { Eye, Images, Layers2 } from "lucide-react";
import { useRef, useState, type ComponentProps, type PointerEvent } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { openContextMenuFromKeyboard } from "~/contextMenuSource";
import { usePreparedConnection } from "~/state/session";
import { assetStatus, formatDuration, isMoving } from "../assets/assetModel";
import { AssetThumbnail } from "../assets/AssetThumbnail";
import { StatusIcon } from "../assets/AssetTile";
import { StudioContext, useStudio } from "../assets/studioContext";
import { placed, type Box } from "./geometry";

const HOVER_PLAY_DELAY_MS = 150;

/** A file outside the project has an address of its own. */
export function useResultMedia({ mediaUrl }: GameStoryResult) {
  const { environmentId, media } = useStudio();
  const connection = usePreparedConnection(environmentId);
  if (!mediaUrl) return media;
  const base =
    connection._tag === "Some" ? resolveAssetUrl(connection.value.httpBaseUrl, mediaUrl) : null;
  return base ? { base, previews: media?.previews ?? false } : null;
}

/** The picture of a result, wherever its file is. */
export function ResultThumbnail({
  result,
  ...props
}: { result: GameStoryResult } & Omit<ComponentProps<typeof AssetThumbnail>, "asset">) {
  const studio = useStudio();
  const media = useResultMedia(result);
  const thumbnail = <AssetThumbnail asset={result.asset} {...props} />;
  if (!result.mediaUrl) return thumbnail;
  return <StudioContext value={{ ...studio, media }}>{thumbnail}</StudioContext>;
}

const badge =
  "absolute flex items-center gap-1 rounded bg-black/65 px-1 py-0.5 text-2xs leading-none text-white tabular-nums [&_svg]:size-3";

/** A picture, video or model that a step made. */
export function StoryTile({
  result,
  box,
  more = 0,
  onOpen,
}: {
  result: GameStoryResult;
  box: Box;
  /** How many results have no tile. The last tile says so. */
  more?: number;
  onOpen: () => void;
}) {
  const gt = useGT();
  const { reviews, onContextMenu } = useStudio();
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { asset, mediaUrl, role, variants } = result;
  const { durationSeconds, name, sequence } = asset;
  const status = mediaUrl ? null : assetStatus(asset, reviews.get(asset.relativePath));
  return (
    <div
      className="absolute overflow-hidden rounded-lg bg-foreground/5"
      style={placed(box)}
      onPointerEnter={(event: PointerEvent) => {
        if (!isMoving(asset) || event.pointerType !== "mouse") return;
        timer.current = setTimeout(() => setPlaying(true), HOVER_PLAY_DELAY_MS);
      }}
      onPointerLeave={() => {
        clearTimeout(timer.current);
        setPlaying(false);
      }}
      onContextMenu={(event) => {
        event.stopPropagation();
        if (!mediaUrl) onContextMenu(asset, event);
      }}
    >
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            data-small={box.width < 90 || undefined}
            aria-label={name}
            className="group/thumb relative block size-full cursor-pointer overflow-hidden rounded-lg outline-none -outline-offset-2 outline-ring focus-visible:outline-2"
            onClick={onOpen}
            onKeyDown={openContextMenuFromKeyboard}
          />
        }
        label={name}
        side="bottom"
      >
        <ResultThumbnail result={result} fit="contain" width={box.width} playing={playing} />
        {more > 0 && (
          <span className="absolute inset-0 grid place-items-center bg-black/60 text-base font-medium text-white tabular-nums">
            +{more}
          </span>
        )}
      </SharedTooltipTrigger>
      {more === 0 && (sequence || durationSeconds !== undefined) && (
        <span className={`${badge} pointer-events-none end-1 bottom-1`}>
          {sequence && <Images />}
          {sequence ? sequence.count : formatDuration(durationSeconds!)}
        </span>
      )}
      {role === "seen" ? (
        <SharedTooltipTrigger
          render={
            <span
              role="img"
              aria-label={gt`The agent took this picture to check its work`}
              className={`${badge} start-1 bottom-1`}
            />
          }
          label={gt`The agent took this picture to check its work`}
        >
          <Eye />
        </SharedTooltipTrigger>
      ) : (
        variants.length > 0 && (
          <SharedTooltipTrigger
            render={
              <span
                role="img"
                aria-label={gt`Other sizes or qualities: ${{ count: variants.length }}`}
                className={`${badge} start-1 bottom-1`}
              />
            }
            label={gt`Other sizes or qualities: ${{ count: variants.length }}`}
          >
            <Layers2 />
            {variants.length + 1}
          </SharedTooltipTrigger>
        )
      )}
      {status && (
        <span className="absolute end-1 top-1 flex">
          <StatusIcon status={status} />
        </span>
      )}
    </div>
  );
}
