import type { ResolvedMcpServer } from "@t3tools/contracts/agentTools";
import type { GameStudioError } from "@t3tools/contracts/gameStudio";
import {
  type GameStudioToolsSignInInput,
  type GameStudioToolsSignInResult,
  type GameStudioToolsUpdateInput,
  type GameStudioToolsUpdateResult,
  type StudioComputer,
  StudioFind,
  type StudioFindVerdict,
  StudioJobCheck,
  type StudioServer,
  StudioToolGroup,
  StudioToolMethod,
  type StudioTools as StudioToolsState,
} from "@t3tools/contracts/studioTools";
import {
  setStudioIndex,
  type StudioIndex,
} from "@t3tools/provider-core/server/orchestrationInstructions";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Hash from "effect/Hash";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as ServerConfig from "../../config.ts";
import * as AgentMcpServers from "../../mcp/AgentMcpServers.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../../processRunner.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { isWithinRoot } from "../../workspace/KnownWorkspaces.ts";
import { fileFailure, studioFailure } from "../studioPaths.ts";
import { describeIndex, type GuideParts, type OnDemandServer } from "./agentGuide.ts";
import { findGraphics, findPrograms } from "./installedPrograms.ts";
import { findsFor, jobsFor, listJobs, plainAddress, type SavedJob } from "./jobs.ts";
import { findModelApps, modelCaches } from "./modelApps.ts";
import { searchFolders, toolFolders } from "./searchFolders.ts";
import { searchScripts } from "./searchScripts.ts";
import { makeServerConnections, ServerTool, type ServerToolResult } from "./serverConnections.ts";
import {
  label,
  listTools,
  NOTHING_FOUND,
  type SavedTool,
  type ToolFindings,
  toolsFor,
} from "./toolList.ts";

/** Programs and models come and go slowly, and a person can ask for a new search. */
const FRESH_MS = 10 * 60_000;
/** An agent may have just installed something, or be about to download what is already here. */
const FRESH_FOR_AGENTS_MS = 60_000;
/** What a search has found by then is what it tells. */
const SEARCH_LIMIT_MS = 20_000;
const MAX_METHODS = 30;
const MAX_FINDS = 100;
const WEB_ADDRESS = /^https?:\/\//iu;
/** How long an agent waits to hear what a server can do that never ran before. */
const LEARN_LIMIT = "25 seconds";
const LEARN_AGAIN_MS = 24 * 60 * 60_000;
const TRY_AGAIN_MS = 60_000;
/** Late enough that it takes nothing from the start of the app. */
const FIRST_SEARCH_DELAY = "1 minute";
/** An agent reads the rest of a longer answer from a file, as far as it needs it. */
const MAX_ANSWER = 40_000;

const SavedFile = Schema.fromJsonString(
  Schema.Struct({
    tools: Schema.Record(
      Schema.String,
      Schema.Struct({
        note: Schema.optionalKey(Schema.String),
        off: Schema.optionalKey(Schema.Boolean),
        methods: Schema.optionalKey(Schema.Array(StudioToolMethod)),
        added: Schema.optionalKey(
          Schema.Struct({
            name: Schema.String,
            does: Schema.String,
            group: StudioToolGroup,
            path: Schema.optionalKey(Schema.String),
          }),
        ),
      }),
    ),
    jobs: Schema.Record(
      Schema.String,
      Schema.Struct({
        choice: Schema.optionalKey(Schema.String),
        check: Schema.optionalKey(StudioJobCheck),
        added: Schema.optionalKey(Schema.Struct({ name: Schema.String, group: StudioToolGroup })),
      }),
    ),
    finds: Schema.Array(StudioFind),
    /** The MCP servers that agents may start although no chat loads them. */
    whenNeeded: Schema.optionalKey(Schema.Array(Schema.String)),
    /** What new chats are told is here, until the next search. */
    index: Schema.optionalKey(Schema.Struct({ tools: Schema.String, servers: Schema.String })),
  }),
  { space: 2 },
);
const decodeSaved = Schema.decodeEffect(SavedFile);
const encodeSaved = Schema.encodeEffect(SavedFile);

/** What a server could do when it last ran, so nobody has to start it only to know. */
const LearnedServer = Schema.Struct({
  /** Changes with how the server is started. */
  key: Schema.Number,
  at: Schema.Number,
  tools: Schema.Array(ServerTool),
  problem: Schema.optionalKey(Schema.String),
  needsSignIn: Schema.optionalKey(Schema.Literal(true)),
});
type LearnedServer = typeof LearnedServer.Type;
const LearnedFile = Schema.fromJsonString(Schema.Record(Schema.String, LearnedServer));
const decodeLearned = Schema.decodeEffect(LearnedFile);
const encodeLearned = Schema.encodeEffect(LearnedFile);

interface Saved {
  readonly tools: ReadonlyMap<string, SavedTool>;
  readonly jobs: ReadonlyMap<string, SavedJob>;
  /** The newest first. */
  readonly finds: ReadonlyArray<StudioFind>;
  readonly whenNeeded: ReadonlyArray<string>;
  readonly index?: StudioIndex | undefined;
}

const NOTHING_SAVED: Saved = { tools: new Map(), jobs: new Map(), finds: [], whenNeeded: [] };

/** The entries with one changed. An empty one or null is left out. */
function withEntry<Entry extends object>(
  entries: ReadonlyMap<string, Entry>,
  id: string,
  entry: Entry | null,
): ReadonlyMap<string, Entry> {
  const next = new Map(entries);
  if (entry && Object.keys(entry).length > 0) next.set(id, entry);
  else next.delete(id);
  return next;
}

interface NewFind {
  readonly name: string;
  readonly does: string;
  readonly why: string;
  readonly verdict: StudioFindVerdict;
  readonly url?: string | undefined;
  readonly job?: string | undefined;
  readonly needsCloud?: boolean | undefined;
}

export class StudioTools extends Context.Service<
  StudioTools,
  {
    /** Every program, model and service found on this computer, and what is known about each. */
    readonly subscribe: () => Stream.Stream<StudioToolsState>;
    readonly update: (
      input: GameStudioToolsUpdateInput,
    ) => Effect.Effect<GameStudioToolsUpdateResult, GameStudioError>;
    /** Signs in to an MCP server that starts when it is needed. */
    readonly signIn: (
      input: GameStudioToolsSignInInput,
    ) => Effect.Effect<GameStudioToolsSignInResult, GameStudioError>;
    /** What an agent needs to know before it makes something, or gets something new to make it with. */
    readonly guide: (input: { readonly need?: string | undefined }) => Effect.Effect<GuideParts>;
    /** Runs a tool of an MCP server that no chat loads, and starts the server if it has to. */
    readonly callServer: (input: {
      readonly server: string;
      readonly tool: string;
      readonly arguments: Record<string, unknown>;
      readonly cwd: string;
      /** The caller may only look, so the tool has to say that it changes nothing. */
      readonly onlyReads: boolean;
    }) => Effect.Effect<
      {
        readonly text?: string;
        /** The pictures and other files it gave, and the whole of a long answer. */
        readonly files?: ReadonlyArray<string>;
      },
      GameStudioError
    >;
    /** Keeps how an agent got a tool to work. A tool nobody knew is added with it. */
    readonly saveMethod: (input: {
      readonly cwd: string;
      /** Its id or its name. */
      readonly tool: string;
      readonly how: string;
      readonly path?: string | undefined;
      readonly does?: string | undefined;
      readonly group?: StudioToolGroup | undefined;
    }) => Effect.Effect<{ readonly toolId: string; readonly name: string }, GameStudioError>;
    /** Keeps which tool is the best for a job, after an agent compared what there is. */
    readonly saveBest: (input: {
      /** Its id or name, or the name of a new one. */
      readonly job: string;
      readonly tool?: string | undefined;
      readonly why?: string | undefined;
      readonly sources?: ReadonlyArray<string> | undefined;
      readonly better?: Omit<NewFind, "verdict" | "job"> | undefined;
    }) => Effect.Effect<
      {
        readonly job: string;
        readonly best?: string;
        /** The user's own choice, which agents go on using. */
        readonly chosenByUser?: string;
      },
      GameStudioError
    >;
    /** Keeps what an agent thinks of a tool on the web, so nobody looks at it twice. */
    readonly saveFind: (
      input: NewFind,
    ) => Effect.Effect<{ readonly findId: string }, GameStudioError>;
  }
>()("t3/gameStudio/tools/StudioTools") {}

interface FoundServer {
  readonly name: string;
  readonly enabled: boolean;
  /** Not in T3 Code's settings but in those of an agent. */
  readonly external: boolean;
}

interface State {
  readonly findings: Omit<ToolFindings, "servers">;
  readonly servers: ReadonlyArray<FoundServer>;
  readonly learned: ReadonlyMap<string, LearnedServer>;
  readonly saved: Saved;
  readonly computer: StudioComputer;
  readonly searching: boolean;
}

function describeServer(
  { name, enabled, external }: FoundServer,
  { saved, learned }: State,
): StudioServer & { readonly name: string } {
  const { tools, problem, needsSignIn } = learned.get(name) ?? {};
  const isOnDemand = !external && saved.whenNeeded.includes(name);
  return {
    name,
    loads: enabled ? "always" : isOnDemand ? "when-needed" : "never",
    ...(external ? { external } : {}),
    ...(tools && !problem ? { tools: tools.slice(0, 200).map((tool) => label(tool.name)) } : {}),
    ...(problem && isOnDemand ? { problem, ...(needsSignIn ? { needsSignIn } : {}) } : {}),
  };
}

function describeState(state: State): StudioToolsState {
  const { findings, saved, computer, searching } = state;
  const servers = state.servers.map((server) => describeServer(server, state));
  const tools = listTools({ ...findings, servers }, saved.tools);
  return { tools, jobs: listJobs(tools, saved.jobs), finds: saved.finds, computer, searching };
}

/** What an MCP server gives back is mostly text. The rest is kept as files. */
const FILE_TYPES: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "video/mp4": "mp4",
  "application/pdf": "pdf",
  "application/json": "json",
  "model/gltf-binary": "glb",
};

const asText = (data: unknown) => (data === undefined ? "" : JSON.stringify(data));

const describeParameters = ({ parameters }: ServerTool) =>
  JSON.stringify(parameters).slice(0, 2_000);

const keyOf = ({ transport }: ResolvedMcpServer) => Hash.string(JSON.stringify(transport));

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isSameFind = (a: StudioFind, b: Pick<NewFind, "name" | "url">) =>
  a.url && b.url ? plainAddress(a.url) === plainAddress(b.url) : sameText(a.name, b.name);

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const agentServers = yield* AgentMcpServers.AgentMcpServers;
  const runner = yield* ProcessRunner.ProcessRunner;
  const { stateDir, browserArtifactsDir } = yield* ServerConfig.ServerConfig;
  const connections = yield* makeServerConnections;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const totalMemory = yield* HostProcess.TotalMemoryBytes;
  const lifetime = yield* Effect.scope;

  const savedPath = path.join(stateDir, "studio-tools.json");
  const learnedPath = path.join(stateDir, "studio-servers.json");
  const saving = yield* Semaphore.make(1);
  const starting = yield* Semaphore.make(1);
  let search: { readonly fiber: Fiber.Fiber<void>; readonly startedAt: number } | undefined;

  const state = yield* SubscriptionRef.make<State>({
    findings: NOTHING_FOUND,
    servers: [],
    learned: new Map(),
    saved: NOTHING_SAVED,
    computer: { memoryBytes: totalMemory() },
    searching: true,
  });
  const everything = SubscriptionRef.get(state).pipe(Effect.map(describeState));

  const readSaved = Effect.fn("StudioTools.readSaved")(function* () {
    const text = yield* fs.readFileString(savedPath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
      Effect.mapError(fileFailure("readTools")),
    );
    if (text === null) return NOTHING_SAVED;
    const saved = yield* decodeSaved(text).pipe(
      Effect.mapError((cause) =>
        studioFailure("readTools", cause, "invalid_input", `${savedPath} is not valid.`),
      ),
    );
    return {
      tools: new Map(Object.entries(saved.tools)),
      jobs: new Map(Object.entries(saved.jobs)),
      finds: saved.finds,
      whenNeeded: saved.whenNeeded ?? [],
      index: saved.index,
    } satisfies Saved;
  });

  const save = Effect.fn("StudioTools.save")(function* (change: (saved: Saved) => Saved) {
    const saved = change(yield* readSaved());
    const contents = yield* encodeSaved({
      tools: Object.fromEntries(saved.tools),
      jobs: Object.fromEntries(saved.jobs),
      finds: saved.finds,
      ...(saved.whenNeeded.length > 0 ? { whenNeeded: saved.whenNeeded } : {}),
      ...(saved.index ? { index: saved.index } : {}),
    }).pipe(Effect.mapError((cause) => studioFailure("saveTools", cause, "invalid_input")));
    yield* writeFileStringAtomically({ filePath: savedPath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.mapError(fileFailure("saveTools")),
    );
    yield* SubscriptionRef.update(state, (before) => ({ ...before, saved }));
  }, saving.withPermits(1));

  /** Null forgets what is saved about it. */
  const saveTool = (toolId: string, change: (tool: SavedTool) => SavedTool | null) =>
    save((saved) => ({
      ...saved,
      tools: withEntry(saved.tools, toolId, change(saved.tools.get(toolId) ?? {})),
    }));
  const saveJob = (jobId: string, change: (job: SavedJob) => SavedJob | null) =>
    save((saved) => ({
      ...saved,
      jobs: withEntry(saved.jobs, jobId, change(saved.jobs.get(jobId) ?? {})),
    }));

  const listProjects = projectStore.listShells().pipe(
    Effect.map((projects) =>
      projects
        .filter(({ archivedAt }) => !archivedAt)
        .map(({ title, workspaceRoot }) => ({ name: title, path: workspaceRoot })),
    ),
    Effect.orElseSucceed(() => []),
  );

  const listServers = Effect.gen(function* () {
    const own = yield* settings.getSettings.pipe(
      Effect.map(({ mcpServers }) => Object.entries(mcpServers)),
      Effect.orElseSucceed(() => []),
    );
    const { servers } = yield* agentServers.list;
    const found = new Map<string, FoundServer>(
      own.map(([name, { enabled }]) => [name, { name, enabled, external: false }]),
    );
    for (const { name, sources } of servers) {
      // One that a single agent has on is there for that agent.
      const isOn = sources.some((source) => source.disabled !== true);
      const known = found.get(name);
      found.set(name, {
        name,
        enabled: isOn || known?.enabled === true,
        external: known === undefined,
      });
    }
    return [...found.values()];
  });

  /** The servers agents may start, as Settings has them now. */
  const onDemandServers = Effect.gen(function* () {
    const { whenNeeded } = (yield* SubscriptionRef.get(state)).saved;
    if (whenNeeded.length === 0) return [];
    const { mcpServers } = yield* settings.getSettings.pipe(
      Effect.mapError((cause) => studioFailure("readServers", cause)),
    );
    return whenNeeded.flatMap((name): ReadonlyArray<ResolvedMcpServer> => {
      const server = mcpServers[name];
      return server && !server.enabled ? [{ name, transport: server.transport }] : [];
    });
  });

  /** Starts a server once to see what it can do. */
  const learn = Effect.fn("StudioTools.learnServer")(function* (server: ResolvedMcpServer) {
    const at = yield* Clock.currentTimeMillis;
    const key = keyOf(server);
    // What went wrong last time says nothing while it tries again.
    yield* SubscriptionRef.update(state, (current) =>
      current.learned.get(server.name)?.problem
        ? { ...current, learned: withEntry(current.learned, server.name, null) }
        : current,
    );
    const learned = yield* connections.listTools({ server, cwd: home }).pipe(
      Effect.map((tools): LearnedServer => ({ key, at, tools })),
      Effect.catch((error) =>
        connections.needsSignIn(server).pipe(
          Effect.map((needsSignIn): LearnedServer => ({
            key,
            at,
            tools: [],
            problem: (error.detail ?? `${server.name} did not start.`).slice(0, 600),
            ...(needsSignIn ? { needsSignIn } : {}),
          })),
        ),
      ),
    );
    const { learned: all } = yield* SubscriptionRef.updateAndGet(state, (current) => ({
      ...current,
      learned: new Map(current.learned).set(server.name, learned),
    }));
    const contents = yield* encodeLearned(
      Object.fromEntries([...all].filter(([, { problem }]) => !problem)),
    ).pipe(Effect.mapError((cause) => studioFailure("saveServers", cause, "invalid_input")));
    const { transport } = server;
    const secrets = (transport.type === "stdio" ? transport.env : transport.headers).filter(
      ({ value, sensitive }) => sensitive && value.length > 5,
    );
    if (secrets.some(({ value }) => contents.includes(value))) return;
    yield* writeFileStringAtomically({ filePath: learnedPath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.mapError(fileFailure("saveServers")),
    );
  });
  const learnLater = (server: ResolvedMcpServer) =>
    learn(server).pipe(Effect.ignore({ log: "Warn" }), Effect.forkIn(lifetime), Effect.asVoid);

  /** What each server can do. One that is new to T3 Code starts for it. */
  const knownServers = Effect.fn("StudioTools.knownServers")(function* () {
    const servers = yield* onDemandServers;
    const now = yield* Clock.currentTimeMillis;
    const before = (yield* SubscriptionRef.get(state)).learned;
    const unknown = servers.filter((server) => {
      const learned = before.get(server.name);
      return (
        learned?.key !== keyOf(server) ||
        (learned.problem !== undefined && now - learned.at > TRY_AGAIN_MS)
      );
    });
    yield* Effect.forEach(unknown, learn, { concurrency: 4, discard: true }).pipe(
      Effect.ignore({ log: "Warn" }),
      Effect.timeoutOption(LEARN_LIMIT),
    );
    const { learned } = yield* SubscriptionRef.get(state);
    return servers.map((server) => {
      const { tools = [], problem } = learned.get(server.name) ?? {};
      return { server, tools, ...(problem ? { problem } : {}) };
    });
  });

  const searchComputer = Effect.fn("StudioTools.search")(
    function* () {
      yield* SubscriptionRef.update(state, (current) => ({ ...current, searching: true }));
      const projects = yield* listProjects;
      const limited = <A>(read: (signal: AbortSignal) => Promise<A>) =>
        Effect.promise((signal) =>
          read(AbortSignal.any([signal, AbortSignal.timeout(SEARCH_LIMIT_MS)])),
        );
      const { folders, ...rest } = yield* Effect.all(
        {
          saved: readSaved().pipe(
            Effect.tapError((error) => Effect.logWarning("Could not read the saved tools", error)),
            Effect.option,
          ),
          servers: listServers,
          programs: findPrograms(),
          graphics: findGraphics(),
          folders: Effect.promise(() => findModelApps(platform, home, environment)).pipe(
            Effect.flatMap((apps) =>
              limited(async (signal) => {
                const known = [
                  ...modelCaches(home, environment),
                  ...apps.filter(({ id }) => id === "comfyui").flatMap((app) => app.folders),
                ];
                const inside = await toolFolders(projects, home, known);
                return { apps, folders: await searchFolders(inside, signal) };
              }),
            ),
          ),
        },
        { concurrency: "unbounded" },
      );
      yield* SubscriptionRef.update(state, (current) => ({
        ...current,
        saved: rest.saved._tag === "Some" ? rest.saved.value : current.saved,
        computer: { memoryBytes: totalMemory(), ...rest.graphics },
        servers: rest.servers,
        findings: { ...current.findings, ...folders, programs: rest.programs },
      }));

      const modelFiles = new Map<string, Set<string>>();
      for (const { recipe, label } of folders.folders.models) {
        if (!recipe) continue;
        const names = modelFiles.get(recipe.id) ?? new Set();
        modelFiles.set(recipe.id, names.add(label.slice(label.lastIndexOf("/") + 1)));
      }
      const scripts = yield* limited((signal) => searchScripts(projects, modelFiles, signal));
      yield* SubscriptionRef.update(state, (current) => ({
        ...current,
        findings: { ...current.findings, scripts },
      }));
    },
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.provideService(ProcessRunner.ProcessRunner, runner),
    Effect.ensuring(SubscriptionRef.update(state, (current) => ({ ...current, searching: false }))),
  );

  /** The search that runs now, or the last one while it is fresh. */
  const refresh = Effect.fn("StudioTools.refresh")(function* (freshMs: number) {
    const now = yield* Clock.currentTimeMillis;
    const isRunning = search !== undefined && search.fiber.pollUnsafe() === undefined;
    if (search && (isRunning || now - search.startedAt < freshMs)) return search.fiber;
    const fiber = yield* searchComputer().pipe(Effect.forkIn(lifetime));
    search = { fiber, startedAt: now };
    return fiber;
  }, starting.withPermits(1));

  const searched = refresh(FRESH_FOR_AGENTS_MS).pipe(
    Effect.flatMap(Fiber.await),
    Effect.timeoutOption(SEARCH_LIMIT_MS),
  );

  const subscribe = refresh(FRESH_MS).pipe(
    Effect.as(SubscriptionRef.changes(state).pipe(Stream.map(describeState))),
  );

  const byName = <Item extends { readonly id: string; readonly name: string }>(
    items: ReadonlyArray<Item>,
    nameOrId: string,
  ) =>
    items.find(({ id }) => id === nameOrId) ?? items.find(({ name }) => sameText(name, nameOrId));

  const checkPath = Effect.fn("StudioTools.checkPath")(function* (file: string) {
    if (WEB_ADDRESS.test(file)) return file;
    const there =
      path.isAbsolute(file) && (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)));
    if (there) return path.normalize(file);
    return yield* studioFailure("addTool", null, "not_found", `There is nothing at ${file}.`);
  });

  const update = Effect.fn("StudioTools.update")(function* (input: GameStudioToolsUpdateInput) {
    switch (input.op) {
      case "search-again":
        yield* refresh(0);
        return { toolId: null };
      case "set-note": {
        const { toolId, note } = input;
        yield* saveTool(toolId, ({ note: _, ...tool }) => (note ? { ...tool, note } : tool));
        return { toolId };
      }
      case "set-off": {
        const { toolId, off } = input;
        yield* saveTool(toolId, ({ off: _, ...tool }) => (off ? { ...tool, off } : tool));
        return { toolId };
      }
      case "remove-method": {
        const { toolId, methodId } = input;
        yield* saveTool(toolId, ({ methods, ...tool }) => {
          const left = (methods ?? []).filter(({ id }) => id !== methodId);
          return left.length > 0 ? { ...tool, methods: left } : tool;
        });
        return { toolId };
      }
      case "add": {
        const { name, does, group, note } = input;
        if (byName((yield* everything).tools, name)) {
          return yield* studioFailure("addTool", null, "conflict", `${name} is already there.`);
        }
        const place = input.path === undefined ? undefined : yield* checkPath(input.path);
        const toolId = `added:${yield* random.uuidV4()}`;
        yield* saveTool(toolId, () => ({
          ...(note ? { note } : {}),
          added: { name, does, group, ...(place ? { path: place } : {}) },
        }));
        return { toolId };
      }
      case "remove": {
        yield* saveTool(input.toolId, () => null);
        return { toolId: input.toolId };
      }
      case "set-when-needed": {
        const { server: name, whenNeeded } = input;
        yield* save((saved) => {
          const others = saved.whenNeeded.filter((other) => other !== name);
          return { ...saved, whenNeeded: whenNeeded ? [...others, name] : others };
        });
        const added = whenNeeded && (yield* onDemandServers).find((server) => server.name === name);
        if (added) yield* learnLater(added);
        return { toolId: `mcp:${name}` };
      }
      case "choose": {
        const { jobId, toolId } = input;
        yield* saveJob(jobId, ({ choice: _, ...job }) =>
          toolId ? { ...job, choice: toolId } : job,
        );
        return { toolId };
      }
      case "remove-job": {
        yield* saveJob(input.jobId, () => null);
        return { toolId: null };
      }
      case "set-verdict": {
        const { findId, verdict } = input;
        yield* save((saved) => ({
          ...saved,
          finds: verdict
            ? saved.finds.map((find) => (find.id === findId ? { ...find, verdict } : find))
            : saved.finds.filter(({ id }) => id !== findId),
        }));
        return { toolId: null };
      }
    }
  });

  const signIn = Effect.fn("StudioTools.signIn")(function* ({
    server: name,
    callbackUrl,
  }: GameStudioToolsSignInInput) {
    const server = (yield* onDemandServers).find((candidate) => candidate.name === name);
    if (!server) {
      return yield* studioFailure(
        "signIn",
        null,
        "not_found",
        `${name} is not set to start when needed.`,
      );
    }
    const authorizationUrl = yield* connections.signIn(server, callbackUrl);
    if (authorizationUrl === null) {
      yield* connections.closeWhere((other) => other.name === name);
      yield* learnLater(server);
    }
    return { authorizationUrl };
  });

  const guide = Effect.fn("StudioTools.guide")(function* ({
    need,
  }: {
    readonly need?: string | undefined;
  }) {
    const [servers] = yield* Effect.all(
      [knownServers().pipe(Effect.orElseSucceed(() => [])), searched],
      { concurrency: "unbounded" },
    );
    const { tools: all, jobs: allJobs, finds, computer } = yield* everything;
    const isOnDemand = ({ server }: (typeof all)[number]) => server?.loads === "when-needed";
    const on = all.filter((tool) => !tool.off && !isOnDemand(tool));
    const jobs = need ? jobsFor(allJobs, need) : allJobs;
    // What the user chose for a job can be a tool whose own words say nothing about it.
    const best = jobs.flatMap(({ toolIds }) =>
      toolIds.flatMap((id) => on.find((tool) => tool.id === id) ?? []),
    );
    const tools = need ? [...new Set([...best, ...toolsFor(on, need)])] : [];
    return {
      computer,
      jobs,
      tools,
      finds: need ? findsFor(finds, jobs, need) : [],
      others: on.filter((tool) => !tools.includes(tool)),
      turnedOff: all.filter(({ off }) => off),
      servers: servers.map(({ server: { name }, ...known }): OnDemandServer => {
        const { note, methods = [] } = all.find(({ id }) => id === `mcp:${name}`) ?? {};
        return { name, note, methods, ...known };
      }),
    };
  });

  /** Its words, and a file for everything else in it. */
  const keepResult = Effect.fn("StudioTools.keepResult")(function* (
    server: string,
    { content = [], structuredContent }: ServerToolResult,
  ) {
    // A server that also gives its answer as data says the same in both.
    const text =
      content.flatMap((part) => part.text ?? part.resource?.text ?? part.uri ?? []).join("\n\n") ||
      asText(structuredContent);
    const isLong = text.length > MAX_ANSWER;
    const parts = [
      ...(isLong ? [{ extension: "txt", contents: Buffer.from(text) }] : []),
      ...content.flatMap(({ data, mimeType, resource }) => {
        const contents = data ?? resource?.blob;
        const extension = FILE_TYPES[mimeType ?? resource?.mimeType ?? ""] ?? "bin";
        return contents ? [{ extension, contents: Buffer.from(contents, "base64") }] : [];
      }),
    ];
    const files = yield* Effect.forEach(parts, ({ extension, contents }) =>
      Effect.gen(function* () {
        const id = (yield* random.uuidV4()).slice(0, 8);
        const file = path.join(browserArtifactsDir, `${server}-${id}.${extension}`);
        yield* fs.makeDirectory(browserArtifactsDir, { recursive: true });
        yield* fs.writeFile(file, new Uint8Array(contents));
        return file;
      }).pipe(Effect.mapError(fileFailure("saveResult"))),
    );
    return {
      ...(text
        ? {
            text: isLong
              ? `${text.slice(0, MAX_ANSWER)}\n\n[Cut here. All of it is in ${files[0]}]`
              : text,
          }
        : {}),
      ...(files.length > 0 ? { files } : {}),
    };
  });

  const callServer = Effect.fn("StudioTools.callServer")(function* (
    input: Parameters<StudioTools["Service"]["callServer"]>[0],
  ) {
    const failure = (detail: string, code: GameStudioError["code"] = "invalid_input") =>
      studioFailure("callServer", null, code, detail);
    const servers = yield* knownServers();
    const known = servers.find(({ server }) => sameText(server.name, input.server));
    if (!known) {
      const names = servers.map(({ server }) => server.name).join(", ");
      return yield* failure(
        names
          ? `No server that starts when needed is called ${input.server}. There are: ${names}.`
          : "No MCP server is set to start when needed. The user does that in Tools.",
        "not_found",
      );
    }
    const { server, problem } = known;
    if (problem) return yield* failure(problem, "runtime_error");
    let tool = known.tools.find(({ name }) => name === input.tool);
    if (!tool) {
      // It may have learned something new since it last ran.
      yield* learn(server);
      const { tools = [] } = (yield* SubscriptionRef.get(state)).learned.get(server.name) ?? {};
      tool = tools.find(({ name }) => name === input.tool);
      if (!tool) {
        return yield* failure(
          `${server.name} has no tool called ${input.tool}. It has: ${tools
            .slice(0, 40)
            .map(({ name }) => name)
            .join(", ")}.`,
          "not_found",
        );
      }
    }
    if (input.onlyReads && !tool.readOnly) {
      return yield* failure(`${tool.name} can change things, which this chat may not do now.`);
    }
    const result = yield* connections.callTool(
      { server, cwd: input.cwd },
      tool.name,
      input.arguments,
    );
    const learned = (yield* SubscriptionRef.get(state)).learned.get(server.name);
    const now = yield* Clock.currentTimeMillis;
    if (!learned || now - learned.at > LEARN_AGAIN_MS) yield* learnLater(server);
    const kept = yield* keepResult(server.name, result);
    if (!result.isError) return kept;
    return yield* failure(
      `${kept.text ?? `${tool.name} failed.`}\n\nIts parameters: ${describeParameters(tool)}`,
      "runtime_error",
    );
  });

  const saveMethod = Effect.fn("StudioTools.saveMethod")(function* (
    input: Parameters<StudioTools["Service"]["saveMethod"]>[0],
  ) {
    yield* searched;
    const known = byName((yield* everything).tools, input.tool);
    if (!known && !input.does) {
      return yield* studioFailure(
        "saveMethod",
        null,
        "not_found",
        `No tool is called ${input.tool}. Pass \`does\` to add it.`,
      );
    }
    const projects = yield* listProjects;
    const project = projects
      .filter((candidate) => isWithinRoot(path, input.cwd, candidate.path))
      .toSorted((a, b) => b.path.length - a.path.length)[0]?.name;
    const file = input.path === undefined ? undefined : path.resolve(input.cwd, input.path);
    const method: StudioToolMethod = {
      id: yield* random.uuidV4(),
      how: input.how,
      ...(file ? { path: file } : {}),
      project: project ?? path.basename(input.cwd),
      by: "agent",
      savedAt: DateTime.formatIso(yield* DateTime.now),
    };
    const toolId = known?.id ?? `added:${method.id}`;
    const name = known?.name ?? input.tool;
    yield* save((saved) => {
      const tool = saved.tools.get(toolId) ?? {};
      // A script that was saved before has one description: the new one.
      const others = (tool.methods ?? []).filter((other) => !file || other.path !== file);
      return {
        ...saved,
        tools: withEntry(saved.tools, toolId, {
          ...tool,
          ...(known
            ? {}
            : {
                added: {
                  name,
                  does: input.does ?? name,
                  group: input.group ?? "other",
                  ...(file ? { path: file } : {}),
                },
              }),
          methods: [...others, method].slice(-MAX_METHODS),
        }),
        // It is here now, so it is no longer something to get.
        finds: saved.finds.filter((find) => !sameText(find.name, name)),
      };
    });
    return { toolId, name };
  });

  const newFind = Effect.fn("StudioTools.newFind")(function* (
    { job: _, ...input }: NewFind,
    jobId: string | undefined,
  ) {
    return {
      id: yield* random.uuidV4(),
      name: input.name,
      does: input.does,
      why: input.why,
      verdict: input.verdict,
      ...(input.url ? { url: input.url } : {}),
      ...(jobId ? { jobId } : {}),
      ...(input.needsCloud ? { needsCloud: true } : {}),
      foundAt: DateTime.formatIso(yield* DateTime.now),
    } satisfies StudioFind;
  });

  const addFind = (finds: ReadonlyArray<StudioFind>, find: StudioFind) =>
    [find, ...finds.filter((other) => !isSameFind(other, find))].slice(0, MAX_FINDS);

  const saveBest = Effect.fn("StudioTools.saveBest")(function* (
    input: Parameters<StudioTools["Service"]["saveBest"]>[0],
  ) {
    yield* searched;
    const { tools, jobs } = yield* everything;
    const tool = input.tool === undefined ? undefined : byName(tools, input.tool);
    if (input.tool !== undefined && !tool) {
      return yield* studioFailure(
        "saveBest",
        null,
        "not_found",
        `No tool here is called ${input.tool}. Put one that is not here in \`better\`.`,
      );
    }
    const known = byName(jobs, input.job);
    const jobId = known?.id ?? `added:${yield* random.uuidV4()}`;
    const name = known?.name ?? input.job;
    const at = DateTime.formatIso(yield* DateTime.now);
    const better = input.better && (yield* newFind({ ...input.better, verdict: "add" }, jobId));
    yield* save((saved) => {
      const { added, choice } = saved.jobs.get(jobId) ?? {};
      // The new comparison replaces what the last one wanted to add.
      const finds = saved.finds.filter((find) => find.jobId !== jobId || find.verdict !== "add");
      return {
        ...saved,
        jobs: withEntry(saved.jobs, jobId, {
          ...(added ? { added } : {}),
          ...(known ? {} : { added: { name, group: tool?.group ?? "other" } }),
          ...(choice ? { choice } : {}),
          check: {
            at,
            ...(tool ? { toolId: tool.id } : {}),
            ...(input.why ? { why: input.why } : {}),
            sources: input.sources ?? [],
          },
        }),
        finds: better ? addFind(finds, better) : finds,
      };
    });
    const chosen = tools.find(({ id }) => id === known?.choice);
    return {
      job: name,
      ...(tool ? { best: tool.name } : {}),
      ...(chosen ? { chosenByUser: chosen.name } : {}),
    };
  });

  const saveFind = Effect.fn("StudioTools.saveFind")(function* (input: NewFind) {
    const job = input.job && byName((yield* everything).jobs, input.job);
    const find = yield* newFind(input, job ? job.id : undefined);
    yield* save((saved) => ({ ...saved, finds: addFind(saved.finds, find) }));
    return { findId: find.id };
  });

  const readLearned = fs.readFileString(learnedPath).pipe(
    Effect.flatMap(decodeLearned),
    Effect.map((learned) => new Map(Object.entries(learned))),
    Effect.orElseSucceed(() => new Map<string, LearnedServer>()),
  );
  const start = Effect.gen(function* () {
    const learned = yield* readLearned;
    const saved = yield* readSaved();
    yield* SubscriptionRef.update(state, (current) => ({ ...current, learned, saved }));
    if (saved.index) return setStudioIndex(saved.index);
    yield* Effect.sleep(FIRST_SEARCH_DELAY);
    yield* refresh(FRESH_MS);
  });
  yield* start.pipe(Effect.ignore({ log: "Warn" }), Effect.forkScoped);

  const followSettings = Effect.fn("StudioTools.followSettings")(function* () {
    const { saved } = yield* SubscriptionRef.get(state);
    if (search === undefined && saved.whenNeeded.length === 0) return;
    const servers = yield* listServers;
    yield* SubscriptionRef.update(state, (current) => ({ ...current, servers }));
    const allowed = yield* onDemandServers;
    yield* connections.closeWhere(
      ({ name, transport }) =>
        !allowed.some(
          (server) => server.name === name && Equal.equals(server.transport, transport),
        ),
    );
    // One the user removed, or turned on for every chat, does not come back on its own.
    const isAllowed = (name: string) => allowed.some((server) => server.name === name);
    if (saved.whenNeeded.every(isAllowed)) return;
    yield* save((current) => ({ ...current, whenNeeded: current.whenNeeded.filter(isAllowed) }));
  });
  yield* settings.streamChanges.pipe(
    Stream.runForEach(() => followSettings().pipe(Effect.ignore({ log: "Warn" }))),
    Effect.forkScoped,
  );

  yield* SubscriptionRef.changes(state).pipe(
    Stream.filter(({ searching, findings }) => !searching && findings !== NOTHING_FOUND),
    Stream.map(describeState),
    Stream.map(({ tools, jobs }) => describeIndex(tools, jobs)),
    Stream.changes,
    Stream.runForEach((index) => {
      setStudioIndex(index);
      return SubscriptionRef.get(state).pipe(
        Effect.flatMap(({ saved }) =>
          Equal.equals(saved.index, index)
            ? Effect.void
            : save((current) => ({ ...current, index })),
        ),
        Effect.ignore({ log: "Warn" }),
      );
    }),
    Effect.forkScoped,
  );

  return StudioTools.of({
    subscribe: () => Stream.unwrap(subscribe),
    update,
    signIn,
    guide,
    callServer,
    saveMethod,
    saveBest,
    saveFind,
  });
});

export const layer = Layer.effect(StudioTools, make);
