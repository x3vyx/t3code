/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import type { GameStudioPieceReadResult, StudioPiece } from "@t3tools/contracts/studioPieces";
import { Check, Columns2, CopyPlus, Eraser, FolderOpen, Play } from "lucide-react";
import { useState, type ReactNode } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "~/components/ui/empty";
import { MiddleTruncate } from "~/components/ui/middle-truncate";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Skeleton } from "~/components/ui/skeleton";
import { useFileContextMenu } from "~/fileContextMenu";
import { formatBytes } from "~/lib/formatBytes";
import { cn } from "~/lib/utils";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { useEnvironmentQuery } from "~/state/query";
import { isMostlySound } from "../assets/assetModel";
import { AssetShelf } from "../assets/AssetShelf";
import { AssetThumbnail } from "../assets/AssetThumbnail";
import { useWidth } from "../assets/layout";
import { NearbyText } from "../assets/NearbyText";
import { SoundRow } from "../assets/SoundRow";
import { useStudio } from "../assets/studioContext";
import { useHoverPlay } from "../assets/useHoverPlay";
import { Page } from "./Page";
import { usePieces } from "./piecesContext";
import {
  anotherPrompt,
  draftKey,
  draftsOf,
  factsOf,
  setNameOf,
  sizeLabel,
  sizeOf,
} from "./piecesModel";
import { PieceStory } from "./PieceStory";

type Version = GameStudioPieceReadResult["versions"][number];

const MOST_COMPARED = 4;
const OTHER_ROWS = 2;

const canCompare = (versions: ReadonlyArray<Version>) =>
  versions.length > 1 &&
  versions.every(
    ({ file }) =>
      file.kind === versions[0]!.file.kind && (file.kind === "image" || file.kind === "video"),
  );

/** The final version, as large as the panel lets it be. */
function MainPicture({ read, onOpen }: { read: GameStudioPieceReadResult; onOpen: () => void }) {
  const { onContextMenu } = useStudio();
  const { cover, main } = read.piece;
  const { hoverHandlers, playing } = useHoverPlay(main);
  const isVideo = main.kind === "video";
  const shown = isVideo ? main : (cover ?? main);
  const { dimensions } = shown;
  return (
    <button
      type="button"
      aria-label={`Open ${main.name}`}
      className={cn(
        "group/main relative flex max-h-[55vh] w-full cursor-pointer justify-center overflow-hidden rounded-xl outline-none -outline-offset-2 outline-ring focus-visible:outline-2",
        isVideo ? "bg-black" : "bg-foreground/5",
      )}
      style={{
        aspectRatio: dimensions ? Math.max(1, dimensions.width / dimensions.height) : 16 / 9,
      }}
      onClick={onOpen}
      onContextMenu={(event) => onContextMenu(main, event)}
      {...hoverHandlers}
    >
      <AssetThumbnail asset={shown} fit="contain" width={480} playing={playing} />
      {isVideo && !playing && (
        <span className="absolute inset-0 grid place-items-center">
          <span className="grid size-12 place-items-center rounded-full bg-black/60 text-white ring-1 ring-white/25 transition-transform group-hover/main:scale-105 motion-reduce:transition-none">
            <Play className="size-5 translate-x-0.5 fill-current" />
          </span>
        </span>
      )}
    </button>
  );
}

/** A song as a player shows it: the cover, and beside it what it is and how it sounds. */
function Song({
  piece: { cover, main },
  onOpen,
  children,
}: {
  piece: StudioPiece;
  onOpen: () => void;
  children: ReactNode;
}) {
  const { onContextMenu } = useStudio();
  const { onOpen: onOpenAsset } = usePieces();
  const { width, ref } = useWidth();
  return (
    <div className="flex flex-col gap-4 @lg:flex-row @lg:items-center @lg:gap-5">
      {cover && (
        <button
          type="button"
          aria-label={`Open ${cover.name}`}
          className="group/thumb relative aspect-square w-full max-w-56 shrink-0 cursor-pointer overflow-hidden rounded-xl bg-foreground/5 shadow-lg outline-none -outline-offset-2 outline-ring focus-visible:outline-2"
          onClick={() => onOpenAsset(cover, { kind: "list", assets: [cover] })}
          onContextMenu={(event) => onContextMenu(cover, event)}
        >
          <AssetThumbnail asset={cover} fit="cover" width={224} />
        </button>
      )}
      <div ref={ref} className="flex min-w-0 flex-1 flex-col gap-3">
        {children}
        <div className="h-13">
          <SoundRow asset={main} width={width} onOpen={onOpen} onSelect={onOpen} />
        </div>
      </div>
    </div>
  );
}

function VersionRow({
  version: { file, sizes },
  isMain,
  isApproved,
  onOpen,
  onMakeFinal,
}: {
  version: Version;
  isMain: boolean;
  isApproved: boolean;
  onOpen: (file: GameAssetEntry) => void;
  onMakeFinal: (() => void) | undefined;
}) {
  const { onContextMenu } = useStudio();
  return (
    <li
      className="flex min-w-0 items-center gap-3 py-2"
      onContextMenu={(event) => onContextMenu(file, event)}
    >
      <button
        type="button"
        data-small
        aria-label={`Open ${file.name}`}
        className="group/thumb relative h-12 w-20 shrink-0 cursor-pointer overflow-hidden rounded-md bg-foreground/5 outline-none -outline-offset-2 outline-ring focus-visible:outline-2"
        onClick={() => onOpen(file)}
      >
        <AssetThumbnail asset={file} fit="cover" width={80} />
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-xs">
        <span className="flex min-w-0 text-sm">
          <MiddleTruncate dir="ltr" value={file.name} />
        </span>
        <span className="truncate text-muted-foreground">
          <span dir="ltr">{factsOf(file)}</span>
          {" · "}
          <RelativeTime timestamp={file.modifiedAt} />
        </span>
        {sizes.length > 0 && (
          <span className="flex flex-wrap items-center gap-1 pt-0.5">
            <span className="text-muted-foreground">Also in</span>
            {sizes.map((size) => (
              <SharedTooltipTrigger
                key={size.relativePath}
                label={`${size.name} · ${factsOf(size)}`}
                render={<Button size="micro" variant="outline" onClick={() => onOpen(size)} />}
              >
                {sizeLabel(size, file)}
              </SharedTooltipTrigger>
            ))}
          </span>
        )}
      </div>
      {isMain && isApproved ? (
        <Badge variant="success">
          <Check />
          Final
        </Badge>
      ) : isMain ? (
        <Badge variant="secondary">Newest</Badge>
      ) : null}
      {onMakeFinal && !(isMain && isApproved) && (
        <SharedTooltipTrigger
          label="Make this the final one"
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={`Make ${file.name} the final one`}
              onClick={onMakeFinal}
            />
          }
        >
          <Check />
        </SharedTooltipTrigger>
      )}
    </li>
  );
}

function Versions({ read }: { read: GameStudioPieceReadResult }) {
  const { reviews } = useStudio();
  const { actions, onCompare, onOpen } = usePieces();
  const { versions } = read;
  const files = versions.map(({ file }) => file);
  const isApproved = ({ relativePath }: GameAssetEntry) =>
    reviews.get(relativePath)?.verdict === "approved";
  /** Only one can be final, so the one before it gives that up. */
  const makeFinal = async (file: GameAssetEntry) => {
    await actions.setVerdict(
      files.filter((other) => other !== file && isApproved(other)),
      null,
    );
    await actions.setVerdict([file], "approved");
  };
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex h-7 items-center gap-2">
        <h3 className="text-sm font-semibold">Versions</h3>
        <span className="flex-1" />
        {canCompare(versions) && (
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => onCompare(files.slice(0, MOST_COMPARED))}
          >
            <Columns2 />
            Compare
          </Button>
        )}
      </div>
      <ul className="divide-y">
        {versions.map((version, index) => (
          <VersionRow
            key={version.file.relativePath}
            version={version}
            isMain={index === 0}
            isApproved={isApproved(version.file)}
            onOpen={(file) =>
              onOpen(file, { kind: "list", assets: files.includes(file) ? files : [file] })
            }
            onMakeFinal={actions.canWrite ? () => void makeFinal(version.file) : undefined}
          />
        ))}
      </ul>
    </div>
  );
}

/** The drafts a piece came from, or that its whole set came from. */
function PieceDrafts({ read }: { read: GameStudioPieceReadResult }) {
  const { onShow, storage } = usePieces();
  const drafts = storage ? draftsOf(storage, read.piece) : [];
  if (drafts.length === 0) return null;
  const { name, piece } = drafts[0]!.finished!;
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card/60 p-3.5 text-xs">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium">
          {formatBytes(sizeOf(drafts))} of drafts led to {piece ? "it" : <bdi>{name}</bdi>}
        </span>
        <span className="truncate text-muted-foreground" dir="ltr">
          {drafts.map(draftKey).join(", ")}
        </span>
      </div>
      <Button size="xs" variant="outline" onClick={() => onShow({ kind: "cleanUp" })}>
        <Eraser />
        Clean up
      </Button>
    </div>
  );
}

function PieceDetails({ read }: { read: GameStudioPieceReadResult }) {
  const { environmentId, cwd } = useStudio();
  const { home, onAsk, onOpen, revision, tileSize, verdicts } = usePieces();
  const { width, ref } = useWidth();
  const files = useFileContextMenu(environmentId);
  const [isWhole, setIsWhole] = useState(false);
  const { moreOthers, piece, texts, versions } = read;
  const { cover, main } = piece;
  const isSong = main.kind === "audio";
  const others = read.others.filter(
    ({ relativePath }) => !isSong || relativePath !== cover?.relativePath,
  );
  const story = useEnvironmentQuery(
    revisionedQuery(studio.pieceStory({ environmentId, input: { cwd, id: piece.id } }), revision, {
      detail: verdicts,
    }),
  );
  const openMain = () =>
    onOpen(main, { kind: "list", assets: versions.map((version) => version.file) });
  const folder = read.folders[0] ?? main.directory;
  const set = setNameOf(piece, home);
  const hasVersions = versions.length > 1 || versions[0]!.sizes.length > 0;
  const about = (
    <div className="flex flex-col gap-0.5">
      <h2 className="text-lg font-semibold text-pretty wrap-anywhere" dir="auto">
        {piece.name}
      </h2>
      <p className="text-xs text-muted-foreground">
        {set && (
          <>
            <bdi>{set}</bdi>
            {" · "}
          </>
        )}
        <span dir="ltr">{factsOf(main)}</span>
        {" · "}
        <RelativeTime timestamp={main.modifiedAt} />
      </p>
    </div>
  );
  return (
    <div className="grid gap-6 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        {isSong ? (
          <Song piece={piece} onOpen={openMain}>
            {about}
          </Song>
        ) : (
          <>
            <MainPicture read={read} onOpen={openMain} />
            {about}
          </>
        )}
        <div className="flex flex-wrap gap-1.5">
          {onAsk && (
            <Button size="sm" onClick={() => onAsk(anotherPrompt(read))}>
              <CopyPlus />
              Make another one like this
            </Button>
          )}
          {files.capabilities.revealLabel && folder && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void files.activate("reveal-in-folder", {
                  environmentId,
                  filePath: folder,
                  workspaceRoot: cwd,
                  isDirectory: true,
                })
              }
            >
              <FolderOpen />
              Open its folder
            </Button>
          )}
        </div>
        {hasVersions && <Versions read={read} />}
        <div ref={ref}>
          {others.length > 0 && (
            <AssetShelf
              title={isMostlySound(others) ? "Its other sounds" : "Also in its folder"}
              detail={(others.length + moreOthers).toLocaleString()}
              count={others.length}
              assets={others}
              width={width}
              tileSize={tileSize}
              rows={isWhole ? others.length : OTHER_ROWS}
              onOpen={(asset) => onOpen(asset, { kind: "list", assets: others })}
              onOpenAll={isWhole ? undefined : () => setIsWhole(true)}
            />
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <PieceStory
          read={read}
          story={story.data ?? (story.error ? { steps: [], left: 0, madeWith: [] } : null)}
        />
        {texts.length > 0 && (
          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="text-sm font-semibold">Texts</h3>
            {texts.map((text) => (
              <NearbyText key={text.relativePath} text={text} />
            ))}
          </div>
        )}
        <PieceDrafts read={read} />
      </div>
    </div>
  );
}

/** One video, song or character: the final version, the ones before it, and how it came to be. */
export function PiecePage({ id }: { id: string }) {
  const { environmentId, cwd } = useStudio();
  const { home, revision, verdicts } = usePieces();
  const { data, failure, isPending } = useEnvironmentQuery(
    revision === null
      ? null
      : revisionedQuery(studio.readPiece({ environmentId, input: { cwd, id } }), revision, {
          detail: verdicts,
        }),
  );
  return (
    <Page
      page={{ kind: "piece", id }}
      title={(data && setNameOf(data.piece, home)) ?? "Finished"}
      label={data?.piece.name ?? "Piece"}
      isReady={data !== null}
    >
      {data ? (
        <PieceDetails key={data.piece.id} read={data} />
      ) : failure && !isPending ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>This piece is not here any more</EmptyTitle>
            <EmptyDescription>It was moved, renamed or deleted.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-4" aria-busy>
          <Skeleton shape="card" className="aspect-video" />
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-8 w-64" />
        </div>
      )}
    </Page>
  );
}
