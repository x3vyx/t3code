// oxlint-disable effecttsgo/node-builtin-import -- It needs the entry types of many folders, which FileSystem does not return.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { extensionOf, hiddenByDefault, isUnreadFolder } from "../../mediaKinds.ts";
import { codeNames, isCode } from "./codeNames.ts";

const MAX_FOLDERS = 600;
const MAX_DEPTH = 6;
const MAX_LISTED_FOLDERS = 90;
const MAX_NAMES = 8;
const MAX_DOCS = 8;
const MAX_DOC = 3_000;
const MAX_CODE_FILES = 300;
const MAX_CODE_NAMES = 24;
const MAX_CODE = 16_000;
const MAX_SIZE = 400_000;

const MAX_SEARCHED = 1_500;
const MAX_LOOKS = 40;
/** Shared by the files a model wants to read, so it sees all of a small project. */
const MAX_READ = 40_000;
const MAX_MATCHES = 4;
const MAX_LINE = 160;
const AT_ONCE = 32;

const DOCS =
  /^(?:readme|gdd|game[-_ ]?design|design|roadmap|todo|plan|checklist|backlog|notes?|changelog|spec|agents|claude|status|release|milestones?)[^/]*\.(?:md|txt)$/iu;
/** Written by people, and worth a search. A lockfile or a map of a build is neither. */
const TEXT = /\.(?:md|txt|json|ya?ml|toml|csv|tscn|tres|godot|ini|cfg|srt|vtt)$/iu;
const GENERATED = /(?:^|\/)(?:package-lock|pnpm-lock|yarn\.lock|composer\.lock)|\.map$/iu;

export interface ProjectFiles {
  readonly root: string;
  readonly folders: ReadonlyArray<{
    readonly path: string;
    readonly files: ReadonlyArray<string>;
  }>;
  readonly paths: ReadonlyArray<string>;
}

/** Everything in a project that somebody made, without hidden, installed and built folders. */
export async function readProjectFiles(root: string): Promise<ProjectFiles> {
  const folders: Array<ProjectFiles["folders"][number]> = [];
  let level = [""];
  for (let depth = 0; depth < MAX_DEPTH && level.length > 0; depth++) {
    const read = await Promise.all(
      level.slice(0, MAX_FOLDERS - folders.length).map(async (path) => {
        const all = await NodeFSP.readdir(NodePath.join(root, path), {
          withFileTypes: true,
        }).catch(() => []);
        const entries = all.filter(({ name }) => !name.startsWith("."));
        const isHidden = hiddenByDefault(entries.map(({ name }) => name));
        return {
          path,
          files: entries.filter((entry) => entry.isFile()).map(({ name }) => name),
          inside: entries.flatMap((entry) =>
            entry.isDirectory() && !isUnreadFolder(entry.name) && !isHidden(entry.name)
              ? [path ? `${path}/${entry.name}` : entry.name]
              : [],
          ),
        };
      }),
    );
    folders.push(...read.map(({ path, files }) => ({ path, files })));
    level = read.flatMap(({ inside }) => inside);
  }
  return {
    root,
    folders,
    paths: folders.flatMap(({ path, files }) =>
      files.map((name) => (path ? `${path}/${name}` : name)),
    ),
  };
}

/** Whether it has anything at all, without looking further. */
export async function hasFiles(root: string) {
  const names = await NodeFSP.readdir(root).catch(() => []);
  return names.some((name) => !name.startsWith("."));
}

const FEW_FILES = 3;

/** Whether nothing is made there yet, beside a note or two. */
export async function isNearlyEmpty(root: string) {
  const entries = await NodeFSP.readdir(root, { withFileTypes: true }).catch(() => []);
  const top = entries.filter((entry) => entry.isFile() && !entry.name.startsWith("."));
  return top.length <= FEW_FILES && (await readProjectFiles(root)).paths.length <= FEW_FILES;
}

const MAX_DATED = 5_000;

/** The files written from then on, the newest first. */
export async function writtenSince(root: string, fromMs: number) {
  const { paths } = await readProjectFiles(root);
  const written: Array<readonly [path: string, atMs: number]> = [];
  for (let at = 0; at < Math.min(paths.length, MAX_DATED); at += AT_ONCE) {
    const dated = await Promise.all(
      paths.slice(at, at + AT_ONCE).map(async (path) => {
        const { mtimeMs } = await NodeFSP.stat(NodePath.join(root, path)).catch(() => ({
          mtimeMs: -1,
        }));
        return [path, mtimeMs] as const;
      }),
    );
    written.push(...dated.filter(([, atMs]) => atMs >= fromMs));
  }
  return written.toSorted(([, one], [, other]) => other - one).map(([path]) => path);
}

async function readText({ root }: ProjectFiles, path: string) {
  const file = NodePath.join(root, path);
  const { size } = await NodeFSP.stat(file).catch(() => ({ size: MAX_SIZE }));
  return size < MAX_SIZE ? NodeFSP.readFile(file, "utf8").catch(() => "") : "";
}

/** Holds a few at once, since a large project has thousands. */
async function* readTexts(project: ProjectFiles, paths: ReadonlyArray<string>) {
  for (let at = 0; at < paths.length; at += AT_ONCE) {
    yield* await Promise.all(
      paths
        .slice(at, at + AT_ONCE)
        .map(async (path) => [path, await readText(project, path)] as const),
    );
  }
}

function describeFolder({ path, files }: ProjectFiles["folders"][number]) {
  const kinds = [...Map.groupBy(files, (name) => extensionOf(name) || "other")]
    .toSorted(([, one], [, other]) => other.length - one.length)
    .slice(0, 4)
    .map(([kind, { length }]) => `${length} ${kind.replace(".", "")}`);
  // The first of many frames says as much as all of them.
  const shown = files.filter((name) => !/\d{3,}\.[a-z\d]+$/iu.test(name)).slice(0, MAX_NAMES);
  const names = shown.length > 0 ? `: ${shown.join(", ")}` : "";
  return `${path || "."}/ ${files.length} files (${kinds.join(", ")})${names}`;
}

/** What a project holds, short enough to be read at once: its folders, documents and code. */
export async function describeProjectFiles(project: ProjectFiles) {
  const { folders, paths } = project;
  const depthOf = (path: string) => path.split("/").length;
  const docs = paths
    .filter((path) => DOCS.test(NodePath.posix.basename(path)))
    .toSorted((one, other) => depthOf(one) - depthOf(other))
    .slice(0, MAX_DOCS);
  const texts = await Promise.all(
    docs.map(async (path) => {
      const text = (await readText(project, path)).trim().slice(0, MAX_DOC);
      return text ? [`${path}:\n"""\n${text}\n"""`] : [];
    }),
  );
  const code: string[] = [];
  for await (const [path, text] of readTexts(
    project,
    paths.filter(isCode).slice(0, MAX_CODE_FILES),
  )) {
    const names = codeNames(text).slice(0, MAX_CODE_NAMES);
    if (names.length > 0) code.push(`${path}: ${names.join(", ")}`);
  }
  const listed = folders.filter(({ files }) => files.length > 0).slice(0, MAX_LISTED_FOLDERS);
  return [
    `Folders of the project:\n${listed.map(describeFolder).join("\n")}`,
    ...(code.length > 0 ? [`Names in its code:\n${code.join("\n").slice(0, MAX_CODE)}`] : []),
    ...(texts.flat().length > 0 ? [`Its documents:\n\n${texts.flat().join("\n\n")}`] : []),
  ].join("\n\n");
}

const LOOK = /^[\s\-*•`]*(read|find)\s*:\s*`?(.+?)`?\s*$/iu;

/**
 * Reads and searches what a model asks for. That works with every provider, and it can neither
 * leave the project nor change anything in it.
 */
export async function lookInto(project: ProjectFiles, answer: string) {
  const looks = answer
    .split(/\r?\n/u)
    .flatMap((line) => {
      const [, kind, wanted] = LOOK.exec(line) ?? [];
      return kind && wanted ? [{ kind: kind.toLowerCase(), wanted }] : [];
    })
    .slice(0, MAX_LOOKS);
  const readable = project.paths.filter(
    (path) => (isCode(path) || TEXT.test(path)) && !GENERATED.test(path),
  );
  const listed = new Set(readable);
  const files = looks.flatMap(({ kind, wanted }) =>
    kind === "read" && listed.has(wanted) ? wanted : [],
  );
  const read = await Promise.all(
    files.map(async (path) => {
      const text = (await readText(project, path)).trim().slice(0, MAX_READ / files.length);
      return `${path}:\n"""\n${text}\n"""`;
    }),
  );
  const words = looks.flatMap(({ kind, wanted }) => (kind === "find" ? wanted : []));
  const found = new Map(words.map((word): [string, string[]] => [word, []]));
  for (const [word, matches] of found) {
    const named = project.paths.filter((path) => path.toLowerCase().includes(word.toLowerCase()));
    matches.push(...named.slice(0, MAX_MATCHES));
  }
  const searched = words.length > 0 ? readable.slice(0, MAX_SEARCHED) : [];
  for await (const [path, text] of readTexts(project, searched)) {
    const lower = text.toLowerCase();
    for (const [word, matches] of found) {
      const index = matches.length < MAX_MATCHES * 2 ? lower.indexOf(word.toLowerCase()) : -1;
      if (index < 0) continue;
      const start = text.lastIndexOf("\n", index) + 1;
      const end = text.indexOf("\n", index);
      const line = text.slice(start, end < 0 ? undefined : end).trim();
      matches.push(`${path}: ${line.slice(0, MAX_LINE)}`);
    }
  }
  return [
    ...read,
    ...[...found].map(([word, matches]) =>
      matches.length > 0 ? `"${word}":\n${matches.join("\n")}` : `"${word}": nothing`,
    ),
  ].join("\n\n");
}
