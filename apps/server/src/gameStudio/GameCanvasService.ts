import {
  GameCanvasBoard,
  GameCanvasBoardId,
  GameCanvasNode,
  GameStudioCanvasApplyOpsInput,
  GameStudioCanvasCreateBoardInput,
  GameStudioError,
  type GameCanvasBoardSummary,
  type GameCanvasEvent,
  type GameStudioCanvasApplyOpsResult,
  type GameStudioCanvasDeleteBoardInput,
  type GameStudioCanvasDeleteBoardResult,
  type GameStudioCanvasListBoardsInput,
  type GameStudioCanvasListBoardsResult,
  type GameStudioCanvasReadBoardInput,
  type GameStudioCanvasReadBoardResult,
  type GameStudioCanvasSubscribeInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { fileFailure, studioFailure, studioPaths } from "./studioPaths.ts";

const decodeCreate = Schema.decodeEffect(GameStudioCanvasCreateBoardInput);
const decodeApply = Schema.decodeEffect(GameStudioCanvasApplyOpsInput);
const encodeBoard = Schema.encodeEffect(Schema.fromJsonString(GameCanvasBoard));
const decodeBoard = Schema.decodeEffect(Schema.fromJsonString(GameCanvasBoard));
const decodeNode = Schema.decodeUnknownEffect(GameCanvasNode, { onExcessProperty: "error" });
const isBoardId = Schema.is(GameCanvasBoardId);
const now = Effect.map(DateTime.now, DateTime.formatIso);

function emptyBoard(id: string, title: string, updatedAt: string): GameCanvasBoard {
  return { id, title, updatedAt, revision: 0, nodes: [], edges: [] };
}

const edit = Effect.fn("GameCanvasService.edit")(function* (
  board: GameCanvasBoard,
  input: GameStudioCanvasApplyOpsInput,
) {
  const operation = "applyOps";
  if (input.expectedRevision !== undefined && input.expectedRevision !== board.revision) {
    return yield* new GameStudioError({
      operation,
      code: "conflict",
      detail: "Board revision has changed.",
    });
  }
  const nodes = new Map(board.nodes.map((node) => [node.id, node]));
  const edges = new Map(board.edges.map((edge) => [edge.id, edge]));
  let title = board.title;
  for (const op of input.ops) {
    switch (op.op) {
      case "add-node":
        if (nodes.has(op.node.id))
          return yield* new GameStudioError({ operation, code: "conflict" });
        if (nodes.size >= 500)
          return yield* new GameStudioError({
            operation,
            code: "invalid_input",
            detail: "A canvas board supports at most 500 nodes.",
          });
        nodes.set(op.node.id, op.node);
        break;
      case "update-node": {
        const node = nodes.get(op.nodeId);
        if (!node) return yield* new GameStudioError({ operation, code: "not_found" });
        const updated = Object.fromEntries(
          Object.entries({ ...node, ...op.patch }).filter(([, value]) => value !== null),
        );
        nodes.set(
          op.nodeId,
          yield* decodeNode(updated).pipe(
            Effect.mapError((cause) => studioFailure(operation, cause, "invalid_input")),
          ),
        );
        break;
      }
      case "remove-node":
        if (!nodes.delete(op.nodeId))
          return yield* new GameStudioError({ operation, code: "not_found" });
        for (const edge of edges.values()) {
          if (edge.fromNodeId === op.nodeId || edge.toNodeId === op.nodeId) edges.delete(edge.id);
        }
        break;
      case "add-edge":
        if (edges.has(op.edge.id))
          return yield* new GameStudioError({ operation, code: "conflict" });
        if (!nodes.has(op.edge.fromNodeId) || !nodes.has(op.edge.toNodeId)) {
          return yield* new GameStudioError({
            operation,
            code: "invalid_input",
            detail: "Both edge endpoints must exist.",
          });
        }
        edges.set(op.edge.id, op.edge);
        break;
      case "remove-edge":
        if (!edges.delete(op.edgeId))
          return yield* new GameStudioError({ operation, code: "not_found" });
        break;
      case "rename-board":
        title = op.title;
        break;
    }
  }
  return {
    ...board,
    title,
    revision: board.revision + 1,
    updatedAt: yield* now,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  };
});

export class GameCanvasService extends Context.Service<
  GameCanvasService,
  {
    readonly listBoards: (
      input: GameStudioCanvasListBoardsInput,
    ) => Effect.Effect<GameStudioCanvasListBoardsResult, GameStudioError>;
    readonly readBoard: (
      input: GameStudioCanvasReadBoardInput,
    ) => Effect.Effect<GameStudioCanvasReadBoardResult, GameStudioError>;
    readonly createBoard: (
      input: GameStudioCanvasCreateBoardInput,
    ) => Effect.Effect<GameStudioCanvasReadBoardResult, GameStudioError>;
    readonly deleteBoard: (
      input: GameStudioCanvasDeleteBoardInput,
    ) => Effect.Effect<GameStudioCanvasDeleteBoardResult, GameStudioError>;
    readonly applyOps: (
      input: GameStudioCanvasApplyOpsInput,
    ) => Effect.Effect<GameStudioCanvasApplyOpsResult, GameStudioError>;
    readonly subscribe: (
      input: GameStudioCanvasSubscribeInput,
    ) => Stream.Stream<GameCanvasEvent, GameStudioError>;
  }
>()("t3/gameStudio/GameCanvasService") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths;
  const locks = yield* RcMap.make({ lookup: (_key: string) => Semaphore.make(1) });
  const events = yield* PubSub.sliding<GameCanvasEvent>(128);
  const directory = ".t3/canvas";

  const boardPath = Effect.fn("GameCanvasService.boardPath")(function* (cwd: string, id: string) {
    if (!isBoardId(id))
      return yield* new GameStudioError({ operation: "boardPath", code: "invalid_input" });
    return (yield* paths.resolve(cwd, `${directory}/${id}.json`)).absolutePath;
  });

  const withBoard = Effect.fn("GameCanvasService.withBoard")(function* <A>(
    input: GameStudioCanvasReadBoardInput,
    use: (cwd: string, id: string, file: string) => Effect.Effect<A, GameStudioError>,
  ) {
    const cwd = yield* paths.root(input.cwd);
    const id = input.boardId ?? "main";
    const key = path.join(cwd, directory, id);
    const lock = yield* RcMap.get(locks, path.sep === "\\" ? key.toLowerCase() : key);
    return yield* lock.withPermits(1)(
      boardPath(cwd, id).pipe(Effect.flatMap((file) => use(cwd, id, file))),
    );
  }, Effect.scoped);

  const load = Effect.fn("GameCanvasService.load")(function* (file: string, id: string) {
    const json = yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
      Effect.mapError(fileFailure("readBoard")),
    );
    if (json === null) return null;
    const board = yield* decodeBoard(json).pipe(
      Effect.mapError((cause) => studioFailure("readBoard", cause)),
    );
    if (board.id !== id)
      return yield* new GameStudioError({ operation: "readBoard", code: "invalid_input" });
    return board;
  });

  const save = Effect.fn("GameCanvasService.save")(
    function* (file: string, board: GameCanvasBoard) {
      const json = yield* encodeBoard(board).pipe(
        Effect.mapError((cause) => studioFailure("writeBoard", cause, "invalid_input")),
      );
      yield* paths.replace(file, Buffer.from(json));
    },
    Effect.catchTags({ PlatformError: (cause) => Effect.fail(fileFailure("writeBoard")(cause)) }),
  );

  const listBoards = Effect.fn("GameCanvasService.listBoards")(function* (
    input: GameStudioCanvasListBoardsInput,
  ) {
    const cwd = yield* paths.root(input.cwd);
    const dir = yield* paths.resolve(cwd, directory);
    const files = yield* fs.readDirectory(dir.absolutePath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed([]),
      ),
      Effect.mapError(fileFailure("listBoards")),
    );
    const boards: GameCanvasBoardSummary[] = [];
    for (const file of files.toSorted()) {
      const id = file.slice(0, -5);
      if (!file.endsWith(".json") || !isBoardId(id)) continue;
      const board = yield* load(yield* boardPath(cwd, id), id).pipe(
        Effect.orElseSucceed(() => null),
      );
      if (!board) continue;
      const { title, revision, updatedAt, nodes, edges } = board;
      boards.push({
        id,
        title,
        revision,
        updatedAt,
        nodeCount: nodes.length,
        edgeCount: edges.length,
      });
    }
    return { boards };
  });

  const readBoard = Effect.fn("GameCanvasService.readBoard")(function* (
    input: GameStudioCanvasReadBoardInput,
  ) {
    return yield* withBoard(input, (_, id, file) =>
      Effect.gen(function* () {
        const existing = yield* load(file, id);
        if (existing) return { board: existing };
        if (id !== "main")
          return yield* new GameStudioError({ operation: "readBoard", code: "not_found" });
        return { board: emptyBoard(id, "Main", yield* now) };
      }),
    );
  });

  const createBoard = Effect.fn("GameCanvasService.createBoard")(function* (
    input: GameStudioCanvasCreateBoardInput,
  ) {
    const { cwd, boardId, title } = yield* decodeCreate(input).pipe(
      Effect.mapError((cause) => studioFailure("createBoard", cause, "invalid_input")),
    );
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .slice(0, 64)
      .replace(/^-|-$/gu, "");
    return yield* withBoard({ cwd, boardId: boardId ?? (slug || "board") }, (_, id, file) =>
      Effect.gen(function* () {
        if (yield* fs.exists(file).pipe(Effect.mapError(fileFailure("createBoard")))) {
          return yield* new GameStudioError({ operation: "createBoard", code: "conflict" });
        }
        const board = emptyBoard(id, title, yield* now);
        yield* save(file, board);
        return { board };
      }),
    );
  });

  const deleteBoard = Effect.fn("GameCanvasService.deleteBoard")(function* (
    input: GameStudioCanvasDeleteBoardInput,
  ) {
    return yield* withBoard(input, (_, _id, file) =>
      fs
        .remove(file)
        .pipe(Effect.mapError(fileFailure("deleteBoard")), Effect.as({ deleted: true })),
    );
  });

  const applyOps = Effect.fn("GameCanvasService.applyOps")(function* (
    input: GameStudioCanvasApplyOpsInput,
  ) {
    const request = yield* decodeApply(input).pipe(
      Effect.mapError((cause) => studioFailure("applyOps", cause, "invalid_input")),
    );
    return yield* withBoard(request, (cwd, id, file) =>
      Effect.gen(function* () {
        const existing = yield* load(file, id);
        if (!existing && id !== "main")
          return yield* new GameStudioError({ operation: "applyOps", code: "not_found" });
        const previous = existing ?? emptyBoard(id, "Main", yield* now);
        const board = yield* edit(previous, request);
        const result = { board, previousRevision: previous.revision, revision: board.revision };
        yield* save(file, board).pipe(
          Effect.andThen(
            PubSub.publish(events, {
              ...result,
              cwd,
              boardId: id,
              ops: request.ops,
              ...(request.batch !== undefined ? { batch: request.batch } : {}),
            }),
          ),
          Effect.uninterruptible,
        );
        return result;
      }),
    );
  });

  const subscribe = Effect.fn("GameCanvasService.subscribe")(function* (
    input: GameStudioCanvasSubscribeInput,
  ) {
    if (input.boardId !== undefined && !isBoardId(input.boardId)) {
      return yield* new GameStudioError({ operation: "subscribe", code: "invalid_input" });
    }
    const subscription = yield* PubSub.subscribe(events);
    const cwd = yield* paths.root(input.cwd);
    return Stream.fromSubscription(subscription).pipe(
      Stream.filter(
        (event) =>
          path.relative(cwd, event.cwd) === "" &&
          (input.boardId === undefined || event.boardId === input.boardId),
      ),
    );
  });

  return GameCanvasService.of({
    listBoards,
    readBoard,
    createBoard,
    deleteBoard,
    applyOps,
    subscribe: (input) => Stream.unwrap(subscribe(input)),
  });
});

export const layer = Layer.effect(GameCanvasService, make);
