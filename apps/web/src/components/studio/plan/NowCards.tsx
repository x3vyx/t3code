/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { GameStoryResult } from "@t3tools/contracts/gameStudio";
import { Check } from "lucide-react";
import { useState } from "react";

import { Button, InlineButton } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { findLatestTaskList, type TaskListPlan } from "~/session-logic";
import { useQuietThreadProjection, useThreadShell } from "~/state/entities";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { useEnvironmentQuery } from "~/state/query";
import { ResultThumbnail } from "../canvas/StoryTile";
import { plainText } from "../canvas/storyText";
import { ChatStamp } from "./ChatStamp";
import { PartBar } from "./PartBar";
import { usePlanContext } from "./planContext";
import { isPictured } from "./PlanFile";
import { chatState, lastWords, nameOf, neededParts } from "./planModel";
import { StateMark } from "./StateMark";

const CHATS_SHOWN = 3;
const TASKS_SHOWN = 4;

/** What agents do right now. Nothing at all while nobody works. */
export function NowCards({ running }: { running: ReadonlyArray<EnvironmentThreadShell> }) {
  return running.slice(0, CHATS_SHOWN).map((chat) => <NowCard key={chat.id} chat={chat} />);
}

function NowCard({ chat: listed }: { chat: EnvironmentThreadShell }) {
  const { environmentId, cwd, threadRef, plan, onOpenChat } = usePlanContext();
  const ref = scopeThreadRef(environmentId, listed.id);
  const chat = useThreadShell(ref) ?? listed;
  const isAsking = chatState(chat) === "asking";
  // Only the open chat has its list here already. Reading another one would load all of it.
  const isOpen = threadRef.threadId === chat.id;
  const open = useQuietThreadProjection(isOpen ? ref : null);
  const tasks = findLatestTaskList(open?.projection ?? null);
  const { data } = useEnvironmentQuery(
    studio.story({ environmentId, input: { cwd, threadId: chat.id, limit: 1 } }),
  );
  const request = data?.steps?.at(-1);
  const picture = request?.results.findLast(
    // The pictures of another checkout are not where this project's are.
    ({ asset, mediaUrl }) => isPictured(asset) && (mediaUrl || chat.worktreePath === null),
  );
  const steps = plan.steps
    .filter(({ status, threadId }) => status === "making" && threadId === chat.id)
    .toSorted((a, b) => Date.parse(b.changedAt) - Date.parse(a.changedAt));
  const [step] = steps;
  const all = step ? neededParts(step) : [];
  const parts = step?.parts?.filter(({ status }) => status === "making") ?? [];
  const asked = request?.ask ? plainText(request.ask.text) : "";
  const { latestVisibleMessage: said } = chat.source;
  const words = said?.role === "assistant" ? plainText(lastWords(said.text)) : "";
  const title = step ? nameOf(step, parts.length === 1 ? parts[0] : undefined) : null;
  return (
    <section
      aria-label="In progress"
      className={cn(
        "relative flex flex-col overflow-hidden rounded-xl border bg-card @xl:flex-row",
        isAsking ? "border-warning/40" : "border-info/35",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <div className="flex items-center gap-2 text-xs">
          <span
            className={cn(
              "flex items-center gap-1.5 font-medium",
              isAsking ? "text-warning-foreground" : "text-info-foreground",
            )}
          >
            {isAsking ? (
              <StateMark state="review" className="size-3.5" />
            ) : (
              <Spinner size="sm" aria-hidden />
            )}
            {isAsking ? "Waiting for your answer" : "In progress"}
          </span>
          <span className="ms-auto">
            <ChatStamp threadId={chat.id} isNamed />
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <h3 className="line-clamp-2 text-base leading-snug font-semibold text-pretty" dir="auto">
            {title ?? (asked || plainText(chat.title))}
          </h3>
          {title && asked && (
            <p className="line-clamp-2 text-sm text-pretty text-muted-foreground" dir="auto">
              “{asked}”
            </p>
          )}
        </div>
        {tasks ? (
          <TaskList tasks={tasks} />
        ) : (
          words && (
            <p className="line-clamp-3 text-sm text-pretty" dir="auto">
              {words}
            </p>
          )
        )}
        {!tasks && step && all.length > 0 && (
          <div className="mt-auto flex flex-col gap-1.5 pt-1">
            <PartBar step={step} parts={all} />
            <span className="text-xs text-muted-foreground tabular-nums">
              {all.filter(({ status }) => status === "done").length} of {all.length} parts done
              {step.title !== title && ` in ${step.title}`}
            </span>
          </div>
        )}
        {isAsking && (
          <span className="mt-auto flex">
            <Button size="sm" onClick={() => onOpenChat(chat.id)}>
              Answer
            </Button>
          </span>
        )}
      </div>
      {picture && <NewestPicture result={picture} />}
    </section>
  );
}

function NewestPicture({ result }: { result: GameStoryResult }) {
  const { onOpenFile } = usePlanContext();
  const { asset, mediaUrl } = result;
  const picture = <ResultThumbnail result={result} fit="cover" width={320} />;
  const className =
    "group/thumb relative order-first block aspect-video shrink-0 overflow-hidden bg-foreground/5 @xl:order-none @xl:aspect-auto @xl:min-h-44 @xl:w-5/12 *:absolute *:inset-0";
  // A file outside the project has no place in Assets to open.
  if (mediaUrl) return <span className={className}>{picture}</span>;
  return (
    <button
      type="button"
      aria-label={`Open ${asset.name}`}
      className={cn(
        className,
        "cursor-pointer outline-none -outline-offset-2 outline-ring focus-visible:outline-2",
      )}
      onClick={() => onOpenFile(asset.relativePath)}
    >
      {picture}
    </button>
  );
}

/** The agent's own list, around what it does now. */
function TaskList({ tasks: { steps } }: { tasks: TaskListPlan }) {
  const [isWhole, setIsWhole] = useState(false);
  const done = steps.filter(({ status }) => status === "completed").length;
  const open = steps.findIndex(({ status }) => status !== "completed");
  const now = open < 0 ? steps.length - 1 : open;
  const first = Math.max(0, Math.min(now - 1, steps.length - TASKS_SHOWN));
  const shown = isWhole ? steps : steps.slice(first, first + TASKS_SHOWN);
  const hidden = steps.length - shown.length;
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5 text-xs text-muted-foreground tabular-nums">
        <span aria-hidden className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/12">
          <span
            className="block h-full rounded-full bg-info transition-[width] duration-500 motion-reduce:transition-none"
            style={{ width: `${(done / steps.length) * 100}%` }}
          />
        </span>
        {done} of {steps.length}
      </div>
      <ul className="flex flex-col gap-1.5 text-sm">
        {shown.map(({ id, status, text }) => (
          <li
            key={id}
            className={cn(
              "flex items-start gap-2.5",
              status === "running" ? "font-medium" : "text-muted-foreground",
            )}
          >
            {status === "completed" ? (
              <Check
                aria-hidden
                className="mt-0.75 size-3.5 shrink-0 text-success"
                strokeWidth={3}
              />
            ) : (
              <span
                aria-hidden
                className={cn(
                  "m-1 mt-1.75 size-1.5 shrink-0 rounded-full",
                  status === "running" ? "bg-info ring-3 ring-info/25" : "bg-foreground/20",
                )}
              />
            )}
            <span className="line-clamp-2 min-w-0" dir="auto">
              {text}
            </span>
          </li>
        ))}
      </ul>
      {(hidden > 0 || isWhole) && (
        <span className="ps-6 text-xs">
          <InlineButton tone="muted" onClick={() => setIsWhole(!isWhole)}>
            {isWhole ? "Show less" : `Show all ${steps.length}`}
          </InlineButton>
        </span>
      )}
    </div>
  );
}
