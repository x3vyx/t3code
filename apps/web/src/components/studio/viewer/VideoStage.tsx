import { useGT } from "gt-react";
import { Camera, PenLine } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";

import { studioMediaUrl } from "~/state/gameStudio";
import { usePeaks } from "../assets/Waveform";
import { ToolButton, type StageProps } from "./ImageStage";
import { PlayingNotePins } from "./NotePins";
import { setMediaSound, useMediaPlayback, type Playback } from "./playback";
import { PlaybackBar, togglePlayback } from "./PlaybackBar";
import { StageFrame } from "./StageFrame";
import type { MediaSettings } from "./useMediaSettings";
import { ZoomStage } from "./ZoomStage";

/** Where each video or sound was left, so coming back to it or to a new version goes on there. */
export type Moments = Map<string, { readonly time: number; readonly paused: boolean }>;

/** Keeps where the file is left. Call the result with the element once it can seek. */
export function useLeftOff(path: string, playback: Playback | null, moments: RefObject<Moments>) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reads the element's position before it unmounts.
  useEffect(() => {
    if (!playback) return;
    const { current } = moments;
    return () => void current.set(path, { time: playback.time(), paused: playback.paused() });
  }, [moments, path, playback]);
  return (media: HTMLMediaElement) => {
    const left = moments.current.get(path);
    if (!left) return;
    media.currentTime = left.time;
    if (left.paused) media.pause();
  };
}

export function VideoStage({
  asset,
  media,
  zoom,
  notes,
  draft,
  settings,
  moments,
  onPick,
  onSwipe,
  onPlayback,
  onDraw,
  onSaveFrame,
  onFailed,
}: StageProps & {
  settings: MediaSettings;
  moments: RefObject<Moments>;
  onPlayback: (playback: Playback | null) => void;
  onDraw: ((video: HTMLVideoElement) => void) | undefined;
  onSaveFrame: ((video: HTMLVideoElement) => void) | undefined;
  onFailed: () => void;
}) {
  const gt = useGT();
  const [size, setSize] = useState(asset.dimensions ?? { width: 1920, height: 1080 });
  const { media: video, playback, ref } = useMediaPlayback<HTMLVideoElement>();
  const peaks = usePeaks(asset);
  const { loop, rate, sound } = settings;
  // The address changes every hour, and a new one would start the video over.
  const [src] = useState(() => studioMediaUrl(media, "file", asset.relativePath, asset.modifiedAt));
  const resume = useLeftOff(asset.relativePath, playback, moments);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Lends the mounted video's playback to the notes and the keyboard.
  useEffect(() => {
    onPlayback(playback);
    return () => onPlayback(null);
  }, [onPlayback, playback]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Volume and speed are properties of the element that React does not set.
  useEffect(() => setMediaSound(video, sound.volume, rate), [rate, sound.volume, video]);

  return (
    <StageFrame
      dark
      controls={
        playback && (
          <PlaybackBar
            playback={playback}
            rate={rate}
            loop={loop}
            sound={sound}
            peaks={peaks}
            notes={notes}
            onRate={settings.setRate}
            onLoop={settings.setLoop}
            onSound={settings.setSound}
            onNote={(note) => {
              playback.pause();
              if (note.atSeconds !== undefined) playback.seek(note.atSeconds);
            }}
          >
            {onSaveFrame && video && (
              <ToolButton
                label={gt`Save frame`}
                icon={<Camera />}
                onClick={() => {
                  playback.pause();
                  onSaveFrame(video);
                }}
              />
            )}
            {onDraw && video && (
              <ToolButton
                label={gt({ context: "verb, draw on the picture" })`Draw`}
                icon={<PenLine />}
                onClick={() => {
                  playback.pause();
                  onDraw(video);
                }}
              />
            )}
          </PlaybackBar>
        )
      }
    >
      <ZoomStage
        picture={size}
        control={zoom}
        onPick={onPick}
        onSwipe={onSwipe}
        onPress={() => playback && togglePlayback(playback)}
        overlay={playback && <PlayingNotePins playback={playback} notes={notes} draft={draft} />}
      >
        <video
          ref={ref}
          src={src}
          crossOrigin="anonymous"
          autoPlay
          playsInline
          loop={loop}
          muted={sound.muted}
          aria-label={asset.name}
          className="absolute size-full"
          onLoadedMetadata={({ currentTarget }) => {
            const { videoWidth: width, videoHeight: height } = currentTarget;
            if (width > 0 && height > 0) setSize({ width, height });
            resume(currentTarget);
          }}
          onError={onFailed}
        />
      </ZoomStage>
    </StageFrame>
  );
}
