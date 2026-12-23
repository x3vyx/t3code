import type { GameStoryMessage } from "@t3tools/contracts/gameStudio";
import { truncate } from "@t3tools/shared/String";
import * as DateTime from "effect/DateTime";

import type { Mentions } from "./chatMentions.ts";
import { nameOf, parentOf } from "./mediaIndex.ts";
import { extensionOf, mediaTypeOf } from "./mediaKinds.ts";

/** A message that asked for something, from the user or from an agent of another chat. */
export interface StoryAsk {
  readonly messageId: string;
  readonly text: string;
  readonly atMs: number;
  readonly by: "user" | "agent";
  readonly attachments: ReadonlyArray<StoryAttachment>;
}

export interface StoryAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
}

const MAX_ATTACHMENTS = 12;

export const toStoryMessage = (ask: StoryAsk, length: number): GameStoryMessage => ({
  messageId: ask.messageId,
  text: truncate(ask.text, length),
  at: DateTime.formatIso(DateTime.makeUnsafe(ask.atMs)),
  by: ask.by,
  attachments: ask.attachments.slice(0, MAX_ATTACHMENTS),
});

export type StoryState = "live" | "done" | "failed" | "stopped";

/** One turn of a chat, cut down to what its story needs. */
export interface StoryRun {
  readonly id: string;
  readonly ordinal: number;
  readonly state: StoryState;
  readonly startedMs: number;
  readonly endedMs: number | null;
  /** Empty for a turn that a finished task, a restart or a timer started. */
  readonly asks: ReadonlyArray<StoryAsk>;
  readonly reply: string;
  /** Media the replies name, the last reply first. */
  readonly named: ReadonlyArray<string>;
  /** Folders and archives the replies name. */
  readonly places: ReadonlyArray<string>;
  /** Pictures an image tool saved. */
  readonly generated: ReadonlyArray<string>;
  /** Pictures the agent looked at, newest first. */
  readonly viewed: ReadonlyArray<string>;
  readonly changedFiles: number;
  readonly mentions: Mentions;
  /** The turn this one goes on with, after a restart or once a task it started is done. */
  readonly continues: string | null;
}

export interface StoryFile {
  /** Relative to the workspace, or absolute for a file outside it. */
  readonly path: string;
  readonly outside: boolean;
  readonly size: number;
  readonly modifiedMs: number;
  /** A copy keeps the older `modifiedMs`, and this says when it was made. */
  readonly createdMs: number;
}

export interface StoryFiles {
  readonly find: (path: string) => StoryFile | null;
  readonly hasFolder: (path: string) => boolean;
  /** How many files of the workspace have each of these names, all in lower case. */
  readonly countNamed: (names: ReadonlySet<string>) => ReadonlyMap<string, number>;
  readonly writtenIn: (folder: string, fromMs: number, toMs: number) => ReadonlyArray<StoryFile>;
  /** The newest files of the workspace that were written after a moment, a few at most. */
  readonly writtenSince: (fromMs: number) => ReadonlyArray<StoryFile>;
}

export interface StoryResult extends StoryFile {
  /** `seen` is a picture the agent took to check its work. */
  readonly role: "made" | "seen";
  /** The same result in other sizes or qualities. */
  readonly variants: ReadonlyArray<StoryFile>;
}

export interface StorySource {
  readonly stepId: string;
  /** Which of that step's results it was made from, when it used only one. */
  readonly result: number | null;
}

export interface StoryStep {
  readonly id: string;
  readonly ordinal: number;
  readonly ask: StoryAsk | null;
  /** What was said since the last step. */
  readonly talk: ReadonlyArray<StoryAsk>;
  readonly state: StoryState;
  readonly startedMs: number;
  readonly endedMs: number | null;
  readonly results: ReadonlyArray<StoryResult>;
  /** How many more media files it wrote where its results are, such as test renders. */
  readonly others: number;
  readonly changedFiles: number;
  readonly reply: string;
  /** The steps it continues, the main one first. None for the start of a work. */
  readonly sources: ReadonlyArray<StorySource>;
}

/** Sizes and qualities of one export: `intro-4K.mp4` and `intro-HQ-TikTok.mp4` are both `intro`. */
const QUALITY =
  /(?:[-_. ]+(?:4k|2k|8k|uhd|fhd|hd|hq|lq|sd|[1-4]x|\d{3,4}p|\d{3,4}x\d{3,4}|\d{2,3}fps|master|upscaled?|tiktok|reels?|shorts|youtube|insta(?:gram)?|whats(?:app)?|discord|leve|compress(?:ed)?|h26[45]|hevc|prores))+$/iu;

const stemOf = (path: string) => {
  const name = nameOf(path);
  return name.slice(0, name.length - extensionOf(name).length);
};

/** Puts the sizes of one export together under the plainest of their names. */
function groupVariants(files: ReadonlyArray<StoryFile>, role: StoryResult["role"]): StoryResult[] {
  const groups = Map.groupBy(files, ({ path }) =>
    [parentOf(path), stemOf(path).replace(QUALITY, "").toLowerCase(), mediaTypeOf(path)?.kind].join(
      "\0",
    ),
  );
  return [...groups.values()].map((group) => {
    const [first, ...variants] = group.toSorted(
      (a, b) => stemOf(a.path).length - stemOf(b.path).length,
    );
    return { ...first!, role, variants };
  });
}

/** The turns of one step, before what they made is known. */
interface Draft {
  readonly id: string;
  readonly ordinal: number;
  readonly runs: StoryRun[];
  readonly asks: ReadonlyArray<StoryAsk>;
}

/**
 * Joins the turns nobody asked for to the one they belong to: the results of a task go to the
 * turn that started it, and a turn cut short by a restart goes on in the next one.
 */
function joinRuns(runs: ReadonlyArray<StoryRun>): Draft[] {
  const drafts: Draft[] = [];
  const byRun = new Map<string, Draft>();
  for (const run of runs) {
    const host =
      run.asks.length > 0
        ? undefined
        : ((run.continues ? byRun.get(run.continues) : undefined) ?? drafts.at(-1));
    const draft = host ?? { id: run.id, ordinal: run.ordinal, runs: [], asks: run.asks };
    if (!host) drafts.push(draft);
    draft.runs.push(run);
    byRun.set(run.id, draft);
  }
  return drafts;
}

/** Clocks and copies are never exact, and a file is often finished just after the reply. */
const BEFORE_MS = 5_000;
const AFTER_MS = 60_000;
const MAX_RESULTS = 24;
const MAX_SEEN = 4;

const isLive = (draft: Draft) => draft.runs.some(({ state }) => state === "live");
const beganAt = (draft: Draft) => draft.runs[0]!.startedMs - BEFORE_MS;
const endOf = (draft: Draft) =>
  draft.runs.some(({ endedMs }) => endedMs === null)
    ? Number.POSITIVE_INFINITY
    : Math.max(...draft.runs.map(({ endedMs }) => endedMs!));

const wroteIn = (draft: Draft, { modifiedMs, createdMs }: StoryFile) =>
  [modifiedMs, createdMs].some((at) => at >= beganAt(draft) && at <= endOf(draft) + AFTER_MS);
const existedBefore = (draft: Draft, { modifiedMs, createdMs }: StoryFile) =>
  Math.max(modifiedMs, createdMs) < beganAt(draft);

/** `01-shoes.png` and `02-boots.png` are one set, and a reply that shows some of it means all. */
const isNumbered = (path: string) => /^\d{1,3}[-_. ]+\p{L}{2,}/u.test(nameOf(path));

interface Found {
  readonly made: ReadonlyMap<string, StoryFile>;
  /** The other media it wrote where its results are, such as test renders. */
  readonly others: ReadonlyArray<string>;
}

/** `next` is when the request after this one began, whose files are its own. */
function findMade(draft: Draft, next: number, files: StoryFiles): Found {
  const made = new Map<string, StoryFile>();
  const outside = new Map<string, StoryFile>();
  const add = (file: StoryFile | null) => {
    if (file) (file.outside ? outside : made).set(file.path, file);
  };
  const newestFirst = draft.runs.toReversed();
  for (const run of newestFirst) for (const path of run.named) add(files.find(path));
  const until = Math.max(endOf(draft), Math.min(endOf(draft) + AFTER_MS, next));
  const written = (folder: string) => files.writtenIn(folder, beganAt(draft), until);
  // A reply that only links a folder or an archive means everything new in it.
  if (made.size === 0) {
    for (const { places } of newestFirst) for (const place of places) written(place).forEach(add);
  }
  const others: string[] = [];
  for (const folder of new Set([...made.keys()].map(parentOf))) {
    for (const file of written(folder)) {
      if (made.has(file.path)) continue;
      if (isNumbered(file.path)) add(file);
      else others.push(file.path);
    }
  }
  if (made.size > 0) return { made, others };
  // What was generated outside the project was only a draft once something was saved inside it.
  for (const run of newestFirst) for (const path of run.generated) add(files.find(path));
  // An agent names its results when it is done. Until then its newest files show how it is going.
  if (outside.size === 0 && isLive(draft)) files.writtenSince(beganAt(draft)).forEach(add);
  return { made: made.size > 0 ? made : outside, others };
}

interface Results {
  readonly results: ReadonlyArray<StoryResult>;
  readonly others: ReadonlyArray<string>;
}

function findResults(drafts: ReadonlyArray<Draft>, files: StoryFiles): Results[] {
  const found = drafts.map((draft, index) => {
    const next = drafts[index + 1];
    return findMade(draft, next ? beganAt(next) : Number.POSITIVE_INFINITY, files);
  });
  // A file is shown where it was last written. One that was moved since fits no step by its times,
  // and then it goes to the first step that named it.
  const owners = new Map<string, number>();
  for (const [index, { made }] of found.entries()) {
    const draft = drafts[index]!;
    for (const [path, file] of made) {
      if (wroteIn(draft, file) || (!owners.has(path) && !existedBefore(draft, file))) {
        owners.set(path, index);
      }
    }
  }
  return drafts.map((draft, index) => {
    const { made } = found[index]!;
    const others = found[index]!.others.filter((path) => !owners.has(path));
    const own = groupVariants(
      [...made.values()].filter(({ path }) => owners.get(path) === index),
      "made",
    );
    if (own.length > 0) {
      const rest = own.slice(MAX_RESULTS).map(({ path }) => path);
      return { results: own.slice(0, MAX_RESULTS), others: [...others, ...rest] };
    }
    const seen = new Map<string, StoryFile>();
    for (const path of draft.runs.toReversed().flatMap(({ viewed }) => viewed)) {
      const file = files.find(path);
      if (file && wroteIn(draft, file) && seen.size < MAX_SEEN) seen.set(file.path, file);
    }
    return { results: groupVariants([...seen.values()], "seen"), others: [] };
  });
}

/** A draft that is worth a step of its own. */
interface Kept extends Results {
  readonly draft: Draft;
  readonly talk: ReadonlyArray<StoryAsk>;
}

const makes = ({ results }: Results) => results.some(({ role }) => role === "made");

const WORDS = /[\p{L}\p{N}]+/gu;

/** What a name starts with, a word longer each time: works in one folder differ by it. */
function nameBeginnings(path: string): string[] {
  const words = stemOf(path).replace(QUALITY, "").toLowerCase().match(WORDS) ?? [];
  return words
    .slice(0, 4)
    .map((_, index) => words.slice(0, index + 1).join(" "))
    .filter((start) => start.length >= 4 && !/^\d+$/u.test(start));
}

const LINK = /https?:\/\/[^\s<>"')\]]+/giu;

interface Clues {
  /** Real folders it worked in, and what the names of its results start with. */
  readonly traits: ReadonlySet<string>;
  /** Whether the request opens with a link no earlier one had, and whether it has anything new. */
  readonly opensWithNew: boolean;
  readonly bringsNew: boolean;
}

function cluesOf(steps: ReadonlyArray<Kept>, files: StoryFiles): Clues[] {
  const known = new Set<string>();
  return steps.map(({ draft, results, talk }) => {
    const traits = new Set<string>();
    for (const { mentions } of draft.runs) {
      for (const folder of mentions.folders) {
        if (files.hasFolder(folder)) traits.add(folder.toLowerCase());
      }
    }
    for (const { path, outside, role } of results) {
      if (outside || role === "seen") continue;
      const folder = parentOf(path).toLowerCase();
      if (folder) traits.add(folder);
      for (const start of nameBeginnings(path)) traits.add(`name:${start}`);
    }
    const isNew = ({ text }: StoryAsk) => (text.match(LINK) ?? []).some((link) => !known.has(link));
    const asks = [...talk, ...draft.asks];
    const opensWithNew = draft.asks.length > 0 && isNew(draft.asks[0]!);
    const bringsNew = asks.some((ask) => ask.attachments.length > 0 || isNew(ask));
    for (const { text } of asks) for (const link of text.match(LINK) ?? []) known.add(link);
    return { traits, opensWithNew, bringsNew };
  });
}

/** A folder or name that most steps share says nothing about any two of them. */
const MIN_CLUE = 0.7;
/** Counted as steps that share nothing, or a few common folders would tie the first steps up. */
const HEAD_START = 12;

/**
 * Tells how much each earlier step shares with one, asked about in order. Only what came before a
 * step counts, so its place in the story stays the same as the chat goes on.
 */
function likenessOf(clues: ReadonlyArray<Clues>) {
  const having = new Map<string, number[]>();
  return (index: number) => {
    const alike = Array.from({ length: index }, () => 0);
    for (const trait of clues[index]!.traits) {
      const steps = having.get(trait) ?? [];
      const weight = Math.log((HEAD_START + index + 1) / (steps.length + 1));
      if (weight >= MIN_CLUE) for (const earlier of steps) alike[earlier]! += weight;
      having.set(trait, [...steps, index]);
    }
    return alike;
  };
}

/** Tells which earlier steps' files one names, with the result when it is one of those shown. */
function openingsOf(steps: ReadonlyArray<Kept>, files: StoryFiles) {
  const written = steps.map(({ results, others }) => [
    ...results.flatMap((result, index) =>
      [result, ...result.variants].map(({ path }) => ({
        file: path,
        shown: index as number | null,
      })),
    ),
    ...others.map((file) => ({ file, shown: null })),
  ]);
  const nameIn = (path: string) => nameOf(path).toLowerCase();
  const known = files.countNamed(new Set(written.flat().map(({ file }) => nameIn(file))));
  const makers = new Map<string, { index: number; file: string; shown: number | null }[]>();
  for (const [index, own] of written.entries()) {
    for (const { file, shown } of own) {
      const name = nameIn(file);
      const keys = [`${nameIn(parentOf(file))}/${name}`];
      if ((known.get(name) ?? 0) <= 1) keys.push(name);
      for (const key of keys) {
        const maker = { index, file, shown };
        const makersOf = makers.get(key);
        if (makersOf) makersOf.push(maker);
        else makers.set(key, [maker]);
      }
    }
  }
  return (index: number) => {
    const own = new Set(written[index]!.map(({ file }) => file));
    const opened = new Map<number, Set<number | null>>();
    for (const { mentions } of steps[index]!.draft.runs) {
      for (const mention of mentions.files) {
        for (const maker of makers.get(mention) ?? []) {
          if (maker.index >= index || own.has(maker.file)) continue;
          const shown = opened.get(maker.index) ?? new Set();
          opened.set(maker.index, shown.add(maker.shown));
        }
      }
    }
    return opened;
  };
}

/** How much two steps share when they are likely one work, and when a new link says otherwise. */
const ALIKE = 1.2;
const VERY_ALIKE = 5;
const MAX_SOURCES = 3;

/**
 * Finds the earlier steps each one was made from. A step that opens an earlier result says so, and
 * one that shares the folders or the names of an earlier step goes on with that work. Within a work
 * a request is about the newest result, as in "make it darker", unless it clearly went back to an
 * older one.
 */
function findSources(steps: ReadonlyArray<Kept>, files: StoryFiles): StorySource[][] {
  const clues = cluesOf(steps, files);
  const alikeTo = likenessOf(clues);
  const openedBy = openingsOf(steps, files);
  const mains: number[] = [];
  /** The step that began the work each one belongs to. */
  const works: number[] = [];

  /** The step one mainly goes on from, or -1 when it starts a work. */
  const mainOf = (index: number, used: number | undefined): number => {
    const previous = index - 1;
    const alike = alikeTo(index);
    if (previous < 0) return -1;
    const best = Math.max(...alike);
    const { opensWithNew, bringsNew } = clues[index]!;
    const made = makes(steps[index]!);
    if (used === undefined) {
      // Only finished pieces come one after another. A step that changed code goes on with its app.
      const isPiece = made && makes(steps[previous]!);
      if (isPiece && (opensWithNew ? best < VERY_ALIKE : bringsNew && best < ALIKE)) return -1;
      if (best < ALIKE) return previous;
    }
    const closest = used ?? alike.indexOf(best);
    const isClose = alike[previous]! > 0 && alike[previous]! >= best * 0.35;
    const goesOn = isClose || !made || (used === undefined && !opensWithNew);
    if (goesOn && works[previous] === works[closest]) return previous;
    // Of several steps about as close, the newest is the version this one was made from.
    return used ?? alike.findLastIndex((value) => value >= best * 0.8);
  };
  const leadsTo = (from: number, to: number) => {
    for (let at = to; at !== -1; at = mains[at]!) if (at === from) return true;
    return false;
  };

  return steps.map((step, index) => {
    const opened = openedBy(index);
    const used = [...opened.keys()].toSorted((a, b) => b - a);
    const main = mainOf(index, used[0]);
    mains.push(main);
    works.push(main === -1 ? index : works[main]!);
    if (main === -1) return [];
    const sources = [main];
    for (const at of makes(step) ? used : []) {
      if (!sources.some((source) => leadsTo(at, source))) sources.push(at);
    }
    return sources.slice(0, MAX_SOURCES).map((at) => {
      const shown = [...(opened.get(at) ?? [])].filter((result) => result !== null);
      return { stepId: steps[at]!.draft.id, result: shown.length === 1 ? shown[0]! : null };
    });
  });
}

/**
 * Tells what a chat made, step by step. `runs` are its turns, oldest first. A turn that only
 * talked is kept with the step it led to.
 */
export function tellStory(runs: ReadonlyArray<StoryRun>, files: StoryFiles): StoryStep[] {
  const drafts = joinRuns(runs);
  const found = findResults(drafts, files);
  const kept: Kept[] = [];
  let talk: StoryAsk[] = [];
  for (const [index, draft] of drafts.entries()) {
    const { results, others } = found[index]!;
    const byUser = draft.asks[0]?.by === "user";
    const shows =
      makes({ results, others }) ||
      isLive(draft) ||
      (byUser &&
        (index === drafts.length - 1 || draft.runs.some(({ changedFiles }) => changedFiles > 0)));
    if (shows) {
      kept.push({ draft, results, others, talk });
      talk = [];
    } else if (byUser) {
      talk.push(...draft.asks);
    }
  }
  const sources = findSources(kept, files);
  return kept.map(({ draft, results, others, talk: before }, index) => {
    const last = draft.runs.at(-1)!;
    const ended = endOf(draft);
    return {
      id: draft.id,
      ordinal: draft.ordinal,
      ask: draft.asks[0] ?? null,
      talk: [...before, ...draft.asks.slice(1)],
      state: isLive(draft) ? "live" : last.state,
      startedMs: draft.runs[0]!.startedMs,
      endedMs: Number.isFinite(ended) ? ended : null,
      results,
      others: others.length,
      changedFiles: draft.runs.reduce((sum, { changedFiles }) => sum + changedFiles, 0),
      reply: last.reply,
      sources: sources[index]!,
    };
  });
}
