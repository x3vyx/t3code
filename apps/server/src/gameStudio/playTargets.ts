// oxlint-disable effecttsgo/node-builtin-import -- The search reads a few hundred folders with their entry types in one call each; FileSystem returns names only.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { GamePlayConfig, GamePlayTarget } from "@t3tools/contracts/gameStudio";

import { isUnreadFolder } from "./mediaKinds.ts";

export type PlayLaunch =
  /** Served from `root`; `page` is the path to open there. */
  | {
      readonly how: "serve";
      readonly root: string;
      readonly page: string;
      readonly engine: boolean;
    }
  | {
      readonly how: "script";
      readonly directory: string;
      readonly manager: string;
      readonly script: string;
      readonly body: string;
    }
  | { readonly how: "godot"; readonly directory: string }
  | { readonly how: "program"; readonly directory: string; readonly file: string }
  | { readonly how: "launcher"; readonly directory: string; readonly file: string }
  | { readonly how: "shell"; readonly directory: string; readonly command: string };

export interface PlayTarget {
  readonly target: GamePlayTarget;
  readonly launch: PlayLaunch;
}

const MAX_DEPTH = 4;
const MAX_FOLDERS = 8_000;
const MAX_TARGETS = 200;
const FOLDERS_AT_ONCE = 32;
/** Enough of a page to find its title and what it links to. */
const PAGE_HEAD = 64 * 1024;

const THIRD_PARTY = new Set(["vendor", "third_party", "third-party"]);
const SCRIPTS = ["dev", "start", "serve", "preview"];
const MANAGERS = ["vp", "pnpm", "bun", "yarn", "npm"];
const LOCKS: ReadonlyArray<readonly [file: string, manager: string]> = [
  ["pnpm-lock.yaml", "pnpm"],
  ["pnpm-workspace.yaml", "pnpm"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];
const PAGE_ICONS = ["index.icon.png", "icon.png", "favicon.png", "favicon.svg", "favicon.ico"];

interface Folder {
  /** Relative to the workspace, with forward slashes, and empty at its root. */
  readonly path: string;
  readonly absolute: string;
  readonly files: ReadonlyArray<string>;
}

const join = (directory: string, name: string) => (directory ? `${directory}/${name}` : name);
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const clip = (text: string, length: number) => text.trim().slice(0, length).trim();

async function modifiedAt(paths: ReadonlyArray<string>): Promise<number | undefined> {
  const times = await Promise.all(
    paths.map((path) =>
      NodeFSP.stat(path).then(
        (info) => (info.isFile() ? Math.floor(info.mtimeMs) : 0),
        () => 0,
      ),
    ),
  );
  const newest = Math.max(0, ...times);
  return newest > 0 ? newest : undefined;
}

async function readHead(path: string, length: number): Promise<string> {
  try {
    const file = await NodeFSP.open(path, "r");
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, 0);
      return buffer.toString("utf8", 0, bytesRead);
    } finally {
      await file.close();
    }
  } catch {
    return "";
  }
}

const HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
};

const pageTitle = (html: string) =>
  (/<title[^>]*>([^<]*)<\/title>/iu.exec(html)?.[1] ?? "")
    .replace(/&(amp|lt|gt|quot|#39);/gu, (_, name: string) => HTML_ENTITIES[name]!)
    .replace(/\s+/gu, " ");

/** The picture the page names as its icon, or one with a usual name. */
async function pageIcon(folder: Folder, html: string, shared = ""): Promise<string | undefined> {
  const link = /<link\b[^>]*\brel=["']?(?:shortcut )?icon\b[^>]*>/iu.exec(html)?.[0] ?? "";
  const href = /\bhref=["']?([^"'\s>?#]+)/iu.exec(link)?.[1]?.replace(/^\.?\//u, "");
  if (href && !/^(?:[a-z]+:|\/)|\.\./iu.test(href)) {
    for (const path of [href, ...(shared ? [`${shared}/${href}`] : [])]) {
      if (await modifiedAt([NodePath.join(folder.absolute, path)])) return join(folder.path, path);
    }
  }
  const usual = PAGE_ICONS.find((name) => folder.files.includes(name));
  return usual && join(folder.path, usual);
}

async function pageTarget(root: string, folder: Folder, file: string): Promise<PlayTarget> {
  const absolute = NodePath.join(folder.absolute, file);
  const html = await readHead(absolute, PAGE_HEAD);
  // A page that links out of its folder only works when the folders around it are served too.
  const reachesOut = folder.path !== "" && /["'(]\.\.\//u.test(html);
  const icon = await pageIcon(folder, html);
  const index = file.toLowerCase() === "index.html";
  const changed = await modifiedAt([absolute]);
  return {
    target: {
      id: `page:${join(folder.path, file)}`,
      kind: "page",
      name: clip(pageTitle(html), 120) || (index && folder.path ? baseName(folder.path) : file),
      directory: folder.path,
      command: join(folder.path, file),
      ...(icon && { iconPath: icon }),
      ...(changed && { modifiedAt: changed }),
    },
    launch: {
      how: "serve",
      root: reachesOut ? root : folder.absolute,
      page: `${reachesOut ? `${folder.path}/` : ""}${index ? "" : file}`,
      engine: folder.files.some((name) => name.toLowerCase().endsWith(".wasm")),
    },
  };
}

async function godotTarget(folder: Folder): Promise<PlayTarget> {
  const settings = await readHead(NodePath.join(folder.absolute, "project.godot"), PAGE_HEAD);
  const name = /^config\/name="((?:[^"\\]|\\.)*)"/mu.exec(settings)?.[1]?.replace(/\\(.)/gu, "$1");
  const icon = /^config\/icon="res:\/\/([^"]+)"/mu.exec(settings)?.[1];
  const hasIcon =
    icon !== undefined &&
    !icon.split("/").includes("..") &&
    (await modifiedAt([NodePath.join(folder.absolute, icon)])) !== undefined;
  const changed = await modifiedAt(
    folder.files.map((file) => NodePath.join(folder.absolute, file)),
  );
  return {
    target: {
      id: `godot:${folder.path}`,
      kind: "godot",
      name: clip(name ?? "", 120) || baseName(folder.path) || "Godot",
      directory: folder.path,
      command: folder.path ? `godot --path ${folder.path}` : "godot --path .",
      ...(hasIcon && { iconPath: join(folder.path, icon) }),
      ...(changed && { modifiedAt: changed }),
    },
    launch: { how: "godot", directory: folder.absolute },
  };
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

async function scriptTarget(
  folder: Folder,
  workspaceFiles: ReadonlyArray<string>,
): Promise<PlayTarget | undefined> {
  const text = await NodeFSP.readFile(NodePath.join(folder.absolute, "package.json"), "utf8").catch(
    () => "",
  );
  let manifest: Readonly<Record<string, unknown>> | undefined;
  try {
    manifest = record(JSON.parse(text));
  } catch {
    return undefined;
  }
  const scripts = record(manifest?.scripts);
  const script = SCRIPTS.find((name) => typeof scripts?.[name] === "string" && scripts[name]);
  if (!manifest || !scripts || !script) return undefined;
  const body = String(scripts[script]);
  // Vite has nothing to serve without a page, unless its config says where the page is.
  if (
    /\bvite\b/u.test(body) &&
    !folder.files.includes("index.html") &&
    !folder.files.some((name) => name.startsWith("vite.config."))
  ) {
    return undefined;
  }
  const named = String(manifest.packageManager ?? "").split("@")[0];
  const manager =
    MANAGERS.find((name) => name === named) ??
    LOCKS.find(([lock]) => folder.files.includes(lock))?.[1] ??
    LOCKS.find(([lock]) => workspaceFiles.includes(lock))?.[1] ??
    "npm";
  const source = NodePath.join(folder.absolute, "src");
  const changed = await modifiedAt([
    ...folder.files.map((file) => NodePath.join(folder.absolute, file)),
    ...(await NodeFSP.readdir(source).catch(() => [])).map((file) => NodePath.join(source, file)),
  ]);
  const page = folder.files.includes("index.html")
    ? await readHead(NodePath.join(folder.absolute, "index.html"), PAGE_HEAD)
    : "";
  const icon = await pageIcon(folder, page, "public");
  return {
    target: {
      id: `script:${folder.path}:${script}`,
      kind: "script",
      name:
        clip(typeof manifest.name === "string" ? manifest.name : "", 120) ||
        baseName(folder.path) ||
        script,
      directory: folder.path,
      command: `${manager} run ${script}`,
      ...(icon && { iconPath: icon }),
      ...(changed && { modifiedAt: changed }),
    },
    launch: { how: "script", directory: folder.absolute, manager, script, body },
  };
}

/** Godot writes the data of an exported game beside its page or program, under the same name. */
const hasPack = (file: string, files: ReadonlySet<string>) =>
  files.has(`${file.slice(0, file.lastIndexOf("."))}.pck`);

/** An exported game is a program beside its data, which tells it from any other tool. */
const isGameProgram = (file: string, files: ReadonlySet<string>) =>
  /\.exe$/iu.test(file) &&
  (hasPack(file, files) || files.has("UnityPlayer.dll")) &&
  !/^unitycrashhandler/iu.test(file);

async function fileTarget(
  kind: "program" | "launcher",
  folder: Folder,
  file: string,
): Promise<PlayTarget> {
  const changed = await modifiedAt(
    (kind === "program" ? [file, `${file.slice(0, -4)}.pck`] : [file]).map((name) =>
      NodePath.join(folder.absolute, name),
    ),
  );
  return {
    target: {
      id: `${kind}:${join(folder.path, file)}`,
      kind,
      name: clip(kind === "program" ? file.slice(0, -4) : file, 120),
      directory: folder.path,
      command: join(folder.path, file),
      ...(changed && { modifiedAt: changed }),
    },
    launch: { how: kind, directory: folder.absolute, file },
  };
}

async function targetsIn(
  root: string,
  folder: Folder,
  rootFiles: ReadonlyArray<string>,
  /** What a Godot project contains belongs to it, except the games exported from it. */
  { windows, inGodot }: { readonly windows: boolean; readonly inGodot: boolean },
) {
  const names = new Set(folder.files);
  const found: Array<Promise<PlayTarget | undefined>> = [];
  if (!inGodot && names.has("project.godot")) found.push(godotTarget(folder));
  const script =
    !inGodot && names.has("package.json") ? await scriptTarget(folder, rootFiles) : undefined;
  if (script) found.push(Promise.resolve(script));
  for (const file of folder.files) {
    const atRoot = folder.path === "";
    if (/\.html?$/iu.test(file)) {
      const index = file.toLowerCase() === "index.html";
      // The page of a package with a dev script is that script's source, not something to open.
      if (hasPack(file, names) || (!inGodot && (index ? !script : atRoot))) {
        found.push(pageTarget(root, folder, file));
      }
    } else if (windows && isGameProgram(file, names)) {
      found.push(fileTarget("program", folder, file));
    } else if (atRoot && (windows ? /\.(?:bat|cmd)$/iu : /\.(?:sh|command)$/iu).test(file)) {
      found.push(fileTarget("launcher", folder, file));
    }
  }
  return (await Promise.all(found)).filter((target) => target !== undefined);
}

/** Everything in the workspace that can be run or opened, newest first. */
export async function findPlayTargets(
  root: string,
  options: { readonly config: GamePlayConfig; readonly windows: boolean },
): Promise<ReadonlyArray<PlayTarget>> {
  const found: PlayTarget[] = [];
  let rootFiles: ReadonlyArray<string> = [];
  let level: ReadonlyArray<{ readonly path: string; readonly inGodot: boolean }> = [
    { path: "", inGodot: false },
  ];
  let read = 0;
  for (let depth = 0; depth <= MAX_DEPTH && level.length > 0; depth++) {
    const next: Array<(typeof level)[number]> = [];
    for (let start = 0; start < level.length && read < MAX_FOLDERS; start += FOLDERS_AT_ONCE) {
      const batch = level.slice(start, start + FOLDERS_AT_ONCE);
      read += batch.length;
      await Promise.all(
        batch.map(async ({ path, inGodot }) => {
          const absolute = NodePath.join(root, path);
          const entries = await NodeFSP.readdir(absolute, { withFileTypes: true }).catch(() => []);
          const folder: Folder = {
            path,
            absolute,
            files: entries.filter((entry) => entry.isFile()).map((entry) => entry.name),
          };
          if (path === "") rootFiles = folder.files;
          const { windows } = options;
          found.push(...(await targetsIn(root, folder, rootFiles, { windows, inGodot })));
          const below = { inGodot: inGodot || folder.files.includes("project.godot") };
          for (const entry of entries) {
            const name = entry.name;
            if (!entry.isDirectory() || name.startsWith(".") || isUnreadFolder(name)) continue;
            if (!THIRD_PARTY.has(name.toLowerCase()))
              next.push({ path: join(path, name), ...below });
          }
        }),
      );
    }
    level = next;
  }
  const saved = (options.config.commands ?? []).map(
    ({ name, command, directory = "" }): PlayTarget => ({
      target: { id: `command:${name}`, kind: "command", name, directory, command },
      launch: { how: "shell", directory: NodePath.join(root, directory), command },
    }),
  );
  found.sort(
    (a, b) =>
      (b.target.modifiedAt ?? 0) - (a.target.modifiedAt ?? 0) ||
      a.target.id.localeCompare(b.target.id),
  );
  // A build has no icon of its own to read, and carries the name of the project it came from.
  const icons = new Map<string, string>();
  for (const { target } of found) {
    if (target.iconPath && !icons.has(target.name)) icons.set(target.name, target.iconPath);
  }
  return [
    ...saved,
    ...found.map(({ target, launch }) => {
      const iconPath = target.iconPath ?? icons.get(target.name);
      return { target: { ...target, ...(iconPath && { iconPath }) }, launch };
    }),
  ].slice(0, MAX_TARGETS);
}
