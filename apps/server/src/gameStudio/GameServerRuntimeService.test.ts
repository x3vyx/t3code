// oxlint-disable effecttsgo/node-builtin-import -- Raw request paths preserve traversal attempts, and Windows junctions need the native symlink type.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { GameServerSnapshot } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as Assets from "./GameAssetsService.ts";
import * as Runtime from "./GameServerRuntimeService.ts";

const runtimeLayer = Layer.merge(Runtime.layer, Assets.layer).pipe(
  Layer.provide(
    Layer.succeed(KnownWorkspaces.KnownWorkspaces)({
      contains: () => Effect.succeed(true),
      assertContains: () => Effect.void,
    }),
  ),
);

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temp = yield* fs.makeTempDirectoryScoped({ prefix: "game-studio-" });
  const cwd = yield* fs.realPath(temp);
  const services = yield* Layer.build(runtimeLayer);
  const runtime = Context.get(services, Runtime.GameServerRuntimeService);
  const assets = Context.get(services, Assets.GameAssetsService);
  const write = Effect.fn("fixture.write")(function* (file: string, text: string) {
    const target = path.join(cwd, file);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, text);
  });
  return { fs, path, cwd, runtime, assets, write };
});

const request = (server: GameServerSnapshot, path = "/", range?: string, method = "GET") =>
  Effect.callback<{ status: number; headers: NodeHttp.IncomingHttpHeaders; body: string }>(
    (resume) => {
      const req = NodeHttp.request(
        {
          host: "127.0.0.1",
          port: server.port,
          path,
          method,
          agent: false,
          headers: range ? { Range: range } : {},
        },
        (response) => {
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (chunk: string) => {
            body += chunk;
          });
          response.on("end", () =>
            resume(
              Effect.succeed({ status: response.statusCode ?? 0, headers: response.headers, body }),
            ),
          );
        },
      );
      req.on("error", () => resume(Effect.succeed({ status: 0, headers: {}, body: "" })));
      req.end();
      return Effect.sync(() => {
        req.destroy();
      });
    },
  );

const custom = {
  mode: "custom",
  command: `node -e "const http=require('node:http'); console.log('boot'); console.error('warning'); http.createServer((req,res)=>res.end([process.env.HOST,process.env.PORT,process.env.BROWSER].join(':'))).listen({port},'{host}')"`,
} as const;

it.effect("inspects static entries in priority order and validates the workspace", () =>
  Effect.gen(function* () {
    const { cwd, path, runtime, write } = yield* fixture;
    expect((yield* runtime.inspect({ cwd })).detectedMode).toBe("none");
    yield* write(".t3/game-studio.json", "broken");
    yield* write("dist/index.html", "built");
    yield* write("public/index.html", "game");
    expect(yield* runtime.inspect({ cwd })).toEqual({
      cwd,
      detectedMode: "static",
      availableScripts: [],
      staticRoot: path.join(cwd, "public"),
      entryHtml: path.join(cwd, "public", "index.html"),
    });
    yield* write("index.html", "first");
    expect((yield* runtime.inspect({ cwd })).staticRoot).toBe(cwd);
    expect((yield* Effect.flip(runtime.inspect({ cwd: path.join(cwd, "index.html") }))).code).toBe(
      "invalid_input",
    );
    expect((yield* Effect.flip(runtime.inspect({ cwd: path.join(cwd, "missing") }))).code).toBe(
      "not_found",
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "prefers the declared package manager and skips native launchers when recommending scripts",
  () =>
    Effect.gen(function* () {
      const { cwd, runtime, write } = yield* fixture;
      const scripts = {
        start: "electron .",
        dev: "cargo tauri dev",
        serve: "vite",
        preview: "vite preview",
      };
      yield* write("index.html", "game");
      yield* write("bun.lockb", "");
      yield* write("pnpm-workspace.yaml", "");
      yield* write("package.json", JSON.stringify({ scripts }));
      expect(yield* runtime.inspect({ cwd })).toMatchObject({
        detectedMode: "package-script",
        packageManager: "pnpm",
        availableScripts: Object.keys(scripts),
        recommendedScript: "serve",
      });
      yield* write(
        "package.json",
        JSON.stringify({ scripts: { dev: "godot" }, packageManager: "vp@1.8.0" }),
      );
      expect(yield* runtime.inspect({ cwd })).toMatchObject({
        detectedMode: "static",
        packageManager: "vp",
      });
      expect(
        (yield* runtime.saveConfig({ cwd, config: { mode: "package-script", script: "dev" } }))
          .recommendedScript,
      ).toBe("dev");
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "saves settings atomically, preserves siblings and rejects lexical and linked escapes",
  () =>
    Effect.gen(function* () {
      const { cwd, path, fs, runtime, write } = yield* fixture;
      yield* write(".t3/game-studio.json", '{"other":42}');
      yield* write("game/index.html", "ready");
      const config = { mode: "auto", rootDir: "game", autoReloadOnChange: false } as const;
      expect(yield* runtime.saveConfig({ cwd, config })).toMatchObject({
        staticRoot: path.join(cwd, "game"),
        savedConfig: config,
      });
      const outside = yield* fs.makeTempDirectoryScoped();
      yield* Effect.promise(() => NodeFSP.symlink(outside, path.join(cwd, "linked"), "junction"));
      for (const rootDir of ["..", outside, "linked"]) {
        const error = yield* Effect.flip(
          runtime.saveConfig({ cwd, config: { ...config, rootDir } }),
        );
        expect(error.code).toBe("outside_workspace");
      }
      expect(
        JSON.parse(yield* fs.readFileString(path.join(cwd, ".t3", "game-studio.json"))),
      ).toEqual({ other: 42, server: config });
      yield* write(".t3/game-studio.json", '{"server":{"mode":"static","rootDir":".."}}');
      expect((yield* Effect.flip(runtime.start({ cwd }))).code).toBe("outside_workspace");
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("serializes concurrent server and asset saves and leaves malformed files intact", () =>
  Effect.gen(function* () {
    const { cwd, path, fs, runtime, assets, write } = yield* fixture;
    const file = ".t3/game-studio.json";
    const server = { mode: "static" } as const;
    const config = { roots: ["art"] };
    yield* write(file, '{"custom":123}');
    yield* Effect.all(
      [runtime.saveConfig({ cwd, config: server }), assets.saveConfig({ cwd, config })],
      { concurrency: 2 },
    );
    expect(JSON.parse(yield* fs.readFileString(path.join(cwd, file)))).toEqual({
      custom: 123,
      server,
      assets: config,
    });
    yield* write(file, "broken");
    expect((yield* Effect.flip(runtime.saveConfig({ cwd, config: server }))).code).toBe(
      "invalid_input",
    );
    expect(yield* fs.readFileString(path.join(cwd, file))).toBe("broken");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live("serves ranges, HEAD, redirects and fresh assets within the selected static root", () =>
  Effect.gen(function* () {
    const { cwd, runtime, write, path } = yield* fixture;
    yield* write("secret.txt", "outside");
    yield* write("game/public/index.html", "game");
    yield* write("game/public/levels/index.html", "level");
    yield* write("game/public/song.MP3", "0123456789");
    yield* write("game/public/lib.wasm", "wasm");
    yield* Effect.promise(() =>
      NodeFSP.symlink(cwd, path.join(cwd, "game/public/escape"), "junction"),
    );
    yield* runtime.saveConfig({
      cwd,
      config: { mode: "static", rootDir: "game", autoReloadOnChange: false },
    });
    const [server, second] = yield* Effect.all([runtime.start({ cwd }), runtime.start({ cwd })], {
      concurrency: 2,
    });
    expect(server).toMatchObject({
      state: "running",
      mode: "static",
      url: `http://127.0.0.1:${server.port}/`,
    });
    expect(second).toEqual(server);
    expect(yield* request(server)).toMatchObject({
      status: 200,
      body: "game",
      headers: { "cache-control": "no-store" },
    });
    yield* write("game/public/index.html", "changed");
    expect((yield* request(server)).body).toBe("changed");
    expect((yield* request(server, "/lib.wasm")).headers["content-type"]).toBe("application/wasm");
    expect(yield* request(server, "/levels?map=2")).toMatchObject({
      status: 301,
      headers: { location: "/levels/?map=2" },
    });
    expect((yield* request(server, "/levels/")).body).toBe("level");
    expect(yield* request(server, "/song.MP3", "bytes=2-5")).toMatchObject({
      status: 206,
      body: "2345",
      headers: {
        "content-length": "4",
        "content-range": "bytes 2-5/10",
        "content-type": "audio/mpeg",
      },
    });
    expect((yield* request(server, "/song.MP3", "bytes=-3")).body).toBe("789");
    expect((yield* request(server, "/song.MP3", "bytes=7-")).body).toBe("789");
    expect(yield* request(server, "/song.MP3", "bytes=10-")).toMatchObject({
      status: 416,
      headers: { "content-range": "bytes */10" },
    });
    expect(yield* request(server, "/song.MP3", "bytes=1-2", "HEAD")).toMatchObject({
      status: 200,
      body: "",
      headers: { "content-length": "10" },
    });
    for (const target of [
      "/../../secret.txt",
      "/%2e%2e%2fsecret.txt",
      "/escape/secret.txt",
      "/..%5csecret.txt",
    ]) {
      expect((yield* request(server, target)).status).toBe(403);
    }
    expect((yield* request(server, "/%xx")).status).toBe(400);
    expect((yield* request(server, "/missing")).status).toBe(404);
    const restarted = yield* runtime.restart({ cwd });
    expect(restarted.reloadToken).toBeGreaterThan(server.reloadToken);
    expect((yield* request(restarted)).body).toBe("changed");
    expect((yield* runtime.stop({ cwd })).state).toBe("stopped");
    expect((yield* request(restarted)).status).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("keeps workspaces independent on port conflicts and reuses a released port", () =>
  Effect.gen(function* () {
    const { cwd, path, runtime, write } = yield* fixture;
    yield* write("index.html", "first");
    yield* write("other/index.html", "second");
    const first = yield* runtime.start({ cwd });
    if (!first.port) throw new Error("Missing static listener port");
    const input = {
      cwd: path.join(cwd, "other"),
      config: { mode: "static", port: first.port } as const,
    };
    const failed = yield* runtime.start(input);
    expect(failed.state).toBe("error");
    expect(failed.lastError).toBeDefined();
    expect((yield* request(first)).body).toBe("first");
    yield* runtime.stop({ cwd });
    const second = yield* runtime.start(input);
    expect(second.port).toBe(first.port);
    expect((yield* request(second)).body).toBe("second");
    expect((yield* runtime.status({ cwd })).state).toBe("stopped");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("streams startup, stdout, stderr and shutdown for a custom game process", () =>
  Effect.gen(function* () {
    const { cwd, path, runtime } = yield* fixture;
    const updates = yield* runtime
      .subscribe({ cwd })
      .pipe(Stream.toQueue({ capacity: "unbounded" }));
    expect(yield* Queue.take(updates)).toEqual({ cwd, state: "stopped", reloadToken: 0, logs: [] });
    const running = yield* runtime.start({ cwd, config: custom });
    expect(running).toMatchObject({
      state: "running",
      mode: "custom",
      pid: expect.any(Number),
      startedAt: expect.any(String),
    });
    expect((yield* Queue.take(updates)).state).toBe("starting");
    const logs = yield* Stream.fromQueue(updates).pipe(
      Stream.filter((snapshot) => snapshot.logs.length === 2 && snapshot.state === "running"),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
    expect(logs.logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stream: "stdout", text: "boot" }),
        expect.objectContaining({ stream: "stderr", text: "warning" }),
      ]),
    );
    expect((yield* request(running)).body).toBe(`127.0.0.1:${running.port}:none`);
    expect(yield* runtime.status({ cwd: path.join(cwd, "child", "..") })).toEqual(logs);
    expect((yield* runtime.stop({ cwd })).state).toBe("stopped");
    expect((yield* Queue.take(updates)).state).toBe("stopped");
    expect((yield* request(running)).status).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live(
  "discovers a different advertised port, bounds log history and reports unexpected exits",
  () =>
    Effect.gen(function* () {
      const { cwd, runtime } = yield* fixture;
      const command = `node -e "for(let i=0;i<205;i++)console.log(i);console.log('x'.repeat(200000));const s=require('node:http').createServer((r,w)=>{w.end('ok');if(r.url==='/exit')s.close()});s.listen(0,'{host}',()=>console.log('http://localhost:'+s.address().port))"`;
      const running = yield* runtime.start({ cwd, config: { mode: "custom", command } });
      expect(running.state).toBe("running");
      expect(running.logs).toHaveLength(200);
      expect(running.logs.at(-2)?.text).toHaveLength(4000);
      expect(running.logs.at(-1)?.text).toBe(`http://localhost:${running.port}`);
      yield* request(running, "/exit");
      const failed = yield* runtime.subscribe({ cwd }).pipe(
        Stream.filter((s) => s.state === "error"),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
      expect(failed.lastError).toBeDefined();
      expect(failed.pid).toBeUndefined();
      const early = yield* runtime.start({
        cwd,
        config: { mode: "custom", command: 'node -e "process.exit(1)"' },
      });
      expect(early.state).toBe("error");
      expect(early.lastError).not.toContain("process.exit");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("cancels a starting process on stop and reloads a replacement server on edits", () =>
  Effect.gen(function* () {
    const { cwd, runtime, write } = yield* fixture;
    const start = yield* runtime
      .start({
        cwd,
        config: {
          mode: "custom",
          command: `node -e "console.log('waiting');require('node:http').createServer().listen(0,'{host}')"`,
        },
      })
      .pipe(Effect.forkScoped);
    yield* runtime.subscribe({ cwd }).pipe(
      Stream.filter((s) => s.logs.some((log) => log.text === "waiting")),
      Stream.runHead,
    );
    const queued = yield* runtime
      .start({ cwd, config: custom })
      .pipe(Effect.forkScoped({ startImmediately: true }));
    yield* runtime.stop({ cwd });
    expect((yield* Fiber.join(start)).state).toBe("stopped");
    expect((yield* Fiber.join(queued)).state).toBe("stopped");
    yield* write("index.html", "game");
    const server = yield* runtime.start({ cwd });
    yield* write("index.html", "updated");
    const updated = yield* runtime.subscribe({ cwd }).pipe(
      Stream.filter((s) => s.reloadToken > server.reloadToken),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
    expect(updated.state).toBe("running");
    expect((yield* request(updated)).body).toBe("updated");
    const replacement = yield* runtime.start({ cwd, config: custom });
    expect(replacement.mode).toBe("custom");
    expect(replacement.reloadToken).toBeGreaterThan(updated.reloadToken);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("runs package scripts from the selected root and rejects shell metacharacters", () =>
  Effect.gen(function* () {
    const { cwd, runtime, write } = yield* fixture;
    yield* write(
      "nested/package.json",
      JSON.stringify({
        scripts: { dev: "node vite.cjs", "dev & echo injected": "node vite.cjs" },
      }),
    );
    yield* write(
      "nested/vite.cjs",
      "require('node:http').createServer((req,res)=>res.end(process.argv.slice(2).join(' '))).listen(Number(process.env.PORT),process.env.HOST)",
    );
    const config = { mode: "package-script", rootDir: "nested" } as const;
    const invalid = yield* Effect.flip(
      runtime.start({ cwd, config: { ...config, script: "dev & echo injected" } }),
    );
    expect(invalid.code).toBe("invalid_input");
    const running = yield* runtime.start({ cwd, config });
    expect(running).toMatchObject({ state: "running", commandSummary: "npm run dev" });
    expect((yield* request(running)).body).toBe(`--port ${running.port} --host 127.0.0.1`);
    yield* runtime.stop({ cwd });
    expect((yield* request(running)).status).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("closes every workspace's listener and process with the service layer", () =>
  Effect.gen(function* () {
    const servers = yield* Effect.scoped(
      Effect.gen(function* () {
        const { cwd, runtime, path, write } = yield* fixture;
        yield* write("index.html", "game");
        yield* write("other/index.html", "second");
        const first = yield* runtime.start({ cwd });
        const second = yield* runtime.start({ cwd: path.join(cwd, "other"), config: custom });
        expect(first.state).toBe("running");
        expect(second.state).toBe("running");
        return [first, second];
      }),
    );
    for (const server of servers) expect((yield* request(server)).status).toBe(0);
  }).pipe(Effect.provide(NodeServices.layer)),
);
