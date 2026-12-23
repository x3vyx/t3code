import {
  type McpHttpTransport,
  type McpStdioTransport,
  mcpServerVariableRecord,
  type ResolvedMcpServer,
} from "@t3tools/contracts/agentTools";
import type { GameStudioError } from "@t3tools/contracts/gameStudio";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as McpClientOAuth from "../../mcp/McpClientOAuth.ts";
import { expandEnvironmentReferences } from "../../mcp/mcpEnvironmentReferences.ts";
import { connectStdio } from "../../mcp/StdioMcp.ts";
import * as LaunchedChild from "../../process/launchedChild.ts";
import * as SpawnWorker from "../../process/SpawnWorker.ts";
import { programEnvironment } from "../programEnvironment.ts";
import { studioFailure } from "../studioPaths.ts";

const PROTOCOL = "2025-06-18";
/** A first start can download the server, as `npx` and `uvx` do. */
const START_LIMIT = "90 seconds";
const IDLE_LIMIT = "5 minutes";
const SIGN_IN_CHECK_LIMIT = "10 seconds";
const MAX_PAGES = 20;
const MAX_LAST_WORDS = 400;

const Fields = Schema.Record(Schema.String, Schema.Unknown);
const Answer = Schema.Struct({
  id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
  result: Schema.optionalKey(Fields),
  error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
});
const readAnswer = Schema.decodeUnknownOption(Schema.fromJsonString(Answer));
const readError = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }));

const ToolPage = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.optional(Schema.String),
      inputSchema: Schema.optional(Schema.Unknown),
      annotations: Schema.optional(
        Schema.Struct({ readOnlyHint: Schema.optional(Schema.Boolean) }),
      ),
    }),
  ),
  nextCursor: Schema.optional(Schema.String),
});
const readToolPage = Schema.decodeUnknownOption(ToolPage);

export const ServerTool = Schema.Struct({
  name: Schema.String,
  does: Schema.String,
  parameters: Schema.Unknown,
  /** It says that it changes nothing. */
  readOnly: Schema.Boolean,
});
export type ServerTool = typeof ServerTool.Type;

const ToolResult = Schema.Struct({
  content: Schema.optional(
    Schema.Array(
      Schema.Struct({
        type: Schema.String,
        text: Schema.optional(Schema.String),
        data: Schema.optional(Schema.String),
        mimeType: Schema.optional(Schema.String),
        uri: Schema.optional(Schema.String),
        resource: Schema.optional(
          Schema.Struct({
            uri: Schema.optional(Schema.String),
            text: Schema.optional(Schema.String),
            blob: Schema.optional(Schema.String),
            mimeType: Schema.optional(Schema.String),
          }),
        ),
      }),
    ),
  ),
  structuredContent: Schema.optional(Schema.Unknown),
  isError: Schema.optional(Schema.Boolean),
});
export type ServerToolResult = typeof ToolResult.Type;
const readToolResult = Schema.decodeUnknownOption(ToolResult);

type Ask = (
  method: string,
  params: Record<string, unknown>,
) => Effect.Effect<Record<string, unknown>, GameStudioError>;

interface Connection {
  readonly ask: Ask;
  readonly isClosed: () => boolean;
}

/** One process for each folder, as a server can look at the project it was started in. */
interface ConnectionKey {
  readonly server: ResolvedMcpServer;
  readonly cwd: string;
}

const failed = (detail: string, cause: unknown = null) =>
  studioFailure("askServer", cause, "runtime_error", detail);

const openingWith = {
  protocolVersion: PROTOCOL,
  capabilities: {},
  clientInfo: { name: "t3-code", version: "1" },
};

const openCommand = Effect.fn("StudioTools.openCommand")(function* (
  name: string,
  transport: McpStdioTransport,
  cwd: string,
) {
  const platform = yield* HostProcess.Platform;
  const env = { ...(yield* programEnvironment), ...mcpServerVariableRecord(transport.env) };
  const { command, args, shell } = yield* resolveSpawnCommand(transport.command, transport.args, {
    env,
  });
  let lastWords = "";
  let nextId = 0;
  const connection = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const child =
        platform === "win32"
          ? SpawnWorker.spawnPiped(command, args, { cwd, env, shell, windowsHide: true })
          : LaunchedChild.spawnNative(command, args, {
              cwd,
              env,
              detached: true,
              stdio: ["pipe", "pipe", "pipe"],
            });
      child.stderr?.setEncoding("utf8").on("data", (text: string) => {
        lastWords = (lastWords + text).slice(-MAX_LAST_WORDS);
      });
      child.once("error", ({ code, message: reason }: NodeJS.ErrnoException) => {
        lastWords =
          code === "ENOENT" ? `There is no ${transport.command} on this computer.` : reason;
      });
      const opened = connectStdio(child, ({ id, method }) => {
        if (id === undefined) return;
        opened.send(
          method === "ping"
            ? { jsonrpc: "2.0", id, result: {} }
            : { jsonrpc: "2.0", id, error: { code: -32601, message: "Not supported here." } },
        );
      });
      return opened;
    }),
    (opened) => Effect.sync(opened.close),
  );
  const message = (method: string, params: Record<string, unknown>) => ({
    jsonrpc: "2.0",
    id: ++nextId,
    method,
    params,
  });
  yield* Effect.tryPromise({
    try: () => connection.initialize(message("initialize", openingWith)),
    catch: (cause) => failed(`${name} did not start. ${lastWords.trim()}`.trimEnd(), cause),
  });
  const ask: Ask = Effect.fn("StudioTools.askCommand")(function* (method, params) {
    const { result, error } = yield* Effect.tryPromise({
      try: (signal) => connection.ask(message(method, params), signal),
      catch: (cause) => failed(`${name} stopped before it answered. Try once more.`, cause),
    });
    if (result) return result;
    const { message: reason } = Option.getOrElse(readError(error), () => ({
      message: "It gave no reason.",
    }));
    return yield* failed(`${name} refused: ${reason}`);
  });
  return { ask, isClosed: () => connection.closed } satisfies Connection;
});

const openWeb = Effect.fn("StudioTools.openWeb")(function* (
  name: string,
  transport: McpHttpTransport,
  signIns: Option.Option<McpClientOAuth.McpClientOAuth["Service"]>,
) {
  const client = yield* HttpClient.HttpClient;
  const configured = mcpServerVariableRecord(transport.headers);
  let session: Record<string, string> = {};
  let isOver = false;
  let nextId = 0;

  const send = Effect.fn("StudioTools.sendWeb")(
    function* (body: object, token: string | undefined) {
      return yield* client.execute(
        HttpClientRequest.post(transport.url).pipe(
          HttpClientRequest.setHeaders({
            ...configured,
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...session,
            accept: "application/json, text/event-stream",
          }),
          HttpClientRequest.bodyJsonUnsafe(body),
        ),
      );
    },
    // A redirect would carry the user's keys to an address nobody entered.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.mapError((cause) => failed(`${name} did not answer.`, cause)),
  );

  const post = Effect.fn("StudioTools.postWeb")(function* (body: object) {
    const tokenAfter = (refused?: string) =>
      Option.isSome(signIns)
        ? signIns.value.accessToken({ name: name as ResolvedMcpServer["name"], transport }, refused)
        : Effect.undefined;
    const token = yield* tokenAfter();
    const response = yield* send(body, token);
    if (response.status !== 401) return response;
    const renewed = token ? yield* tokenAfter(token) : undefined;
    const again = renewed && renewed !== token ? yield* send(body, renewed) : response;
    if (again.status !== 401) return again;
    return yield* failed(
      `${name} did not let T3 Code in. The user can sign in to it in Tools, or correct its key in Settings.`,
    );
  });

  const ask: Ask = Effect.fn("StudioTools.askWeb")(function* (method, params) {
    const id = ++nextId;
    const response = yield* post({ jsonrpc: "2.0", id, method, params });
    if (response.status === 404 && "mcp-session-id" in session) {
      isOver = true;
      return yield* failed(`${name} ended the session. Try once more.`);
    }
    if (response.status >= 300) {
      return yield* failed(`${name} answered with an error (HTTP ${response.status}).`);
    }
    const issued = response.headers["mcp-session-id"];
    if (issued) session = { ...session, "mcp-session-id": issued };
    const isStream = response.headers["content-type"]?.includes("text/event-stream");
    const answer = yield* (
      isStream
        ? response.stream.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.filter((line) => line.startsWith("data:")),
            Stream.map((line) => readAnswer(line.slice("data:".length))),
            Stream.filter((found) => Option.isSome(found) && found.value.id === id),
            Stream.runHead,
            Effect.map(Option.flatten),
          )
        : response.text.pipe(Effect.map(readAnswer))
    ).pipe(Effect.mapError((cause) => failed(`${name} stopped before it answered.`, cause)));
    if (Option.isSome(answer) && answer.value.result) return answer.value.result;
    const reason = Option.isSome(answer) ? answer.value.error?.message : undefined;
    return yield* failed(`${name} refused: ${reason ?? "It gave no reason."}`);
  });

  const { protocolVersion } = yield* ask("initialize", openingWith);
  session = {
    ...session,
    "mcp-protocol-version": typeof protocolVersion === "string" ? protocolVersion : PROTOCOL,
  };
  yield* post({ jsonrpc: "2.0", method: "notifications/initialized" });
  return { ask, isClosed: () => isOver } satisfies Connection;
});

/** MCP servers that run only while an agent uses them. */
export const makeServerConnections = Effect.gen(function* () {
  const environment = yield* programEnvironment;
  const signIns = yield* Effect.serviceOption(McpClientOAuth.McpClientOAuth);

  const withValues = Effect.fn("StudioTools.withValues")(function* (server: ResolvedMcpServer) {
    const { servers, missing } = expandEnvironmentReferences([server], (name) => environment[name]);
    const [ready] = servers;
    if (ready) return ready;
    const names = missing.map((entry) => entry.slice(server.name.length + 1));
    return yield* failed(`${server.name} needs a value that is not set: ${names.join(", ")}.`);
  });

  const open = Effect.fn("StudioTools.openServer")(
    function* ({ server, cwd }: ConnectionKey) {
      const { name, transport } = yield* withValues(server);
      return transport.type === "stdio"
        ? yield* openCommand(name, transport, cwd)
        : yield* openWeb(name, transport, signIns);
    },
    (opened, { server }) =>
      opened.pipe(
        Effect.timeoutOrElse({
          duration: START_LIMIT,
          orElse: () => failed(`${server.name} took too long to start.`),
        }),
      ),
  );
  const connections = yield* RcMap.make({ lookup: open, idleTimeToLive: IDLE_LIMIT });

  const connect = Effect.fn("StudioTools.connect")(function* (key: ConnectionKey) {
    // The map would keep a failure, or a server that quit, until it has been idle.
    const get = RcMap.get(connections, key).pipe(
      Effect.tapError(() => RcMap.invalidate(connections, key)),
    );
    const connection = yield* get;
    if (!connection.isClosed()) return connection;
    yield* RcMap.invalidate(connections, key);
    return yield* get;
  });

  const listTools = Effect.fn("StudioTools.listServerTools")(function* (key: ConnectionKey) {
    const { ask } = yield* connect(key);
    const tools: ServerTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const found = readToolPage(yield* ask("tools/list", cursor ? { cursor } : {}));
      if (Option.isNone(found)) return yield* failed(`${key.server.name} lists no tools.`);
      for (const { name, description, inputSchema, annotations } of found.value.tools) {
        tools.push({
          name,
          does: description ?? "",
          parameters: inputSchema ?? {},
          readOnly: annotations?.readOnlyHint === true,
        });
      }
      cursor = found.value.nextCursor;
      if (!cursor) break;
    }
    return tools;
  }, Effect.scoped);

  const callTool = Effect.fn("StudioTools.callServerTool")(function* (
    key: ConnectionKey,
    tool: string,
    input: Record<string, unknown>,
  ) {
    const { ask } = yield* connect(key);
    const result = readToolResult(yield* ask("tools/call", { name: tool, arguments: input }));
    if (Option.isSome(result)) return result.value;
    return yield* failed(`${key.server.name} answered in a way T3 Code cannot read.`);
  }, Effect.scoped);

  /** Stops the ones a change in Settings no longer allows. */
  const closeWhere = Effect.fn("StudioTools.closeServers")(function* (
    drop: (server: ResolvedMcpServer) => boolean,
  ) {
    const keys = yield* RcMap.keys(connections);
    yield* Effect.forEach(
      [...keys].filter(({ server }) => drop(server)),
      (key) => RcMap.invalidate(connections, key),
      { discard: true },
    );
  });

  /** Whether signing in would help a server that did not start. */
  const needsSignIn = Effect.fn("StudioTools.needsSignIn")(
    function* (server: ResolvedMcpServer) {
      if (Option.isNone(signIns)) return false;
      const status = yield* signIns.value.status(yield* withValues(server));
      return status === "signedOut";
    },
    Effect.timeoutOrElse({ duration: SIGN_IN_CHECK_LIMIT, orElse: () => Effect.succeed(false) }),
    Effect.orElseSucceed(() => false),
  );

  /** The page to approve on, or null once the address it ended on is here. */
  const signIn = Effect.fn("StudioTools.signInToServer")(function* (
    server: ResolvedMcpServer,
    callbackUrl: string | undefined,
  ) {
    if (Option.isNone(signIns)) return yield* failed(`There is no sign-in for ${server.name}.`);
    const { start, complete } = signIns.value;
    const ready = yield* withValues(server);
    const refused = Effect.mapError((error: McpClientOAuth.McpClientOAuthError) =>
      failed(error.detail, error),
    );
    if (callbackUrl === undefined) return (yield* start(ready).pipe(refused)).authorizationUrl;
    yield* complete(ready, callbackUrl).pipe(refused);
    return null;
  });

  return { listTools, callTool, closeWhere, needsSignIn, signIn };
});
