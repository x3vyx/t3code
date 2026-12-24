import { useStudioListing } from "~/state/gameStudio";
import { useStudio } from "../assets/studioContext";
import type { OpenAsset } from "../assets/viewState";

/** A listing is read in windows of three of these, so both neighbors are always in it. */
const STEP = 60;

/** What Previous and Next open, following the list the file was opened from. */
export function useNeighbors({ asset, source }: OpenAsset, revision: string | null) {
  const { environmentId, cwd } = useStudio();
  const listed = source.kind === "listing";
  const from = listed ? Math.max(0, (Math.floor(source.index / STEP) - 1) * STEP) : 0;
  const page = useStudioListing(
    environmentId,
    listed ? { cwd, ...source.listing, offset: from, limit: STEP * 3 } : null,
    revision,
  );
  const assets = listed ? (page.data?.assets ?? []) : source.assets;
  const found = assets.findIndex(({ relativePath }) => relativePath === asset.relativePath);
  // A file can leave its list while open, as when its verdict changes. Its place in line stays.
  const at = found >= 0 ? found : listed ? source.index - from : -1;
  const beside = (index: number): OpenAsset | null => {
    const next = assets[index];
    if (!next) return null;
    return { asset: next, source: listed ? { ...source, index: from + index } : source };
  };
  return {
    position: found >= 0 ? from + found + 1 : null,
    total: listed ? (page.data?.total ?? 0) : assets.length,
    previous: beside(at - 1),
    next: beside(found >= 0 ? at + 1 : at),
  };
}
