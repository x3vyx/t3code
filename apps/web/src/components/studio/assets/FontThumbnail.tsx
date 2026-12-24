import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useEffect, useState, type ReactNode } from "react";

import { useOwnerWindow } from "~/lib/ownerWindow";
import { studioMediaUrl } from "~/state/gameStudio";
import { isThisComputer } from "~/state/studioMedia";
import { useStudio } from "./studioContext";

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_REMOTE_BYTES = 3 * 1024 * 1024;
const SPECIMEN = "Aa";
let fonts = 0;

/** Two letters in the font itself. */
export function FontThumbnail({ asset, fallback }: { asset: GameAssetEntry; fallback: ReactNode }) {
  const { media } = useStudio();
  const { document } = useOwnerWindow();
  const [family, setFamily] = useState<string | null>(null);
  const url =
    media && asset.sizeBytes <= (isThisComputer(media) ? MAX_BYTES : MAX_REMOTE_BYTES)
      ? studioMediaUrl(media, "file", asset.relativePath, asset.modifiedAt)
      : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Adds the font to the document for as long as its tile is shown.
  useEffect(() => {
    if (!url) return;
    const abort = new AbortController();
    let added: FontFace | null = null;
    const load = async () => {
      const response = await fetch(url, { signal: abort.signal });
      if (!response.ok) return;
      const face = new FontFace(`studio-font-${++fonts}`, await response.arrayBuffer());
      await face.load();
      if (abort.signal.aborted) return;
      document.fonts.add(face);
      added = face;
      setFamily(face.family);
    };
    // A damaged font keeps its icon.
    load().catch(() => {});
    return () => {
      abort.abort();
      if (added) document.fonts.delete(added);
    };
  }, [document, url]);
  if (family === null) return fallback;
  return (
    <span
      aria-hidden
      className="flex size-full items-center justify-center text-5xl"
      style={{ fontFamily: `"${family}"` }}
    >
      {SPECIMEN}
    </span>
  );
}
