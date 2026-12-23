// oxlint-disable effecttsgo/node-builtin-import -- A search reads thousands of folders with the type of each entry; FileSystem returns names only, and one effect per folder costs more than the read.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { isUnreadFolder } from "../mediaKinds.ts";
import { TOOL_RECIPES } from "./catalog.ts";

export interface FoundScript {
  readonly path: string;
  readonly project: string;
  readonly modifiedMs: number;
}

export interface ScriptUses {
  readonly count: number;
  /** The newest ones first. */
  readonly newest: ReadonlyArray<FoundScript>;
}

const SCRIPT = /\.(?:py|ipynb|mjs|cjs|ps1|sh|bat|cmd)$/iu;
/** The source of an app is written in these too, so only the ones kept as scripts count. */
const SCRIPT_IF_KEPT = /\.(?:js|ts)$/iu;
const KEPT_AS_SCRIPTS = /[\\/](?:scripts?|tools?|bin)(?:[\\/]|$)/iu;
/** Dot folders hold what agents and programs leave behind, often copies of the project. */
const SKIPPED = /^(?:\..*|vendor|third_party|dist|build|out)$/iu;
const MAX_DEPTH = 5;
const MAX_FOLDERS = 5_000;
const MAX_SCRIPTS = 1_500;
/** A larger one is a bundle or a notebook full of pictures. */
const MAX_BYTES = 200 * 1024;
const READS_AT_ONCE = 6;
const KEPT = 6;

const literal = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/** Finds which tools a text names, by their ids. */
export function toolMentions(modelFiles: ReadonlyMap<string, ReadonlySet<string>> = new Map()) {
  const tools: string[] = [];
  const sources: string[] = [];
  const add = (tool: string, source: string) => {
    tools.push(tool);
    sources.push(`(${source})`);
  };
  // A file's own name says more than a word for what it does.
  for (const [tool, names] of modelFiles) {
    if (names.size > 0) add(tool, [...names].map(literal).join("|"));
  }
  for (const { id, code, commands } of TOOL_RECIPES) {
    if (code) add(id, code);
    else if (commands) add(id, String.raw`\b(?:${commands.map(literal).join("|")})\b`);
  }
  const expression = new RegExp(sources.join("|"), "giu");
  return (text: string) => {
    const found = new Set<string>();
    for (const match of text.matchAll(expression)) {
      const index = match.findIndex((group, at) => at > 0 && group !== undefined);
      found.add(tools[index - 1]!);
    }
    return found;
  };
}

async function scriptsOf(root: string, signal: AbortSignal) {
  const scripts: string[] = [];
  let folders = 0;
  let level = [root];
  // The scripts nearest to the project's root are read first, and the deepest are left out.
  for (let depth = 0; depth <= MAX_DEPTH && level.length > 0; depth++) {
    const next: string[] = [];
    for (const folder of level) {
      if (signal.aborted || scripts.length >= MAX_SCRIPTS || ++folders > MAX_FOLDERS) {
        return scripts;
      }
      const entries = await NodeFSP.readdir(folder, { withFileTypes: true }).catch(() => []);
      // A repository inside the project is a program someone downloaded, not a script of theirs.
      if (depth > 0 && entries.some(({ name }) => name === ".git")) continue;
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!isUnreadFolder(entry.name) && !SKIPPED.test(entry.name)) {
            next.push(NodePath.join(folder, entry.name));
          }
        } else if (
          entry.isFile() &&
          (SCRIPT.test(entry.name) ||
            (SCRIPT_IF_KEPT.test(entry.name) && KEPT_AS_SCRIPTS.test(folder)))
        ) {
          scripts.push(NodePath.join(folder, entry.name));
        }
      }
    }
    level = next;
  }
  return scripts.slice(0, MAX_SCRIPTS);
}

/** Which tools the projects' own scripts use, so the next one can start from what works. */
export async function searchScripts(
  projects: ReadonlyArray<{ readonly name: string; readonly path: string }>,
  modelFiles: ReadonlyMap<string, ReadonlySet<string>>,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, ScriptUses>> {
  const toolsIn = toolMentions(modelFiles);
  const uses = new Map<string, FoundScript[]>();
  for (const { name: project, path: root } of projects) {
    const queue = await scriptsOf(root, signal);
    const read = async () => {
      for (let path = queue.pop(); path && !signal.aborted; path = queue.pop()) {
        const info = await NodeFSP.stat(path).catch(() => null);
        if (!info || info.size === 0 || info.size > MAX_BYTES) continue;
        const text = await NodeFSP.readFile(path, "utf8").catch(() => "");
        for (const tool of toolsIn(text)) {
          const known = uses.get(tool);
          const script = { path, project, modifiedMs: Math.floor(info.mtimeMs) };
          if (known) known.push(script);
          else uses.set(tool, [script]);
        }
      }
    };
    await Promise.all(Array.from({ length: READS_AT_ONCE }, read));
  }
  return new Map(
    [...uses].map(([tool, scripts]) => [
      tool,
      {
        count: scripts.length,
        newest: scripts.sort((a, b) => b.modifiedMs - a.modifiedMs).slice(0, KEPT),
      },
    ]),
  );
}
