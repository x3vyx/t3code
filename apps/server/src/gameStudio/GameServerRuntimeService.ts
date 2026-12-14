// oxlint-disable-next-line effecttsgo/node-builtin-import -- Recursive watches need native filenames to filter generated directories before enqueueing.
import * as NodeFS from "node:fs";

import {
  GameServerConfig,
  type GameServerInspection,
  type GameServerPackageManager,
  type GameServerSnapshot,
  GameStudioError,
  type GameStudioServerInspectInput,
  type GameStudioServerSaveConfigInput,
  type GameStudioServerStartInput,
  type GameStudioServerStatusInput,
  type GameStudioServerStopInput,
  type GameStudioServerSubscribeInput,
} from "@t3tools/contracts";
import { signalProcessGroup } from "@t3tools/provider-core/server/processGroup";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import { projectConfig } from "./GameStudioProjectConfig.ts";
import { host, listen, probe } from "./staticGameServer.ts";
import { studioFailure, studioPaths } from "./studioPaths.ts";

const decodeManifest = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeConfig = Schema.decodeUnknownEffect(GameServerConfig);
const managers = ["vp", "pnpm", "bun", "yarn", "npm"] as const;
const locks = [
  ["pnpm-lock.yaml", "pnpm"],
  ["pnpm-workspace.yaml", "pnpm"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
] as const;
const ignored = new Set([".git", "node_modules", ".t3", "dist", ".vite-plus"]);

type Launch = {
  root: string;
  port: number | undefined;
  watch: boolean;
} & (
  | { mode: "static"; directory: string }
  | { mode: "custom"; command: string }
  | { mode: "package-script"; manager: GameServerPackageManager; script: string; body: string }
);

type Session = {
  snapshot: SubscriptionRef.SubscriptionRef<GameServerSnapshot>;
  lock: Semaphore.Semaphore;
  cancel: Deferred.Deferred<void>;
  active?: { scope: Scope.Closeable; launch: Launch };
};

// Bound the pending fragment too, even if the process never writes a newline.
const logLines = Stream.mapAccum(
  () => "",
  (pending, chunk: string) => {
    const lines = (pending + chunk).split("\n");
    const tail = lines.pop() ?? "";
    return [tail.slice(0, 4000), lines.map((line) => line.replace(/\r$/u, "").slice(0, 4000))];
  },
  { onHalt: (tail) => (tail ? [tail] : []) },
);

function sameLaunch(a: Launch, b: Launch) {
  if (a.root !== b.root || a.port !== b.port || a.watch !== b.watch) return false;
  switch (a.mode) {
    case "static":
      return b.mode === a.mode && a.directory === b.directory;
    case "custom":
      return b.mode === a.mode && a.command === b.command;
    case "package-script":
      return (
        b.mode === a.mode && a.manager === b.manager && a.script === b.script && a.body === b.body
      );
  }
}

function commandFor(launch: Exclude<Launch, { mode: "static" }>, port: number, windows: boolean) {
  const options = {
    cwd: launch.root,
    extendEnv: true,
    env: { HOST: host, PORT: String(port), BROWSER: "none" },
    detached: !windows,
    windowsHide: true,
    forceKillAfter: "1 second",
    stdin: "ignore",
  } as const;
  if (launch.mode === "custom") {
    const command = launch.command.replaceAll("{host}", host).replaceAll("{port}", String(port));
    return ChildProcess.make(command, { ...options, shell: true });
  }
  const args = ["run", launch.script];
  if (/\bvite\b/u.test(launch.body) && !/--port(?:=|\s|$)/u.test(launch.body)) {
    if (launch.manager === "npm" || launch.manager === "yarn") args.push("--");
    args.push("--port", String(port), "--host", host);
  }
  // cmd.exe resolves .cmd shims. Only the validated script name and fixed arguments reach it.
  return windows
    ? ChildProcess.make([launch.manager, ...args].join(" "), { ...options, shell: true })
    : ChildProcess.make(launch.manager, args, options);
}

const changes = (root: string) =>
  Stream.callback<void>(
    (queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          try {
            const watcher = NodeFS.watch(root, { recursive: true }, (_, name) => {
              if (name && name.split(/[\\/]/u).some((part) => ignored.has(part))) return;
              Queue.offerUnsafe(queue, undefined);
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
    { bufferSize: 1, strategy: "sliding" },
  ).pipe(Stream.debounce("120 millis"));

export class GameServerRuntimeService extends Context.Service<
  GameServerRuntimeService,
  {
    readonly inspect: (
      input: GameStudioServerInspectInput,
    ) => Effect.Effect<GameServerInspection, GameStudioError>;
    readonly saveConfig: (
      input: GameStudioServerSaveConfigInput,
    ) => Effect.Effect<GameServerInspection, GameStudioError>;
    readonly status: (
      input: GameStudioServerStatusInput,
    ) => Effect.Effect<GameServerSnapshot, GameStudioError>;
    readonly start: (
      input: GameStudioServerStartInput,
    ) => Effect.Effect<GameServerSnapshot, GameStudioError>;
    readonly restart: (
      input: GameStudioServerStartInput,
    ) => Effect.Effect<GameServerSnapshot, GameStudioError>;
    readonly stop: (
      input: GameStudioServerStopInput,
    ) => Effect.Effect<GameServerSnapshot, GameStudioError>;
    readonly subscribe: (
      input: GameStudioServerSubscribeInput,
    ) => Stream.Stream<GameServerSnapshot, GameStudioError>;
  }
>()("t3/gameStudio/GameServerRuntimeService") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths;
  const windows = yield* HostProcess.isWindows;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const lifetime = yield* Effect.scope;
  const sessions = new Map<string, Session>();
  // Folder lookups finish in any order. Queueing them keeps a stop from overtaking the start it follows.
  const arrivals = yield* Semaphore.make(1);

  const project = yield* projectConfig;

  const resolveRoot = Effect.fn("GameServerRuntimeService.resolveRoot")(function* (
    cwd: string,
    config: GameServerConfig,
  ) {
    const root = path.resolve(cwd, config.rootDir ?? ".");
    const outside = new GameStudioError({
      operation: "resolveRoot",
      code: "outside_workspace",
      detail: "The game root must be inside the workspace.",
    });
    if (!isWithinRoot(path, root, cwd)) return yield* outside;
    const missing = () =>
      new GameStudioError({
        operation: "resolveRoot",
        code: "not_found",
        detail: "The game root directory was not found.",
      });
    const realCwd = yield* fs.realPath(cwd).pipe(Effect.mapError(missing));
    const realRoot = yield* fs.realPath(root).pipe(Effect.mapError(missing));
    if (!isWithinRoot(path, realRoot, realCwd)) return yield* outside;
    if ((yield* fs.stat(realRoot).pipe(Effect.mapError(missing))).type !== "Directory") {
      return yield* new GameStudioError({
        operation: "resolveRoot",
        code: "invalid_input",
        detail: "The game root must be a directory.",
      });
    }
    return realRoot;
  });

  const analyze = Effect.fn("GameServerRuntimeService.analyze")(function* (
    input: GameStudioServerStartInput,
  ) {
    const cwd = yield* paths.root(input.cwd);
    const { settings } = yield* project.read(cwd);
    const savedConfig = yield* decodeConfig(settings.server).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const config: GameServerConfig = input.config ?? savedConfig ?? { mode: "auto" };
    const root = yield* resolveRoot(cwd, config);
    const manifest = yield* fs.readFileString(path.join(root, "package.json")).pipe(
      Effect.flatMap(decodeManifest),
      Effect.orElseSucceed(() => undefined),
    );
    let packageManager: GameServerPackageManager | undefined;
    const scripts = new Map<string, string>();
    if (manifest) {
      const prefix =
        typeof manifest.packageManager === "string"
          ? manifest.packageManager.split("@")[0]
          : undefined;
      packageManager = managers.find((name) => name === prefix);
      if (!packageManager) {
        for (const [lock, manager] of locks) {
          if (yield* fs.exists(path.join(root, lock)).pipe(Effect.orElseSucceed(() => false))) {
            packageManager = manager;
            break;
          }
        }
        packageManager ??= "npm";
      }
      if (
        manifest.scripts &&
        typeof manifest.scripts === "object" &&
        !Array.isArray(manifest.scripts)
      ) {
        for (const [key, value] of Object.entries(manifest.scripts)) {
          if (key.trim() && key.length <= 120 && typeof value === "string") scripts.set(key, value);
        }
      }
    }
    const recommendedScript = ["dev", "start", "serve", "preview"].find((name) => {
      const body = scripts.get(name);
      return (
        body &&
        (config.script === name ||
          !/(?:^|\s|[/\\])(?:electron|tauri|godot)(?:\.exe)?(?:\s|$)/iu.test(body))
      );
    });
    let entryHtml: string | undefined;
    for (const subdir of ["", "public", "dist"]) {
      const candidate = path.join(root, subdir, "index.html");
      const real = yield* fs.realPath(candidate).pipe(Effect.orElseSucceed(() => undefined));
      if (
        real &&
        isWithinRoot(path, real, root) &&
        (yield* fs.stat(real).pipe(Effect.orElseSucceed(() => undefined)))?.type === "File"
      ) {
        entryHtml = candidate;
        break;
      }
    }
    const inspection: GameServerInspection = {
      cwd,
      detectedMode: recommendedScript ? "package-script" : entryHtml ? "static" : "none",
      availableScripts: [...scripts.keys()],
      ...(packageManager && { packageManager }),
      ...(recommendedScript && { recommendedScript }),
      ...(entryHtml && { entryHtml, staticRoot: path.dirname(entryHtml) }),
      ...(savedConfig && { savedConfig }),
    };
    return { inspection, root, config, scripts };
  });

  const inspect = Effect.fn("GameServerRuntimeService.inspect")(function* (
    input: GameStudioServerInspectInput,
  ) {
    return (yield* analyze(input)).inspection;
  });

  const saveConfig = Effect.fn("GameServerRuntimeService.saveConfig")(function* ({
    cwd,
    config,
  }: GameStudioServerSaveConfigInput) {
    const canonical = yield* paths.root(cwd);
    yield* resolveRoot(canonical, config);
    yield* project.save(canonical, { server: config });
    return yield* inspect({ cwd: canonical });
  });

  const resolveLaunch = Effect.fn("GameServerRuntimeService.resolveLaunch")(function* (
    input: GameStudioServerStartInput,
  ): Effect.fn.Return<Launch, GameStudioError> {
    const { inspection, root, config, scripts } = yield* analyze(input);
    const mode =
      config.mode === "auto"
        ? config.script
          ? "package-script"
          : inspection.detectedMode
        : config.mode;
    const base = {
      root,
      port: config.port,
      // Static builds lack HMR, so default auto-reload on for static and off for dev servers.
      watch: config.autoReloadOnChange ?? mode === "static",
    };
    switch (mode) {
      case "static": {
        const directory = yield* fs
          .realPath(inspection.staticRoot ?? root)
          .pipe(Effect.mapError((cause) => studioFailure("start", cause, "not_found")));
        if (!isWithinRoot(path, directory, root))
          return yield* new GameStudioError({ operation: "start", code: "outside_workspace" });
        return { ...base, mode, directory };
      }
      case "package-script": {
        const script = config.script ?? inspection.recommendedScript;
        const body = script && scripts.get(script);
        if (!script || !body || !inspection.packageManager || !/^[\w@][\w.:@/-]*$/u.test(script)) {
          return yield* new GameStudioError({
            operation: "start",
            code: "invalid_input",
            detail: "Choose a valid package script.",
          });
        }
        return { ...base, mode, manager: inspection.packageManager, script, body };
      }
      case "custom":
        if (!config.command)
          return yield* new GameStudioError({
            operation: "start",
            code: "invalid_input",
            detail: "Enter a game server command.",
          });
        return { ...base, mode, command: config.command };
      case "none":
        return yield* new GameStudioError({
          operation: "start",
          code: "not_found",
          detail: "No web game entry point or development script was found.",
        });
    }
  });

  const sessionFor = Effect.fn("GameServerRuntimeService.sessionFor")(function* (
    directory: string,
  ) {
    const cwd = yield* paths.root(directory);
    const key = windows ? cwd.toLowerCase() : cwd;
    const current = sessions.get(key);
    if (current) return current;
    const snapshot = yield* SubscriptionRef.make<GameServerSnapshot>({
      cwd,
      state: "stopped",
      reloadToken: 0,
      logs: [],
    });
    const session = sessions.get(key) ?? {
      snapshot,
      lock: Semaphore.makeUnsafe(1),
      cancel: Deferred.makeUnsafe<void>(),
    };
    sessions.set(key, session);
    return session;
  });

  const status = Effect.fn("GameServerRuntimeService.status")(function* ({
    cwd,
  }: GameStudioServerStatusInput) {
    return yield* SubscriptionRef.get((yield* sessionFor(cwd)).snapshot);
  });

  const subscribe = Effect.fn("GameServerRuntimeService.subscribe")(function* ({
    cwd,
  }: GameStudioServerSubscribeInput) {
    return SubscriptionRef.changes((yield* sessionFor(cwd)).snapshot);
  }, Stream.unwrap);

  const release = Effect.fn("GameServerRuntimeService.release")(function* (
    session: Session,
    lastError?: string,
  ) {
    if (session.active) {
      const { scope } = session.active;
      delete session.active;
      yield* Scope.close(scope, Exit.void);
    }
    return yield* SubscriptionRef.updateAndGet(
      session.snapshot,
      ({ cwd, logs, reloadToken, mode }) => ({
        cwd,
        logs,
        reloadToken,
        ...(lastError
          ? { state: "error" as const, lastError, ...(mode && { mode }) }
          : { state: "stopped" as const }),
      }),
    );
  }, Effect.uninterruptible);

  const cancelPending = Effect.fn("GameServerRuntimeService.cancelPending")(function* (
    session: Session,
  ) {
    const pending = session.cancel;
    session.cancel = Deferred.makeUnsafe<void>();
    yield* Deferred.succeed(pending, undefined);
  });

  const shutdown = Effect.fn("GameServerRuntimeService.shutdown")(function* (session: Session) {
    yield* cancelPending(session);
    return yield* session.lock.withPermits(1)(release(session));
  });

  yield* Effect.addFinalizer(() =>
    Effect.forEach(sessions.values(), shutdown, { concurrency: "unbounded", discard: true }),
  );

  const stop = Effect.fn("GameServerRuntimeService.stop")(function* ({
    cwd,
  }: GameStudioServerStopInput) {
    const session = yield* arrivals.withPermits(1)(
      sessionFor(cwd).pipe(Effect.tap((found) => cancelPending(found))),
    );
    return yield* session.lock.withPermits(1)(release(session));
  });

  const runProcess = Effect.fn("GameServerRuntimeService.runProcess")(function* (
    session: Session,
    launch: Exclude<Launch, { mode: "static" }>,
    scope: Scope.Closeable,
  ) {
    const port = yield* listen(launch.port ?? 0).pipe(
      Effect.provideService(Path.Path, path),
      Effect.scoped,
    );
    const child = yield* spawner
      .spawn(commandFor(launch, port, windows))
      .pipe(
        Effect.mapError((cause) =>
          studioFailure(
            "start",
            cause,
            "runtime_error",
            "Could not launch the game server process.",
          ),
        ),
      );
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

    let announced: number | undefined;
    let id = 0;
    for (const stream of ["stdout", "stderr"] as const) {
      yield* child[stream].pipe(
        Stream.decodeText(),
        logLines,
        Stream.runForEach((rawText) =>
          Effect.gen(function* () {
            const text = rawText.replaceAll(/\x1b\[[0-9;?]*[ -/]*[@-~]/gu, "");
            const printed =
              /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):([0-9]{1,5})\b/iu.exec(
                text,
              );
            const value = Number(printed?.[1]);
            if (value > 0 && value <= 65535) announced = value;
            const timestamp = DateTime.formatIso(yield* DateTime.now);
            const log = { id: ++id, timestamp, stream, text };
            yield* SubscriptionRef.update(session.snapshot, (current) => ({
              ...current,
              logs: [...current.logs.slice(-199), log],
            }));
          }),
        ),
        Effect.ignore,
        Effect.forkScoped({ startImmediately: true }),
      );
    }

    const ready = Effect.gen(function* () {
      while (true) {
        const alternate = announced;
        if (alternate && alternate !== port && (yield* probe(alternate))) return alternate;
        if (yield* probe(port)) return port;
        yield* Effect.sleep("100 millis");
      }
    });
    const exited = Effect.exit(child.exitCode);
    const reachable = yield* ready.pipe(
      Effect.raceFirst(
        exited.pipe(
          Effect.andThen(
            Effect.fail(
              new GameStudioError({
                operation: "start",
                code: "runtime_error",
                detail: "The game server exited before it was ready.",
              }),
            ),
          ),
        ),
      ),
      Effect.timeoutOrElse({
        duration: "25 seconds",
        orElse: () =>
          Effect.fail(
            new GameStudioError({
              operation: "start",
              code: "runtime_error",
              detail: "The game server did not respond within 25 seconds.",
            }),
          ),
      }),
    );
    yield* exited.pipe(
      Effect.andThen(
        session.lock.withPermits(1)(
          Effect.suspend(() =>
            session.active?.scope === scope
              ? release(session, "The game server process exited.")
              : Effect.void,
          ),
        ),
      ),
      Effect.forkIn(lifetime),
    );
    return { port: reachable, pid: Number(child.pid) };
  });

  const open = Effect.fn("GameServerRuntimeService.open")(function* (
    session: Session,
    launch: Launch,
    scope: Scope.Closeable,
  ) {
    const endpoint =
      launch.mode === "static"
        ? {
            port: yield* listen(launch.port ?? 0, launch.directory).pipe(
              Effect.provideService(Path.Path, path),
            ),
          }
        : yield* runProcess(session, launch, scope);
    if (launch.watch) {
      const watchTarget = launch.mode === "static" ? launch.directory : launch.root;
      yield* changes(watchTarget).pipe(
        Stream.runForEach(() =>
          SubscriptionRef.update(session.snapshot, (current) =>
            current.state === "running"
              ? { ...current, reloadToken: current.reloadToken + 1 }
              : current,
          ),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
    }
    const startedAt = DateTime.formatIso(yield* DateTime.now);
    return yield* SubscriptionRef.updateAndGet(session.snapshot, (current) => ({
      ...current,
      state: "running" as const,
      startedAt,
      ...endpoint,
      url: `http://${host}:${endpoint.port}/`,
      reloadToken: current.reloadToken + 1,
    }));
  });

  const startLocked = Effect.fn("GameServerRuntimeService.startLocked")(function* (
    session: Session,
    input: GameStudioServerStartInput,
    force: boolean,
    cancel: Deferred.Deferred<void>,
  ) {
    if (Deferred.isDoneUnsafe(cancel)) return yield* SubscriptionRef.get(session.snapshot);
    const launch = yield* resolveLaunch(input);
    const current = yield* SubscriptionRef.get(session.snapshot);
    if (Deferred.isDoneUnsafe(cancel)) return current;
    if (
      !force &&
      session.active &&
      current.state === "running" &&
      sameLaunch(launch, session.active.launch)
    )
      return current;
    if (session.active) yield* release(session);

    const scope = yield* Scope.make();
    session.active = { scope, launch };
    const commandSummary =
      launch.mode === "package-script"
        ? `${launch.manager} run ${launch.script}`
        : launch.mode === "custom"
          ? launch.command.slice(0, 200)
          : undefined;
    return yield* SubscriptionRef.set(session.snapshot, {
      cwd: current.cwd,
      state: "starting",
      mode: launch.mode,
      logs: [],
      reloadToken: current.reloadToken,
      ...(commandSummary && { commandSummary }),
    }).pipe(
      Effect.andThen(open(session, launch, scope).pipe(Scope.provide(scope))),
      Effect.raceFirst(Deferred.await(cancel).pipe(Effect.as(undefined))),
      Effect.filterOrElse(
        (result) => result !== undefined,
        () => release(session),
      ),
      Effect.catchTags({ GameStudioError: (error) => release(session, error.message) }),
      Effect.onError(() => Effect.asVoid(release(session))),
    );
  });

  const transition = Effect.fn("GameServerRuntimeService.transition")(function* (
    input: GameStudioServerStartInput,
    force: boolean,
  ) {
    const { session, cancel } = yield* arrivals.withPermits(1)(
      sessionFor(input.cwd).pipe(
        Effect.tap((found) => (force ? cancelPending(found) : Effect.void)),
        Effect.map((found) => ({ session: found, cancel: found.cancel })),
      ),
    );
    return yield* session.lock.withPermits(1)(startLocked(session, input, force, cancel));
  });

  const start = Effect.fn("GameServerRuntimeService.start")((input: GameStudioServerStartInput) =>
    transition(input, false),
  );
  const restart = Effect.fn("GameServerRuntimeService.restart")(
    (input: GameStudioServerStartInput) => transition(input, true),
  );

  return GameServerRuntimeService.of({
    inspect,
    saveConfig,
    status,
    start,
    stop,
    restart,
    subscribe,
  });
});

export const layer = Layer.effect(GameServerRuntimeService, make);
