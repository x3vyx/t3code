// oxlint-disable effecttsgo/node-builtin-import -- Raw request paths preserve traversal attempts, and Windows junctions need the native symlink type.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { GamePlayEvent, GamePlaySession } from "@t3tools/contracts/gameStudio";
import * as HostProcess from "@t3tools/shared/HostProcess";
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
import * as GamePlayService from "./GamePlayService.ts";
import { needsImport } from "./godot.ts";
import { findPlayTargets } from "./playTargets.ts";
import { StudioMediaUrls } from "./studioMedia.ts";

const layerPlay = GamePlayService.layer.pipe(
  Layer.provide([
    Layer.succeed(KnownWorkspaces.KnownWorkspaces)({
      contains: () => Effect.succeed(true),
      assertContains: () => Effect.void,
    }),
    Layer.succeed(StudioMediaUrls)({
      issue: () => Effect.succeed({ relativeUrl: "/media", expiresAt: 0, renewAt: 0 }),
      claimsOf: () => Effect.succeed(null),
    }),
  ]),
);

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "game-studio-" }));
  const play = Context.get(yield* Layer.build(layerPlay), GamePlayService.GamePlayService);
  const write = Effect.fn("fixture.write")(function* (file: string, text = "") {
    const target = path.join(cwd, file);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, text);
  });
  /** Saves `script` as the one command of the workspace and returns its target. */
  const command = Effect.fn("fixture.command")(function* (script: string) {
    yield* write("command.cjs", script);
    yield* play.saveConfig({
      cwd,
      config: { commands: [{ name: "Game", command: "node command.cjs {port}" }] },
    });
    return { cwd, targetId: "command:Game" };
  });
  const events = play.subscribe({ cwd });
  const until = (matches: (event: GamePlayEvent) => boolean) =>
    events.pipe(Stream.filter(matches), Stream.runHead, Effect.map(Option.getOrThrow));
  return { fs, path, cwd, play, write, command, events, until };
});

const request = (session: GamePlaySession, path?: string, range?: string, method = "GET") =>
  Effect.callback<{ status: number; headers: NodeHttp.IncomingHttpHeaders; body: string }>(
    (resume) => {
      const url = new URL(session.url!);
      const req = NodeHttp.request(
        {
          host: url.hostname,
          port: url.port,
          path: path ?? url.pathname,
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

const SERVER = `require("node:http").createServer((_, r) => r.end(process.argv[2])).listen(Number(process.argv[2]), "127.0.0.1")`;

it.effect("finds what a workspace can run, and leaves out what cannot be opened", () =>
  Effect.gen(function* () {
    const { cwd, write } = yield* fixture;
    const scripts = (dev: string) => JSON.stringify({ name: "Deep Blue", scripts: { dev } });
    yield* write("play.bat");
    yield* write("play.sh");
    yield* write("review.html", "<title>Review &amp; notes</title>");
    yield* write("web/package.json", scripts("vite"));
    yield* write("web/index.html", "source of the dev script");
    yield* write("web/pnpm-lock.yaml");
    yield* write("old/package.json", scripts("vite"));
    yield* write("vendor/tool/package.json", scripts("node server.js"));
    yield* write("node_modules/tool/index.html");
    yield* write("docs/art/index.html", `<img src="../../shared/a.png">`);
    yield* write("docs/art/part.html");
    yield* write("builds/web/index.html");
    yield* write("builds/web/index.wasm");
    yield* write("builds/pc/Game.exe");
    yield* write("builds/pc/Game.pck");
    yield* write("builds/pc/tool.exe");
    yield* write("game/project.godot", `config/name="Orbit"\nconfig/icon="res://icon.png"\n`);
    yield* write("game/icon.png", "png");
    yield* write("game/dev/index.html");
    yield* write("game/export/web/play.html", "<title>Orbit online</title>");
    yield* write("game/export/web/play.pck");
    const find = (windows: boolean) =>
      Effect.promise(() => findPlayTargets(cwd, { config: {}, windows }));

    const found = yield* find(true);
    const shown = found.map(({ target }) => [target.kind, target.name, target.command]);
    expect(shown).toHaveLength(8);
    expect(shown).toEqual(
      expect.arrayContaining([
        ["launcher", "play.bat", "play.bat"],
        ["page", "Review & notes", "review.html"],
        ["script", "Deep Blue", "pnpm run dev"],
        ["page", "art", "docs/art/index.html"],
        ["page", "web", "builds/web/index.html"],
        ["program", "Game", "builds/pc/Game.exe"],
        ["godot", "Orbit", "godot --path game"],
        ["page", "Orbit online", "game/export/web/play.html"],
      ]),
    );
    expect(found.find(({ target }) => target.kind === "godot")?.target.iconPath).toBe(
      "game/icon.png",
    );
    // A page that uses files outside its folder gets the whole workspace to find them in.
    expect(found.find(({ target }) => target.name === "art")?.launch).toMatchObject({
      root: cwd,
      page: "docs/art/",
    });
    const elsewhere = (yield* find(false)).map(({ target }) => target.command);
    expect(elsewhere).toContain("play.sh");
    expect(elsewhere).not.toContain("play.bat");
    expect(elsewhere).not.toContain("builds/pc/Game.exe");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("imports a Godot project only when it holds files its cache does not", () =>
  Effect.gen(function* () {
    const { cwd, fs, path, write } = yield* fixture;
    const check = () => Effect.promise(() => needsImport(cwd, 0));
    const at = (file: string, seconds: number) => fs.utimes(path.join(cwd, file), seconds, seconds);
    const key = NodeCrypto.createHash("md5").update("res://art/ship.png").digest("hex");
    const stamp = `.godot/imported/ship.png-${key}.md5`;
    yield* write("art/ship.png");
    expect(yield* check()).toBe(true);
    yield* write("art/ship.png.import");
    yield* write(stamp);
    yield* at("art/ship.png", 100);
    yield* at(stamp, 200);
    yield* write("notes.txt");
    yield* write("raw/.gdignore");
    yield* write("raw/photo.png");
    expect(yield* check()).toBe(false);
    yield* at("art/ship.png", 300);
    expect(yield* check()).toBe(true);
    expect(yield* Effect.promise(() => needsImport(cwd, 300_000))).toBe(false);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("saves commands beside other settings and keeps them inside the workspace", () =>
  Effect.gen(function* () {
    const { cwd, path, fs, play, write } = yield* fixture;
    const file = ".t3/game-studio.json";
    yield* write(file, '{"assets":{"importDir":"art"}}');
    yield* write("game/a.txt");
    const config = { commands: [{ name: "Play", command: "run", directory: "game" }] };
    expect((yield* play.saveConfig({ cwd, config })).targets).toEqual([
      { id: "command:Play", kind: "command", name: "Play", directory: "game", command: "run" },
    ]);
    const saved = JSON.stringify({ assets: { importDir: "art" }, play: config });
    expect(JSON.stringify(JSON.parse(yield* fs.readFileString(path.join(cwd, file))))).toBe(saved);
    const outside = yield* fs.makeTempDirectoryScoped();
    yield* Effect.promise(() => NodeFSP.symlink(outside, path.join(cwd, "linked"), "junction"));
    for (const directory of ["..", outside, "linked"]) {
      const commands = [{ name: "Play", command: "run", directory }];
      const error = yield* Effect.flip(play.saveConfig({ cwd, config: { commands } }));
      expect(error.code).toBe("outside_workspace");
    }
    // A saved command whose folder is gone stays, and keeps nothing else from being saved.
    yield* fs.remove(path.join(cwd, "game"), { recursive: true });
    const commands = [...config.commands, { name: "Test", command: "test" }];
    yield* play.saveConfig({ cwd, config: { commands } });
    expect((yield* play.list({ cwd })).config).toEqual({ commands });
    yield* write(file, "broken");
    expect((yield* Effect.flip(play.saveConfig({ cwd, config: {} }))).code).toBe("invalid_input");
    expect(yield* fs.readFileString(path.join(cwd, file))).toBe("broken");
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live("serves a build at the same address every time, and nothing outside its folder", () =>
  Effect.gen(function* () {
    const { cwd, play, write, path } = yield* fixture;
    yield* write("secret.txt", "outside");
    yield* write("game/index.html", "game");
    yield* write("game/index.wasm", "wasm");
    yield* write("game/levels/index.html", "level");
    yield* write("game/song.MP3", "0123456789");
    yield* Effect.promise(() => NodeFSP.symlink(cwd, path.join(cwd, "game/escape"), "junction"));
    const target = { cwd, targetId: "page:game/index.html" };
    const [server, second] = yield* Effect.all([play.start(target), play.start(target)], {
      concurrency: 2,
    });
    expect(server.state).toBe("running");
    expect(second).toEqual(server);
    expect(yield* request(server)).toMatchObject({
      status: 200,
      body: "game",
      headers: { "cache-control": "no-store", "cross-origin-opener-policy": "same-origin" },
    });
    expect((yield* request(server, "/index.wasm")).headers["content-type"]).toBe(
      "application/wasm",
    );
    expect(yield* request(server, "/levels?map=2")).toMatchObject({
      status: 301,
      headers: { location: "/levels/?map=2" },
    });
    expect(yield* request(server, "/song.MP3", "bytes=2-5")).toMatchObject({
      status: 206,
      body: "2345",
      headers: { "content-range": "bytes 2-5/10", "content-type": "audio/mpeg" },
    });
    expect((yield* request(server, "/song.MP3", "bytes=10-")).status).toBe(416);
    expect(yield* request(server, "/song.MP3", undefined, "HEAD")).toMatchObject({
      status: 200,
      body: "",
      headers: { "content-length": "10" },
    });
    for (const escape of [
      "/../../secret.txt",
      "/%2e%2e%2fsecret.txt",
      "/escape/secret.txt",
      "/..%5csecret.txt",
    ]) {
      expect((yield* request(server, escape)).status).toBe(403);
    }
    expect((yield* request(server, "/missing")).status).toBe(404);
    expect((yield* play.stop({ cwd })).state).toBe("stopped");
    expect((yield* request(server)).status).toBe(0);
    // The browser keeps a game's saved progress by address.
    expect((yield* play.start(target)).url).toBe(server.url);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("tells an open page to reload when a file it uses changes", () =>
  Effect.gen(function* () {
    const { cwd, play, write } = yield* fixture;
    yield* write("site/index.html", "<p>one</p>");
    const page = yield* play.start({ cwd, targetId: "page:site/index.html" });
    const { body } = yield* request(page);
    expect(body).toMatch(/^<p>one<\/p><script>/u);
    const versions = Stream.callback<string>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const address = new URL(/EventSource\("([^"]+)"\)/u.exec(body)![1]!, page.url);
          return NodeHttp.get(address, (response) => {
            response.setEncoding("utf8");
            response.on("data", (chunk: string) => Queue.offerUnsafe(queue, chunk));
          });
        }),
        (req) =>
          Effect.sync(() => {
            req.destroy();
          }),
      ),
    );
    const [first, second] = yield* versions.pipe(
      Stream.tap((version) =>
        version.endsWith(".0\n\n") ? write("site/index.html", "<p>two</p>") : Effect.void,
      ),
      Stream.take(2),
      Stream.runCollect,
    );
    expect(second).not.toBe(first);
    expect((yield* request(page)).body).toContain("two");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("sends each line of a run once, and says why it ended", () =>
  Effect.gen(function* () {
    const { cwd, play, command, until } = yield* fixture;
    const target = yield* command(`
      console.log("boot");
      console.error("SCRIPT ERROR: no ship\\n   at: _ready (main.gd:3)");
      console.log("x".repeat(200000));
      ${SERVER}.on("request", () => {
        console.error("Error: out of fuel");
        process.exitCode = 3;
        setImmediate(() => process.exit());
      });
    `);
    const received = yield* play.subscribe({ cwd }).pipe(
      Stream.takeUntil(({ session }) => session.state === "error"),
      Stream.runCollect,
      Effect.forkScoped({ startImmediately: true }),
    );
    const running = yield* play.start(target);
    expect(running).toMatchObject({ state: "running", target: { name: "Game" } });
    yield* until(({ lines }) => lines.some(({ text }) => text.startsWith("xxx")));
    yield* request(running);
    const events = yield* Fiber.join(received);
    const lines = events.flatMap((event) => event.lines);
    expect(lines.map(({ text, level }) => [text.slice(0, 24), level])).toEqual(
      expect.arrayContaining([
        ["boot", undefined],
        ["SCRIPT ERROR: no ship", "error"],
        ["   at: _ready (main.gd:3)".slice(0, 24), "error"],
        ["Error: out of fuel", "error"],
      ]),
    );
    expect(new Set(lines.map(({ id }) => id)).size).toBe(lines.length);
    expect(Math.max(...lines.map(({ text }) => text.length))).toBe(4000);
    expect(events.at(-1)?.session).toMatchObject({ problem: "exited", exitCode: 3 });
    expect(events.at(-1)?.session.url).toBeUndefined();
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("opens a script at the address it prints, without the server's own variables", () =>
  Effect.gen(function* () {
    const { cwd, play, write } = yield* fixture;
    yield* write("web/package.json", JSON.stringify({ scripts: { dev: "node vite.cjs" } }));
    yield* write("web/vite.config.js");
    yield* write(
      "web/vite.cjs",
      `const own = Object.keys(process.env).filter((name) => /^(?:ELECTRON_|T3CODE_)/.test(name));
       const s = require("node:http").createServer((_, r) => r.end([...process.argv.slice(2), ...own].join(" ")));
       s.listen(0, "127.0.0.1", () => console.log("Local: http://localhost:" + s.address().port + "/app/"));`,
    );
    const running = yield* play.start({ cwd, targetId: "script:web:dev" }).pipe(
      Effect.provideService(HostProcess.Environment, {
        ...(yield* HostProcess.Environment),
        ELECTRON_RUN_AS_NODE: "1",
        T3CODE_HOME: "/live",
      }),
    );
    expect(running.url).toMatch(/\/app\/$/u);
    expect((yield* request(running)).body).toMatch(/^--port \d+ --host 127\.0\.0\.1$/u);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("stops a run that has not opened yet, along with the start queued behind it", () =>
  Effect.gen(function* () {
    const { cwd, play, command, write, until } = yield* fixture;
    const target = yield* command(`console.log("waiting"); setInterval(() => {}, 1000);`);
    yield* write("page/index.html", "page");
    const first = yield* play.start(target).pipe(Effect.forkScoped);
    yield* until(({ lines }) => lines.some(({ text }) => text === "waiting"));
    // Another target takes over at once instead of waiting for the first to open.
    const page = yield* play.start({ cwd, targetId: "page:page/index.html" });
    expect(page).toMatchObject({ state: "running", target: { kind: "page" } });
    yield* Fiber.join(first);
    const again = yield* play.start(target).pipe(Effect.forkScoped);
    yield* until(({ session, lines }) => session.target?.kind === "command" && lines.length > 0);
    yield* play.stop({ cwd });
    expect((yield* Fiber.join(again)).state).toBe("stopped");
    const missing = yield* Effect.flip(play.start({ cwd, targetId: "godot:gone" }));
    expect(missing.code).toBe("not_found");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("ends every workspace's run with the service", () =>
  Effect.gen(function* () {
    const session = yield* Effect.scoped(
      Effect.gen(function* () {
        const { play, command } = yield* fixture;
        return yield* play.start(yield* command(SERVER));
      }),
    );
    expect(session.state).toBe("running");
    expect((yield* request(session)).status).toBe(0);
  }).pipe(Effect.provide(NodeServices.layer)),
);
