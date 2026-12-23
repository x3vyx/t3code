// oxlint-disable effecttsgo/node-builtin-import -- Reads the same folders as searchFolders.ts, with the type and size of each entry.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

/** A program that keeps its models in a folder of its own. */
export interface ModelApp {
  /** Its id in the catalog. */
  readonly id: string;
  readonly folders: ReadonlyArray<string>;
  /** What it can run now. */
  readonly models: ReadonlyArray<string>;
}

const WEIGHTS = /\.(?:safetensors|gguf|ckpt|pth?|sft)$/iu;
const MIN_WEIGHTS = 40 * 1024 * 1024;

const entriesOf = (path: string) => NodeFSP.readdir(path, { withFileTypes: true }).catch(() => []);

/** The weights in a folder and the folders inside it. */
async function weightsIn(folder: string, depth: number): Promise<ReadonlyArray<string>> {
  const found = await Promise.all(
    (await entriesOf(folder)).map(async (entry): Promise<ReadonlyArray<string>> => {
      const path = NodePath.join(folder, entry.name);
      if (entry.isDirectory()) return depth > 0 ? weightsIn(path, depth - 1) : [];
      if (!WEIGHTS.test(entry.name)) return [];
      const info = await NodeFSP.stat(path).catch(() => null);
      return info && info.size >= MIN_WEIGHTS ? [entry.name] : [];
    }),
  );
  return found.flat();
}

async function settingsOf(file: string): Promise<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(await NodeFSP.readFile(file, "utf8"));
    return typeof value === "object" && value !== null ? { ...value } : {};
  } catch {
    return {};
  }
}

const COMFY_MAKERS = ["checkpoints", "diffusion_models", "unet", "diffusers"];

async function comfyUi(settings: string): Promise<ModelApp> {
  const { modelsDirs } = await settingsOf(NodePath.join(settings, "Comfy Desktop/settings.json"));
  const { basePath } = await settingsOf(NodePath.join(settings, "ComfyUI/config.json"));
  const folders = [
    ...(Array.isArray(modelsDirs) ? modelsDirs : []).filter((path) => typeof path === "string"),
    ...(typeof basePath === "string" ? [NodePath.join(basePath, "models")] : []),
  ].filter((path) => NodePath.isAbsolute(path));
  const models = await Promise.all(
    folders.flatMap((folder) =>
      COMFY_MAKERS.map((kind) => weightsIn(NodePath.join(folder, kind), 3)),
    ),
  );
  return { id: "comfyui", folders, models: models.flat() };
}

/** Ollama names a model by the folders its manifest is in: `library/gemma3/4b`. */
async function ollama(folder: string): Promise<ModelApp> {
  const models: string[] = [];
  const registry = NodePath.join(folder, "manifests/registry.ollama.ai");
  for (const owner of await entriesOf(registry)) {
    for (const model of await entriesOf(NodePath.join(registry, owner.name))) {
      const name = owner.name === "library" ? model.name : `${owner.name}/${model.name}`;
      const tags = await entriesOf(NodePath.join(registry, owner.name, model.name));
      models.push(...tags.map((tag) => `${name}:${tag.name}`));
    }
  }
  return { id: "ollama", folders: [folder], models };
}

const settingsFolder = (platform: NodeJS.Platform, home: string, environment: NodeJS.ProcessEnv) =>
  platform === "win32"
    ? (environment.APPDATA ?? NodePath.join(home, "AppData/Roaming"))
    : platform === "darwin"
      ? NodePath.join(home, "Library/Application Support")
      : (environment.XDG_CONFIG_HOME ?? NodePath.join(home, ".config"));

/** What the programs that run models have to run. */
export async function findModelApps(
  platform: NodeJS.Platform,
  home: string,
  environment: NodeJS.ProcessEnv,
): Promise<ReadonlyArray<ModelApp>> {
  const lmStudio = [".lmstudio/models", ".cache/lm-studio/models"].map((folder) =>
    NodePath.join(home, folder),
  );
  const chat = await Promise.all(lmStudio.map((folder) => weightsIn(folder, 3)));
  return [
    await comfyUi(settingsFolder(platform, home, environment)),
    await ollama(environment.OLLAMA_MODELS ?? NodePath.join(home, ".ollama/models")),
    { id: "lm-studio", folders: lmStudio, models: chat.flat() },
  ];
}

/** Where the libraries that download models by themselves leave them. */
export function modelCaches(home: string, environment: NodeJS.ProcessEnv): ReadonlyArray<string> {
  return [
    environment.HF_HUB_CACHE ??
      environment.HUGGINGFACE_HUB_CACHE ??
      NodePath.join(environment.HF_HOME ?? NodePath.join(home, ".cache/huggingface"), "hub"),
    NodePath.join(environment.TORCH_HOME ?? NodePath.join(home, ".cache/torch"), "hub/checkpoints"),
    NodePath.join(home, ".cache/whisper"),
    environment.U2NET_HOME ?? NodePath.join(home, ".u2net"),
    NodePath.join(home, ".insightface/models"),
  ];
}
