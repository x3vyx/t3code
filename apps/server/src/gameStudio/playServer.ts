// oxlint-disable effecttsgo/node-builtin-import -- Node HTTP callbacks stream byte ranges directly from file handles.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeStreamPromises from "node:stream/promises";

import { GameStudioError } from "@t3tools/contracts/gameStudio";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Random from "effect/Random";

import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";

export const host = "127.0.0.1";

/** A folder served to the browser for as long as its game or page is open. */
export interface PlaySite {
  readonly root: string;
  /**
   * An exported game. It needs an isolated page for its threads, and never reloads by itself
   * because that would throw away the match being played.
   */
  readonly engine: boolean;
}

const RELOAD_PATH = "/__t3_reload";
/** Reloads the page when a file it uses changes, and after the game was started again. */
const RELOAD_SCRIPT = Buffer.from(
  `<script>{let v;new EventSource("${RELOAD_PATH}").onmessage=(e)=>{if(v&&v!==e.data)location.reload();v=e.data}}</script>`,
);
const MAX_PAGE_BYTES = 16 * 1024 * 1024;

const contentTypes: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".obj": "model/obj",
  ".mtl": "model/mtl",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".pck": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
};

function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/iu.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start <= end) return { start, end };
}

function isAllowedLoopbackHost(header: string | undefined, port: number): boolean {
  if (!header) return false;
  const normalized = header.trim().toLowerCase();
  return (
    normalized === `127.0.0.1:${port}` ||
    normalized === `localhost:${port}` ||
    normalized === `[::1]:${port}`
  );
}

async function serve(
  path: Path.Path,
  { root, engine }: PlaySite,
  boundPort: number,
  used: Set<string>,
  request: NodeHttp.IncomingMessage,
  response: NodeHttp.ServerResponse,
) {
  response.setHeader("Cache-Control", "no-store");
  if (engine) {
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
  }
  if (!isAllowedLoopbackHost(request.headers.host, boundPort)) {
    return response.writeHead(403).end();
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return response.writeHead(405, { Allow: "GET, HEAD" }).end();
  }
  const target = request.url ?? "/";
  const query = target.indexOf("?");
  const raw = query < 0 ? target : target.slice(0, query);
  let pathname: string;
  try {
    pathname = decodeURIComponent(raw);
  } catch {
    return response.writeHead(400).end();
  }
  const segments = pathname.split("/");
  if (
    !pathname.startsWith("/") ||
    pathname.startsWith("//") ||
    /[\\:\0]/u.test(pathname) ||
    segments.some((segment) => segment === ".." || segment.startsWith("."))
  ) {
    return response.writeHead(403).end();
  }
  let file = await NodeFSP.realpath(path.join(root, pathname));
  if (!isWithinRoot(path, file, root)) return response.writeHead(403).end();
  let info = await NodeFSP.stat(file);
  if (info.isDirectory()) {
    if (!raw.endsWith("/")) {
      return response.writeHead(301, { Location: raw + "/" + target.slice(raw.length) }).end();
    }
    file = await NodeFSP.realpath(path.join(file, "index.html"));
    if (!isWithinRoot(path, file, root)) return response.writeHead(403).end();
    info = await NodeFSP.stat(file);
  }
  if (!info.isFile()) return response.writeHead(404).end();
  used.add(file);

  const extension = path.extname(file).toLowerCase();
  if (!engine && info.size <= MAX_PAGE_BYTES && (extension === ".html" || extension === ".htm")) {
    const page = Buffer.concat([await NodeFSP.readFile(file), RELOAD_SCRIPT]);
    response.setHeader("Content-Type", contentTypes[extension]!);
    response.setHeader("Content-Length", page.length);
    return response.end(request.method === "HEAD" ? undefined : page);
  }

  const header = request.method === "GET" ? request.headers.range : undefined;
  const range = header === undefined ? undefined : byteRange(header, info.size);
  if (header !== undefined && !range) {
    return response.writeHead(416, { "Content-Range": `bytes */${info.size}` }).end();
  }
  response.setHeader("Accept-Ranges", "bytes");
  response.setHeader("Content-Type", contentTypes[extension] ?? "application/octet-stream");
  response.setHeader("Content-Length", range ? range.end - range.start + 1 : info.size);
  if (range) {
    response.statusCode = 206;
    response.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${info.size}`);
  }
  if (request.method === "HEAD" || info.size === 0) return response.end();
  const handle = await NodeFSP.open(file, "r");
  try {
    const opened = await handle.stat();
    if (opened.dev !== info.dev || opened.ino !== info.ino) return response.destroy();
    await NodeStreamPromises.pipeline(handle.createReadStream(range), response);
  } finally {
    await handle.close();
  }
}

/** Serves `site`, or only holds the port when there is none. */
export const listen = Effect.fn("playServer.listen")(function* (port: number, site?: PlaySite) {
  const path = yield* Path.Path;
  const used = new Set<string>();
  const pages = new Set<NodeHttp.ServerResponse>();
  const run = yield* Random.nextInt;
  let changes = 0;
  let boundPort = port;
  const server = NodeHttp.createServer((request, response) => {
    if (!site) return response.writeHead(503).end();
    if (request.url === RELOAD_PATH && isAllowedLoopbackHost(request.headers.host, boundPort)) {
      response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      response.write(`data: ${run}.${changes}\n\n`);
      pages.add(response);
      response.on("close", () => pages.delete(response));
      return;
    }
    void serve(path, site, boundPort, used, request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else response.writeHead(404).end();
    });
  });
  const bound = yield* Effect.acquireRelease(
    Effect.callback<number, GameStudioError>((resume) => {
      const failed = () =>
        resume(
          Effect.fail(
            new GameStudioError({
              operation: "start",
              code: "runtime_error",
              detail: "Could not open a port for the game.",
            }),
          ),
        );
      server.once("error", failed);
      server.listen(port, host, () => {
        server.off("error", failed);
        const address = server.address();
        if (!address || typeof address === "string") return failed();
        boundPort = address.port;
        resume(Effect.succeed(address.port));
      });
    }),
    () =>
      Effect.callback<void>((resume) => {
        server.close(() => resume(Effect.void));
        server.closeAllConnections();
      }),
  );
  return {
    port: bound,
    uses: (file: string) => used.has(file),
    reload: Effect.sync(() => {
      changes += 1;
      for (const page of pages) page.write(`data: ${run}.${changes}\n\n`);
    }),
  };
});

const connect = (address: string, port: number) =>
  Effect.callback<void, "refused">((resume) => {
    const socket = NodeNet.createConnection({ host: address, port });
    socket.once("connect", () => {
      socket.destroy();
      resume(Effect.void);
    });
    socket.once("error", () => resume(Effect.fail("refused")));
    return Effect.sync(() => {
      socket.destroy();
    });
  });

/** The host name that reaches `port` on this computer, or null when nothing answers there. */
export const reach = (port: number) =>
  Effect.race(
    connect(host, port).pipe(Effect.as(host)),
    // Some servers listen on IPv6 only, which browsers reach through the name.
    connect("::1", port).pipe(Effect.as("localhost")),
  ).pipe(
    Effect.timeoutOption("750 millis"),
    Effect.map(Option.getOrNull),
    Effect.orElseSucceed(() => null),
  );
