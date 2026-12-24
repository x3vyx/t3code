import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  GameAssetEntry,
  GameCanvasNode,
  GameStudioAssetsResolveResult,
} from "@t3tools/contracts/gameStudio";
import { useState } from "react";

import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { useEnvironmentQuery } from "~/state/query";

/** What one request may ask about. */
const MOST_FILES = 500;

/** By path. Null is a file that was moved or deleted, and one that is missing is still looked up. */
export type BoardFiles = ReadonlyMap<string, GameAssetEntry | null>;

/** The files that are on a board, kept up to date. */
export function useBoardFiles(
  environmentId: EnvironmentId,
  cwd: string,
  nodes: ReadonlyArray<GameCanvasNode>,
  revision: string | null,
): BoardFiles {
  const paths = [
    ...new Set(nodes.flatMap((node) => (node.kind === "asset" ? [node.relativePath] : []))),
  ].slice(0, MOST_FILES);
  const { data } = useEnvironmentQuery(
    paths.length > 0 && revision !== null
      ? revisionedQuery(studio.resolveAssets({ environmentId, input: { cwd, paths } }), revision)
      : null,
  );
  /** Asking about one more file starts over, and the others stay on screen meanwhile. */
  const [known, setKnown] = useState<{
    readonly data: GameStudioAssetsResolveResult | null;
    readonly files: BoardFiles;
  }>({ data: null, files: new Map() });
  if (data && data !== known.data) {
    const files = new Map<string, GameAssetEntry | null>(paths.map((path) => [path, null]));
    for (const asset of data.assets) files.set(asset.relativePath, asset);
    setKnown({ data, files });
  }
  return known.files;
}
