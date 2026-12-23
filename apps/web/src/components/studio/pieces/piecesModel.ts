/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { GameAssetEntry, StudioFolderHolds } from "@t3tools/contracts/gameStudio";
import type {
  GameStudioPieceReadResult,
  GameStudioPiecesListResult,
  GameStudioStorage,
  StudioDraft,
  StudioKnownFolder,
  StudioPiece,
} from "@t3tools/contracts/studioPieces";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";

import { formatBytes } from "~/lib/formatBytes";
import { formatDuration } from "../assets/assetModel";

export const HOLDS: ReadonlyArray<readonly [holds: StudioFolderHolds, label: string]> = [
  ["pieces", "Finished pieces"],
  ["source", "Source"],
  ["drafts", "Drafts"],
  ["other", "Something else"],
];

export const holdsOf = (folders: ReadonlyArray<StudioKnownFolder>, path: string) =>
  folders.find((folder) => folder.path === path)?.holds ?? "other";

/** The parts of the bar, in the order it shows them. */
export const WEIGHTS = [
  { holds: "drafts", label: "Drafts", color: "bg-orange-500" },
  { holds: "pieces", label: "Finished", color: "bg-blue-500" },
  { holds: "source", label: "Source", color: "bg-emerald-600" },
  { holds: "other", label: "Other", color: "bg-muted-foreground/45" },
] as const satisfies ReadonlyArray<{ holds: StudioFolderHolds; label: string; color: string }>;

/** How much each kind of folder weighs. Files outside of all folders are other ones. */
export function weightsOf({ folders, sizeBytes }: GameStudioStorage) {
  const weights: Record<StudioFolderHolds, number> = {
    pieces: 0,
    source: 0,
    drafts: 0,
    other: sizeBytes,
  };
  for (const folder of folders) {
    if (folder.holds === "other") continue;
    weights[folder.holds] += folder.sizeBytes;
    weights.other -= folder.sizeBytes;
  }
  return { ...weights, other: Math.max(0, weights.other) };
}

/** Undefined where the first page has nothing but folders. */
export const homeLabelOf = (home: GameStudioPiecesListResult | null) =>
  home && home.total > 0 ? "Pieces" : undefined;

export const sizeOf = (items: ReadonlyArray<{ readonly sizeBytes: number }>) =>
  items.reduce((sum, item) => sum + item.sizeBytes, 0);

export const counted = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** The set a piece is in, unless it lies in the folder for all of them or is all there is in it. */
export function setNameOf({ name, shelf }: StudioPiece, home: GameStudioPiecesListResult | null) {
  if (!home || holdsOf(home.folders, shelf) === "pieces") return undefined;
  const set = home.shelves.find(({ path }) => path === shelf)?.name;
  return set === name ? undefined : set;
}

export function factsOf({ dimensions, durationSeconds, sequence, sizeBytes }: GameAssetEntry) {
  return [
    ...(dimensions ? [`${dimensions.width}×${dimensions.height}`] : []),
    ...(durationSeconds === undefined ? [] : [formatDuration(durationSeconds)]),
    sequence ? counted(sequence.count, "frame") : formatBytes(sizeBytes),
  ].join(" · ");
}

const wordsOf = ({ name, extension }: GameAssetEntry) =>
  name.slice(0, name.length - extension.length).split(/[-_. ]+/u);

/** What tells another size of a file apart: `4K` for `clip_4K.mp4` beside `clip.mp4`. */
export function sizeLabel(file: GameAssetEntry, beside: GameAssetEntry) {
  const known = new Set(wordsOf(beside).map((word) => word.toLowerCase()));
  const own = wordsOf(file).filter((word) => !known.has(word.toLowerCase()));
  const { dimensions, extension } = file;
  const format = extension.replace(/^\./u, "").toUpperCase();
  if (own.length > 0) {
    return [...own, ...(extension === beside.extension ? [] : [format])].join(" ");
  }
  if (dimensions && dimensions.height !== beside.dimensions?.height) {
    return `${dimensions.width}×${dimensions.height}`;
  }
  return format;
}

/** Drafts are listed by folder, and the files that lie loose in it are one of them. */
export const draftKey = ({ path, loose }: Pick<StudioDraft, "path" | "loose">) =>
  loose ? `${path}/*` : path;

export const draftsOf = (
  { drafts }: GameStudioStorage,
  { id, shelf }: Pick<StudioPiece, "id" | "shelf">,
) =>
  drafts.filter(
    ({ finished }) =>
      finished?.piece === id || (finished?.shelf === shelf && finished.piece === undefined),
  );

const DAY = 86_400_000;

export const isOlderThan =
  (days: number, now: number) =>
  ({ modifiedAt }: Pick<StudioDraft, "modifiedAt">) =>
    now - Date.parse(modifiedAt) > days * DAY;

const link = serializeComposerFileLink;
const NOTES = "notes.md";

/** Where the notes of a piece belong: in its folder, or beside it under its own name. */
function notesPath({ folders, piece }: GameStudioPieceReadResult) {
  if (folders[0]) return `${folders[0]}/${NOTES}`;
  const { extension, relativePath } = piece.main;
  return `${relativePath.slice(0, relativePath.length - extension.length)}.md`;
}

/** Ends where the user writes what is different this time. */
export function anotherPrompt({ folders, notes, piece }: GameStudioPieceReadResult) {
  const how = notes ? ` Its notes say how: ${link(notes.relativePath)}.` : "";
  const beside = folders[0] ? folders[0].replace(/\/?[^/]*$/u, "") : piece.main.directory;
  const place = beside ? ` in \`${beside}\`` : "";
  return `Make another one like ${piece.name}: ${link(piece.main.relativePath)}. First find out how it was made, from its notes, its folder and what was said about it.${how} Make the new one the same way and just as good. Unless the project's own notes say otherwise, it gets a folder of its own${place}, named after it, with a \`${NOTES}\` in it that says what I asked for and how you made it. This time: `;
}

export const findOutPrompt = (read: GameStudioPieceReadResult) =>
  `Find out how ${read.piece.name} was made: ${link(read.piece.main.relativePath)}. Look at its folder, its drafts, the scripts that made it and the project's documents. Write it down in \`${notesPath(read)}\` in a few lines: what was asked for, what it was made from, the tools and models with their settings, and what it takes to make another one like it. Say what you could not find out instead of guessing. Change nothing else.`;

const LISTED = 12;
const KEEP_STILL = "Move, rename and delete nothing.";
const READ_FIRST =
  "Read the project's own notes first, such as AGENTS.md and README. What they say must stay, stays.";

/** The user decides with what comes of it, so it says only what the agent looked up. */
export function whatCanGoPrompt({ drafts }: GameStudioStorage) {
  const largest = drafts
    .filter(({ canGo }) => canGo === undefined)
    .slice(0, LISTED)
    .map((draft) => `- ${draftKey(draft)} (${formatBytes(draft.sizeBytes)})`);
  return [
    `Find out which drafts of this project can go. ${READ_FIRST} Then look at the largest ones:`,
    ...largest,
    `For each folder, find out what is in it and whether a script, a document or a piece that is not finished still needs something from it. Save that with \`studio_assets_configure\`: a short \`note\` in English and \`canGo\`. When only a part of a folder has to stay, say so for that part. ${KEEP_STILL} The user does that in the Assets tab. Then tell me in a few lines how much can go and what should stay.`,
  ].join("\n");
}

/** Nothing moves in this turn: the first answer is only the proposal. */
export const putInOrderPrompt = `Put the folders of this project in order. ${READ_FIRST} Find out what each folder holds and say so with \`studio_assets_configure\`: finished pieces, source or drafts. Then show me what you would move or rename so that each finished piece has a folder of its own with its versions and notes, as a short list of old and new places, with what would break and how you would fix it. ${KEEP_STILL} Wait for my OK.`;
