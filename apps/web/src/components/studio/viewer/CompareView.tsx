import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { T, useGT } from "gt-react";
import { ArrowLeft, Check, Columns2, SquareSplitHorizontal, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";

import { Button } from "~/components/ui/button";
import { MiddleTruncate } from "~/components/ui/middle-truncate";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { studioMediaUrl, type StudioMedia } from "~/state/gameStudio";
import { useStudio } from "../assets/studioContext";
import type { AssetActions } from "../assets/useAssetActions";
import { Picture } from "./Picture";
import { PlaybackGroup, setMediaSound, useMediaPlayback, type Playback } from "./playback";
import { PlaybackBar, togglePlayback } from "./PlaybackBar";
import { playbackShortcuts, runShortcut } from "./shortcuts";
import { useMediaSettings } from "./useMediaSettings";
import { fitScale, type Size } from "./zoom";
import { useZoom, ZoomStage, type ZoomControl } from "./ZoomStage";

type Layout = "side" | "slider";

const FALLBACK: Size = { width: 16, height: 9 };

/** The number of columns that shows the pictures largest. */
function columnsFor(count: number, stage: Size, picture: Size) {
  const shownAt = (columns: number) =>
    fitScale(
      { width: stage.width / columns, height: stage.height / Math.ceil(count / columns) },
      picture,
    );
  let best = 1;
  for (let columns = 2; columns <= count; columns++) {
    if (shownAt(columns) > shownAt(best)) best = columns;
  }
  return best;
}

/** Two to four pictures or videos at the same place and moment, to see what differs. */
export function CompareView({
  assets,
  actions,
  onOpen,
  onClose,
}: {
  assets: ReadonlyArray<GameAssetEntry>;
  actions: AssetActions;
  onOpen: (asset: GameAssetEntry) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const { media } = useStudio();
  const zoom = useZoom();
  const settings = useMediaSettings();
  const [layout, setLayout] = useState<Layout>("side");
  const [split, setSplit] = useState(0.5);
  const [heard, setHeard] = useState(0);
  const [stage, setStage] = useState<Size | null>(null);
  const [group, setGroup] = useState<PlaybackGroup | null>(null);
  const members = useRef(new Map<number, Playback>());
  const video = assets[0]?.kind === "video";
  const { loop, rate, sound } = settings;

  const measure = (node: HTMLElement | null) => {
    if (!node) return;
    setStage({ width: node.clientWidth, height: node.clientHeight });
    return observeResize(node, ([entry]) => {
      const { width, height } = entry!.contentRect;
      setStage({ width, height });
    });
  };
  const join = useStableCallback((index: number, playback: Playback | null) => {
    if (playback) members.current.set(index, playback);
    else members.current.delete(index);
    const [lead, ...others] = assets.flatMap((_, at) => members.current.get(at) ?? []);
    setGroup(lead && others.length === assets.length - 1 ? new PlaybackGroup(lead, others) : null);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Holds the mounted videos to one clock.
  useEffect(() => {
    if (!group) return;
    const disconnect = group.connect();
    group.play();
    return disconnect;
  }, [group]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Hands the chosen speed to the shared clock.
  useEffect(() => {
    group?.setRate(rate);
    group?.setLoop(loop);
  }, [group, loop, rate]);
  const takeFocus = useStableCallback((node: HTMLElement | null) =>
    node?.focus({ preventScroll: true }),
  );

  const sliding = layout === "slider" && assets.length === 2;
  const columns =
    stage && !sliding ? columnsFor(assets.length, stage, assets[0]?.dimensions ?? FALLBACK) : 1;
  const rows = Math.ceil(assets.length / columns);
  const cellAt = (index: number) =>
    sliding
      ? { inset: 0, ...(index === 1 ? { clipPath: `inset(0 0 0 ${split * 100}%)` } : {}) }
      : {
          left: `${((index % columns) / columns) * 100}%`,
          top: `${(Math.floor(index / columns) / rows) * 100}%`,
          width: `${100 / columns}%`,
          height: `${100 / rows}%`,
        };

  return (
    <section
      ref={takeFocus}
      tabIndex={-1}
      aria-label={gt`Compare files`}
      aria-keyshortcuts="J L M Space , ."
      className="@container/viewer flex min-h-0 flex-1 flex-col outline-none"
      onKeyDown={(event) =>
        runShortcut(event, { ...playbackShortcuts(group, settings), Escape: onClose })
      }
    >
      <header className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
        <Button size="icon-sm" variant="ghost" aria-label={gt`Back`} onClick={onClose}>
          <ArrowLeft />
        </Button>
        <span className="flex-1 truncate px-1 font-medium">
          <T>Compare</T>
        </span>
        {assets.length === 2 && (
          <ToggleGroup
            aria-label={gt({ context: "how compared files are placed" })`Layout`}
            value={[layout]}
            onValueChange={([next]) => next && setLayout(next as Layout)}
          >
            <ToggleGroupItem value="side" aria-label={gt`Side by side`} title={gt`Side by side`}>
              <Columns2 />
            </ToggleGroupItem>
            <ToggleGroupItem value="slider" aria-label={gt`Slider`} title={gt`Slider`}>
              <SquareSplitHorizontal />
            </ToggleGroupItem>
          </ToggleGroup>
        )}
      </header>
      <div ref={measure} className="relative min-h-0 flex-1 overflow-hidden bg-black">
        {media &&
          assets.map((asset, index) => (
            <div
              key={`${asset.relativePath}\0${asset.modifiedAt}`}
              className="absolute p-px"
              style={cellAt(index)}
            >
              <ComparedPicture
                asset={asset}
                index={index}
                media={media}
                zoom={zoom}
                muted={sound.muted || heard !== index}
                volume={sound.volume}
                onPlayback={join}
                onPress={video && group ? () => togglePlayback(group) : undefined}
              />
              <Caption
                asset={asset}
                actions={actions}
                atEnd={sliding && index === 1}
                heard={video ? !sound.muted && heard === index : null}
                onHear={() => {
                  setHeard(index);
                  settings.setSound({ ...sound, muted: heard === index && !sound.muted });
                }}
                onOpen={() => onOpen(asset)}
              />
            </div>
          ))}
        {sliding && <Divider split={split} onChange={setSplit} />}
      </div>
      {group && (
        <PlaybackBar
          playback={group}
          rate={rate}
          loop={loop}
          sound={sound}
          onRate={settings.setRate}
          onLoop={settings.setLoop}
          onSound={settings.setSound}
        />
      )}
    </section>
  );
}

function ComparedPicture({
  asset,
  index,
  media,
  zoom,
  muted,
  volume,
  onPlayback,
  onPress,
}: {
  asset: GameAssetEntry;
  index: number;
  media: StudioMedia;
  zoom: ZoomControl;
  muted: boolean;
  volume: number;
  onPlayback: (index: number, playback: Playback | null) => void;
  onPress: (() => void) | undefined;
}) {
  const [size, setSize] = useState<Size>(asset.dimensions ?? FALLBACK);
  const { media: video, playback, ref } = useMediaPlayback<HTMLVideoElement>();
  const [src] = useState(() => studioMediaUrl(media, "file", asset.relativePath, asset.modifiedAt));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Lends the mounted video's playback to the group.
  useEffect(() => {
    if (!playback) return;
    onPlayback(index, playback);
    return () => onPlayback(index, null);
  }, [index, onPlayback, playback]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Volume is a property of the element that React does not set.
  useEffect(() => setMediaSound(video, volume), [video, volume]);
  return (
    <ZoomStage picture={size} control={zoom} onPress={onPress}>
      {asset.kind === "video" ? (
        <video
          ref={ref}
          src={src}
          muted={muted}
          playsInline
          preload="auto"
          aria-label={asset.name}
          className="absolute size-full"
          onLoadedMetadata={({ currentTarget: { videoWidth: width, videoHeight: height } }) => {
            if (width > 0 && height > 0) setSize({ width, height });
          }}
        />
      ) : (
        <Picture asset={asset} media={media} onSize={setSize} />
      )}
    </ZoomStage>
  );
}

function Caption({
  asset,
  actions,
  atEnd,
  heard,
  onHear,
  onOpen,
}: {
  asset: GameAssetEntry;
  actions: AssetActions;
  atEnd: boolean;
  /** Null where there is nothing to hear. */
  heard: boolean | null;
  onHear: () => void;
  onOpen: () => void;
}) {
  const gt = useGT();
  const { reviews } = useStudio();
  const approved = reviews.get(asset.relativePath)?.verdict === "approved";
  return (
    <div
      className={`absolute top-2 flex max-w-[calc(100%-1rem)] items-center gap-0.5 rounded-md bg-black/65 ps-2 text-xs text-white ${atEnd ? "end-2" : "start-2"}`}
    >
      <button
        type="button"
        className="min-w-0 cursor-pointer rounded-sm py-1 outline-none hover:underline focus-visible:underline"
        onClick={onOpen}
      >
        <MiddleTruncate value={asset.name} tail={14} />
      </button>
      {heard !== null && (
        <Button
          size="icon-xs"
          variant="media-action"
          aria-label={heard ? gt`Mute` : gt`Listen to this one`}
          title={heard ? gt`Mute` : gt`Listen to this one`}
          onClick={onHear}
        >
          {heard ? <Volume2 /> : <VolumeX />}
        </Button>
      )}
      {actions.canWrite && (
        <Button
          size="icon-xs"
          variant={approved ? "default" : "media-action"}
          aria-label={gt`Approve`}
          aria-pressed={approved}
          title={gt`Approve`}
          onClick={() => void actions.setVerdict([asset], approved ? null : "approved")}
        >
          <Check />
        </Button>
      )}
    </div>
  );
}

function Divider({ split, onChange }: { split: number; onChange: (split: number) => void }) {
  const gt = useGT();
  const move = (event: PointerEvent<HTMLElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
    onChange(Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)));
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      dir="ltr"
      aria-label={gt`Where one picture ends and the other starts`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(split * 100)}
      className="group absolute inset-y-0 z-10 w-8 -translate-x-1/2 cursor-ew-resize touch-none outline-none"
      style={{ left: `${split * 100}%` }}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={move}
      onKeyDown={(event) => {
        const step = { ArrowLeft: -0.02, ArrowRight: 0.02 }[event.key];
        if (step === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        onChange(Math.min(1, Math.max(0, split + step)));
      }}
    >
      <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white shadow-sm" />
      <span className="absolute top-1/2 left-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-black shadow group-focus-visible:bg-primary group-focus-visible:text-primary-foreground">
        <SquareSplitHorizontal className="size-4" />
      </span>
    </div>
  );
}
