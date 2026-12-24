// oxlint-disable-next-line effecttsgo/node-builtin-import -- FileSystem.watch cannot say which file changed in a subfolder on every platform.
import * as NodeFS from "node:fs";

import {
  type GamePlayConfig,
  type GamePlayEvent,
  type GamePlayLogLine,
  type GamePlaySession,
  GamePlayConfig as GamePlayConfigSchema,
  GameStudioError,
  type GameStudioPlayListInput,
  type GameStudioPlayListResult,
  type GameStudioPlaySaveConfigInput,
  type GameStudioPlayStartInput,
  type GameStudioPlayStopInput,
  type GameStudioPlaySubscribeInput,
} from "@t3tools/contracts/gameStudio";
import { signalProcessGroup } from "@t3tools/provider-core/server/processGroup";
import { stripAppImageRuntimeEnv } from "@t3tools/shared/appImageRuntimeEnv";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Hash from "effect/Hash";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { projectConfig } from "./GameStudioProjectConfig.ts";
import * as Godot from "./godot.ts";
import { host, listen, reach } from "./playServer.ts";
import { findPlayTargets, type PlayLaunch, type PlayTarget } from "./playTargets.ts";
import { studioFailure, studioPaths } from "./studioPaths.ts";
import { StudioMediaUrls } from "./studioMedia.ts";

const MAX_LINES = 400;
/** A client gets what was written since its last event, this often at most. */
const LOG_INTERVAL = "100 millis";
/** How long a start waits for a web page to answer before it reports without one. */
const PAGE_TIMEOUT = "30 seconds";
/** Long enough for a program that cannot run to say so. */
const PROGRAM_SETTLE = "1500 millis";
/** The last words of a process can arrive after its exit, unless what it started holds the pipe. */
const LAST_WORDS = "500 millis";
/** How long a server that answers may take to print the address it wants to be opened at. */
const ADDRESS_GRACE_MS = 800;
const IMPORT_TIMEOUT = "15 minutes";

/**
 * What the server got for itself. A game built on Electron would quit at once with the first, and
 * T3 Code's own dev script would open the user's real data with the second.
 */
const SERVER_VARIABLE = /^(?:ELECTRON_RUN_AS_NODE$|T3CODE_|VITE_|PORT$)/iu;

const gameEnvironment = Effect.map(HostProcess.Environment, (environment) =>
  Object.fromEntries(
    Object.entries(stripAppImageRuntimeEnv(environment)).filter(
      ([name, value]) => value !== undefined && !SERVER_VARIABLE.test(name),
    ),
  ),
);

const decodeConfig = Schema.decodeUnknownEffect(GamePlayConfigSchema);

type ProcessLaunch = Exclude<PlayLaunch, { how: "serve" }>;

interface View {
  readonly session: GamePlaySession;
  readonly lines: ReadonlyArray<GamePlayLogLine>;
}

interface Workspace {
  readonly root: string;
  readonly view: SubscriptionRef.SubscriptionRef<View>;
  readonly lock: Semaphore.Semaphore;
  /** Done when a newer request makes the start in progress pointless. */
  cancel: Deferred.Deferred<void>;
  wanted?: string;
  run?: { readonly scope: Scope.Closeable; readonly targetId: string };
  lastLineId: number;
}

// Bound the pending fragment too, even if the process never writes a newline.
const splitLines = Stream.mapAccum(
  () => "",
  (pending, chunk: string) => {
    const lines = (pending + chunk).split("\n");
    const tail = lines.pop() ?? "";
    return [tail.slice(0, 4000), lines];
  },
  { onHalt: (tail) => (tail ? [tail] : []) },
);

const cleanLine = (line: string) =>
  line
    .replaceAll(/\x1b\[[0-9;?]*[ -/]*[@-~]/gu, "")
    .replace(/\r$/u, "")
    .slice(0, 4000);

/** Finds problems among a process's lines. Details indented below one belong to it. */
function lineLevels(output: "stdout" | "stderr") {
  let level: GamePlayLogLine["level"];
  return (text: string): GamePlayLogLine["level"] => {
    if (/^\s+\S/u.test(text) && level) return level;
    if (output === "stderr") {
      level = /(?:error|exception|traceback|fatal|panic)\b/iu.test(text)
        ? "error"
        : /\bwarn(?:ing)?\b/iu.test(text)
          ? "warning"
          : undefined;
    } else {
      level = /^(?:\w+ )*(?:\w*error|\w*exception|fatal|panic)\b[:\s]/iu.test(text)
        ? "error"
        : /^(?:\w+ )*warn(?:ing)?\b[:\s]/iu.test(text)
          ? "warning"
          : undefined;
    }
    return level;
  };
}

const ANNOUNCED =
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):([0-9]{1,5})(\/[^\s"'<>)\]]*)?/iu;

interface Page {
  readonly port: number;
  readonly path: string;
}

/** The page a process says it serves. */
function announcedPage(text: string): Page | undefined {
  const [, digits, path = "/"] = ANNOUNCED.exec(text) ?? [];
  const port = Number(digits);
  return port > 0 && port <= 65_535 ? { port, path: path.replace(/[.,;]+$/u, "") } : undefined;
}

/** The files that changed under `directory`, by absolute path. */
const changes = (path: Path.Path, directory: string, recursive: boolean) =>
  Stream.callback<string>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        try {
          const watcher = NodeFS.watch(directory, { recursive }, (_, name) => {
            if (name) Queue.offerUnsafe(queue, path.join(directory, name));
          });
          watcher.on("error", () => Queue.endUnsafe(queue));
          return watcher;
        } catch {
          Queue.endUnsafe(queue);
          return undefined;
        }
      }),
      (watcher) => Effect.sync(() => watcher?.close()),
    ),
  );

export class GamePlayService extends Context.Service<
  GamePlayService,
  {
    /** What the workspace holds that can be run or opened. */
    readonly list: (
      input: GameStudioPlayListInput,
    ) => Effect.Effect<GameStudioPlayListResult, GameStudioError>;
    readonly saveConfig: (
      input: GameStudioPlaySaveConfigInput,
    ) => Effect.Effect<GameStudioPlayListResult, GameStudioError>;
    /** What runs now, or ran last, with its newest lines. */
    readonly status: (input: GameStudioPlaySubscribeInput) => Effect.Effect<View, GameStudioError>;
    /** Runs one target of the workspace instead of the one that runs now. */
    readonly start: (
      input: GameStudioPlayStartInput,
    ) => Effect.Effect<GamePlaySession, GameStudioError>;
    readonly stop: (
      input: GameStudioPlayStopInput,
    ) => Effect.Effect<GamePlaySession, GameStudioError>;
    readonly subscribe: (
      input: GameStudioPlaySubscribeInput,
    ) => Stream.Stream<GamePlayEvent, GameStudioError>;
  }
>()("t3/gameStudio/GamePlayService") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths;
  const project = yield* projectConfig;
  const mediaUrls = yield* StudioMediaUrls;
  const windows = yield* HostProcess.isWindows;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const lifetime = yield* Effect.scope;
  const workspaces = new Map<string, Workspace>();
  /** When each Godot project was last imported from here. */
  const importedAt = new Map<string, number>();
  // Folder lookups finish in any order. Queueing them keeps a stop from overtaking the start it follows.
  const arrivals = yield* Semaphore.make(1);

  const readConfig = Effect.fn("GamePlayService.readConfig")(function* (root: string) {
    const { settings } = yield* project.read(root);
    return yield* decodeConfig(settings.play).pipe(
      Effect.orElseSucceed((): GamePlayConfig => ({})),
    );
  });

  const search = Effect.fn("GamePlayService.search")(function* (root: string) {
    const config = yield* readConfig(root);
    const found = yield* Effect.promise(() => findPlayTargets(root, { config, windows }));
    return { config, found };
  });

  const listRoot = Effect.fn("GamePlayService.listRoot")(function* (root: string) {
    const { config, found } = yield* search(root);
    const { relativeUrl } = yield* mediaUrls.issue(root);
    return { targets: found.map(({ target }) => target), config, mediaUrl: relativeUrl };
  });

  const list = Effect.fn("GamePlayService.list")(function* ({ cwd }: GameStudioPlayListInput) {
    return yield* listRoot(yield* paths.root(cwd));
  });

  const saveConfig = Effect.fn("GamePlayService.saveConfig")(function* ({
    cwd,
    config,
  }: GameStudioPlaySaveConfigInput) {
    const root = yield* paths.root(cwd);
    const saved = (yield* readConfig(root)).commands ?? [];
    const names = new Set<string>();
    for (const { name, directory } of config.commands ?? []) {
      if (names.has(name)) {
        return yield* new GameStudioError({
          operation: "saveConfig",
          code: "conflict",
          detail: `Two commands are named "${name}".`,
        });
      }
      names.add(name);
      if (directory === undefined) continue;
      // A folder that is gone by now must not keep the other commands from changing.
      if (saved.some((known) => known.name === name && known.directory === directory)) continue;
      const { absolutePath } = yield* paths.resolve(root, directory, { directory: true });
      const info = yield* fs.stat(absolutePath).pipe(Effect.orElseSucceed(() => null));
      if (info?.type !== "Directory") {
        return yield* new GameStudioError({
          operation: "saveConfig",
          code: "not_found",
          detail: `The folder "${directory}" was not found.`,
        });
      }
    }
    yield* project.save(root, { play: config });
    return yield* listRoot(root);
  });

  const workspaceFor = Effect.fn("GamePlayService.workspaceFor")(function* (cwd: string) {
    const root = yield* paths.root(cwd);
    const key = windows ? root.toLowerCase() : root;
    const current = workspaces.get(key);
    if (current) return current;
    const view = yield* SubscriptionRef.make<View>({ session: { state: "stopped" }, lines: [] });
    const workspace = workspaces.get(key) ?? {
      root,
      view,
      lock: Semaphore.makeUnsafe(1),
      cancel: Deferred.makeUnsafe<void>(),
      lastLineId: 0,
    };
    workspaces.set(key, workspace);
    return workspace;
  });

  const setSession = (
    workspace: Workspace,
    change: (session: GamePlaySession) => GamePlaySession,
  ) =>
    SubscriptionRef.updateAndGet(workspace.view, ({ session, lines }) => ({
      session: change(session),
      lines,
    })).pipe(Effect.map(({ session }) => session));

  const write = (
    workspace: Workspace,
    added: ReadonlyArray<Pick<GamePlayLogLine, "text" | "level">>,
  ) =>
    SubscriptionRef.update(workspace.view, ({ session, lines }) => ({
      session,
      lines: [
        ...lines,
        ...added.slice(-MAX_LINES).map((line) => ({ ...line, id: ++workspace.lastLineId })),
      ].slice(-MAX_LINES),
    }));

  const status = Effect.fn("GamePlayService.status")(function* ({
    cwd,
  }: GameStudioPlaySubscribeInput) {
    return yield* SubscriptionRef.get((yield* workspaceFor(cwd)).view);
  });

  const subscribe = Effect.fn("GamePlayService.subscribe")(function* ({
    cwd,
  }: GameStudioPlaySubscribeInput) {
    const { view } = yield* workspaceFor(cwd);
    return SubscriptionRef.changes(view).pipe(
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.mapAccum(
        () => 0,
        (last, { session, lines }) => [
          lines.at(-1)?.id ?? last,
          [{ session, lines: lines.filter((line) => line.id > last) }],
        ],
      ),
      Stream.flatMap((event) =>
        Stream.concat(
          Stream.succeed(event),
          Stream.drain(Stream.fromEffect(Effect.sleep(LOG_INTERVAL))),
        ),
      ),
    );
  }, Stream.unwrap);

  const release = Effect.fn("GamePlayService.release")(function* (
    workspace: Workspace,
    ending?: Pick<GamePlaySession, "problem" | "exitCode">,
  ) {
    if (workspace.run) {
      const { scope } = workspace.run;
      delete workspace.run;
      yield* Scope.close(scope, Exit.void);
    }
    return yield* setSession(workspace, ({ target, startedAt, state, problem, exitCode }) => ({
      ...(target && { target }),
      ...(startedAt && { startedAt }),
      ...(ending
        ? { state: "error" as const, ...ending }
        : state === "error"
          ? { state, ...(problem && { problem }), ...(exitCode !== undefined && { exitCode }) }
          : { state: "stopped" as const }),
    }));
  }, Effect.uninterruptible);

  const cancelPending = Effect.fn("GamePlayService.cancelPending")(function* (
    workspace: Workspace,
  ) {
    const pending = workspace.cancel;
    workspace.cancel = Deferred.makeUnsafe<void>();
    delete workspace.wanted;
    yield* Deferred.succeed(pending, undefined);
  });

  yield* Effect.addFinalizer(() =>
    Effect.forEach(
      workspaces.values(),
      (workspace) =>
        cancelPending(workspace).pipe(
          Effect.andThen(workspace.lock.withPermits(1)(release(workspace))),
        ),
      { concurrency: "unbounded", discard: true },
    ),
  );

  const stop = Effect.fn("GamePlayService.stop")(function* ({ cwd }: GameStudioPlayStopInput) {
    const workspace = yield* arrivals.withPermits(1)(
      workspaceFor(cwd).pipe(Effect.tap((found) => cancelPending(found))),
    );
    return yield* workspace.lock.withPermits(1)(release(workspace));
  });

  /**
   * The same port every time for one target, so a web game finds its saved progress again: the
   * browser keeps that by address.
   */
  const usualPorts = (workspace: Workspace, targetId: string) => {
    const first = 20_000 + (Math.abs(Hash.string(`${workspace.root}\0${targetId}`)) % 9_000);
    return [first, first + 211, first + 422, 0];
  };

  const listenOnUsualPort = (
    workspace: Workspace,
    targetId: string,
    site?: Parameters<typeof listen>[1],
  ) =>
    Effect.firstSuccessOf(usualPorts(workspace, targetId).map((port) => listen(port, site))).pipe(
      Effect.provideService(Path.Path, path),
    );

  const serve = Effect.fn("GamePlayService.serve")(function* (
    workspace: Workspace,
    { target, launch }: { target: PlayTarget["target"]; launch: PlayLaunch & { how: "serve" } },
  ) {
    const site = yield* listenOnUsualPort(workspace, target.id, launch);
    if (!launch.engine) {
      const folder = path.join(workspace.root, target.directory);
      // Only the folder of the page is watched, and only its own files at the workspace root.
      yield* changes(path, folder, target.directory !== "").pipe(
        Stream.filter(site.uses),
        Stream.debounce("300 millis"),
        Stream.runForEach(() => site.reload),
        Effect.forkScoped({ startImmediately: true }),
      );
    }
    return `http://${host}:${site.port}/${launch.page.split("/").map(encodeURIComponent).join("/")}`;
  });

  const commandFor = Effect.fn("GamePlayService.commandFor")(function* (
    launch: Exclude<ProcessLaunch, { how: "godot" }>,
    port: number,
  ) {
    const options = {
      cwd: launch.directory,
      extendEnv: false,
      // Python holds its output back, and writes it in the system's encoding, unless it is told.
      env: { ...(yield* gameEnvironment), PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" },
      detached: !windows,
      windowsHide: true,
      forceKillAfter: "1 second",
      stdin: "ignore",
    } as const;
    const served = { ...options, env: { ...options.env, HOST: host, PORT: String(port) } };
    /** `cmd.exe` writes in the console's encoding, which is not UTF-8 by default. */
    const inShell = (command: string) => (windows ? `chcp 65001>nul & ${command}` : command);
    switch (launch.how) {
      case "script": {
        const args = ["run", launch.script];
        const vite = /\bvite\b/u.test(launch.body);
        const flags = [
          ...(vite && !/--port\b/u.test(launch.body) ? ["--port", String(port)] : []),
          ...(vite && !/--host\b/u.test(launch.body) ? ["--host", host] : []),
        ];
        // Without this, npm and yarn take the flags for their own.
        if (flags.length > 0 && (launch.manager === "npm" || launch.manager === "yarn")) {
          args.push("--");
        }
        const spawn = yield* resolveSpawnCommand(launch.manager, [...args, ...flags]);
        return ChildProcess.make(spawn.command, spawn.args, {
          ...served,
          env: { ...served.env, BROWSER: "none" },
          shell: spawn.shell,
        });
      }
      case "shell": {
        const command = launch.command
          .replaceAll("{host}", host)
          .replaceAll("{port}", String(port));
        return ChildProcess.make(inShell(command), { ...served, shell: true });
      }
      case "launcher":
        // Named by its folder: Windows can be set to not look for programs in the current one.
        return windows
          ? ChildProcess.make(inShell(`call ".\\${launch.file}"`), { ...options, shell: true })
          : ChildProcess.make(
              "/bin/sh",
              ["-c", 'if [ -x "$0" ]; then exec "$0"; else exec sh "$0"; fi', `./${launch.file}`],
              options,
            );
      case "program":
        // A hidden start would hide the game's own window too.
        return ChildProcess.make(path.join(launch.directory, launch.file), [], {
          ...options,
          windowsHide: false,
        });
    }
  });

  const godotCommand = Effect.fn("GamePlayService.godotCommand")(function* (
    godot: string,
    directory: string,
    args: ReadonlyArray<string>,
  ) {
    const spawn = yield* resolveSpawnCommand(godot, ["--path", directory, ...args]);
    return ChildProcess.make(spawn.command, spawn.args, {
      cwd: directory,
      extendEnv: false,
      env: yield* gameEnvironment,
      detached: !windows,
      // Hiding hides the game's window as well, except behind a script that starts it.
      windowsHide: spawn.shell || args.includes("--headless"),
      forceKillAfter: "1 second",
      stdin: "ignore",
      shell: spawn.shell,
    });
  });

  /**
   * Starts a process that ends with the scope and copies what it writes to the workspace. Returns
   * an effect that waits for its exit code.
   */
  const spawnRun = Effect.fn("GamePlayService.spawnRun")(function* (
    workspace: Workspace,
    command: ChildProcess.StandardCommand,
    options: {
      readonly problemsOnly?: boolean;
      readonly onPage?: (page: Page) => void;
    } = {},
  ) {
    const child = yield* spawner
      .spawn(command)
      .pipe(Effect.mapError((cause) => studioFailure("start", cause)));
    if (!windows) {
      // Give the entire job a graceful exit before the spawner enforces its forceKillAfter deadline.
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          if (!(yield* child.isRunning.pipe(Effect.orElseSucceed(() => false)))) return;
          yield* Effect.sync(() => {
            try {
              signalProcessGroup(child.pid, "SIGTERM");
            } catch {
              // The group may already have exited between the status check and the signal.
            }
          });
          yield* child.exitCode.pipe(
            Effect.interruptible,
            Effect.timeoutOption("500 millis"),
            Effect.ignore,
          );
        }),
      );
    }
    const outputs = yield* Effect.forEach(["stdout", "stderr"] as const, (output) => {
      const levelOf = lineLevels(output);
      return child[output].pipe(
        Stream.decodeText(),
        splitLines,
        Stream.runForEachArray((chunk) => {
          const lines = chunk.map(cleanLine).map((text) => {
            const page = options.onPage && announcedPage(text);
            if (page) options.onPage?.(page);
            const level = levelOf(text);
            return { text, ...(level && { level }) };
          });
          return write(workspace, options.problemsOnly ? lines.filter((l) => l.level) : lines);
        }),
        Effect.ignore,
        Effect.forkScoped({ startImmediately: true }),
      );
    });
    return child.exitCode.pipe(
      Effect.map(Number),
      Effect.orElseSucceed(() => -1),
      Effect.tap(() => Fiber.awaitAll(outputs).pipe(Effect.timeoutOption(LAST_WORDS))),
    );
  });

  const importGodot = Effect.fn("GamePlayService.importGodot")(function* (
    workspace: Workspace,
    godot: string,
    directory: string,
  ) {
    const since = importedAt.get(directory) ?? 0;
    if (!(yield* Effect.promise(() => Godot.needsImport(directory, since)))) return;
    const now = yield* Clock.currentTimeMillis;
    yield* setSession(workspace, (session) => ({ ...session, step: "importing" }));
    yield* spawnRun(workspace, yield* godotCommand(godot, directory, ["--headless", "--import"]), {
      problemsOnly: true,
    }).pipe(
      Effect.flatten,
      Effect.timeoutOption(IMPORT_TIMEOUT),
      // The game still starts, and its own log says what is missing.
      Effect.ignore,
      Effect.scoped,
    );
    importedAt.set(directory, now);
    yield* setSession(workspace, ({ step: _, ...session }) => session);
  });

  const open = Effect.fn("GamePlayService.open")(function* (
    workspace: Workspace,
    { target, launch }: PlayTarget,
    scope: Scope.Closeable,
  ) {
    if (launch.how === "serve") {
      const url = yield* serve(workspace, { target, launch });
      return yield* setSession(workspace, (session) => ({ ...session, state: "running", url }));
    }

    const web = launch.how === "script" || launch.how === "shell";
    const expected = web
      ? yield* listenOnUsualPort(workspace, target.id).pipe(
          Effect.map(({ port }) => port),
          Effect.scoped,
        )
      : 0;
    let command: ChildProcess.StandardCommand;
    if (launch.how === "godot") {
      const godot = yield* Godot.findGodot().pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      );
      if (godot === null) return yield* release(workspace, { problem: "godot_missing" });
      yield* importGodot(workspace, godot, launch.directory);
      command = yield* godotCommand(godot, launch.directory, []);
    } else {
      command = yield* commandFor(launch, expected);
    }

    let announced: Page | undefined;
    const exited = yield* spawnRun(workspace, command, {
      onPage: (page) => {
        announced = page;
      },
    });
    if (launch.how !== "script") {
      yield* setSession(workspace, (session) => ({ ...session, state: "running" }));
    }

    const opened = yield* Deferred.make<void>();
    yield* Effect.gen(function* () {
      let answeredAt: number | undefined;
      for (let attempt = 0; ; attempt++) {
        const page: Page | undefined =
          announced ?? (expected ? { port: expected, path: "/" } : undefined);
        const address = page && (yield* reach(page.port));
        const now = yield* Clock.currentTimeMillis;
        if (address) answeredAt ??= now;
        if (address && (page === announced || now - answeredAt! > ADDRESS_GRACE_MS)) {
          yield* setSession(workspace, (session) => ({
            ...session,
            state: "running",
            url: `http://${address}:${page.port}${page.path}`,
          }));
          return yield* Deferred.succeed(opened, undefined);
        }
        yield* Effect.sleep(web && attempt < 200 ? "150 millis" : "1 second");
      }
    }).pipe(Effect.forkScoped);

    const ending = (exitCode: number) =>
      exitCode === 0 ? undefined : { problem: "exited" as const, exitCode };
    yield* exited.pipe(
      Effect.flatMap((exitCode) =>
        workspace.lock.withPermits(1)(
          Effect.suspend(() =>
            workspace.run?.scope === scope ? release(workspace, ending(exitCode)) : Effect.void,
          ),
        ),
      ),
      Effect.forkIn(lifetime),
    );
    const early = yield* Effect.raceFirst(
      web ? Deferred.await(opened).pipe(Effect.as(undefined)) : Effect.never,
      exited,
    ).pipe(
      Effect.timeoutOption(web ? PAGE_TIMEOUT : PROGRAM_SETTLE),
      Effect.map(Option.getOrUndefined),
    );
    if (early !== undefined) return yield* release(workspace, ending(early));
    // A script that opens a window of its own never answers on a port, and still runs.
    return yield* setSession(workspace, (session) => ({ ...session, state: "running" }));
  });

  const startLocked = Effect.fn("GamePlayService.startLocked")(function* (
    workspace: Workspace,
    { targetId, restart = false }: GameStudioPlayStartInput,
    cancel: Deferred.Deferred<void>,
  ) {
    const { session } = yield* SubscriptionRef.get(workspace.view);
    if (Deferred.isDoneUnsafe(cancel)) return session;
    if (!restart && workspace.run?.targetId === targetId) return session;
    const { found } = yield* search(workspace.root);
    const chosen = found.find(({ target }) => target.id === targetId);
    if (!chosen) {
      return yield* new GameStudioError({
        operation: "start",
        code: "not_found",
        detail: "This is no longer in the workspace.",
      });
    }
    yield* release(workspace);
    const scope = yield* Scope.make();
    workspace.run = { scope, targetId };
    const startedAt = DateTime.formatIso(yield* DateTime.now);
    yield* SubscriptionRef.set(workspace.view, {
      session: { state: "starting", target: chosen.target, startedAt },
      lines: [],
    });
    return yield* open(workspace, chosen, scope).pipe(
      Scope.provide(scope),
      Effect.raceFirst(Deferred.await(cancel).pipe(Effect.as(undefined))),
      Effect.filterOrElse(
        (result) => result !== undefined,
        () => release(workspace),
      ),
      Effect.catchTags({
        GameStudioError: (error) =>
          write(workspace, [{ text: error.message, level: "error" }]).pipe(
            Effect.andThen(release(workspace, { problem: "failed" })),
          ),
      }),
      Effect.onError(() => Effect.asVoid(release(workspace))),
    );
  });

  const start = Effect.fn("GamePlayService.start")(function* (input: GameStudioPlayStartInput) {
    const { workspace, cancel } = yield* arrivals.withPermits(1)(
      workspaceFor(input.cwd).pipe(
        Effect.tap((found) =>
          input.restart || found.wanted !== input.targetId ? cancelPending(found) : Effect.void,
        ),
        Effect.map((found) => {
          found.wanted = input.targetId;
          return { workspace: found, cancel: found.cancel };
        }),
      ),
    );
    return yield* workspace.lock.withPermits(1)(startLocked(workspace, input, cancel));
  });

  return GamePlayService.of({ list, saveConfig, status, start, stop, subscribe });
});

export const layer = Layer.effect(GamePlayService, make);
