import type { StudioFolder, StudioFolderHolds } from "@t3tools/contracts/gameStudio";
import type { StudioKnownFolder } from "@t3tools/contracts/studioPieces";
import type { StudioPlanKind } from "@t3tools/contracts/studioPlan";

import { nameOf, parentOf } from "../mediaIndex.ts";
import { isUnreadFolder } from "../mediaKinds.ts";

const RESULTS =
  /^(?:out|outputs?|finals?|finished|exports?|released?|releases|published|deliverables|entregas?|prontos?|finais)$/iu;
/** A game's other results are the game itself, built. */
const GAME_RESULTS = /^(?:finals?|finished|prontos?|finais)$/iu;
const SONGS = /^(?:musics?|musicas?|músicas?|songs?|albums?|tracks|beats)$/iu;
/** Kept by type or by name. Only a project without a folder for its results shows its pieces so. */
const COLLECTIONS =
  /^(?:art|arte|assets?|showcase|characters|sprites|models|songs|albums|videos|paintings|illustrations)$/iu;
const SOURCE =
  /^(?:raw|sources?|footage|clips|musics?|sfx|sounds?|audios?|fonts?|refs?|references?|stems|samples|stock|materials?)$/iu;
const DRAFTS = /^(?:work|wip|tmp|temp|drafts?|scratch|tries|previews|\.qa|rascunhos?)$/iu;

/** What each folder of a project holds, as someone said or as its name tells. */
export class FolderRoles {
  readonly #roles: ReadonlyMap<string, StudioKnownFolder>;

  /** `folders` are the ones at the top of the project, and the ones directly in those. */
  constructor(
    folders: ReadonlyArray<string>,
    saved: ReadonlyArray<StudioFolder> = [],
    kind: StudioPlanKind | null = null,
  ) {
    const roles = new Map<string, StudioKnownFolder>();
    this.#roles = roles;
    for (const { path, holds } of saved) {
      if (holds && !path.split("/").some(isUnreadFolder)) roles.set(path, { path, holds });
    }
    // In an app, a folder such as `out` or `assets` is part of the code.
    if (kind === "app") return;
    const guess = (pattern: RegExp, holds: StudioFolderHolds) => {
      for (const path of folders) {
        // Further down only drafts are told by their name, as in `builds/work`.
        if (path.includes("/") && (holds !== "drafts" || this.ownerOf(path))) continue;
        if (roles.has(path) || !pattern.test(nameOf(path))) continue;
        roles.set(path, { path, holds, guessed: true });
      }
    };
    guess(kind === "game" ? GAME_RESULTS : RESULTS, "pieces");
    if (kind === "music") guess(SONGS, "pieces");
    if (![...roles.values()].some(({ holds }) => holds === "pieces")) guess(COLLECTIONS, "pieces");
    guess(SOURCE, "source");
    guess(DRAFTS, "drafts");
  }

  get known(): ReadonlyArray<StudioKnownFolder> {
    return [...this.#roles.values()];
  }

  /** What was said about this folder itself. */
  at(path: string): StudioFolderHolds | undefined {
    return this.#roles.get(path)?.holds;
  }

  /** Whether nothing was said about a folder inside this one. */
  isWhole(path: string): boolean {
    return ![...this.#roles.keys()].some((known) => known.startsWith(`${path}/`));
  }

  /** The folder that decides what this one holds, which can be itself. */
  ownerOf(path: string): StudioKnownFolder | undefined {
    for (let at = path; at !== ""; at = parentOf(at)) {
      const known = this.#roles.get(at);
      if (known) return known;
    }
    return undefined;
  }
}

const VERSION = /(?:^|[-_. ])(?:v|ver|version|take|r)[-_. ]?\d+(?=[-_. ]|$)/giu;

/** `After-Hours-V2` as a title: `After Hours`. The dash of a date or a score stays. */
export function titleOf(path: string) {
  const name = nameOf(path);
  const plain = name
    .replace(VERSION, "")
    .replace(/_+/gu, " ")
    .replace(/(?<!\d)-+|-+(?!\d)/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const title = plain || name;
  // Capitals that are there were meant, as in `m0NESY`.
  return title === title.toLowerCase() ? title.charAt(0).toUpperCase() + title.slice(1) : title;
}

const wordsOf = (name: string) =>
  titleOf(name)
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** Finds what a folder of drafts is called after: its name, or the first words of it. */
export function namedLike<T extends { readonly name: string }>(things: ReadonlyArray<T>) {
  const known = things.map((thing) => ({ thing, words: wordsOf(thing.name) }));
  return (folder: string): T | undefined => {
    const own = wordsOf(folder);
    return known.find(({ words }) => {
      const [short, long] = own.length <= words.length ? [own, words] : [words, own];
      const isTelling = short.some((word) => word.length >= 4 && !/^\d+$/u.test(word));
      return isTelling && short.every((word, index) => word === long[index]);
    })?.thing;
  };
}
