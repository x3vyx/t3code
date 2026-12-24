import type { GameSpriteMotion } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { PenLine } from "lucide-react";
import { useState } from "react";

import { spriteUrl } from "~/state/studioMedia";
import { useStudio } from "../assets/studioContext";
import { FramesStage } from "./FramesStage";
import { ToolButton, type StageProps } from "./ImageStage";
import { NotePins } from "./NotePins";
import { OptionMenu } from "./OptionMenu";
import type { Playback } from "./playback";
import type { MediaSettings } from "./useMediaSettings";

const ALL_FRAMES = -1;
/** Larger ones are painted, and are mostly shown smaller than they are. */
const PIXEL_SPRITE_SIDE = 512;

/** A sprite file's frames, each shown for as long as its artist set, by the names given there. */
export function SpriteStage({
  asset,
  media,
  motion: { durationsMs, tags },
  notes,
  draft,
  onDraw,
  ...stage
}: StageProps & {
  motion: GameSpriteMotion;
  settings: MediaSettings;
  onPlayback: (playback: Playback | null) => void;
  onDraw: ((frame: number) => void) | undefined;
}) {
  const gt = useGT();
  const { pixelated } = useStudio();
  const [tag, setTag] = useState(ALL_FRAMES);
  const frames = tags[tag]?.frames ?? durationsMs.map((_, index) => index);
  const { width = 0, height = 0 } = asset.dimensions ?? {};
  return (
    <FramesStage
      {...stage}
      key={tag}
      asset={asset}
      look={pixelated || Math.max(width, height) <= PIXEL_SPRITE_SIDE ? "pixels" : "sprite"}
      seconds={frames.map((frame) => durationsMs[frame]! / 1_000)}
      url={(index) => spriteUrl(media, asset, frames[index]!)}
      overlay={<NotePins notes={notes} draft={draft} />}
    >
      {(index) => (
        <>
          {onDraw && (
            <ToolButton
              label={gt({ context: "verb, draw on the picture" })`Draw`}
              icon={<PenLine />}
              onClick={() => onDraw(frames[index]!)}
            />
          )}
          <span dir="ltr" className="px-1 text-xs text-muted-foreground tabular-nums">
            {frames[index]! + 1} / {durationsMs.length}
          </span>
          {tags.length > 0 && (
            <OptionMenu
              label={gt`Animation`}
              value={tag}
              options={[
                { value: ALL_FRAMES, label: gt`All frames` },
                ...tags.map(({ name }, value) => ({ value, label: name })),
              ]}
              onChange={setTag}
            />
          )}
        </>
      )}
    </FramesStage>
  );
}
