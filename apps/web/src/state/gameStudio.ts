import { useAtomValue } from "@effect/atom-react";
import { createGameStudioEnvironmentAtoms } from "@t3tools/client-runtime/state/gameStudio";
import type {
  EnvironmentId,
  GameAssetConfig,
  GameAssetEntry,
  GameAssetKind,
  GameAssetSort,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useAssetUrlState } from "~/assets/assetUrls";
import { connectionAtomRuntime } from "~/connection/runtime";
import { formatEnvironmentQueryError } from "./query";
import { useAtomCommand } from "./use-atom-command";

export const gameStudioEnvironment = createGameStudioEnvironmentAtoms(connectionAtomRuntime);

export interface AssetsBrowserViewState {
  directory: string;
  kind: GameAssetKind | "all";
  sort: GameAssetSort;
  showExcluded: boolean;
  compact: boolean;
  pixelated: boolean;
  foldersCollapsed: boolean;
}

const DEFAULT_ASSETS_VIEW: AssetsBrowserViewState = {
  directory: "",
  kind: "all",
  sort: "name",
  showExcluded: false,
  compact: false,
  pixelated: false,
  foldersCollapsed: false,
};

const assetsViewByWorkspace = new Map<string, AssetsBrowserViewState>();
const assetConfigByWorkspace = new Map<string, GameAssetConfig>();

function workspaceKey(environmentId: EnvironmentId, cwd: string): string {
  return `${environmentId}\0${cwd}`;
}

export function readAssetsViewState(
  environmentId: EnvironmentId,
  cwd: string,
): AssetsBrowserViewState {
  return assetsViewByWorkspace.get(workspaceKey(environmentId, cwd)) ?? DEFAULT_ASSETS_VIEW;
}

export function saveAssetsViewState(
  environmentId: EnvironmentId,
  cwd: string,
  state: AssetsBrowserViewState,
): void {
  assetsViewByWorkspace.set(workspaceKey(environmentId, cwd), state);
}

export function rememberAssetConfig(
  environmentId: EnvironmentId,
  cwd: string,
  config: GameAssetConfig | undefined,
): void {
  if (!config) return;
  assetConfigByWorkspace.set(workspaceKey(environmentId, cwd), config);
}

export function resolveAssetImportDir(
  config: GameAssetConfig | undefined,
  activeDirectory?: string,
): string {
  const dir = activeDirectory?.trim().replace(/^\/+|\/+$/g, "");
  if (dir) return dir;
  const configured = config?.importDir?.trim().replace(/^\/+|\/+$/g, "");
  if (configured) return configured;
  const firstRoot = config?.roots?.[0]?.trim().replace(/^\/+|\/+$/g, "");
  if (firstRoot) return firstRoot;
  return "assets";
}

export function useWorkspaceAssetUrl(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
  revision?: string,
) {
  // Non-media bytes are fetched by the parser or FontFace, outside the inline media allowlist.
  const binary = /\.(glb|gltf|obj|woff2?|ttf|otf)$/i.test(relativePath);
  const result = useAssetUrlState(
    environmentId,
    {
      _tag: "draft-workspace-file",
      cwd,
      path: relativePath,
      ...(binary ? { disposition: "attachment" as const } : {}),
    },
    revision,
  );
  return result._tag === "Success" ? result.url : result._tag === "Failure" ? null : undefined;
}

function readBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function useAssetImport(environmentId: EnvironmentId, cwd: string, targetDir?: string) {
  const write = useAtomCommand(gameStudioEnvironment.writeAsset);
  const allowed = useAtomValue(gameStudioEnvironment.writeAsset.permissionAtom(environmentId));
  const gt = useGT();
  const m = useMessages();
  async function upload(files: File[], overrideDir?: string) {
    const assets: GameAssetEntry[] = [];
    const errors: string[] = [];
    const dir = resolveAssetImportDir(
      assetConfigByWorkspace.get(workspaceKey(environmentId, cwd)),
      overrideDir ?? targetDir,
    );
    for (const file of files) {
      if (!allowed || !file.size || file.size > 24 * 1024 * 1024) {
        errors.push(gt`Choose a nonempty file up to 24 MiB.`);
        continue;
      }
      const base64Data = await readBase64(file).catch(() => "");
      if (!base64Data) {
        errors.push(gt`Could not read the file.`);
        continue;
      }
      const result = await write({
        environmentId,
        input: { cwd, relativePath: `${dir}/${file.name}`, base64Data, overwrite: false },
      });
      if (result._tag === "Success") assets.push(result.value.asset);
      else errors.push(file.name + " · " + formatEnvironmentQueryError(result.cause, m));
    }
    return { assets, error: errors.join("\n") };
  }
  return { allowed, upload };
}
