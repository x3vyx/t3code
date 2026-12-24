import type { GameAssetKind } from "@t3tools/contracts/gameStudio";

/** Every extension the Studio lists, with the type its bytes are served as. */
const EXTENSIONS: Readonly<Record<GameAssetKind, Readonly<Record<string, string>>>> = {
  image: {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    svg: "image/svg+xml",
    avif: "image/avif",
    bmp: "image/bmp",
    ico: "image/x-icon",
    tga: "image/x-tga",
    tif: "image/tiff",
    tiff: "image/tiff",
    psd: "image/vnd.adobe.photoshop",
    exr: "image/x-exr",
    hdr: "image/vnd.radiance",
    dds: "image/vnd-ms.dds",
    aseprite: "application/octet-stream",
    ase: "application/octet-stream",
  },
  audio: {
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    opus: "audio/ogg",
    flac: "audio/flac",
    m4a: "audio/mp4",
    aac: "audio/aac",
    aif: "audio/aiff",
    aiff: "audio/aiff",
  },
  video: {
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    mkv: "video/x-matroska",
    avi: "video/x-msvideo",
    ogv: "video/ogg",
  },
  model3d: {
    glb: "model/gltf-binary",
    gltf: "model/gltf+json",
    obj: "model/obj",
    fbx: "application/octet-stream",
    stl: "model/stl",
    vrm: "model/gltf-binary",
    blend: "application/octet-stream",
  },
  font: {
    ttf: "font/ttf",
    otf: "font/otf",
    woff: "font/woff",
    woff2: "font/woff2",
  },
  data: {
    tmx: "text/plain; charset=utf-8",
    tmj: "text/plain; charset=utf-8",
    atlas: "text/plain; charset=utf-8",
  },
};

/** Parts a model loads by relative path. They are served, but nobody looks at one on its own. */
const MODEL_PARTS: Readonly<Record<string, string>> = {
  ".bin": "application/octet-stream",
  ".mtl": "text/plain; charset=utf-8",
  ".ktx2": "image/ktx2",
};

export interface MediaType {
  readonly kind: GameAssetKind;
  readonly mimeType: string;
}

const types = new Map<string, MediaType>(
  Object.entries(EXTENSIONS).flatMap(([kind, extensions]) =>
    Object.entries(extensions).map(
      ([extension, mimeType]) =>
        [`.${extension}`, { kind: kind as GameAssetKind, mimeType }] as const,
    ),
  ),
);

export const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
};

/** Pictures with layers and frames, which only the server can draw. */
export const isSpriteFile = (extension: string) =>
  extension === ".aseprite" || extension === ".ase";

/** Null for a file the Studio does not show. */
export const mediaTypeOf = (name: string): MediaType | null => types.get(extensionOf(name)) ?? null;

/** What a chat shows as its result. Fonts and level data are only material for one. */
export const SHOWN_EXTENSIONS: ReadonlyArray<string> = (
  ["image", "audio", "video", "model3d"] as const
).flatMap((kind) => Object.keys(EXTENSIONS[kind]));

export const isShownMedia = (name: string) => SHOWN_EXTENSIONS.includes(extensionOf(name).slice(1));

/** Null for a file the media route does not serve. */
export const servedTypeOf = (name: string): string | null =>
  mediaTypeOf(name)?.mimeType ?? MODEL_PARTS[extensionOf(name)] ?? null;

/** Dependencies, caches and T3 Code's own files. Nobody reviews these, so they are never read. */
const NEVER_READ = new Set([
  ".git",
  ".hg",
  ".svn",
  ".t3",
  ".cache",
  ".godot",
  ".gradle",
  ".import",
  ".next",
  ".nuxt",
  ".parcel-cache",
  ".pnpm-store",
  ".svelte-kit",
  ".turbo",
  ".venv",
  ".vite",
  ".vite-plus",
  ".yarn",
  "__pycache__",
  "node_modules",
  "site-packages",
  "venv",
]);

export const isUnreadFolder = (name: string) => NEVER_READ.has(name.toLowerCase());

/** Folders a tool generates beside its project file, as copies of what is already listed. */
const GENERATED_BESIDE: ReadonlyArray<readonly [marker: RegExp, folders: ReadonlySet<string>]> = [
  [/^package\.json$/iu, new Set(["dist", "build", "coverage"])],
  [/^cargo\.toml$/iu, new Set(["target"])],
  [/^projectsettings$/iu, new Set(["library", "temp", "logs", "obj"])],
];

/**
 * The subfolders that start out hidden: dot folders, where agents and tools keep their working
 * files, vendored code, and generated copies. A folder named `out`, `build` or `tools` is kept
 * unless a project file beside it says a tool made it; in a video project those are the results.
 */
export function hiddenByDefault(names: ReadonlyArray<string>): (folder: string) => boolean {
  const generated = GENERATED_BESIDE.filter(([marker]) => names.some((name) => marker.test(name)));
  return (folder) => {
    const lower = folder.toLowerCase();
    return (
      lower.startsWith(".") ||
      lower === "vendor" ||
      generated.some(([, folders]) => folders.has(lower))
    );
  };
}
