import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { addMentions, namedIn, savedIn, tidyPath, type Mentions } from "./chatMentions.ts";
import type { StoryAsk, StoryAttachment, StoryRun, StoryState } from "./chatStory.ts";
import { studioFailure } from "./studioPaths.ts";

/** A turn as its row has it, enough to tell whether it has to be read again. */
export interface RunHead {
  readonly id: string;
  readonly ordinal: number;
  readonly status: string;
  readonly startedAt: string;
  readonly completedAt: string | null;
  /** When the next turn started. */
  readonly nextAt: string | null;
  readonly continues: string | null;
}

interface MessageRow {
  readonly id: string;
  readonly runId: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly createdAt: string;
  readonly createdBy: string | null;
  readonly creationSource: string | null;
  /** Whether another chat or a schedule sent it. */
  readonly isSent: 0 | 1;
  /** Whether T3 Code wrote it, and not someone who asks for something. */
  readonly isNotice: 0 | 1;
  readonly parentRunId: string | null;
  readonly attachments: string | null;
}

interface WorkRow {
  readonly runId: string;
  readonly type: string;
  readonly input: string | null;
  readonly prompt: string | null;
  readonly file: string | null;
  readonly viewed: string | null;
  readonly saved: string | null;
  readonly helper: string | null;
}

const RUNS_AT_ONCE = 24;
/** A helper can have helpers of its own. */
const MAX_DEPTH = 3;
/** The part of a command or prompt that is searched for names. */
const MAX_TEXT = 8_000;
const MAX_REPLY = 1_000;
const MAX_VIEWED = 12;
const LIVE = new Set(["preparing", "starting", "running", "waiting"]);

const stateOf = (status: string): StoryState =>
  LIVE.has(status)
    ? "live"
    : status === "completed"
      ? "done"
      : status === "failed"
        ? "failed"
        : "stopped";

function groupByRun<A extends { readonly runId: string }>(rows: ReadonlyArray<A>) {
  return Map.groupBy(rows, ({ runId }) => runId);
}

const isAsk = ({ role, text, createdBy, isSent, isNotice, attachments }: MessageRow) =>
  role === "user" &&
  isNotice === 0 &&
  (createdBy === "user" || isSent === 1) &&
  (text.trim() !== "/compact" || attachments !== null);

/** The answers to an agent's questions are saved as one message, each under its question. */
const withoutQuestions = (text: string) =>
  text
    .split("\n\n")
    .map((answer) => answer.slice(answer.indexOf("\n") + 1))
    .join(" ");

function toAsk({ id, text, createdAt, createdBy, creationSource, attachments }: MessageRow) {
  const byUser = createdBy === "user";
  return {
    messageId: id,
    text: (byUser && creationSource === "server" ? withoutQuestions(text) : text).slice(
      0,
      MAX_TEXT,
    ),
    atMs: Date.parse(createdAt),
    by: byUser ? "user" : "agent",
    attachments: attachments === null ? [] : (JSON.parse(attachments) as StoryAttachment[]),
  } satisfies StoryAsk;
}

function toRun(
  head: RunHead,
  messages: ReadonlyArray<MessageRow>,
  work: ReadonlyArray<WorkRow>,
  changedFiles: number | undefined,
  root: string,
): StoryRun {
  const asked = messages.filter(isAsk);
  const replies = messages.filter(({ role }) => role === "assistant").toReversed();
  const names = replies.map(({ text }) => namedIn(text));
  const mentions: Mentions = { files: new Set(), folders: new Set() };
  // An answer often says "the second one", and only its question names the file.
  for (const { text } of asked) addMentions(mentions, text.slice(0, MAX_TEXT), root);
  for (const { input, prompt, file, viewed } of work) {
    for (const text of [input, prompt, file, viewed]) if (text) addMentions(mentions, text, root);
  }
  const pathsOf = (key: "viewed" | "saved") => [
    ...new Set(work.toReversed().flatMap((row) => (row[key] ? [tidyPath(row[key])] : []))),
  ];
  const edited = work.filter(({ type, file }) => type === "file_change" && file);
  return {
    id: head.id,
    ordinal: head.ordinal,
    state: stateOf(head.status),
    startedMs: Date.parse(head.startedAt),
    endedMs: head.completedAt === null ? null : Date.parse(head.completedAt),
    asks: asked.map(toAsk),
    reply: replies[0]?.text.slice(0, MAX_REPLY) ?? "",
    named: [...new Set(names.flatMap(({ media }) => [...media]))],
    places: [...new Set(names.flatMap(({ places }) => [...places]))],
    generated: pathsOf("saved"),
    viewed: pathsOf("viewed").slice(0, MAX_VIEWED),
    changedFiles: changedFiles || new Set(edited.map(({ file }) => file)).size,
    mentions,
    continues:
      messages.find(({ parentRunId }) => parentRunId !== null && parentRunId !== head.id)
        ?.parentRunId ?? head.continues,
  };
}

/** Reads the turns of a chat, each cut down to what its story is told from. */
export const chatRuns = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  /** The newest turns from `from` on, oldest first. */
  const heads = (threadId: string, from: number, limit: number) =>
    sql<RunHead>`
      SELECT run_id AS id, ordinal, status, completed_at AS "completedAt",
        coalesce(json_extract(payload_json, '$.startedAt'), requested_at) AS "startedAt",
        lead(coalesce(json_extract(payload_json, '$.startedAt'), requested_at))
          OVER (ORDER BY ordinal) AS "nextAt",
        coalesce(
          json_extract(payload_json, '$.restartContinuationOfRunId'),
          json_extract(payload_json, '$.manualContinuationOfRunId'),
          json_extract(payload_json, '$.usageLimitContinuationOfRunId')
        ) AS continues
      FROM orchestration_v2_projection_runs
      WHERE thread_id = ${threadId} AND ordinal >= ${from}
        AND status NOT IN ('queued', 'rolled_back')
      ORDER BY ordinal DESC
      LIMIT ${limit}
    `.pipe(
      Effect.map((rows) => rows.toReversed()),
      Effect.mapError((cause) => studioFailure("readChat", cause)),
    );

  const messagesOf = (runIds: ReadonlyArray<string>) =>
    sql<MessageRow>`
      SELECT message_id AS id, run_id AS "runId", role, created_at AS "createdAt",
        json_extract(payload_json, '$.text') AS text,
        json_extract(payload_json, '$.createdBy') AS "createdBy",
        json_extract(payload_json, '$.creationSource') AS "creationSource",
        coalesce(
          json_extract(payload_json, '$.senderThreadId'),
          json_extract(payload_json, '$.scheduledTaskId')
        ) IS NOT NULL AS "isSent",
        json_type(payload_json, '$.notification') IS NOT NULL
          OR json_extract(payload_json, '$.workflowScript') IS 1 AS "isNotice",
        json_extract(payload_json, '$.delegatedCompletion.parentRunId') AS "parentRunId",
        CASE WHEN json_array_length(payload_json, '$.attachments') > 0
          THEN json_extract(payload_json, '$.attachments') END AS attachments
      FROM orchestration_v2_projection_messages
      WHERE run_id IN ${sql.in(runIds)} AND role IN ('user', 'assistant')
      ORDER BY created_at
    `;

  const workOf = (runIds: ReadonlyArray<string>) =>
    sql<WorkRow>`
      SELECT run_id AS "runId", type,
        substr(json_extract(payload_json, '$.input'), 1, ${MAX_TEXT}) AS input,
        substr(json_extract(payload_json, '$.prompt'), 1, ${MAX_TEXT}) AS prompt,
        json_extract(payload_json, '$.fileName') AS file,
        json_extract(payload_json, '$.viewedImagePath') AS viewed,
        CASE WHEN json_extract(payload_json, '$.toolName') LIKE '%image%'
            AND json_extract(payload_json, '$.toolName') LIKE '%gen%'
          THEN coalesce(
            json_extract(payload_json, '$.output.savedPath'),
            substr(json_extract(payload_json, '$.output'), 1, 1000)
          ) END AS saved,
        json_extract(payload_json, '$.childThreadId') AS helper
      FROM orchestration_v2_projection_turn_items
      WHERE run_id IN ${sql.in(runIds)}
        AND type IN ('command_execution', 'dynamic_tool', 'file_change', 'subagent')
      ORDER BY updated_at, ordinal
    `;

  const changedFilesOf = (runIds: ReadonlyArray<string>) =>
    sql<{ readonly runId: string; readonly files: number }>`
      SELECT run_id AS "runId", sum(json_array_length(payload_json, '$.files')) AS files
      FROM orchestration_v2_projection_checkpoints
      WHERE run_id IN ${sql.in(runIds)} AND status = 'ready'
      GROUP BY run_id
    `;

  const runsOfThreads = (threadIds: ReadonlyArray<string>) =>
    sql<{ readonly id: string; readonly threadId: string; readonly requestedAt: string }>`
      SELECT run_id AS id, thread_id AS "threadId", requested_at AS "requestedAt"
      FROM orchestration_v2_projection_runs
      WHERE thread_id IN ${sql.in(threadIds)}
    `;

  /**
   * What the turns did, with what other chats did for them. A turn can go back to a helper that an
   * earlier one started, so each gets what the helper did while it was the newest turn.
   */
  const workFor = Effect.fn("ChatRuns.workFor")(function* (
    threadId: string,
    turns: ReadonlyArray<RunHead>,
  ) {
    const work = new Map(turns.map(({ id }): [string, WorkRow[]] => [id, []]));
    let turnOf = new Map(turns.map((turn) => [turn.id, turn]));
    for (let depth = 0; depth < MAX_DEPTH && turnOf.size > 0; depth++) {
      const askedOf = new Map<string, Set<RunHead>>();
      for (const row of yield* workOf([...turnOf.keys()])) {
        const turn = turnOf.get(row.runId)!;
        const saved = row.saved === null ? null : savedIn(row.saved);
        work.get(turn.id)!.push({ ...row, saved });
        if (row.helper && row.helper !== threadId) {
          askedOf.set(row.helper, (askedOf.get(row.helper) ?? new Set()).add(turn));
        }
      }
      turnOf = new Map();
      if (askedOf.size === 0) break;
      for (const run of yield* runsOfThreads([...askedOf.keys()])) {
        const at = Date.parse(run.requestedAt);
        const turn = [...askedOf.get(run.threadId)!].find(
          ({ startedAt, nextAt }) =>
            at >= Date.parse(startedAt) && (nextAt === null || at < Date.parse(nextAt)),
        );
        if (turn) turnOf.set(run.id, turn);
      }
    }
    return work;
  });

  const read = Effect.fn("ChatRuns.read")(
    function* (threadId: string, root: string, wanted: ReadonlyArray<RunHead>) {
      const runs: StoryRun[] = [];
      for (let at = 0; at < wanted.length; at += RUNS_AT_ONCE) {
        const batch = wanted.slice(at, at + RUNS_AT_ONCE);
        const ids = batch.map(({ id }) => id);
        const messages = groupByRun(yield* messagesOf(ids));
        const work = yield* workFor(threadId, batch);
        const changed = new Map(
          (yield* changedFilesOf(ids)).map(({ runId, files }) => [runId, files]),
        );
        for (const head of batch) {
          const { id } = head;
          runs.push(toRun(head, messages.get(id) ?? [], work.get(id) ?? [], changed.get(id), root));
          // A turn can have a thousand commands to search, and the server has others to serve.
          yield* Effect.yieldNow;
        }
      }
      return runs;
    },
    Effect.mapError((cause) => studioFailure("readChat", cause)),
  );

  /** What was asked in each of these turns. */
  const asks = Effect.fn("ChatRuns.asks")(
    function* (runIds: ReadonlyArray<string>) {
      const messages = groupByRun((yield* messagesOf(runIds)).filter(isAsk));
      return new Map([...messages].map(([id, rows]) => [id, rows.map(toAsk)]));
    },
    Effect.mapError((cause) => studioFailure("readChat", cause)),
  );

  return {
    asks: (runIds: ReadonlyArray<string>) => asks(runIds).pipe(NodeSqliteClient.readOnly),
    heads: (threadId: string, from: number, limit: number) =>
      heads(threadId, from, limit).pipe(NodeSqliteClient.readOnly),
    read: (threadId: string, root: string, wanted: ReadonlyArray<RunHead>) =>
      read(threadId, root, wanted).pipe(NodeSqliteClient.readOnly),
  };
});
