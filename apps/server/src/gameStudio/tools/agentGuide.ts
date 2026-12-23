import type {
  StudioComputer,
  StudioFind,
  StudioJob,
  StudioTool,
} from "@t3tools/contracts/studioTools";
import type { StudioIndex } from "@t3tools/provider-core/server/orchestrationInstructions";
import * as DateTime from "effect/DateTime";

import type { ServerTool } from "./serverConnections.ts";
import { hasWord, isCommon, wordsOf } from "./words.ts";

/** An MCP server that runs only when an agent uses it. */
export interface OnDemandServer {
  readonly name: string;
  readonly tools: ReadonlyArray<ServerTool>;
  readonly methods: StudioTool["methods"];
  readonly note?: string | undefined;
  readonly problem?: string | undefined;
}

export interface GuideParts {
  readonly computer: StudioComputer;
  /** The jobs that `need` can be. */
  readonly jobs: ReadonlyArray<StudioJob>;
  /** The ones for `need`, the best one first. */
  readonly tools: ReadonlyArray<StudioTool>;
  readonly finds: ReadonlyArray<StudioFind>;
  readonly others: ReadonlyArray<StudioTool>;
  readonly turnedOff: ReadonlyArray<StudioTool>;
  readonly servers: ReadonlyArray<OnDemandServer>;
}

/** In characters. With these, 500 tools cost a chat as much as 20. */
const LIMITS = {
  allJobs: 3_000,
  tools: 3_600,
  methods: 2_000,
  finds: 1_000,
  servers: 2_600,
  allServers: 5_000,
  names: 500,
  allNames: 2_400,
  indexTools: 320,
  indexServers: 600,
} as const;
const MONTH_MS = 30 * 24 * 60 * 60_000;

/** As many as there is room for, and always the first. */
function thatFit<Item, Described>(
  items: Iterable<Item>,
  describe: (item: Item) => Described,
  limit: number,
) {
  const fit: Described[] = [];
  let left = limit;
  for (const item of items) {
    const described = describe(item);
    left -= JSON.stringify(described).length;
    if (left < 0 && fit.length > 0) break;
    fit.push(described);
  }
  return fit;
}

const shorten = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;

/** What worked before, the closest to the job first. */
function describeMethods(methods: StudioTool["methods"], need: string, limit: number) {
  const asked = wordsOf(need);
  const fits = (text: string) => asked.filter(hasWord(text)).length;
  return thatFit(
    methods.toReversed().toSorted((a, b) => fits(b.how) - fits(a.how)),
    ({ how, path, project, savedAt }) => ({
      how,
      ...(path ? { path } : {}),
      ...(project ? { project } : {}),
      savedAt,
    }),
    limit,
  );
}

function describeTool(tool: StudioTool, need: string) {
  return {
    id: tool.id,
    name: tool.name,
    does: tool.does,
    ...(tool.version ? { version: tool.version } : {}),
    ...(tool.command ? { command: tool.command } : {}),
    ...(tool.needsModel ? { needsModel: true as const } : {}),
    ...(tool.note ? { note: tool.note } : {}),
    places: tool.places.slice(0, 4).map(({ path, files }) => ({
      path,
      ...(files.length > 0 ? { files: files.slice(0, 8) } : {}),
    })),
    worked: describeMethods(tool.methods, need, LIMITS.methods),
    scripts: tool.scripts.slice(0, 3).map(({ path }) => path),
  };
}

function describeJob(job: StudioJob, tools: ReadonlyArray<StudioTool>, nowMs: number) {
  const { check, choice } = job;
  const use = tools.find(({ id }) => id === job.toolIds[0]);
  const age = check ? nowMs - DateTime.toEpochMillis(DateTime.makeUnsafe(check.at)) : Infinity;
  return {
    id: job.id,
    name: job.name,
    does: job.does,
    ...(use ? { use: use.name } : {}),
    ...(choice ? { chosenByUser: true as const } : {}),
    ...(check?.why && check.toolId === use?.id ? { why: check.why } : {}),
    ...(check ? { checkedAt: check.at } : {}),
    ...(age > MONTH_MS
      ? {
          next: choice
            ? "Use the one the user chose. If they ask which is best, compare on the web first, as nobody did in the last month, and save it with studio_save_best."
            : `Nobody compared the models for this ${check ? "in the last month" : "yet"}. Unless it is only a quick test, search the web now for the best open one: recent blind tests and what people who use them say, not the maker's own page. See if it runs on this computer or needs a borrowed GPU. Save it with studio_save_best. Then use the best one here, and ask before you download a better one.`,
        }
      : {}),
  };
}

const splitName = (name: string) => name.replaceAll(/([a-z\d])([A-Z])/gu, "$1 $2");

/** The servers with something for the job. A tool comes with its parameters while they fit. */
function describeServers(servers: ReadonlyArray<OnDemandServer>, need: string) {
  const asked = wordsOf(splitName(need));
  const scored = servers.flatMap((server) => {
    const isServer = hasWord(server.name);
    return server.tools.map((tool) => {
      const isNamed = hasWord(splitName(tool.name));
      const isDescribed = hasWord(tool.does);
      // An agent that wants the parameters of one tool asks with its name.
      let score = need.toLowerCase().includes(tool.name.toLowerCase()) ? 10 : 0;
      for (const word of asked) {
        const weight = isServer(word) || isNamed(word) ? 2 : isDescribed(word) ? 1 : 0;
        score += isCommon(word) ? weight / 2 : weight;
      }
      return { server, tool, score };
    });
  });
  const best = Math.max(0, ...scored.map(({ score }) => score));
  const matches = scored
    .filter(({ score }) => score >= Math.max(2, best / 2))
    .toSorted((a, b) => b.score - a.score)
    .slice(0, 8);

  let left = LIMITS.servers;
  const described = matches.map(({ server, tool: { name, does, parameters } }) => {
    const short = { name, does: shorten(does, 240) };
    const full = { ...short, parameters };
    const size = JSON.stringify(full).length;
    const fits = size <= left;
    left -= fits ? size : JSON.stringify(short).length;
    return { server, tool: fits ? full : short };
  });
  const found = servers.flatMap((server) => {
    const tools = described.filter((match) => match.server === server).map(({ tool }) => tool);
    const about = [server.name, server.note ?? "", ...server.methods.map(({ how }) => how)];
    const isMeant = asked.some((word) => !isCommon(word) && hasWord(about.join(" "))(word));
    if (tools.length === 0 && !isMeant) return [];
    const rest = server.tools.filter(({ name }) => !tools.some((tool) => tool.name === name));
    return [
      {
        name: server.name,
        ...(server.note ? { note: server.note } : {}),
        tools,
        ...(server.methods.length > 0
          ? { worked: describeMethods(server.methods, need, LIMITS.methods / 2) }
          : {}),
        ...(rest.length > 0 ? { others: thatFit(rest, ({ name }) => name, LIMITS.names) } : {}),
        ...(server.problem ? { problem: server.problem } : {}),
      },
    ];
  });
  // The ones with a tool for it before those that only share its name.
  return thatFit(
    found.toSorted((a, b) => b.tools.length - a.tools.length),
    (server) => server,
    LIMITS.allServers,
  );
}

/** What an agent reads when it asks what there is. */
export function describeGuide(parts: GuideParts, need: string | undefined, nowMs: number) {
  const { computer, jobs, tools, finds, others, turnedOff, servers } = parts;
  const known = [...tools, ...others];
  const nameOf = ({ name }: { readonly name: string }) => name;
  const names = need
    ? thatFit(others, nameOf, LIMITS.names)
    : thatFit(others, ({ name, does }) => `${name}: ${does}`, LIMITS.allNames);
  const described = jobs.map((job) => describeJob(job, known, nowMs));
  return {
    computer,
    // What to do next is only for the job an agent has.
    jobs: need
      ? described
      : thatFit(described, ({ next: _, why: __, does: ___, ...job }) => job, LIMITS.allJobs),
    tools: need ? thatFit(tools, (tool) => describeTool(tool, need), LIMITS.tools) : [],
    finds: thatFit(
      finds,
      ({ name, does, url, verdict, why, needsCloud, foundAt }) => ({
        name,
        does,
        verdict,
        why,
        ...(url ? { url } : {}),
        ...(needsCloud ? { needsCloud } : {}),
        foundAt,
      }),
      LIMITS.finds,
    ),
    servers: need
      ? describeServers(servers, need)
      : thatFit(
          servers,
          ({ name, tools: all, problem }) => ({
            name,
            tools: [],
            others: thatFit(all, nameOf, Math.min(LIMITS.names, LIMITS.allNames / servers.length)),
            ...(problem ? { problem } : {}),
          }),
          LIMITS.allServers,
        ),
    others: names,
    ...(others.length > names.length ? { moreOthers: others.length - names.length } : {}),
    turnedOff: thatFit(turnedOff, nameOf, LIMITS.names),
  };
}

const PLAIN_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .+_-]{0,39}$/u;
const sorted = (names: ReadonlyArray<string>) =>
  names.toSorted((a, b) => a.localeCompare(b)).join(", ");
const andMore = (count: number) => (count > 0 ? ` and ${count} more` : "");

function describeServer({ name, server }: StudioTool) {
  const tools = (server?.tools ?? []).filter((tool) => PLAIN_NAME.test(tool));
  const shown = tools.slice(0, 4);
  const what = shown.join(", ") + andMore(tools.length - shown.length);
  return `\`${name}\`${what && ` (${what})`}`;
}

/**
 * The names every chat starts with, so an agent knows what it can ask about. Always in one order,
 * as a change here makes every chat's cache start over.
 */
export function describeIndex(
  tools: ReadonlyArray<StudioTool>,
  jobs: ReadonlyArray<StudioJob>,
): StudioIndex {
  const best = new Set(jobs.flatMap(({ toolIds }) => toolIds.slice(0, 1)));
  const usable = tools.filter(
    ({ name, off, needsModel }) => !off && !needsModel && PLAIN_NAME.test(name),
  );
  const here = usable
    .filter(({ server }) => !server)
    .toSorted((a, b) => Number(best.has(b.id)) - Number(best.has(a.id)));
  const names = thatFit(here, ({ name }) => name, LIMITS.indexTools);

  const servers = usable.filter(({ server }) => server?.loads === "when-needed");
  const described = thatFit(servers, describeServer, LIMITS.indexServers);
  const listed =
    described.length === servers.length
      ? described
      : thatFit(servers, ({ name }) => `\`${name}\``, LIMITS.indexServers);
  return {
    tools: sorted(names) + andMore(here.length - names.length),
    servers: sorted(listed) + andMore(servers.length - listed.length),
  };
}
