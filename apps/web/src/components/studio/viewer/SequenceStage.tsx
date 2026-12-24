import { useGT } from "gt-react";
import { useState } from "react";

import { studioMediaUrl } from "~/state/gameStudio";
import { FramesStage } from "./FramesStage";
import type { StageProps } from "./ImageStage";
import { OptionMenu } from "./OptionMenu";
import { evenFrames, type Playback } from "./playback";
import type { MediaSettings } from "./useMediaSettings";

const FPS = [12, 24, 30, 60];

/** Numbered pictures played as the video they are frames of. */
export function SequenceStage({
  asset,
  media,
  frames,
  ...stage
}: Pick<StageProps, "asset" | "media" | "zoom" | "onSwipe"> & {
  frames: ReadonlyArray<string>;
  settings: MediaSettings;
  onPlayback: (playback: Playback | null) => void;
}) {
  const gt = useGT();
  const [fps, setFps] = useState(24);
  return (
    <FramesStage
      {...stage}
      asset={asset}
      look="film"
      seconds={evenFrames(frames.length, fps)}
      url={(index) =>
        studioMediaUrl(media, "preview", frames[index] ?? asset.relativePath, asset.modifiedAt)
      }
      stillUrl={(index) =>
        frames[index] ? studioMediaUrl(media, "file", frames[index], asset.modifiedAt) : null
      }
    >
      {() => (
        <OptionMenu
          label={gt`Frames per second`}
          value={fps}
          options={FPS.map((value) => ({ value, label: `${value} fps` }))}
          onChange={setFps}
        />
      )}
    </FramesStage>
  );
}
