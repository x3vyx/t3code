import type { GameAssetEntry, GameStoryResult, GameStoryStep } from "@t3tools/contracts/gameStudio";

/** The same picture or video before and after a request. */
export interface Comparison {
  readonly before: GameAssetEntry;
  readonly after: GameAssetEntry;
}

const isComparable = ({ asset, mediaUrl, role }: GameStoryResult) =>
  role === "made" &&
  mediaUrl === undefined &&
  !asset.sequence &&
  (asset.kind === "image" || asset.kind === "video");

/** Finds what a step changed among the results of the step it goes on from. */
export function comparisonOf(
  { results, sources }: GameStoryStep,
  stepOf: (id: string) => GameStoryStep | undefined,
): Comparison | null {
  const [source] = sources;
  const earlier = source && stepOf(source.stepId)?.results;
  const after = results.find(isComparable)?.asset;
  if (!earlier || !after) return null;
  const candidates = earlier
    .filter(isComparable)
    .map(({ asset }) => asset)
    .filter(({ kind, relativePath }) => kind === after.kind && relativePath !== after.relativePath);
  const used = source.result === null ? undefined : earlier[source.result]?.asset;
  const before =
    candidates.find((asset) => asset === used) ??
    candidates.find(({ name }) => name === after.name) ??
    candidates[0];
  return before ? { before, after } : null;
}
