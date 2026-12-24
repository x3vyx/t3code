import type { GamePlayTarget } from "@t3tools/contracts/gameStudio";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { studioMediaUrl } from "~/state/studioMedia";
import { PLAY_KINDS } from "./playModel";

/** The game's own icon, or one for its kind. */
export function TargetIcon({
  target,
  mediaBase,
  className,
}: {
  target: GamePlayTarget;
  mediaBase: string | null;
  className?: string;
}) {
  const { icon: Icon } = PLAY_KINDS[target.kind];
  const [broken, setBroken] = useState(false);
  const { iconPath, modifiedAt = 0 } = target;
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground",
        className,
      )}
    >
      {iconPath && mediaBase && !broken ? (
        <img
          alt=""
          className="size-full object-contain"
          draggable={false}
          onError={() => setBroken(true)}
          src={studioMediaUrl(
            { base: mediaBase },
            "file",
            iconPath,
            new Date(modifiedAt).toISOString(),
          )}
        />
      ) : (
        <Icon className="size-4.5" />
      )}
    </span>
  );
}
