import type { GameAssetConfig } from "@t3tools/contracts/gameStudio";

import {
  nameOf,
  versionNumber,
  versionStem,
  type MediaIndex,
  type MediaItem,
} from "../mediaIndex.ts";
import { extensionOf, isShownMedia } from "../mediaKinds.ts";
import { titleOf, type FolderRoles } from "./folderRoles.ts";

export interface PieceVersion {
  readonly file: MediaItem;
  /** The same version in other sizes, qualities or languages. */
  readonly sizes: ReadonlyArray<MediaItem>;
}

export interface FoundPiece {
  /** Its newest folder, or its file when it has no folder of its own. */
  readonly id: string;
  readonly name: string;
  readonly folders: ReadonlyArray<string>;
  /** The final one, then the others, newest first. */
  readonly versions: ReadonlyArray<PieceVersion>;
  readonly cover: MediaItem | undefined;
  readonly items: ReadonlyArray<MediaItem>;
  readonly modifiedMs: number;
}

export interface FoundShelf {
  readonly path: string;
  readonly name: string;
  /** A folder with several videos or songs that were made as one. */
  readonly isSet: boolean;
  readonly pieces: ReadonlyArray<FoundPiece>;
}

/** Folders that sort what is in them, so each thing in one is a piece. */
const CATEGORY =
  /^(?:videos?|edits|music|musicas?|músicas?|songs?|tracks?|sounds?|sons|sfx|audios?|voices?|characters?|personagens|enemies|bosses|npcs?|players?|creatures?|levels?|maps?|places|items?|weapons?|vehicles?|cars|props|models?|3d|sprites?|images?|imagens|pictures?|photos?|fotos?|covers?|capas?|posters?|animations?|cards?|ui|vfx|effects)$/iu;
/** The pictures in one of these belong together, whatever their names are. */
const GALLERY =
  /^(?:images?|imagens|pictures?|photos?|fotos?|screenshots?|prints?|capturas?|covers?|capas?|posters?)$/iu;
/** Beside the pieces, but not one of them. */
const NO_PIECE =
  /^(?:raw|sources?|refs?|references?|refer[eê]ncias?|work|wip|tmp|temp|drafts?|scratch|tries|previews?|old|_?archive|backups?|rascunhos?)$/iu;
const MAX_DEPTH = 3;
/** Past this many, loose pictures are a pile and not one piece each. */
const MAX_PICTURES = 60;
/** Past this many names, two are only compared for being the same. */
const MAX_COMPARED = 600;

/** Another size or quality of the same thing. */
const QUALITY =
  /[-_. ](?:4k|2k|8k|uhd|fhd|hd|hq|lq|sd|\d{3,4}p\d{0,3}|\d{1,4}x\d{1,4}|\d{2,3}fps|upscaled?|vertical|horizontal|celular|mobile|tiktok|reels?|shorts|youtube|insta(?:gram)?|whats(?:app)?|discord|h26[45]|hevc|prores|master)(?=[-_. ]|$)/giu;
/** Another language of it. */
const LANGUAGE = /[-_. ](?:PT-?BR|BR|PT|EN|US|ES)$/u;
const FINAL = /(?:^|[-_. ])(?:finals?|finished|master|done|pronto)(?=[-_. ]|$)/giu;
/** What a file is for its piece, when it is not the piece itself. */
const LESSER =
  /(?:^|[-_. ])(?:previews?|drafts?|tests?|teaser|rough|wip|old|alt|low|small|thumbs?|thumbnail|posters?|covers?|capas?|artwork|sheet|masks?|depth|raw|proxy|silent|nosound|noaudio)(?=[-_. ]|$)/giu;
/** Made for editing. The same version in another format is easier to show. */
const FOR_EDITING =
  /\.(?:mov|mkv|avi|aiff?|psd|exr|hdr|dds|tga|tiff?|ase|aseprite|blend|fbx|obj)$/iu;
const COVER = /(?:^|[-_. ])(?:covers?|posters?|capas?|artwork|thumbs?|thumbnail)(?=[-_. ]|$)/iu;

type Approved = ReadonlySet<string>;

const withoutExtension = (name: string) => name.slice(0, name.length - extensionOf(name).length);
/** A file's name without its extension, size and language. */
export const plainName = (name: string) =>
  withoutExtension(name).replace(QUALITY, "").replace(LANGUAGE, "") || withoutExtension(name);

/** What the files of one work have in common: `clip_v2_4K.mp4` and `clip-cover.png` are `clip`. */
function stemOf(name: string) {
  const plain = plainName(name);
  return versionStem(`${plain.replace(FINAL, "").replace(LESSER, "") || plain}.`);
}

/** What a folder is about: one with a video is about the video, whatever else is in it. */
function mainKind(items: ReadonlyArray<MediaItem>): MediaItem["kind"] {
  const count = (kind: MediaItem["kind"]) => items.filter((item) => item.kind === kind).length;
  const [videos, sounds] = [count("video"), count("audio")];
  if (videos > 0 && videos * 3 >= sounds) return "video";
  if (sounds > 0 && sounds >= count("image")) return "audio";
  return count("model3d") > 0 ? "model3d" : "image";
}

const newestFirst = (a: MediaItem, b: MediaItem) =>
  b.modifiedMs - a.modifiedMs || a.path.localeCompare(b.path);

/** Files from one copy or checkout have about the same time, which says nothing about them. */
const SAME_TIME_MS = 5 * 60_000;
const isPlain = ({ name }: MediaItem) => versionNumber(name) === 0;

/** The last version can keep the plain name while the ones before it get numbers. */
function isPlainNewest(files: ReadonlyArray<MediaItem>) {
  const [plain = [], numbered = []] = [true, false].map((is) =>
    files.filter((item) => isPlain(item) === is),
  );
  const timeOf = (items: ReadonlyArray<MediaItem>) =>
    Math.max(0, ...items.map(({ modifiedMs }) => modifiedMs));
  const later = timeOf(plain) - timeOf(numbered);
  if (Math.abs(later) > SAME_TIME_MS) return later > 0;
  // Beside a first version, the one without a number is no first version too.
  return numbered.some(({ name }) => versionNumber(name) === 1);
}

/** Sorts versions of one thing, the one that counts first. */
function bestFirst(files: ReadonlyArray<MediaItem>, approved: Approved) {
  const isPlainLast = isPlainNewest(files);
  return (a: MediaItem, b: MediaItem) => {
    const either = (test: (item: MediaItem) => boolean) => Number(test(b)) - Number(test(a));
    return (
      either(({ path }) => approved.has(path)) ||
      either(({ name }) => name.search(FINAL) !== -1) ||
      either(({ name }) => name.search(LESSER) === -1) ||
      either(({ sequence }) => sequence === undefined) ||
      either((item) => isPlainLast && isPlain(item)) ||
      versionNumber(b.name) - versionNumber(a.name) ||
      newestFirst(a, b)
    );
  };
}

/** Sorts the sizes and formats of one version, the one to show first. */
const easiestFirst = (approved: Approved) => (a: MediaItem, b: MediaItem) => {
  const either = (test: (item: MediaItem) => boolean) => Number(test(b)) - Number(test(a));
  return (
    either(({ path }) => approved.has(path)) ||
    either(({ name }) => !FOR_EDITING.test(name)) ||
    either(({ name }) => plainName(name) === withoutExtension(name)) ||
    newestFirst(a, b)
  );
};

function versionsOf(files: ReadonlyArray<MediaItem>, approved: Approved): PieceVersion[] {
  const better = bestFirst(files, approved);
  const named = Map.groupBy(files, ({ directory, name }) =>
    `${directory}/${plainName(name)}`.toLowerCase(),
  );
  const [final, ...others] = [...named.values()]
    .map((sizes) => sizes.toSorted(easiestFirst(approved)))
    .toSorted(([a], [b]) => better(a!, b!));
  return [final!, ...others.toSorted(([a], [b]) => newestFirst(a!, b!))].map(
    ([file, ...sizes]) => ({ file: file!, sizes }),
  );
}

interface Work {
  readonly name: string;
  /** The files it is, in every version. */
  readonly files: ReadonlyArray<MediaItem>;
  /** What goes with them, such as covers. */
  readonly others: ReadonlyArray<MediaItem>;
}

/** A word that many names end with is who made them, as in `clip-lilacedits`. */
function signatureOf(stems: ReadonlySet<string>) {
  const endings = Map.groupBy(stems, (stem) => stem.slice(stem.lastIndexOf(" ")));
  const [most] = [...endings].toSorted(([, a], [, b]) => b.length - a.length);
  if (!most) return "";
  const [word, named] = most;
  return word.startsWith(" ") && named.length >= 4 && named.length * 5 >= stems.size ? word : "";
}

const hasTwoWords = (stem: string) => (stem.match(/\p{L}{2,}/gu)?.length ?? 0) >= 2;

/** Tells apart the works of one kind that lie together, by their names. */
function worksIn(items: ReadonlyArray<MediaItem>, kind: MediaItem["kind"]): Work[] {
  const stems = new Map(items.map(({ name }) => [name, stemOf(name)]));
  const files = items.filter((item) => item.kind === kind);
  const signature = signatureOf(new Set(files.map(({ name }) => stems.get(name)!)));
  const stemIn = ({ name }: MediaItem) => {
    const stem = stems.get(name)!;
    return signature && stem.endsWith(signature) ? stem.slice(0, -signature.length) : stem;
  };
  const named = Map.groupBy(files, stemIn);
  const works = new Map<string, MediaItem[]>();
  for (const stem of [...named.keys()].toSorted((a, b) => a.length - b.length)) {
    // `night-drive-slow` is another version of `night-drive`.
    const base =
      named.size > MAX_COMPARED
        ? undefined
        : [...works.keys()].find((known) => hasTwoWords(known) && stem.startsWith(`${known} `));
    works.set(base ?? stem, [...(works.get(base ?? stem) ?? []), ...named.get(stem)!]);
  }
  const others = Map.groupBy(
    items.filter((item) => item.kind !== kind),
    (item) => {
      const stem = stemIn(item);
      const starts = [...works.keys()].filter(
        (known) => stem === known || stem.startsWith(`${known} `),
      );
      return starts.toSorted((a, b) => b.length - a.length)[0];
    },
  );
  const titleIn = ({ name }: MediaItem) => {
    // The number says where it goes in its set.
    const title = titleOf(plainName(name)).replace(/^\d{2} (?=\p{L})/u, "");
    const isSigned = signature !== "" && title.toLowerCase().endsWith(signature);
    return isSigned ? title.slice(0, -signature.length) : title;
  };
  return [...works].map(([stem, own]) => ({
    name: own.map(titleIn).toSorted((a, b) => a.length - b.length)[0]!,
    files: own,
    others: others.get(stem) ?? [],
  }));
}

function toPiece(
  { name, files, others }: Work,
  folders: ReadonlyArray<string>,
  approved: Approved,
): FoundPiece {
  const versions = versionsOf(files, approved);
  const { file } = versions[0]!;
  const items = [...files, ...others];
  const pictures = others.filter(({ kind, sequence }) => kind === "image" && !sequence);
  const cover =
    pictures.find((item) => COVER.test(item.name)) ??
    (file.kind === "audio" ? pictures.toSorted((a, b) => b.size - a.size)[0] : undefined);
  return {
    id: folders[0] ?? file.path,
    name,
    folders,
    versions,
    cover,
    items,
    modifiedMs: Math.max(...items.map(({ modifiedMs }) => modifiedMs)),
  };
}

/** A folder that is one piece. Older versions of it can have folders of their own. */
function folderPiece(
  folders: ReadonlyArray<string>,
  items: ReadonlyArray<MediaItem>,
  approved: Approved,
): FoundPiece {
  const kind = mainKind(items);
  const all = items.filter((item) => item.kind === kind);
  const own = new Set(folders.map((folder) => stemOf(`${nameOf(folder)}.`)));
  // `Juno.png` stands for the folder `Juno`, and not `Juno_back.png` beside it.
  const named = all.filter(({ name, path }) => approved.has(path) || own.has(stemOf(name)));
  const candidates = named.length > 0 ? named : all;
  const [best] = candidates.toSorted(bestFirst(candidates, approved));
  const stem = stemOf(best!.name);
  const isVersion = (item: MediaItem) => item.kind === kind && stemOf(item.name) === stem;
  const name = titleOf(folders.at(-1)!);
  const files = items.filter(isVersion);
  return toPiece(
    { name, files, others: items.filter((item) => !isVersion(item)) },
    folders,
    approved,
  );
}

/** The pieces that are only files, without folders of their own. */
function loosePieces(path: string, items: ReadonlyArray<MediaItem>, approved: Approved) {
  const pieces: FoundPiece[] = [];
  let left = items;
  for (const kind of ["video", "audio", "model3d", "image"] as const) {
    const works = left.some((item) => item.kind === kind) ? worksIn(left, kind) : [];
    if (kind === "image" && works.length > (GALLERY.test(nameOf(path)) ? 1 : MAX_PICTURES)) {
      return [...pieces, folderPiece([path], left, approved)];
    }
    const used = new Set(works.flatMap(({ files, others }) => [...files, ...others]));
    left = left.filter((item) => !used.has(item));
    pieces.push(...works.map((work) => toPiece(work, [], approved)));
  }
  return pieces;
}

const byAge = (a: FoundPiece, b: FoundPiece) =>
  b.modifiedMs - a.modifiedMs || a.id.localeCompare(b.id);

/** The pieces of a project: each folder or file in the folders that hold them. */
export function findShelves(
  index: MediaIndex,
  roles: FolderRoles,
  config: GameAssetConfig,
  approved: Approved,
): FoundShelf[] {
  const shelves: FoundShelf[] = [];
  const add = (path: string, name: string, pieces: ReadonlyArray<FoundPiece>, isSet = false) => {
    if (pieces.length > 0) shelves.push({ path, name, isSet, pieces: pieces.toSorted(byAge) });
  };
  const read = (path: string, depth: number) => {
    const pieces: FoundPiece[] = [];
    const editions = new Map<string, string[]>();
    for (const folder of index.foldersIn(path, config)) {
      const name = nameOf(folder);
      if (roles.at(folder) || NO_PIECE.test(name)) continue;
      if (depth < MAX_DEPTH && CATEGORY.test(name)) {
        read(folder, depth + 1);
        continue;
      }
      // A folder has no extension, and the dot in its name is part of it.
      const key = versionStem(`${name}.`);
      editions.set(key, [...(editions.get(key) ?? []), folder]);
    }
    for (const found of editions.values()) {
      const versionIn = (folder: string) => versionNumber(`${nameOf(folder)}.`);
      const folders = found.toSorted((a, b) => versionIn(b) - versionIn(a) || b.localeCompare(a));
      const items = folders
        .flatMap((folder) => index.below(folder, config))
        .filter((item) => isShownMedia(item.name));
      if (items.length === 0) continue;
      const kind = mainKind(items);
      // Several videos or songs in one folder are a set, and each one is a piece.
      const works = kind === "video" || kind === "audio" ? worksIn(items, kind) : [];
      if (works.length < 2) pieces.push(folderPiece(folders, items, approved));
      else {
        const each = works.map((work) => toPiece(work, [], approved));
        add(folders[0]!, titleOf(folders.at(-1)!), each, true);
      }
    }
    const loose = index.siblings(`${path}/`).filter((item) => isShownMedia(item.name));
    add(path, titleOf(path), [...pieces, ...loosePieces(path, loose, approved)]);
  };
  for (const { path, holds } of roles.known) if (holds === "pieces") read(path, 0);
  return shelves.toSorted(
    (a, b) => b.pieces[0]!.modifiedMs - a.pieces[0]!.modifiedMs || a.path.localeCompare(b.path),
  );
}

/** Finds a piece again, also after a newer version of it got a name or folder of its own. */
export function findPiece(shelves: ReadonlyArray<FoundShelf>, id: string) {
  const pieces = shelves.flatMap((shelf) => shelf.pieces);
  return (
    pieces.find((piece) => piece.id === id) ??
    pieces.find(
      ({ folders, items }) => folders.includes(id) || items.some(({ path }) => path === id),
    )
  );
}
