import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useEffect, useState } from "react";

import { studioMediaUrl, type StudioMedia } from "~/state/gameStudio";
import { StageFrame, UnreadableNotice } from "./StageFrame";

const MAX_CHARACTERS = 200_000;

/** Map and atlas files, which are text that says how pictures are used. */
export function TextStage({ asset, media }: { asset: GameAssetEntry; media: StudioMedia }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [url] = useState(() => studioMediaUrl(media, "file", asset.relativePath, asset.modifiedAt));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reads the file for as long as it is shown.
  useEffect(() => {
    const abort = new AbortController();
    fetch(url, { signal: abort.signal })
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error())))
      .then(
        (next) => setText(next.slice(0, MAX_CHARACTERS)),
        () => {
          if (!abort.signal.aborted) setFailed(true);
        },
      );
    return () => abort.abort();
  }, [url]);
  return (
    <StageFrame>
      {failed ? (
        <UnreadableNotice />
      ) : (
        <pre dir="ltr" className="absolute inset-0 overflow-auto p-3 font-mono text-xs">
          {text}
        </pre>
      )}
    </StageFrame>
  );
}
