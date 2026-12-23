// oxlint-disable effecttsgo/node-builtin-import -- A search reads thousands of folders with the type of each entry; FileSystem returns names only, and one effect per folder costs more than the read.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { isUnreadFolder } from "../mediaKinds.ts";
import { TOOL_RECIPES, type ToolRecipe } from "./catalog.ts";

export interface ToolFolder {
  readonly path: string;
  /** The project the folder is part of. */
  readonly project?: string | undefined;
}

export interface FoundModel {
  readonly recipe: ToolRecipe | null;
  /** The file, or the repository it was downloaded from. */
  readonly label: string;
  readonly folder: string;
  readonly size: number;
  readonly project?: string | undefined;
}

export interface FoundExecutable {
  readonly recipe: ToolRecipe;
  readonly path: string;
  readonly project?: string | undefined;
}

/** A Python environment that already has what a tool needs. */
export interface FoundPackage {
  readonly recipe: ToolRecipe;
  readonly name: string;
  readonly environment: string;
  readonly project?: string | undefined;
}

export interface FolderFindings {
  readonly models: ReadonlyArray<FoundModel>;
  readonly executables: ReadonlyArray<FoundExecutable>;
  readonly packages: ReadonlyArray<FoundPackage>;
}

const MAX_DEPTH = 6;
/** A folder with more than this is not a folder of tools, and the search moves on. */
const MAX_ENTRIES = 40_000;
const FOLDERS_AT_ONCE = 4;
const MB = 1024 * 1024;

/** The least a file weighs to be a model rather than a table or a tokenizer beside one. */
const WEIGHTS: ReadonlyMap<string, number> = new Map([
  [".safetensors", MB],
  [".gguf", MB],
  [".ggml", MB],
  [".ckpt", MB],
  [".pth", 0.2 * MB],
  [".onnx", 0.1 * MB],
  [".tflite", 0.1 * MB],
  [".task", 0.1 * MB],
  [".pt", MB],
  [".th", MB],
  [".bin", MB],
  [".h5", MB],
  [".nemo", MB],
]);
/** An unknown model below this size is a detail of something else. */
const MIN_UNKNOWN = 40 * MB;
/** What an image model loads beside its own weights. */
const PARTS =
  /(?:^|\/)(?:vae|vae_approx|text_encoders?|clip|clip_vision|embeddings|configs|loras?|tokenizer|controlnet)\//u;
const RUNNABLE = /\.(?:exe|bat|sh|x86_64|appimage)$/iu;
const HUB_REPOSITORY = /^models--(.+)$/u;

const forward = (path: string) => path.replaceAll("\\", "/");
const recipeForFile = (path: string) =>
  TOOL_RECIPES.find(({ files }) => files?.test(path.toLowerCase())) ?? null;

async function entriesOf(path: string) {
  return NodeFSP.readdir(path, { withFileTypes: true }).catch(() => []);
}

const sizeOf = (path: string) =>
  NodeFSP.stat(path).then(
    (info) => (info.isFile() ? info.size : 0),
    () => 0,
  );

function weightLimit(name: string) {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? undefined : WEIGHTS.get(name.slice(dot).toLowerCase());
}

/** What the Hugging Face cache holds of one repository. Its files can be links to shared ones. */
async function readRepository(
  path: string,
  label: string,
  project: string | undefined,
): Promise<FoundModel | null> {
  const sizes = new Map<string, number>();
  let level = (await entriesOf(NodePath.join(path, "snapshots"))).map(({ name }) =>
    NodePath.join(path, "snapshots", name),
  );
  for (let depth = 0; depth < 3 && level.length > 0; depth++) {
    const next: string[] = [];
    for (const folder of level) {
      for (const entry of await entriesOf(folder)) {
        const file = NodePath.join(folder, entry.name);
        const least = weightLimit(entry.name);
        if (entry.isDirectory()) next.push(file);
        else if (least !== undefined) {
          const size = await sizeOf(file);
          // Another revision has the same names.
          if (size >= least) sizes.set(entry.name, Math.max(size, sizes.get(entry.name) ?? 0));
        }
      }
    }
    level = next;
  }
  const size = [...sizes.values()].reduce((sum, value) => sum + value, 0);
  if (size === 0) return null;
  const recipe = recipeForFile(`${label}/${[...sizes.keys()].join("/")}`);
  return !recipe && size < MIN_UNKNOWN
    ? null
    : { recipe, label, folder: NodePath.dirname(path), size, project };
}

async function readEnvironment(
  path: string,
  project: string | undefined,
): Promise<ReadonlyArray<FoundPackage>> {
  const library = (await entriesOf(NodePath.join(path, "lib")))
    .filter(({ name }) => /^python3/iu.test(name))
    .map(({ name }) => NodePath.join(path, "lib", name, "site-packages"));
  const names = new Set<string>();
  for (const folder of [NodePath.join(path, "Lib", "site-packages"), ...library]) {
    for (const { name } of await entriesOf(folder)) names.add(name);
  }
  return TOOL_RECIPES.flatMap((recipe) => {
    const name = recipe.packages?.find((candidate) => names.has(candidate));
    return name ? [{ recipe, name, environment: path, project }] : [];
  });
}

/** Finds models, programs and Python environments in the folders people keep tools in. */
export async function searchFolders(
  folders: ReadonlyArray<ToolFolder>,
  signal: AbortSignal,
): Promise<FolderFindings> {
  const models: FoundModel[] = [];
  const executables: FoundExecutable[] = [];
  const packages: FoundPackage[] = [];

  for (const { path: root, project } of folders) {
    let entries = 0;
    let level: ReadonlyArray<{ path: string; relative: string }> = [{ path: root, relative: "" }];
    for (let depth = 0; depth <= MAX_DEPTH && level.length > 0; depth++) {
      if (signal.aborted) return { models, executables, packages };
      const next: Array<{ path: string; relative: string }> = [];
      const queue = [...level];
      const read = async () => {
        for (let folder = queue.shift(); folder; folder = queue.shift()) {
          if (entries > MAX_ENTRIES || signal.aborted) return;
          const listed = await entriesOf(folder.path);
          entries += listed.length;
          if (listed.some(({ name }) => name === "pyvenv.cfg")) {
            packages.push(...(await readEnvironment(folder.path, project)));
            continue;
          }
          for (const entry of listed) {
            const path = NodePath.join(folder.path, entry.name);
            const relative = `${folder.relative}/${entry.name}`;
            if (entry.isDirectory()) {
              const repository = HUB_REPOSITORY.exec(entry.name)?.[1];
              if (repository) {
                const model = await readRepository(path, repository.replaceAll("--", "/"), project);
                if (model) models.push(model);
              } else if (!isUnreadFolder(entry.name) || /^\.?venv$/iu.test(entry.name)) {
                next.push({ path, relative });
              }
              continue;
            }
            if (!entry.isFile()) continue;
            const least = weightLimit(entry.name);
            if (least !== undefined) {
              const size = await sizeOf(path);
              if (size < least) continue;
              // The folder's own name can say what a file called `model.onnx` is.
              const named = `${forward(NodePath.basename(root))}${relative}`;
              const recipe = recipeForFile(named);
              if (recipe || (size >= MIN_UNKNOWN && !PARTS.test(relative))) {
                models.push({ recipe, label: entry.name, folder: folder.path, size, project });
              }
              continue;
            }
            if (!RUNNABLE.test(entry.name) && entry.name.includes(".")) continue;
            const recipe = TOOL_RECIPES.find(({ executable }) => executable?.test(entry.name));
            if (recipe) executables.push({ recipe, path, project });
          }
        }
      };
      await Promise.all(Array.from({ length: FOLDERS_AT_ONCE }, read));
      level = next;
    }
  }
  return { models, executables, packages };
}

/** Folders next to projects that people name after what they keep in them. */
const TOOL_FOLDER =
  /^(?:ai|tools?|models?|weights|checkpoints|programs?|apps|software|portables?|bin|llms?|comfy(?:ui)?[-_ .\w]*|stable-diffusion[-_ .\w]*)$/iu;
const PROJECT_FOLDER = /^(?:tools?|models?|weights|checkpoints|bin|ai|\.?venv|env)$/iu;
/** How far above a project its neighbors are still about the same work. */
const LEVELS_ABOVE = 2;

const isInside = (path: string, folder: string) => {
  const relative = NodePath.relative(folder, path);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
};

/** The folders worth searching: in each project, beside it, and in the user's own folder. */
export async function toolFolders(
  projects: ReadonlyArray<{ readonly name: string; readonly path: string }>,
  home: string,
  known: ReadonlyArray<string>,
): Promise<ReadonlyArray<ToolFolder>> {
  const found: ToolFolder[] = [];
  const add = async (parent: string, pattern: RegExp, project?: string) => {
    for (const entry of await entriesOf(parent)) {
      if (entry.isDirectory() && pattern.test(entry.name)) {
        found.push({ path: NodePath.join(parent, entry.name), project });
      }
    }
  };
  for (const { name, path } of projects) await add(path, PROJECT_FOLDER, name);
  const beside = new Set([home]);
  for (const { path } of projects) {
    // T3 Code keeps folders of its own there.
    if (isInside(path, NodePath.join(home, ".t3"))) continue;
    let parent = path;
    for (let above = 0; above < LEVELS_ABOVE; above++) {
      parent = NodePath.dirname(parent);
      beside.add(parent);
    }
    const { root } = NodePath.parse(path);
    // The system's own programs are there, and the list of installed ones has those.
    if (!isInside(home, root)) beside.add(root);
  }
  for (const parent of beside) await add(parent, TOOL_FOLDER);
  for (const path of known) {
    if ((await NodeFSP.stat(path).catch(() => null))?.isDirectory()) found.push({ path });
  }
  // A project can be called "tools", and a cache can be inside another folder.
  return found.filter(
    (folder, index) =>
      !found.some(
        (other, at) =>
          at !== index &&
          isInside(folder.path, other.path) &&
          (!isInside(other.path, folder.path) || at < index),
      ),
  );
}

const fromEnvironment = (environment: NodeJS.ProcessEnv, name: string) =>
  environment[name] ??
  Object.entries(environment).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];

/** The files a place such as `%ProgramFiles%/Epic Games/UE_*` stands for. */
export async function expandPlace(
  place: string,
  environment: NodeJS.ProcessEnv,
): Promise<ReadonlyArray<string>> {
  let missing = false;
  const expanded = place.replaceAll(/%([^%]+)%/gu, (_, name: string) => {
    const value = fromEnvironment(environment, name);
    missing ||= !value;
    return forward(value ?? "");
  });
  if (missing) return [];
  const [first, ...segments] = expanded.split("/");
  let paths = [`${first}${NodePath.sep}`];
  for (const segment of segments) {
    if (!segment.includes("*")) {
      paths = paths.map((path) => NodePath.join(path, segment));
      continue;
    }
    const [start, end] = segment.toLowerCase().split("*");
    const matches: string[] = [];
    for (const path of paths) {
      for (const { name } of await entriesOf(path)) {
        const lower = name.toLowerCase();
        if (lower.startsWith(start!) && lower.endsWith(end!)) {
          matches.push(NodePath.join(path, name));
        }
      }
    }
    paths = matches;
  }
  const real: string[] = [];
  for (const path of paths) if ((await sizeOf(path)) > 0) real.push(path);
  return real;
}
