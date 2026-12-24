import { AudioLines } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";

import { studioMediaUrl } from "~/state/gameStudio";
import { usePeaks } from "../assets/Waveform";
import type { StageProps } from "./ImageStage";
import { setMediaSound, useMediaPlayback, type Playback } from "./playback";
import { PlaybackBar, Scrubber } from "./PlaybackBar";
import { StageFrame } from "./StageFrame";
import type { MediaSettings } from "./useMediaSettings";
import { useLeftOff, type Moments } from "./VideoStage";

export function SoundStage({
  asset,
  media,
  notes,
  settings,
  moments,
  onPlayback,
  onFailed,
}: Pick<StageProps, "asset" | "media" | "notes"> & {
  settings: MediaSettings;
  moments: RefObject<Moments>;
  onPlayback: (playback: Playback | null) => void;
  onFailed: () => void;
}) {
  const { media: audio, playback, ref } = useMediaPlayback<HTMLAudioElement>();
  const peaks = usePeaks(asset);
  const { loop, rate, sound } = settings;
  const [src] = useState(() => studioMediaUrl(media, "file", asset.relativePath, asset.modifiedAt));
  const resume = useLeftOff(asset.relativePath, playback, moments);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Lends the mounted sound's playback to the notes and the keyboard.
  useEffect(() => {
    onPlayback(playback);
    return () => onPlayback(null);
  }, [onPlayback, playback]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Volume and speed are properties of the element that React does not set.
  useEffect(() => setMediaSound(audio, sound.volume, rate), [audio, rate, sound.volume]);
  return (
    <StageFrame
      controls={
        playback && (
          <PlaybackBar
            playback={playback}
            rate={rate}
            loop={loop}
            sound={sound}
            stepping={false}
            notes={notes}
            onRate={settings.setRate}
            onLoop={settings.setLoop}
            onSound={settings.setSound}
            onNote={(note) => note.atSeconds !== undefined && playback.seek(note.atSeconds)}
          />
        )
      }
    >
      <audio
        ref={ref}
        src={src}
        autoPlay
        loop={loop}
        muted={sound.muted}
        onLoadedMetadata={({ currentTarget }) => resume(currentTarget)}
        onError={onFailed}
      />
      <div className="absolute inset-0 flex items-center px-6">
        {playback && peaks ? (
          <Scrubber playback={playback} peaks={peaks} className="h-1/2 max-h-48 w-full" />
        ) : (
          <AudioLines className="mx-auto size-12 text-muted-foreground" strokeWidth={1.25} />
        )}
      </div>
    </StageFrame>
  );
}
