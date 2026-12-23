/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type {
  StudioComputer,
  StudioFind,
  StudioFindVerdict,
  StudioJob,
  StudioServer,
  StudioTool,
  StudioToolGroup,
  StudioToolKind,
} from "@t3tools/contracts/studioTools";

import { formatBytes } from "~/lib/formatBytes";

export const TOOL_GROUPS: ReadonlyArray<readonly [group: StudioToolGroup, label: string]> = [
  ["3d", "3D and games"],
  ["visual", "Images and video"],
  ["audio", "Voice and music"],
  ["web", "Browser and cloud"],
  ["other", "Other"],
];

export const TOOL_KINDS: ReadonlyArray<readonly [kind: StudioToolKind, label: string]> = [
  ["program", "Programs"],
  ["model", "AI models"],
  ["service", "Services"],
];

/** What it helps to make decides where a tool is listed, except for MCP servers. */
export function toolSections(tools: ReadonlyArray<StudioTool>) {
  return [
    ...TOOL_GROUPS.map(([group, label]) => ({
      label,
      tools: tools.filter((tool) => !tool.server && tool.group === group),
    })),
    { label: "MCP servers", tools: tools.filter(({ server }) => server) },
  ].filter((section) => section.tools.length > 0);
}

export interface ToolStatus {
  readonly label: string;
  readonly tone: "ready" | "attention" | "quiet";
}

function serverStatus({ loads, problem, needsSignIn }: StudioServer): ToolStatus {
  if (needsSignIn) return { label: "Needs a sign-in", tone: "attention" };
  if (problem) return { label: "Did not start", tone: "attention" };
  return { label: loads === "always" ? "In every chat" : "When needed", tone: "ready" };
}

export function toolStatus(tool: StudioTool): ToolStatus {
  if (tool.off) return { label: "Off", tone: "quiet" };
  if (tool.needsModel) return { label: "Needs a model", tone: "attention" };
  if (tool.server) return serverStatus(tool.server);
  // Files alone do not say that anything here can run them.
  const proven =
    tool.kind !== "model" ||
    tool.scriptCount > 0 ||
    tool.methods.length > 0 ||
    tool.places.some(({ files }) => files.length === 0);
  return proven ? { label: "Ready", tone: "ready" } : { label: "Downloaded", tone: "quiet" };
}

const sizeOf = (tool: StudioTool) =>
  tool.places.reduce((sum, { sizeBytes }) => sum + (sizeBytes ?? 0), 0);

/** How much room it takes, or the one project that has it. */
export function toolExtra(tool: StudioTool): string | null {
  const size = sizeOf(tool);
  if (size > 0) return formatBytes(size);
  const [first, ...others] = tool.places;
  return first?.project && others.every(({ project }) => project === first.project)
    ? `In ${first.project}`
    : null;
}

/** People know a version by its first two numbers. */
export const shortVersion = (version: string | undefined) =>
  version?.split(".").slice(0, 2).join(".") ?? null;

export function describeComputer({ gpu, gpuMemoryBytes, memoryBytes }: StudioComputer) {
  const gigabytes = (bytes: number) => `${Math.round(bytes / 1024 ** 3)} GB`;
  return [
    gpu && `${gpu}${gpuMemoryBytes ? ` with ${gigabytes(gpuMemoryBytes)}` : ""}`,
    `${gigabytes(memoryBytes)} of memory`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function matchesWords(query: string) {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  return (texts: ReadonlyArray<string | undefined>) => {
    const text = texts.join("\n").toLowerCase();
    return words.every((word) => text.includes(word));
  };
}

export function findTools(
  tools: ReadonlyArray<StudioTool>,
  query: string,
  kind: StudioToolKind | null,
): ReadonlyArray<StudioTool> {
  const matches = matchesWords(query);
  return tools.filter(
    (tool) =>
      (!kind || tool.kind === kind) &&
      matches([
        tool.name,
        tool.does,
        tool.note,
        TOOL_GROUPS.find(([group]) => group === tool.group)?.[1],
        ...tool.places.flatMap(({ path, files, project }) => [path, project, ...files]),
        ...tool.methods.map(({ how }) => how),
        ...(tool.server ? ["MCP server", ...(tool.server.tools ?? [])] : []),
      ]),
  );
}

export function findJobs(
  jobs: ReadonlyArray<StudioJob>,
  tools: ReadonlyArray<StudioTool>,
  query: string,
) {
  const matches = matchesWords(query);
  return jobs.filter(({ name, does, toolIds, check }) =>
    matches([
      name,
      does,
      check?.why,
      ...toolIds.map((id) => tools.find((tool) => tool.id === id)?.name),
    ]),
  );
}

/** The ones worth adding first. */
export function findFinds(finds: ReadonlyArray<StudioFind>, query: string) {
  const matches = matchesWords(query);
  return finds
    .filter(({ name, does, why, url }) => matches([name, does, why, url]))
    .toSorted((a, b) => Number(b.verdict === "add") - Number(a.verdict === "add"));
}

export const VERDICTS: Readonly<Record<StudioFindVerdict, ToolStatus>> = {
  add: { label: "Worth adding", tone: "ready" },
  "have-better": { label: "You have better", tone: "quiet" },
  skip: { label: "Not worth it", tone: "quiet" },
};

/** What an agent found that does the job better than anything here. */
export const betterFor = (job: StudioJob, finds: ReadonlyArray<StudioFind>) =>
  finds.find(({ jobId, verdict }) => jobId === job.id && verdict === "add");

const LINK = /^(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}\/\S+$/iu;

/** The address when that is all there is, as after someone pastes one. */
export function linkIn(text: string) {
  const link = text.trim();
  if (!LINK.test(link)) return null;
  return /^https?:/iu.test(link) ? link : `https://${link}`;
}

export const hostOf = (url: string) => /^https?:\/\/(?:www\.)?([^/?#]+)/iu.exec(url)?.[1] ?? url;

/** One address can be written with and without its last slash, and with `www.` or not. */
const plainAddress = (url: string) =>
  url
    .toLowerCase()
    .replace(/^https?:\/\/(?:www\.)?/u, "")
    .replace(/[/?#]+$/u, "");
export const isSameLink = (a: string, b: string) => plainAddress(a) === plainAddress(b);

export const toolPrompt = (tool: StudioTool) => `Use ${tool.name} to `;

export const getModelPrompt = (tool: StudioTool, computer: StudioComputer) =>
  `${tool.name} is installed but has no model yet. Find one that runs well on this computer (${describeComputer(computer)}) for what I make here. Tell me what it does well, its size and its license, and ask me before you download it.`;

export const judgeLinkPrompt = (url: string) =>
  `Is this worth adding to my tools? ${url}

Read it, and the project it points to if it is a post. Compare it with what I already have for the same job, and check that it is safe to run. Tell me in plain words: add it, we already have better, or skip it, and why. Don't install anything yet. Save your verdict in Tools.`;

const COMPARE =
  "Compare what is out there on the web: recent blind tests and what people who use them say, not the makers' own pages.";

const whereItRuns = (computer: StudioComputer) =>
  `It can run on this computer (${describeComputer(computer)}) or on a borrowed GPU.`;

export function bestPrompt(
  job: StudioJob,
  tools: ReadonlyArray<StudioTool>,
  computer: StudioComputer,
) {
  const here = job.toolIds.flatMap((id) => tools.find((tool) => tool.id === id)?.name ?? []);
  return `What is the best open model right now to ${job.does}? ${COMPARE} ${whereItRuns(computer)}${
    here.length > 0 ? ` I already have ${here.join(" and ")}.` : ""
  } Tell me the winner and why in plain words, and save it in Tools. Ask me before you download anything.`;
}

export const compareAllPrompt = (jobs: ReadonlyArray<StudioJob>, computer: StudioComputer) =>
  `Find the best open model right now for each of these: ${jobs
    .map(({ name }) => name.toLowerCase())
    .join(
      ", ",
    )}. ${COMPARE} ${whereItRuns(computer)} Save each one in Tools, then show me a short list of what is worth changing. Ask me before you download anything.`;

export function tryPrompt(
  { name, url, needsCloud }: StudioFind,
  job: StudioJob | undefined,
  current: StudioTool | undefined,
) {
  return [
    `Try ${name}${url ? ` (${url})` : ""}.`,
    "First check that it is safe to run, then set it up in a folder of its own.",
    needsCloud ? "It is too heavy for this computer, so use a borrowed GPU." : null,
    `Use it on something I already made${
      current ? `, and show me the result next to what ${current.name} gives` : " and show me"
    }.`,
    "Keep it only if I like it, and then save how to use it in Tools.",
    job ? `If it is better, save it as the best one for ${job.name.toLowerCase()}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

export const saveWorkedPrompt = `Look back at this chat and save what worked in Tools, so any agent can do it again without finding it out: which tool, the exact command or script, the settings that gave the good result, and what did not work.

Save each tool with studio_save_method. If you compared tools for the same job, save the winner with studio_save_best. Then tell me in a line or two what you saved.`;

export const findToolPrompt = (query: string) =>
  `Find a program or an open AI model for ${query.trim() || "[what you want to do]"}. Check studio_guide first, in case this computer already has one. Tell me what it does well, its size and its license, and ask me before you install or download it.`;
