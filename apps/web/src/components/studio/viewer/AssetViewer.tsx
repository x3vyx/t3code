import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import type {
  GameAssetEntry,
  GameReviewNote,
  GameSpriteMotion,
} from "@t3tools/contracts/gameStudio";
import { T, useGT, useMessages } from "gt-react";
import { ArrowLeft, ChevronLeft, ChevronRight, Ellipsis, Expand, Shrink } from "lucide-react";
import { lazy, Suspense, useRef, useState, type RefObject } from "react";

import { readMediaBlob } from "~/components/media/mediaContent";
import { Button } from "~/components/ui/button";
import { MiddleTruncate } from "~/components/ui/middle-truncate";
import { PortalContainerContext, usePortalContainer } from "~/components/ui/portal-container";
import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import {
  gameStudioEnvironment,
  readBase64,
  studioMediaUrl,
  type StudioMedia,
} from "~/state/gameStudio";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { pictureFile, pictureUrl, spriteUrl } from "~/state/studioMedia";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatTime } from "../assets/assetModel";
import { useStudio } from "../assets/studioContext";
import type { AssetActions, StudioChat } from "../assets/useAssetActions";
import type { AssetSource, OpenAsset } from "../assets/viewState";
import { Notice } from "../StudioControls";
import { DrawDialog, type Drawing } from "./DrawDialog";
import { enlargeToDraw } from "./enlargeToDraw";
import { ImageStage, type StageProps } from "./ImageStage";
import { ModelStage } from "./ModelStage";
import type { Playback } from "./playback";
import { ReviewPanel, type NotePlace } from "./ReviewPanel";
import { SequenceStage } from "./SequenceStage";
import { playbackShortcuts, runShortcut } from "./shortcuts";
import { SoundStage } from "./SoundStage";
import { SpriteStage } from "./SpriteStage";
import { StageFrame, UnreadableNotice } from "./StageFrame";
import { TextStage } from "./TextStage";
import { useFullScreen } from "./useFullScreen";
import { useMediaSettings, type MediaSettings } from "./useMediaSettings";
import { useNeighbors } from "./useNeighbors";
import { videoFrame } from "./videoFrame";
import { VideoStage, type Moments } from "./VideoStage";
import { useZoom } from "./ZoomStage";
import { FITTED } from "./zoom";

const FontViewer = lazy(() => import("~/components/files/FontViewer"));

const NO_NOTES: ReadonlyArray<GameReviewNote> = [];
const NO_PLACE: NotePlace = { point: null, picking: false };
/** Read by the chat, which otherwise takes every typed letter. */
const SHORTCUTS = "A C F J L M N Space , .";
/** What one request to the server can carry, as base64. */
const MAX_BASE64 = 32 * 1024 * 1024;

const isDrawable = (extension: string) =>
  /^\.?(?:png|jpe?g|webp|avif|bmp|gif|ase|aseprite)$/iu.test(extension);

export function AssetViewer({
  open,
  revision,
  actions,
  chat,
  onOpen,
  onClose,
  onCompare,
}: {
  open: OpenAsset;
  revision: string | null;
  actions: AssetActions;
  chat: StudioChat;
  onOpen: (asset: GameAssetEntry, source: AssetSource) => void;
  onClose: () => void;
  onCompare: (assets: ReadonlyArray<GameAssetEntry>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, cwd, media, reviews } = useStudio();
  const { relativePath } = open.asset;
  const details = useEnvironmentQuery(
    revisionedQuery(
      gameStudioEnvironment.assetDetails({ environmentId, input: { cwd, relativePath } }),
      revision,
    ),
  );
  const asset = details.data?.asset ?? open.asset;
  const review = reviews.get(relativePath);
  const versions = details.data?.versions ?? [];
  const { next, position, previous, total } = useNeighbors(open, revision);
  const settings = useMediaSettings();
  const zoom = useZoom();
  const screen = useFullScreen();
  const portal = usePortalContainer();
  const write = useAtomCommand(gameStudioEnvironment.writeAsset, { reportFailure: false });
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [place, setPlace] = useState(NO_PLACE);
  const [drawing, setDrawing] = useState<(Drawing & { readonly mention: string }) | null>(null);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const moments = useRef<Moments>(new Map());

  const report = (title: string, description: string | null) =>
    void toastManager.add({ type: "error", title, description });
  const go = (target: OpenAsset | null) => {
    if (!target) return;
    setPlace(NO_PLACE);
    zoom.onChange(FITTED);
    onOpen(target.asset, target.source);
  };
  /** Another version opens at the same moment and zoom, so what changed is easy to see. */
  const goToVersion = (version: GameAssetEntry | undefined) => {
    if (!version || version.relativePath === relativePath) return;
    if (playback) {
      moments.current.set(version.relativePath, {
        time: playback.time(),
        paused: playback.paused(),
      });
    }
    setPlace(NO_PLACE);
    onOpen(version, open.source);
  };
  const stepVersion = (step: -1 | 1) =>
    goToVersion(versions[versions.findIndex((v) => v.relativePath === relativePath) + step]);
  const afterDelete = () => (next ? go(next) : onClose());

  const startDrawing = (file: File, mention: string) =>
    setDrawing({ file, src: URL.createObjectURL(file), mention });
  const drawOnImage = async (frame?: number) => {
    if (!media) return;
    try {
      const picture = await readMediaBlob(
        frame === undefined ? pictureUrl(media, asset) : spriteUrl(media, asset, frame),
      );
      const where = frame === undefined ? "" : ` (frame ${frame + 1})`;
      startDrawing(pictureFile(asset, await enlargeToDraw(picture)), `@${relativePath}${where}`);
    } catch (cause) {
      report(gt`Could not open the picture`, thrownErrorMessage(cause, m));
    }
  };
  const frameName = (video: HTMLVideoElement) =>
    `${asset.name.slice(0, -asset.extension.length)}-${formatTime(video.currentTime, true).replaceAll(":", "m")}s`;
  const drawOnFrame = async (video: HTMLVideoElement) => {
    try {
      const at = formatTime(video.currentTime, true);
      startDrawing(
        await videoFrame(video, frameName(video), "image/jpeg"),
        `@${relativePath} (at ${at})`,
      );
    } catch (cause) {
      report(gt`Could not read this frame`, thrownErrorMessage(cause, m));
    }
  };
  const saveFrame = async (video: HTMLVideoElement) => {
    const name = frameName(video);
    try {
      let file = await videoFrame(video, name, "image/png");
      let base64Data = await readBase64(file);
      if (base64Data.length > MAX_BASE64) {
        file = await videoFrame(video, name, "image/jpeg");
        base64Data = await readBase64(file);
      }
      const path = asset.directory ? `${asset.directory}/${file.name}` : file.name;
      const result = await write({
        environmentId,
        input: { cwd, relativePath: path, base64Data, whenTaken: "replace" },
      });
      if (result._tag === "Failure") {
        report(gt`Could not save this frame`, formatEnvironmentQueryError(result.cause, m));
        return;
      }
      const saved = result.value.asset;
      const id = toastManager.add({
        type: "success",
        title: gt`Frame saved`,
        description: file.name,
        actionProps: {
          children: gt`Open`,
          onClick: () => {
            toastManager.close(id);
            onOpen(saved, { kind: "list", assets: [saved] });
          },
        },
      });
    } catch (cause) {
      report(gt`Could not read this frame`, thrownErrorMessage(cause, m));
    }
  };
  const closeDrawing = () => {
    if (drawing) URL.revokeObjectURL(drawing.src);
    setDrawing(null);
  };

  const toggleVerdict = (verdict: "approved" | "changes") => {
    if (actions.canWrite)
      void actions.setVerdict([asset], review?.verdict === verdict ? null : verdict);
  };
  const shortcuts = {
    ...playbackShortcuts(playback, settings),
    ArrowLeft: () => go(previous),
    ArrowRight: () => go(next),
    ArrowUp: () => stepVersion(-1),
    ArrowDown: () => stepVersion(1),
    a: () => toggleVerdict("approved"),
    c: () => toggleVerdict("changes"),
    n: () => noteInput.current?.focus(),
    f: () => void screen.toggle(),
    Delete: () => {
      if (actions.canWrite && !asset.sequence) void actions.deleteAsset(asset, afterDelete);
    },
    Escape: () => (place.picking ? setPlace(NO_PLACE) : onClose()),
  };
  // The tile that opened this is gone, and the keys should work without another click.
  const takeFocus = useStableCallback((node: HTMLElement | null) => {
    const active = node?.ownerDocument.activeElement;
    if (!active || active === node.ownerDocument.body) node?.focus({ preventScroll: true });
  });

  return (
    <section
      ref={takeFocus}
      tabIndex={-1}
      data-workspace-focus-default
      aria-label={asset.name}
      aria-keyshortcuts={SHORTCUTS}
      className="@container/viewer flex min-h-0 flex-1 flex-col outline-none"
      onKeyDown={(event) => runShortcut(event, shortcuts)}
    >
      <header className="flex h-10 shrink-0 items-center gap-0.5 border-b px-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Back to the files`}
          title={gt`Back to the files (Esc)`}
          onClick={onClose}
        >
          <ArrowLeft />
        </Button>
        <span className="min-w-0 flex-1 px-1 font-medium">
          <MiddleTruncate dir="ltr" value={asset.name} />
        </span>
        {position !== null && total > 1 && (
          <span dir="ltr" className="px-1 text-xs text-muted-foreground tabular-nums">
            {position.toLocaleString()} / {total.toLocaleString()}
          </span>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Previous file`}
          title={gt`Previous file (←)`}
          disabled={!previous}
          onClick={() => go(previous)}
        >
          <ChevronLeft />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Next file`}
          title={gt`Next file (→)`}
          disabled={!next}
          onClick={() => go(next)}
        >
          <ChevronRight />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Full screen`}
          title={gt`Full screen (F)`}
          onClick={() => void screen.toggle()}
        >
          <Expand />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`More actions`}
          onClick={(event) => void actions.showMenu(asset, event.nativeEvent, afterDelete)}
        >
          <Ellipsis />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col @2xl/viewer:flex-row">
        <PortalContainerContext value={screen.active ? (screen.element ?? portal) : portal}>
          <div
            ref={screen.ref}
            tabIndex={-1}
            className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background outline-none"
            onContextMenu={(event) => void actions.showMenu(asset, event.nativeEvent, afterDelete)}
          >
            {media && (
              <Stage
                key={`${relativePath}\0${asset.modifiedAt}`}
                asset={asset}
                media={media}
                frames={details.data?.frames ?? null}
                motion={details.data && (details.data.motion ?? null)}
                notes={review?.notes ?? NO_NOTES}
                draft={place.point}
                zoom={zoom}
                settings={settings}
                moments={moments}
                onPick={
                  place.picking
                    ? (point) => {
                        setPlace({ point, picking: false });
                        noteInput.current?.focus();
                      }
                    : undefined
                }
                onSwipe={(direction) => go(direction === 1 ? next : previous)}
                onPlayback={setPlayback}
                onDrawImage={chat.onAttachFile ? (frame) => void drawOnImage(frame) : undefined}
                onDrawFrame={chat.onAttachFile ? (video) => void drawOnFrame(video) : undefined}
                onSaveFrame={actions.canWrite ? (video) => void saveFrame(video) : undefined}
                onCreated={(created) => onOpen(created, { kind: "list", assets: [asset, created] })}
              />
            )}
            {screen.active && (
              <div className="absolute end-2 top-2">
                <Button
                  size="icon-sm"
                  variant="media-close"
                  aria-label={gt`Exit full screen`}
                  onClick={() => void screen.toggle()}
                >
                  <Shrink />
                </Button>
              </div>
            )}
          </div>
        </PortalContainerContext>
        <aside className="max-h-[45%] shrink-0 overflow-y-auto overscroll-contain border-t @2xl/viewer:max-h-none @2xl/viewer:w-72 @2xl/viewer:border-s @2xl/viewer:border-t-0 @4xl/viewer:w-80">
          <Notice message={details.error} />
          <ReviewPanel
            key={relativePath}
            asset={asset}
            review={review}
            versions={versions}
            texts={details.data?.texts ?? []}
            playback={asset.kind === "image" ? null : playback}
            actions={actions}
            place={place}
            noteInput={noteInput}
            onPlace={setPlace}
            onVersion={goToVersion}
            onCompare={onCompare}
          />
        </aside>
      </div>
      {media && asset.kind === "image" && <Preload assets={versions} media={media} />}
      {drawing && (
        <DrawDialog
          drawing={drawing}
          onClose={closeDrawing}
          onSave={async (edited) => {
            await chat.onAttachFile?.(async () => edited);
            chat.onInsertText?.(drawing.mention);
          }}
        />
      )}
    </section>
  );
}

function Stage({
  frames,
  motion,
  settings,
  moments,
  onPlayback,
  onDrawImage,
  onDrawFrame,
  onSaveFrame,
  onCreated,
  ...props
}: StageProps & {
  frames: ReadonlyArray<string> | null;
  /** Null for a file that does not move, and undefined until that is known. */
  motion: GameSpriteMotion | null | undefined;
  settings: MediaSettings;
  moments: RefObject<Moments>;
  onPlayback: (playback: Playback | null) => void;
  onDrawImage: ((frame?: number) => void) | undefined;
  onDrawFrame: ((video: HTMLVideoElement) => void) | undefined;
  onSaveFrame: ((video: HTMLVideoElement) => void) | undefined;
  onCreated: (asset: GameAssetEntry) => void;
}) {
  const { asset, media, notes, onSwipe, zoom } = props;
  const [failed, setFailed] = useState(false);
  if (failed) return <Unplayable asset={asset} media={media} />;
  if (asset.sequence) {
    return frames ? (
      <SequenceStage
        asset={asset}
        media={media}
        zoom={zoom}
        frames={frames}
        settings={settings}
        onSwipe={onSwipe}
        onPlayback={onPlayback}
      />
    ) : (
      <StageFrame dark>{null}</StageFrame>
    );
  }
  switch (asset.kind) {
    case "image":
      if (asset.durationSeconds !== undefined && motion !== null) {
        return motion ? (
          <SpriteStage
            {...props}
            motion={motion}
            settings={settings}
            onPlayback={onPlayback}
            onDraw={onDrawImage}
          />
        ) : (
          <StageFrame>{null}</StageFrame>
        );
      }
      return (
        <ImageStage
          {...props}
          onDraw={onDrawImage && isDrawable(asset.extension) ? () => onDrawImage() : undefined}
          onCreated={onCreated}
        />
      );
    case "video":
      return (
        <VideoStage
          {...props}
          settings={settings}
          moments={moments}
          onPlayback={onPlayback}
          onDraw={onDrawFrame}
          onSaveFrame={onSaveFrame}
          onFailed={() => setFailed(true)}
        />
      );
    case "audio":
      return (
        <SoundStage
          asset={asset}
          media={media}
          notes={notes}
          settings={settings}
          moments={moments}
          onPlayback={onPlayback}
          onFailed={() => setFailed(true)}
        />
      );
    case "model3d":
      return <ModelStage asset={asset} media={media} />;
    case "font":
      return (
        <StageFrame>
          <div className="absolute inset-0 flex flex-col">
            <Suspense fallback={null}>
              <FontViewer
                src={studioMediaUrl(media, "file", asset.relativePath, asset.modifiedAt)}
                name={asset.name}
              />
            </Suspense>
          </div>
        </StageFrame>
      );
    case "data":
      return /\.(?:tmx|tmj|atlas)$/iu.test(asset.name) ? (
        <TextStage asset={asset} media={media} />
      ) : (
        <StageFrame>
          <UnreadableNotice />
        </StageFrame>
      );
  }
}

/** A video or sound in a format browsers do not play: its picture, when one could be made. */
function Unplayable({ asset, media }: { asset: GameAssetEntry; media: StudioMedia }) {
  const video = asset.kind === "video";
  return (
    <StageFrame dark={video}>
      {video && (
        <img
          src={studioMediaUrl(media, "preview", asset.relativePath, asset.modifiedAt)}
          alt=""
          className="absolute inset-0 size-full object-contain opacity-40"
        />
      )}
      <p
        className={cn(
          "absolute inset-0 grid place-items-center p-6 text-center",
          video ? "text-white" : "text-muted-foreground",
        )}
      >
        <T>This format does not play here. Open it in another app from the menu.</T>
      </p>
    </StageFrame>
  );
}

/** Other versions of a picture, loaded ahead so going between them shows no gap. */
function Preload({ assets, media }: { assets: ReadonlyArray<GameAssetEntry>; media: StudioMedia }) {
  return assets
    .slice(-6)
    .map((asset) => <img key={asset.relativePath} hidden alt="" src={pictureUrl(media, asset)} />);
}
