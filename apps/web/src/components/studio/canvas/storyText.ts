const FENCE = /```[\s\S]*?(?:```|$)/gu;
const IMAGE = /!\[[^\]\n]*\]\([^)\n]*(?:\)|$)/gu;
/** The server cuts long texts off, so the last link can lack its end. */
const LINK = /\[([^\]\n]*)\]\(<?([^()<>\n]*?)>?(?:\)|$)/gu;
const ADDRESS = /https?:\/\/[^\s<>"'`)\]]+/giu;
const QUOTED_PATH = /@?"(?:[^"\n]*[\\/])?([^"\\/\n]+\.[a-z\d]{1,8})"/giu;
const PATH =
  /@?(?:[a-z]:|~|\.{1,2})?(?:[\\/]?[^\s\\/:*?"<>|()[\]`]+)?(?:[\\/][^\s\\/:*?"<>|()[\]`]+)+/giu;
const LINE_MARKUP = /^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)|<\/?[a-z][^>\n]*>|\||-{3,}/gimu;
const EMPHASIS = /\*+|__|`|~~/gu;
const REPEATED = /(\S+\.\S+)((?: \1)+)(?= |$)/gu;

const lastPart = (path: string) => path.split(/[\\/]/u).findLast((part) => part !== "") ?? path;

/** A path says what it is by its end. Words with a slash, such as "and/or", stay whole. */
function shortPath(path: string) {
  const name = lastPart(path);
  const isPath =
    /^(?:@|[a-z]:|~|\.{1,2}[\\/]|[\\/])/iu.test(path) || /\.[a-z\d]{1,8}$/iu.test(name);
  return isPath ? name : path;
}

const siteOf = (address: string) => URL.parse(address)?.host.replace(/^www\./u, "") ?? address;

/** What a message says, without markup, and with sites and names in place of whole addresses. */
export const plainText = (text: string) =>
  text
    .replace(FENCE, " ")
    .replace(IMAGE, " ")
    .replace(LINK, (_, label: string, target: string) => label.trim() || shortPath(target))
    .replace(ADDRESS, siteOf)
    .replace(QUOTED_PATH, "$1")
    .replace(PATH, shortPath)
    .replace(LINE_MARKUP, " ")
    .replace(EMPHASIS, "")
    .replace(/[\s\u200B]+/gu, " ")
    .replace(REPEATED, (_, site: string, rest: string) => `${site} ×${rest.split(" ").length}`)
    .trim();

/** Lines that only lead to a file, which the card shows by itself, and the ruler of a table. */
const LINK_LINES = /^\W*(?:\[[^\]\n]*\]\([^)\n]*(?:\)|$)\W*)+$/gmu;
const TABLE_RULERS = /^[\s|:-]*-{3,}[\s|:-]*$/gmu;

/** What a reply says besides the files it links to. */
export const replyText = (text: string) =>
  plainText(text.replace(LINK_LINES, "").replace(TABLE_RULERS, ""));

const PHRASE_LENGTH = 60;

/** Some words of a message exactly as the chat shows them, to find it by. */
export function findablePhrase(text: string): string {
  const pieces = text
    .split(/https?:\/\/\S+|[\n`*_#>|[\]()]+/u)
    .map((piece) => piece.trim())
    .filter((piece) => piece !== "");
  const piece = pieces.find((candidate) => /\S\s+\S/u.test(candidate)) ?? pieces[0] ?? text.trim();
  if (piece.length <= PHRASE_LENGTH) return piece;
  const cut = piece.slice(0, PHRASE_LENGTH);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), PHRASE_LENGTH / 2));
}
