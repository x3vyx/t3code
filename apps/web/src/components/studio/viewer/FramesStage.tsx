import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import type { StageProps } from "./ImageStage";
import { FramePlayback, type Playback } from "./playback";
import { PlaybackBar } from "./PlaybackBar";
import { Checkers, StageFrame } from "./StageFrame";
import type { MediaSettings } from "./useMediaSettings";
import { ZoomStage } from "./ZoomStage";

const AHEAD = 16;

/** Loads the frames around the one shown, and says which of them can be drawn. */
class FrameLoader {
  readonly #images = new Map<number, HTMLImageElement>();
  readonly #url: (index: number) => string;
  readonly #count: number;

  constructor(count: number, url: (index: number) => string) {
    this.#count = count;
    this.#url = url;
  }

  /** A failed frame counts as ready, so one bad file does not stop the rest. */
  readonly ready = (index: number) => {
    this.load(index);
    return this.#images.get(index)?.complete ?? false;
  };

  load(index: number) {
    for (let step = 0; step < AHEAD; step++) {
      const at = (index + step) % this.#count;
      if (this.#images.has(at)) continue;
      const image = new Image();
      image.src = this.#url(at);
      this.#images.set(at, image);
    }
    for (const at of this.#images.keys()) {
      const ahead = (at - index + this.#count) % this.#count;
      if (ahead >= AHEAD * 2 && this.#images.size > AHEAD * 4) this.#images.delete(at);
    }
  }
}

/** Still pictures played one after the other. */
export function FramesStage({
  asset,
  zoom,
  seconds,
  url,
  stillUrl,
  settings,
  look,
  overlay,
  children,
  onPick,
  onSwipe,
  onPlayback,
}: Pick<StageProps, "asset" | "zoom" | "onSwipe"> &
  Partial<Pick<StageProps, "onPick">> & {
    /** How long each frame is shown. */
    seconds: ReadonlyArray<number>;
    /** Read once: another list of frames needs another `key`. */
    url: (index: number) => string;
    /** A sharper picture of a frame, for while it stands still. */
    stillUrl?: (index: number) => string | null;
    settings: MediaSettings;
    look: "film" | "sprite" | "pixels";
    overlay?: ReactNode;
    /** Controls for the frame shown. */
    children: (index: number) => ReactNode;
    onPlayback: (playback: Playback | null) => void;
  }) {
  const [size, setSize] = useState(asset.dimensions ?? { width: 1920, height: 1080 });
  const [playback] = useState(() => new FramePlayback(seconds));
  const [frameUrl] = useState(() => url);
  const [loader] = useState(() => new FrameLoader(seconds.length, frameUrl));
  const { loop, rate } = settings;
  const index = useSyncExternalStore(playback.subscribe, playback.index);
  const paused = useSyncExternalStore(playback.subscribe, playback.paused);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Starts the frames' clock with the stage and stops it with the stage.
  useEffect(() => {
    playback.setReady(loader.ready);
    playback.play();
    onPlayback(playback);
    return () => {
      playback.pause();
      onPlayback(null);
    };
  }, [loader, onPlayback, playback]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Hands the chosen speed to the frames' clock.
  useEffect(() => {
    playback.setRate(rate);
    playback.setLoop(loop);
  }, [loop, playback, rate]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Hands the length of each frame to the frames' clock.
  useEffect(() => playback.setFrames(seconds), [playback, seconds]);

  const still = paused ? stillUrl?.(index) : null;
  return (
    <StageFrame
      dark={look === "film"}
      controls={
        <PlaybackBar
          playback={playback}
          rate={rate}
          loop={loop}
          onRate={settings.setRate}
          onLoop={settings.setLoop}
        >
          {children(index)}
        </PlaybackBar>
      }
    >
      <ZoomStage picture={size} control={zoom} overlay={overlay} onPick={onPick} onSwipe={onSwipe}>
        {look !== "film" && <Checkers />}
        <img
          src={frameUrl(index)}
          alt={asset.name}
          draggable={false}
          className={cn("absolute size-full", look === "pixels" && "[image-rendering:pixelated]")}
          onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
            if (!asset.dimensions && width > 0) setSize({ width, height });
          }}
        />
        {still && (
          <img key={still} src={still} alt="" draggable={false} className="absolute size-full" />
        )}
      </ZoomStage>
    </StageFrame>
  );
}
