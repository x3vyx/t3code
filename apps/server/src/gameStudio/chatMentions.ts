import {
  extractInlineCodeSpans,
  extractMarkdownLinkHrefs,
  safeDecodeURIComponent,
} from "@t3tools/shared/markdownLinks";

import { nameOf, parentOf } from "./mediaIndex.ts";
import { extensionOf, isShownMedia, SHOWN_EXTENSIONS } from "./mediaKinds.ts";

const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/gu;
const ARCHIVE_NAME = /\.(?:zip|rar|7z)$/iu;

/** A path as agents write it, `/C:/project/a.png` or `.\a.png`, in the form the disk uses. */
export function tidyPath(written: string): string {
  return safeDecodeURIComponent(written.replace(INVISIBLE, "").trim())
    .replace(/^file:\/\/\/?/iu, "")
    .replaceAll("\\", "/")
    .replace(/^\/(?=[a-z]:\/)/iu, "")
    .replace(/(?<=\.[a-z\d]{1,8})(?:[?#].*|:\d+(?::\d+)?)$/iu, "")
    .replace(/^\.\//u, "");
}

const isAddress = (path: string) => /^[a-z][a-z\d+.-]+:/iu.test(path) && !/^[a-z]:\//iu.test(path);

/** The media files, and the folders and archives, that a reply points at. */
export function namedIn(reply: string) {
  const media = new Set<string>();
  const places = new Set<string>();
  const add = (written: string, isLink: boolean) => {
    const path = tidyPath(written);
    if (!path || isAddress(path)) return;
    if (isShownMedia(path)) media.add(path);
    else if (ARCHIVE_NAME.test(path)) places.add(parentOf(path));
    else if (path.includes("/") && (isLink || path.endsWith("/")) && !extensionOf(nameOf(path))) {
      places.add(path.replace(/\/+$/u, ""));
    }
  };
  for (const href of extractMarkdownLinkHrefs(reply)) add(href, true);
  for (const code of extractInlineCodeSpans(reply)) add(code, false);
  return { media, places };
}

const SAVED = new RegExp(
  `(?<![\\w:/])(?:[a-z]:[\\\\/]|/)[^\\n"'<>|*?]*?\\.(?:${SHOWN_EXTENSIONS.join("|")})(?![\\w-])`,
  "iu",
);

/** The file an image tool says it saved, in its words or as a path alone. */
export function savedIn(output: string): string | null {
  const path = SAVED.exec(output)?.[0];
  return path ? tidyPath(path) : null;
}

/** What the commands and prompts of a turn name, with forward slashes. */
export interface Mentions {
  /** Media file names in lower case, and the same with the folder each one is in. */
  readonly files: Set<string>;
  /** Folders at least two deep in the workspace, whether or not they exist. */
  readonly folders: Set<string>;
}

const MEDIA_ENDING = new RegExp(`\\.(?:${SHOWN_EXTENSIONS.join("|")})(?![\\w-])`, "giu");
const NAME_BREAK = /["'`<>|*?\n\r\t=;,()[\]{}]/u;
const PATH = /(?:[a-z]:)?(?:[\p{L}\p{N}_@.+~-]*\/)+[\p{L}\p{N}_@.+-]*/giu;
const MAX_NAME = 200;
const MAX_DEPTH = 8;

function addFile(files: Set<string>, found: string) {
  const parts = found.trim().toLowerCase().split("/");
  const name = parts.at(-1)!;
  const folder = parts.at(-2);
  if (folder) files.add(`${folder.slice(folder.lastIndexOf(" ") + 1)}/${name}`);
  // A name can have spaces and so can what comes before it: each word may be where it starts.
  for (let at = 0; ;) {
    files.add(name.slice(at));
    const space = name.indexOf(" ", at);
    if (space === -1) return;
    at = space + 1;
  }
}

/** Adds what one command, prompt or tool input names. `root` is the workspace. */
export function addMentions({ files, folders }: Mentions, text: string, root: string) {
  const flat = text
    .replaceAll("\\\\", "/")
    .replaceAll("\\", "/")
    .replace(/\/{2,}/gu, "/");
  let end = 0;
  for (const { 0: ending, index } of flat.matchAll(MEDIA_ENDING)) {
    let start = index;
    while (start > Math.max(end, index - MAX_NAME) && !NAME_BREAK.test(flat[start - 1]!)) start--;
    end = index + ending.length;
    addFile(files, flat.slice(start, end));
  }
  const base = `${root.replaceAll("\\", "/")}/`.toLowerCase();
  for (const [found] of flat.matchAll(PATH)) {
    let path = found.replace(/^(?:\.{1,2}\/)+/u, "");
    if (base[1] === ":") path = path.replace(/^\/([a-z])(?=\/)/iu, "$1:");
    if (/^(?:[a-z]:)?\//iu.test(path)) {
      if (!path.toLowerCase().startsWith(base)) continue;
      path = path.slice(base.length);
    }
    const parts = path.split("/").filter(Boolean);
    if (extensionOf(parts.at(-1) ?? "")) parts.pop();
    for (let depth = 2; depth <= Math.min(parts.length, MAX_DEPTH); depth++) {
      folders.add(parts.slice(0, depth).join("/"));
    }
  }
}
