import type { ModelSource } from "@t3tools/client-runtime/studio/model-scene";
import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";

export interface StudioMedia {
  /** Prefix of every address. It changes about once an hour. */
  readonly base: string;
  readonly previews: boolean;
}

type StudioMediaVariant = "file" | "preview" | "peaks" | "scene" | "loop";

/** Whole files are quick to read then, so even large ones can be drawn small. */
export const isThisComputer = ({ base }: Pick<StudioMedia, "base">) =>
  /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/u.test(new URL(base).hostname);

/** The address changes with the file, so a new version is never served from the cache. */
export function studioMediaUrl(
  media: Pick<StudioMedia, "base">,
  variant: StudioMediaVariant,
  relativePath: string,
  modifiedAt: string,
): string {
  const path = relativePath.split("/").map(encodeURIComponent).join("/");
  return `${media.base}/${variant}/${path}?v=${Date.parse(modifiedAt).toString(36)}`;
}

/** Follows `..` in a path a model gives for one of its files. */
function joinPath(directory: string, relative: string) {
  const parts: string[] = [];
  for (const part of `${directory}/${relative}`.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "" && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

type PictureAsset = Pick<GameAssetEntry, "extension" | "modifiedAt" | "name" | "relativePath">;

/** Formats a browser draws. The others are shown through the preview the server makes of them. */
export const isWebPicture = (extension: string) =>
  /^\.?(?:png|jpe?g|webp|gif|svg|avif|bmp|ico)$/iu.test(extension);

export const pictureUrl = (media: Pick<StudioMedia, "base">, asset: PictureAsset) =>
  studioMediaUrl(
    media,
    isWebPicture(asset.extension) ? "file" : "preview",
    asset.relativePath,
    asset.modifiedAt,
  );

/** One frame of a sprite file, or all of them as a picture that moves. */
export const spriteUrl = (
  media: Pick<StudioMedia, "base">,
  asset: PictureAsset,
  frame: number | "all",
) => `${pictureUrl(media, asset)}&frame=${frame}`;

/** A picture of an asset as a file, with a name that says what it now is. */
export function pictureFile({ name, extension }: PictureAsset, picture: Blob) {
  const { type } = picture;
  const made = !isWebPicture(extension) || (type === "image/png" && !/^\.?png$/iu.test(extension));
  const stem = name.slice(0, -extension.length);
  return new File([picture], made ? `${stem}.${type.slice("image/".length)}` : name, { type });
}

export type ModelAsset = Pick<
  GameAssetEntry,
  "directory" | "extension" | "modifiedAt" | "relativePath"
>;

export function modelSource(media: Pick<StudioMedia, "base">, asset: ModelAsset): ModelSource {
  const url = (path: string) => studioMediaUrl(media, "file", path, asset.modifiedAt);
  return {
    url: url(asset.relativePath),
    extension: asset.extension,
    resolve: (path) => url(joinPath(asset.directory, path)),
  };
}
