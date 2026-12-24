import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { shouldRetryThreadOutboxDelivery } from "@t3tools/client-runtime/state/thread-outbox";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GameCanvasBoard, GameCanvasOp } from "@t3tools/contracts/gameStudio";
import { useGT, useMessages } from "gt-react";
import { useContext, useRef, useState, type ContextType } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { environmentPresentations } from "~/state/presentation";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { applyOps, invertOps } from "./boardLogic";

type Ops = ReadonlyArray<GameCanvasOp>;
interface HistoryEntry {
  readonly forward: Ops;
  readonly backward: Ops;
}
type Action = "edit" | "undo" | "redo";

function newest(a: GameCanvasBoard | undefined, b: GameCanvasBoard | undefined) {
  return !a || (b && b.revision > a.revision) ? b : a;
}

const RETRY_AFTER_MS = 1_000;

/** Resolves in a moment, or as soon as the connection is back. */
const untilConnected = (
  registry: ContextType<typeof RegistryContext>,
  environmentId: EnvironmentId,
) =>
  new Promise<void>((resolve) => {
    setTimeout(() => {
      const phase = environmentPresentations.connectionPhaseAtom(environmentId);
      const check = () => {
        if (registry.get(phase) !== "connected") return;
        stop();
        resolve();
      };
      const stop = registry.subscribe(phase, check);
      check();
    }, RETRY_AFTER_MS);
  });

/** A board as the server has it, and the only way to change it. */
export function useBoard(environmentId: EnvironmentId, cwd: string, boardId: string) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const live = useEnvironmentQuery(studio.canvasBoard({ environmentId, input: { cwd, boardId } }));
  const writable = useAtomValue(studio.applyCanvasOps.permissionAtom(environmentId));
  const apply = useAtomCommand(studio.applyCanvasOps);
  const [committed, setCommitted] = useState<GameCanvasBoard>();
  const [unconfirmed, setUnconfirmed] = useState<ReadonlyArray<Ops>>([]);
  const [error, setError] = useState("");
  const [isWaiting, setIsWaiting] = useState(false);
  const [history, setHistory] = useState<{
    revision: number;
    undo: HistoryEntry[];
    redo: HistoryEntry[];
  }>({ revision: 0, undo: [], redo: [] });
  const board = newest(live.data ?? undefined, committed);
  const queue = useRef(Promise.resolve<GameCanvasBoard | undefined>(undefined));
  const execute = useStableCallback(
    async (prior: GameCanvasBoard | undefined, batch: Ops, action: Action) => {
      const base = newest(board, prior);
      if (!base) return base;
      const inverse = invertOps(base, batch);
      const request = {
        environmentId,
        input: {
          cwd,
          boardId,
          ops: batch,
          // An edit says what it changes. Going back must not undo what someone else did since.
          ...(action !== "edit" && { expectedRevision: base.revision }),
        },
      };
      let result = await apply(request);
      // What was typed without a connection is not lost, even when the panel is closed meanwhile.
      while (
        result._tag === "Failure" &&
        shouldRetryThreadOutboxDelivery(squashAtomCommandFailure(result))
      ) {
        setIsWaiting(true);
        await untilConnected(registry, environmentId);
        result = await apply(request);
      }
      setIsWaiting(false);
      setUnconfirmed((previous) => previous.filter((ops) => ops !== batch));
      if (result._tag === "Failure") {
        setError(formatEnvironmentQueryError(result.cause, m));
        return base;
      }
      const next = result.value.board;
      setCommitted(next);
      setError("");
      setHistory((previous) => {
        if (action === "edit") {
          const priorEdits = previous.revision === base.revision ? previous.undo.slice(-49) : [];
          return {
            revision: next.revision,
            undo: [...priorEdits, { forward: batch, backward: inverse }],
            redo: [],
          };
        }
        const other = action === "undo" ? "redo" : "undo";
        const entry = previous[action].at(-1);
        return entry
          ? {
              ...previous,
              revision: next.revision,
              [action]: previous[action].slice(0, -1),
              [other]: [...previous[other], entry],
            }
          : previous;
      });
      return next;
    },
  );
  const send = (ops: Ops, action: Action) => {
    if (!writable || ops.length === 0) return;
    setUnconfirmed((previous) => [...previous, ops]);
    queue.current = queue.current.then((prior) => execute(prior, ops, action));
  };
  /** Steps through the history once the last edit is confirmed, as each entry goes back once. */
  const stepper = (action: "undo" | "redo") => {
    const entry = history.revision === board?.revision ? history[action].at(-1) : undefined;
    return (
      entry &&
      (() => {
        if (unconfirmed.length === 0) {
          send(action === "undo" ? entry.backward : entry.forward, action);
        }
      })
    );
  };
  return {
    board: board && applyOps(board, unconfirmed.flat()),
    writable: writable && board !== undefined,
    submit: (ops: Ops) => send(ops, "edit"),
    error: isWaiting
      ? gt`Not saved yet. Your changes are saved once the connection is back.`
      : error || live.error,
    undo: stepper("undo"),
    redo: stepper("redo"),
  };
}
