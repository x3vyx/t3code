import { useAtomValue } from "@effect/atom-react";
import {
  createGameStudioEnvironmentAtoms,
  type StudioLibraryState,
} from "@t3tools/client-runtime/state/gameStudio";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  GameStudioError,
  type GameAssetConfig,
  type GameAssetEntry,
  type GameStudioAssetsListInput,
} from "@t3tools/contracts/gameStudio";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { resolveAssetUrl } from "~/assets/assetUrls";
import { connectionAtomRuntime } from "~/connection/runtime";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "./query";
import { usePreparedConnection } from "./session";
import type { StudioMedia } from "./studioMedia";
import { useAtomCommand } from "./use-atom-command";

export { studioMediaUrl, type StudioMedia } from "./studioMedia";

export const gameStudioEnvironment = createGameStudioEnvironmentAtoms(connectionAtomRuntime);

type StudioLibrary = Omit<StudioLibraryState, "media"> & {
  /** Null until the server signed this workspace's media addresses. */
  readonly media: StudioMedia | null;
};

const EMPTY_REVIEWS: StudioLibraryState["reviews"] = new Map();

export function useStudioLibrary(environmentId: EnvironmentId, cwd: string | null) {
  const query = useEnvironmentQuery(
    cwd === null ? null : gameStudioEnvironment.library({ environmentId, input: { cwd } }),
  );
  const connection = usePreparedConnection(environmentId);
  const httpBaseUrl = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  const { data } = query;
  const base =
    data?.media && httpBaseUrl ? resolveAssetUrl(httpBaseUrl, data.media.relativeUrl) : null;
  const library: StudioLibrary = {
    revision: data?.revision ?? null,
    scanning: data?.scanning ?? true,
    config: data?.config ?? {},
    reviews: data?.reviews ?? EMPTY_REVIEWS,
    media: base && data?.media ? { base, previews: data.media.previews } : null,
  };
  return { library, error: query.error };
}

/** A listing read again whenever the library says something in it may have changed. */
export function useStudioListing(
  environmentId: EnvironmentId,
  input: GameStudioAssetsListInput | null,
  revision: string | null,
) {
  return useEnvironmentQuery(
    input
      ? revisionedQuery(gameStudioEnvironment.listAssets({ environmentId, input }), revision)
      : null,
  );
}

export function resolveAssetImportDir(config: GameAssetConfig, activeDirectory?: string): string {
  const clean = (directory: string | undefined) =>
    directory?.trim().replace(/^\/+|\/+$/g, "") || undefined;
  return clean(activeDirectory) ?? clean(config.importDir) ?? "assets";
}

export function readBase64(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

const isStudioError = Schema.is(GameStudioError);

export function useAssetImport(environmentId: EnvironmentId, cwd: string, targetDir: string) {
  const write = useAtomCommand(gameStudioEnvironment.writeAsset);
  const allowed = useAtomValue(gameStudioEnvironment.writeAsset.permissionAtom(environmentId));
  const gt = useGT();
  const m = useMessages();
  async function upload(files: File[]) {
    const assets: GameAssetEntry[] = [];
    const errors: string[] = [];
    if (!allowed) return { assets, error: "" };
    for (const file of files) {
      const { name } = file;
      if (!file.size || file.size > 24 * 1024 * 1024) {
        errors.push(gt`${{ name }} is empty or larger than 24 MiB.`);
        continue;
      }
      const base64Data = await readBase64(file).catch(() => "");
      if (!base64Data) {
        errors.push(gt`Could not read ${{ name }}.`);
        continue;
      }
      const result = await write({
        environmentId,
        input: { cwd, relativePath: `${targetDir}/${name}`, base64Data, whenTaken: "rename" },
      });
      if (result._tag === "Success") {
        assets.push(result.value.asset);
        continue;
      }
      const failure = squashAtomCommandFailure(result);
      errors.push(
        isStudioError(failure) && failure.code === "unsupported_format"
          ? gt`Game Studio cannot show ${{ name }}.`
          : `${name} · ${formatEnvironmentQueryError(result.cause, m)}`,
      );
    }
    return { assets, error: errors.join("\n") };
  }
  return { allowed, upload };
}
