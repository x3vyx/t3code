import { useAtomValue } from "@effect/atom-react";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GamePlayCommand, GamePlayTarget } from "@t3tools/contracts/gameStudio";
import { useGT, useMessages } from "gt-react";
import { Gamepad2, Plus } from "lucide-react";
import { useRef, useState } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Skeleton } from "~/components/ui/skeleton";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import type { StudioChat } from "./assets/useAssetActions";
import { CommandDialog } from "./play/CommandDialog";
import { PlayConsole } from "./play/PlayConsole";
import { PlayingCard } from "./play/PlayingCard";
import { commandTargetId, markRecent, playOrder, playReport, readRecent } from "./play/playModel";
import { TargetRow } from "./play/TargetRow";
import { useOpenGame } from "./play/useOpenGame";
import { isActive, usePlay } from "./play/usePlay";
import { Notice } from "./StudioControls";

const FIRST_TARGETS = 8;
const NO_TARGETS: ReadonlyArray<GamePlayTarget> = [];
const NO_COMMANDS: ReadonlyArray<GamePlayCommand> = [];

export interface PlayPanelProps {
  environmentId: EnvironmentId;
  cwd: string;
  threadRef: ScopedThreadRef;
  /** Changes when the agent changed the workspace, which can add or rebuild a game. */
  workspaceRevision: string | null;
  chat: StudioChat;
}

export function PlayPanel(props: PlayPanelProps) {
  return <PlayWorkspace key={`${props.environmentId}\0${props.cwd}`} {...props} />;
}

function PlayWorkspace({ environmentId, cwd, threadRef, workspaceRevision, chat }: PlayPanelProps) {
  const gt = useGT();
  const m = useMessages();
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const play = usePlay(environmentId, cwd);
  const { openBeside, openOutside } = useOpenGame(threadRef);
  const { session, lines } = play;
  const active = isActive(session);
  const list = useEnvironmentQuery(
    revisionedQuery(
      studio.listPlay({ environmentId, input: { cwd } }),
      // A run can end because the game was rebuilt.
      `${workspaceRevision ?? ""}\0${active ? "" : (session?.startedAt ?? "")}`,
    ),
  );
  const connection = usePreparedConnection(environmentId);
  const mediaBase =
    list.data && connection._tag === "Some"
      ? resolveAssetUrl(connection.value.httpBaseUrl, list.data.mediaUrl)
      : null;
  const [recent, setRecent] = useState(() => readRecent(environmentId, cwd));
  const [showAll, setShowAll] = useState(false);
  /** Null until the reader chooses: it then follows what the game does. */
  const [consoleChoice, setConsoleChoice] = useState<boolean | null>(null);
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [editing, setEditing] = useState<{ readonly command: GamePlayCommand | null } | null>(null);
  const saveConfig = useAtomCommand(studio.savePlayConfig, { reportFailure: false });
  const canSave = useAtomValue(studio.savePlayConfig.permissionAtom(environmentId));

  const targets = playOrder(list.data?.targets ?? NO_TARGETS, recent);
  const commands = list.data?.config.commands ?? NO_COMMANDS;
  const shown = showAll ? targets : targets.slice(0, FIRST_TARGETS);
  const hiddenCount = targets.length - shown.length;
  const consoleOpen = lines.length > 0 && (consoleChoice ?? (active || session?.state === "error"));

  const start = async (target: GamePlayTarget, restart = false) => {
    setRecent(markRecent(environmentId, cwd, target.id));
    setConsoleChoice(null);
    setProblemsOnly(false);
    const started = await play.start(target, restart);
    // A launcher opens its own page, and a reader who went elsewhere stays there.
    if (!started?.url || target.kind === "launcher" || root.current === null) return;
    await openBeside(started.url, started);
  };

  const saveCommands = async (next: ReadonlyArray<GamePlayCommand>) => {
    const result = await saveConfig({ environmentId, input: { cwd, config: { commands: next } } });
    if (result._tag === "Failure") return formatEnvironmentQueryError(result.cause, m);
    list.refresh();
    return null;
  };
  const addCommand = async (command: GamePlayCommand) => {
    const problem = await saveCommands([...commands, command]);
    if (problem) return problem;
    setRecent(markRecent(environmentId, cwd, commandTargetId(command)));
    scroller.current?.scrollTo({ top: 0 });
    return null;
  };
  const removeCommand = async (command: GamePlayCommand) => {
    const problem = await saveCommands(commands.filter(({ name }) => name !== command.name));
    if (problem) toastManager.add({ type: "error", title: problem });
  };

  const addButton = canSave && list.data && (
    <Button size="sm" variant="outline" onClick={() => setEditing({ command: null })}>
      <Plus />
      {gt`Add a command`}
    </Button>
  );

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col">
      {session?.target && (
        <div
          className={cn(
            "flex max-h-3/5 min-h-0 shrink-0 flex-col border-b",
            consoleOpen && "h-3/5",
          )}
        >
          <PlayingCard
            environmentId={environmentId}
            session={session}
            mediaBase={mediaBase}
            canRun={play.canRun}
            onOpen={(url) => void openBeside(url, session)}
            onOpenOutside={(url) => void openOutside(url)}
            onStart={(restart) => void start(session.target!, restart)}
            onStop={() => void play.stop()}
          />
          {lines.length > 0 && (
            <PlayConsole
              lines={lines}
              open={consoleOpen}
              problemsOnly={problemsOnly}
              onOpenChange={setConsoleChoice}
              onProblemsOnlyChange={setProblemsOnly}
              onSendToChat={
                chat.onInsertText && (() => chat.onInsertText!(playReport(session.target!, lines)))
              }
            />
          )}
        </div>
      )}
      <Notice message={play.error || list.error} />
      <div ref={scroller} className="min-h-0 flex-1 scrollbar-gutter-both overflow-auto p-2">
        {list.data === null ? (
          !list.error && (
            <div className="grid gap-2 p-2" aria-busy>
              <Skeleton className="h-11" />
              <Skeleton className="h-11" />
              <Skeleton className="h-11" />
            </div>
          )
        ) : targets.length === 0 ? (
          <Empty size="compact">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Gamepad2 />
              </EmptyMedia>
              <EmptyTitle>{gt`Nothing to play yet`}</EmptyTitle>
              <EmptyDescription>
                {gt`Godot projects, web pages, dev servers and programs in this folder appear here, ready to run with one click.`}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{addButton}</EmptyContent>
          </Empty>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 px-2 pb-1">
              <h3 className="text-xs font-medium text-muted-foreground">{gt`In this project`}</h3>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={gt`Search again`}
                title={gt`Search again`}
                onClick={list.refresh}
              >
                <RefreshIcon refreshing={list.isPending} />
              </Button>
            </div>
            <ul className="grid gap-0.5">
              {shown.map((target) => {
                const command =
                  target.kind === "command"
                    ? commands.find(({ name }) => name === target.name)
                    : undefined;
                return (
                  <TargetRow
                    key={target.id}
                    target={target}
                    mediaBase={mediaBase}
                    state={active && session?.target?.id === target.id ? session.state : undefined}
                    disabled={!play.canRun}
                    onRun={() => void start(target)}
                    onEdit={command && canSave ? () => setEditing({ command }) : undefined}
                    onRemove={command && canSave ? () => void removeCommand(command) : undefined}
                  />
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center gap-1.5 p-2">
              {hiddenCount > 0 && (
                <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
                  {gt`Show ${{ count: hiddenCount }} more`}
                </Button>
              )}
              {addButton}
            </div>
          </>
        )}
      </div>
      {editing && (
        <CommandDialog
          command={editing.command}
          onClose={() => setEditing(null)}
          onSave={(command) =>
            editing.command
              ? saveCommands(
                  commands.map((saved) => (saved.name === editing.command!.name ? command : saved)),
                )
              : addCommand(command)
          }
        />
      )}
    </div>
  );
}
