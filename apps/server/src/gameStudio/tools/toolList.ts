import type {
  StudioServer,
  StudioTool,
  StudioToolGroup,
  StudioToolMethod,
  StudioToolPlace,
} from "@t3tools/contracts/studioTools";
import { truncate } from "@t3tools/shared/String";
import * as DateTime from "effect/DateTime";

import { describeServer, TOOL_RECIPES } from "./catalog.ts";
import type { FoundProgram } from "./installedPrograms.ts";
import type { ModelApp } from "./modelApps.ts";
import type { FolderFindings, FoundModel } from "./searchFolders.ts";
import type { ScriptUses } from "./searchScripts.ts";
import { hasWord, isCommon, wordsOf } from "./words.ts";

export interface ToolFindings {
  readonly programs: ReadonlyArray<FoundProgram>;
  readonly folders: FolderFindings;
  readonly apps: ReadonlyArray<ModelApp>;
  readonly scripts: ReadonlyMap<string, ScriptUses>;
  readonly servers: ReadonlyArray<StudioServer & { readonly name: string }>;
}

export const NOTHING_FOUND: Omit<ToolFindings, "servers"> = {
  programs: [],
  folders: { models: [], executables: [], packages: [] },
  apps: [],
  scripts: new Map(),
};

/** What people and agents wrote about one tool. */
export interface SavedTool {
  readonly note?: string;
  readonly off?: boolean;
  readonly methods?: ReadonlyArray<StudioToolMethod>;
  /** Only for a tool someone added. */
  readonly added?: {
    readonly name: string;
    readonly does: string;
    readonly group: StudioToolGroup;
    readonly path?: string;
  };
}

const MAX_PLACES = 20;
const MAX_FILES = 60;
/** Three less than a label holds, for the dots. */
const MAX_LABEL = 117;
/** Models of these can be what a program that makes pictures runs. */
const PICTURE_MODELS = new Set(["image-maker", "video-maker"]);
const OTHER_MODELS = {
  id: "other-models",
  name: "Other models",
  does: "Downloaded, with no sign of what they do",
  kind: "model",
  group: "other",
} as const;

export const label = (text: string) => truncate(text, MAX_LABEL);
const inProject = (project: string | undefined) => (project ? { project: label(project) } : {});

function modelPlaces(models: ReadonlyArray<FoundModel>): ReadonlyArray<StudioToolPlace> {
  const byFolder = Map.groupBy(models, ({ folder }) => folder);
  return [...byFolder].map(([path, inside]) => ({
    path,
    ...inProject(inside[0]!.project),
    files: inside.slice(0, MAX_FILES).map((model) => label(model.label)),
    sizeBytes: inside.reduce((sum, { size }) => sum + size, 0),
  }));
}

/** Everything found that agents can use, the most used first. */
export function listTools(
  { programs, folders, apps, scripts, servers }: ToolFindings,
  saved: ReadonlyMap<string, SavedTool>,
): ReadonlyArray<StudioTool> {
  const tools: StudioTool[] = [];
  const add = (
    tool: Pick<StudioTool, "id" | "name" | "does" | "kind" | "group"> & Partial<StudioTool>,
  ) => {
    const { note, off, methods } = saved.get(tool.id) ?? {};
    const uses = scripts.get(tool.id);
    tools.push({
      ...tool,
      places: (tool.places ?? []).slice(0, MAX_PLACES),
      scripts: (uses?.newest ?? []).map(({ path, project, modifiedMs }) => ({
        path,
        project: label(project),
        modifiedAt: DateTime.formatIso(DateTime.makeUnsafe(modifiedMs)),
      })),
      scriptCount: uses?.count ?? 0,
      methods: methods ?? [],
      ...(note ? { note } : {}),
      off: tool.off ?? off ?? false,
    });
  };

  for (const recipe of TOOL_RECIPES) {
    const { id, name, does, kind, group } = recipe;
    const program = programs.find((found) => found.recipe === recipe);
    const executables = folders.executables.filter(
      (found) => found.recipe === recipe && found.path !== program?.path,
    );
    const models = folders.models.filter((found) => found.recipe === recipe);
    const packages = folders.packages.filter((found) => found.recipe === recipe);
    if (!program && !executables.length && !models.length && !packages.length) continue;
    const app = apps.find((candidate) => candidate.id === id);
    const canRun =
      app?.models.length !== 0 ||
      (id === "comfyui" &&
        folders.models.some((found) => PICTURE_MODELS.has(found.recipe?.id ?? "")));
    add({
      id,
      name,
      does,
      kind,
      group,
      ...(program?.version ? { version: label(program.version) } : {}),
      ...(program?.command ? { command: program.command } : {}),
      places: [
        ...(program?.path ? [{ path: program.path, files: [] }] : []),
        ...executables.map(({ path, project }) => ({ path, ...inProject(project), files: [] })),
        ...modelPlaces(models),
        ...(app?.models.length
          ? [{ path: app.folders[0]!, files: app.models.slice(0, MAX_FILES).map(label) }]
          : []),
        ...packages.map(({ environment, project, name: file }) => ({
          path: environment,
          ...inProject(project),
          files: [file],
        })),
      ],
      ...(canRun ? {} : { needsModel: true }),
    });
  }

  const unknown = folders.models.filter(({ recipe }) => recipe === null);
  if (unknown.length > 0) add({ ...OTHER_MODELS, places: modelPlaces(unknown) });
  for (const { name, ...server } of servers) {
    add({
      id: `mcp:${name}`,
      name: label(name),
      ...describeServer(name, server.tools ?? []),
      kind: "service",
      off: server.loads === "never",
      server,
    });
  }
  for (const [id, { added }] of saved) {
    if (!added) continue;
    const { name, does, group, path } = added;
    const places = path ? [{ path, files: [] }] : [];
    add({ id, name, does, group, kind: "program", places, added: true });
  }

  const use = ({ scriptCount, methods }: StudioTool) => scriptCount + methods.length * 5;
  return tools.toSorted((a, b) => use(b) - use(a));
}

const recipeWords = new Map(TOOL_RECIPES.map(({ id, words }) => [id, words ?? ""]));
const MOST_MATCHES = 8;

/** The tools for a job, the best match first. */
export function toolsFor(tools: ReadonlyArray<StudioTool>, need: string) {
  const asked = wordsOf(need);
  const scored = tools.map((tool) => {
    const fields: ReadonlyArray<readonly [weight: number, has: (word: string) => boolean]> = [
      [4, hasWord(tool.name)],
      [3, hasWord(recipeWords.get(tool.id) ?? "")],
      [2, hasWord(tool.does)],
      [1, hasWord([tool.note ?? "", ...tool.methods.map(({ how }) => how)].join(" "))],
    ];
    let score = 0;
    let isClose = false;
    for (const word of asked) {
      const weight = fields.find(([, has]) => has(word))?.[0] ?? 0;
      score += isCommon(word) ? weight / 2 : weight;
      if (weight > 0 && !isCommon(word)) isClose = true;
    }
    const proven = tool.note !== undefined || tool.methods.length > 0;
    return { tool, score: score > 0 && proven ? score + 1 : score, isClose };
  });
  // Tools that share only a word such as "video" with the job are for when nothing comes closer.
  const close = scored.filter(({ isClose }) => isClose);
  const candidates = close.length > 0 ? close : scored;
  const best = Math.max(0, ...candidates.map(({ score }) => score));
  return candidates
    .filter(({ score }) => score > 0 && score >= best / 3)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, MOST_MATCHES)
    .map(({ tool }) => tool);
}
