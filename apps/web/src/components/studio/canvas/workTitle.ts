import type { GameStoryStep } from "@t3tools/contracts/gameStudio";

import { plainText } from "./storyText";

const LONGEST = 48;
/** Counters, ids and words for any file say nothing about a work. */
const EMPTY_WORD =
  /^(?:v?\d+[a-z]?|[\da-f]{8,}|final|copy|new|img|image|video|output|render|preview)$/iu;
const LEADING_SITES = /^(?:[\w-]+(?:\.[\w-]+)+(?: ×\d+)?[\s,:]+)+/u;

const wordsOf = (name: string) =>
  name
    .replace(/\.[^.]+$/u, "")
    .split(/[-_.\s]+/u)
    .filter((word) => word !== "");

/** The words most of the files begin with, such as "Dragon trailer" for its ten versions. */
function sharedName(names: ReadonlyArray<string>): string {
  let alike = names.map(wordsOf);
  let shared = 0;
  for (;;) {
    const at = (words: ReadonlyArray<string>) => words[shared]?.toLowerCase() ?? "";
    const next = alike
      .map((words) => alike.filter((others) => at(others) === at(words)))
      .reduce((best, group) => (group.length > best.length ? group : best));
    const word = at(next[0]!);
    if (word === "" || next.length < names.length * 0.6 || EMPTY_WORD.test(word)) break;
    alike = next;
    shared++;
  }
  const title = alike[0]!.slice(0, shared).join(" ");
  return title === "" ? "" : title[0]!.toUpperCase() + title.slice(1);
}

function beginning(text: string) {
  if (text.length <= LONGEST) return text;
  const cut = text.slice(0, LONGEST);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), LONGEST / 2)).trimEnd()}…`;
}

/** What a work is called: by the files it made, or else by how it was asked for. */
export function workTitle(steps: ReadonlyArray<GameStoryStep>): string {
  const names = steps.flatMap(
    ({ results }) => results.find(({ role }) => role === "made")?.asset.name ?? [],
  );
  const shared = names.length > 0 ? sharedName(names) : "";
  if (shared.length > 2) return beginning(shared);
  const asked = steps
    .map(({ ask }) => plainText(ask?.text ?? "").replace(LEADING_SITES, ""))
    .find((text) => text !== "");
  return beginning(asked ?? names[0] ?? "");
}
