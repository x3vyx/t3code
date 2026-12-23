/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { StudioPiece } from "@t3tools/contracts/studioPieces";
import { Images, Pause, Play } from "lucide-react";

import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import { openContextMenuFromKeyboard } from "~/contextMenuSource";
import { studioMediaUrl } from "~/state/gameStudio";
import { assetStatus, formatDuration, typicalRatio } from "../assets/assetModel";
import { AssetThumbnail } from "../assets/AssetThumbnail";
import { NewDot, StatusIcon, useIsNew } from "../assets/AssetTile";
import { GAP, useWidth } from "../assets/layout";
import { useSoundState } from "../assets/soundPlayer";
import { useStudio } from "../assets/studioContext";
import { useHoverPlay } from "../assets/useHoverPlay";
import type { TileSize } from "../assets/viewState";
import { usePieces } from "./piecesContext";
import { counted, setNameOf } from "./piecesModel";

const SCALE: Readonly<Record<TileSize, number>> = { small: 0.7, medium: 1, large: 1.5 };

/** Three in a narrow panel, as large as they fit, and more of them in a wide one or when tall. */
function columnsIn(width: number, size: TileSize, ratio: number) {
  const shape = Math.min(1, Math.sqrt(ratio));
  const wanted = Math.min(190, Math.max(128, width / 3.5)) * SCALE[size] * shape;
  return Math.max(2, Math.floor((width + GAP) / (wanted + GAP)));
}

/** The picture that stands for a piece. */
function PieceCover({
  piece: { cover, main },
  width,
  playing = false,
}: {
  piece: StudioPiece;
  width: number;
  playing?: boolean;
}) {
  // A drawing keeps its whole shape, while a video and a cover fill the tile.
  const fit = cover || main.kind === "video" ? "cover" : "contain";
  const shown = playing ? main : (cover ?? main);
  return <AssetThumbnail asset={shown} fit={fit} width={width} playing={playing} />;
}

/** Plays a song in place, and ends when another one starts. */
function PlayButton({ piece: { main, name } }: { piece: StudioPiece }) {
  const { media, sounds } = useStudio();
  const { playing } = useSoundState(sounds, main.relativePath);
  const Icon = playing ? Pause : Play;
  return (
    <Button
      size="icon-sm-pill"
      variant="media-close"
      aria-label={playing ? `Pause ${name}` : `Play ${name}`}
      disabled={!media}
      onClick={() => {
        if (playing || !media) sounds.pause();
        else {
          sounds.play(main, studioMediaUrl(media, "file", main.relativePath, main.modifiedAt), {});
        }
      }}
    >
      <Icon className="fill-current" />
    </Button>
  );
}

function PieceTile({
  piece,
  set,
  ratio,
  width,
}: {
  piece: StudioPiece;
  set: string | undefined;
  ratio: number;
  width: number;
}) {
  const { onShow } = usePieces();
  const { reviews, onContextMenu } = useStudio();
  const { main, modifiedAt, name, versions } = piece;
  const { hoverHandlers, playing, stopPlaying } = useHoverPlay(main);
  const isNew = useIsNew(main);
  const status = assetStatus(main, reviews.get(main.relativePath));
  const details = [...(set ? [set] : []), ...(versions > 1 ? [counted(versions, "version")] : [])];
  return (
    <li
      className="group/tile flex min-w-0 flex-col gap-1.5"
      {...hoverHandlers}
      onContextMenu={(event) => onContextMenu(main, event)}
    >
      <div className="relative">
        <button
          type="button"
          aria-label={name}
          className="relative block w-full cursor-pointer overflow-hidden rounded-lg bg-foreground/5 outline-none -outline-offset-2 outline-ring focus-visible:outline-2"
          style={{ aspectRatio: ratio }}
          onClick={() => {
            stopPlaying();
            onShow({ kind: "piece", id: piece.id });
          }}
          onKeyDown={openContextMenuFromKeyboard}
        >
          <PieceCover piece={piece} width={width} playing={playing} />
          {(main.sequence || main.durationSeconds !== undefined) && (
            <span className="absolute end-1.5 bottom-1.5 flex items-center gap-1 rounded bg-black/65 px-1 py-0.5 text-2xs leading-none text-white tabular-nums">
              {main.sequence && <Images className="size-3" />}
              {main.sequence ? main.sequence.count : formatDuration(main.durationSeconds!)}
            </span>
          )}
        </button>
        {main.kind === "audio" && (
          <span className="absolute start-1.5 bottom-1.5">
            <PlayButton piece={piece} />
          </span>
        )}
        {status && <StatusIcon status={status} className="absolute end-1.5 top-1.5" />}
      </div>
      <div className="flex min-w-0 flex-col px-0.5 text-xs">
        <span className="flex min-w-0 items-center gap-1.5">
          {isNew && <NewDot />}
          <span className="truncate font-medium" dir="auto">
            {name}
          </span>
        </span>
        <span className="truncate text-muted-foreground" dir="auto">
          {details.length > 0 ? details.join(" · ") : <RelativeTime timestamp={modifiedAt} />}
        </span>
      </div>
    </li>
  );
}

/** Pieces in rows of one shape: the shape their pictures typically have. */
export function PieceGrid({
  pieces,
  rows,
  isOneSet = false,
}: {
  pieces: ReadonlyArray<StudioPiece>;
  /** No more than this many. */
  rows?: number;
  /** The heading above has the name of their set. */
  isOneSet?: boolean;
}) {
  const { home, tileSize } = usePieces();
  const { width, ref } = useWidth();
  const ratio = Math.min(
    16 / 9,
    Math.max(3 / 4, typicalRatio(pieces.map(({ cover, main }) => cover ?? main))),
  );
  const columns = columnsIn(width, tileSize, ratio);
  const shown = rows === undefined ? pieces : pieces.slice(0, rows * columns);
  return (
    <ul
      ref={ref}
      className="grid gap-y-3.5"
      style={{ columnGap: GAP, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {width > 0 &&
        shown.map((piece) => (
          <PieceTile
            key={piece.id}
            piece={piece}
            set={isOneSet ? undefined : setNameOf(piece, home)}
            ratio={ratio}
            width={(width - GAP * (columns - 1)) / columns}
          />
        ))}
    </ul>
  );
}
