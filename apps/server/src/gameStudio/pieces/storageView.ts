import type { StudioFolder } from "@t3tools/contracts/gameStudio";
import type {
  GameStudioCleanUpInput,
  GameStudioStorage,
  StudioDraft,
  StudioSetAside,
} from "@t3tools/contracts/studioPieces";
import * as DateTime from "effect/DateTime";

import { nameOf, parentOf } from "../mediaIndex.ts";
import { isUnreadFolder } from "../mediaKinds.ts";
import type { FoundShelf } from "./findPieces.ts";
import { namedLike, type FolderRoles } from "./folderRoles.ts";
import type { FolderSizes } from "./folderSizes.ts";

const MAX_DRAFTS = 400;
const MAX_FOLDERS = 200;
const MAX_PARTS = 60;
/** A folder smaller than this is not what fills a disk. */
const WORTH_A_LOOK = 50_000_000;

export type DraftPlace = Extract<
  GameStudioCleanUpInput["change"],
  { readonly op: "setAside" }
>["drafts"][number];

type Finished = NonNullable<StudioDraft["finished"]>;

export interface StorageLayout {
  readonly roles: FolderRoles;
  /** What a folder of drafts led to. */
  readonly finishedFrom: (folder: string) => Finished | undefined;
  /** What someone said about single folders. */
  readonly said: ReadonlyMap<string, StudioFolder>;
  /** The files the user approved or keeps behind the chats. */
  readonly wanted: ReadonlyArray<string>;
}

/** A set is found before the pieces in it, which often have its name too. */
export function finishedFrom(shelves: ReadonlyArray<FoundShelf>): StorageLayout["finishedFrom"] {
  const sets = shelves.flatMap(({ isSet, name, path }) => (isSet ? { name, shelf: path } : []));
  const pieces = shelves.flatMap((shelf) =>
    shelf.pieces.map(({ id, name }) => ({ name, shelf: shelf.path, piece: id })),
  );
  return namedLike<Finished>([...sets, ...pieces]);
}

/** Whether a folder is only drafts, so that it can leave the project. */
export const isDraftPlace = (roles: FolderRoles, { path, loose }: DraftPlace) =>
  roles.ownerOf(path)?.holds === "drafts" && (loose === true || roles.isWhole(path));

/** Whether a file goes with a place. */
export const isInPlace = ({ path, loose }: DraftPlace, file: string) =>
  loose ? parentOf(file) === path : file.startsWith(`${path}/`);

type Tree = FolderSizes["tree"];

/** A folder of drafts goes one part at a time, unless someone looked at it and judged all of it. */
function draftPlaces({ roles, said }: StorageLayout, tree: Tree): DraftPlace[] {
  const partsOf = (path: string): DraftPlace[] => [
    ...(tree.get(path) ?? []).flatMap((folder) => {
      if (roles.at(folder)) return [];
      return roles.isWhole(folder) ? { path: folder } : partsOf(folder);
    }),
    { path, loose: true },
  ];
  return roles.known.flatMap(({ path, holds }) => {
    if (holds !== "drafts") return [];
    return said.get(path)?.canGo !== undefined && roles.isWhole(path) ? { path } : partsOf(path);
  });
}

function describeDraft(
  place: DraftPlace,
  { finishedFrom, said, wanted }: StorageLayout,
  sizes: FolderSizes,
): StudioDraft | null {
  const { path, loose } = place;
  const size = loose ? sizes.at(path)?.own : sizes.at(path)?.all;
  if (!size || size.files === 0) return null;
  const { note, canGo } = (loose ? undefined : said.get(path)) ?? {};
  const finished = loose ? undefined : finishedFrom(nameOf(path));
  const kept = wanted.filter((file) => isInPlace(place, file)).length;
  return {
    ...place,
    sizeBytes: size.sizeBytes,
    files: size.files,
    modifiedAt: DateTime.formatIso(DateTime.makeUnsafe(size.modifiedMs)),
    ...(finished ? { finished } : {}),
    ...(kept > 0 ? { wanted: kept } : {}),
    ...(note ? { note } : {}),
    ...(canGo === undefined ? {} : { canGo }),
  };
}

const heaviestFirst = (a: { readonly sizeBytes: number }, b: { readonly sizeBytes: number }) =>
  b.sizeBytes - a.sizeBytes;

/** The size of each folder at the top, and of each one that was said to hold something. */
function describeFolders(
  roles: FolderRoles,
  sizes: FolderSizes,
  tree: Tree,
): GameStudioStorage["folders"] {
  const folders = new Map<string, { sizeBytes: number; files: number }>();
  for (const path of [...(tree.get("") ?? []), ...roles.known.map((known) => known.path)]) {
    const size = sizes.at(path)?.all;
    if (size) folders.set(path, { sizeBytes: size.sizeBytes, files: size.files });
  }
  // What one of them has inside another counts once, for the inner one.
  for (const path of folders.keys()) {
    let above = parentOf(path);
    while (above !== "" && !folders.has(above)) above = parentOf(above);
    const outer = folders.get(above);
    if (!outer) continue;
    const { sizeBytes, files } = sizes.at(path)!.all;
    outer.sizeBytes -= sizeBytes;
    outer.files -= files;
  }
  const partsOf = (path: string) =>
    (tree.get(path) ?? [])
      .flatMap((part) => {
        const { sizeBytes, files } = sizes.at(part)!.all;
        return sizeBytes < WORTH_A_LOOK || folders.has(part)
          ? []
          : { path: part, sizeBytes, files };
      })
      .toSorted(heaviestFirst)
      .slice(0, MAX_PARTS);
  return [...folders]
    .toSorted(([, a], [, b]) => heaviestFirst(a, b))
    .slice(0, MAX_FOLDERS)
    .map(([path, size]) => {
      const holds = roles.ownerOf(path)?.holds ?? "other";
      // Drafts are listed one by one, and nobody clears away part of a git folder.
      const isClosed = holds === "drafts" || path.split("/").some(isUnreadFolder);
      return { path, holds, ...size, parts: isClosed ? [] : partsOf(path) };
    });
}

export function describeStorage(
  layout: StorageLayout,
  sizes: FolderSizes,
  rest: {
    readonly measuring: boolean;
    readonly freeBytes: number | undefined;
    readonly setAside: ReadonlyArray<StudioSetAside>;
  },
): GameStudioStorage {
  const { files = 0, sizeBytes = 0 } = sizes.at("")?.all ?? {};
  const { tree } = sizes;
  return {
    measuring: rest.measuring,
    sizeBytes,
    files,
    ...(rest.freeBytes === undefined ? {} : { freeBytes: rest.freeBytes }),
    folders: describeFolders(layout.roles, sizes, tree),
    drafts: draftPlaces(layout, tree)
      .flatMap((place) => describeDraft(place, layout, sizes) ?? [])
      .toSorted(heaviestFirst)
      .slice(0, MAX_DRAFTS),
    setAside: rest.setAside,
  };
}
