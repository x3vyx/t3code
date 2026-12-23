/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  GameStudioToolsUpdateInput,
  StudioTool,
  StudioToolKind,
} from "@t3tools/contracts/studioTools";
import { useMessages } from "gt-react";
import {
  BookmarkPlus,
  Link2,
  MessageSquarePlus,
  Plug,
  Plus,
  Search,
  Wrench,
  X,
} from "lucide-react";
import { useState } from "react";

import { useMcpServerDialog } from "~/components/settings/McpServerDialog";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Skeleton } from "~/components/ui/skeleton";
import { toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import type { StudioChat } from "./assets/useAssetActions";
import { Notice, Tool } from "./StudioControls";
import { AddToolDialog } from "./tools/AddToolDialog";
import { FindList } from "./tools/FindList";
import { JobList } from "./tools/JobList";
import { useCanChangeServers, useServerLoads } from "./tools/ServerDetails";
import { ToolDetails } from "./tools/ToolDetails";
import { ToolRow } from "./tools/ToolRow";
import {
  describeComputer,
  findFinds,
  findJobs,
  findToolPrompt,
  findTools,
  isSameLink,
  judgeLinkPrompt,
  linkIn,
  saveWorkedPrompt,
  TOOL_KINDS,
  toolSections,
} from "./tools/toolModel";

const NO_TOOLS: ReadonlyArray<StudioTool> = [];

export interface ToolsPanelProps {
  environmentId: EnvironmentId;
  cwd: string;
  threadRef: ScopedThreadRef;
  chat: StudioChat;
}

export function ToolsPanel(props: ToolsPanelProps) {
  const { environmentId, cwd, threadRef, chat } = props;
  const m = useMessages();
  const { data, error } = useEnvironmentQuery(studio.tools({ environmentId, input: {} }));
  const update = useAtomCommand(studio.updateTools, { reportFailure: false });
  const canChange = useAtomValue(studio.updateTools.permissionAtom(environmentId));
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<StudioToolKind | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const canAddServers = useCanChangeServers(environmentId)();
  const setServerLoads = useServerLoads(environmentId);

  const tools = data?.tools ?? NO_TOOLS;
  const searching = data?.searching ?? true;
  const link = linkIn(query);
  const shown = link ? NO_TOOLS : findTools(tools, query, kind);
  const jobs = data && !link && !kind ? findJobs(data.jobs, tools, query) : [];
  const finds =
    !data || kind
      ? []
      : link
        ? data.finds.filter(({ url }) => url && isSameLink(url, link))
        : findFinds(data.finds, query);
  const { onInsertText } = chat;

  /** Returns what went wrong, or null once it is done. */
  const change = async (input: GameStudioToolsUpdateInput) => {
    const result = await update({ environmentId, input });
    if (result._tag === "Failure") return formatEnvironmentQueryError(result.cause, m);
    if (input.op === "add") setOpenId(result.value.toolId);
    return null;
  };
  const report = (problem: string | null) => {
    if (problem) toastManager.add({ type: "error", title: problem });
  };
  const changeOrReport = async (input: GameStudioToolsUpdateInput) => report(await change(input));
  const onChange = canChange
    ? (input: GameStudioToolsUpdateInput) => void changeOrReport(input)
    : undefined;

  const servers = useMcpServerDialog({
    environmentId,
    onAdded: (name, config) => {
      setOpenId(`mcp:${name}`);
      // One that every chat loads takes room in all of them, so that is only by choice.
      void setServerLoads(name, "when-needed", config).then(report);
    },
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-col gap-2 border-b px-3 pt-2.5 pb-2">
        <div className="flex items-center gap-1">
          <InputGroup>
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              size="sm"
              value={query}
              aria-label="Search tools, or paste a link to check"
              placeholder="Search, or paste a link to check"
              maxLength={2_000}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && link && !event.nativeEvent.isComposing) {
                  onInsertText?.(judgeLinkPrompt(link));
                  return;
                }
                if (event.key !== "Escape" || query === "") return;
                event.stopPropagation();
                setQuery("");
              }}
            />
            {query !== "" && (
              <InputGroupAddon align="inline-end">
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                >
                  <X />
                </Button>
              </InputGroupAddon>
            )}
          </InputGroup>
          {canChange && (
            <Tool
              label="Look for tools again"
              disabled={searching}
              onClick={() => void changeOrReport({ op: "search-again" })}
            >
              <RefreshIcon refreshing={searching} />
            </Tool>
          )}
          {canChange && (
            <Menu>
              <MenuTrigger
                render={<Button size="icon-sm" variant="ghost" aria-label="Add a tool" />}
              >
                <Plus />
              </MenuTrigger>
              <MenuPopup align="end">
                {onInsertText && (
                  <MenuItem onClick={() => onInsertText(findToolPrompt(query))}>
                    <MessageSquarePlus />
                    Ask an agent to find one
                  </MenuItem>
                )}
                <MenuItem onClick={() => setAdding(true)}>
                  <Wrench />
                  Add one I have
                </MenuItem>
                {canAddServers && (
                  <MenuItem onClick={servers.add}>
                    <Plug />
                    Add an MCP server
                  </MenuItem>
                )}
              </MenuPopup>
            </Menu>
          )}
        </div>
        <div className="-mx-1.5 *:flex-wrap">
          <ToggleGroup
            variant="default"
            size="compact"
            aria-label="Show"
            value={[kind ?? "all"]}
            onValueChange={([next]) =>
              setKind(TOOL_KINDS.find(([candidate]) => candidate === next)?.[0] ?? null)
            }
          >
            <Toggle value="all" variant="pill" size="compact">
              All
              <Count value={tools.length} />
            </Toggle>
            {TOOL_KINDS.map(([value, label]) => {
              const count = tools.filter((tool) => tool.kind === value).length;
              return count > 0 ? (
                <Toggle key={value} value={value} variant="pill" size="compact">
                  {label}
                  <Count value={count} />
                </Toggle>
              ) : null;
            })}
          </ToggleGroup>
        </div>
      </header>
      <Notice message={error} />
      <div className="min-h-0 flex-1 scrollbar-gutter-both overflow-auto p-2">
        {tools.length === 0 && searching && !error ? (
          <div className="grid gap-2 p-2" aria-busy>
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {link && (
              <LinkCard
                link={link}
                isChecked={finds.length > 0}
                onAsk={onInsertText && (() => onInsertText(judgeLinkPrompt(link)))}
              />
            )}
            {data && jobs.length > 0 && (
              <JobList
                jobs={jobs}
                tools={tools}
                finds={data.finds}
                computer={data.computer}
                openId={openId}
                onOpenId={setOpenId}
                chat={chat}
                onChange={onChange}
              />
            )}
            {data && finds.length > 0 && (
              <FindList
                finds={finds}
                jobs={data.jobs}
                tools={tools}
                openId={openId}
                onOpenId={setOpenId}
                chat={chat}
                onChange={onChange}
              />
            )}
            {data &&
              toolSections(shown).map(({ label, tools: inSection }) => (
                <section key={label}>
                  <h3 className="flex items-baseline gap-1.5 px-2 pb-1 text-sm font-semibold">
                    {label}
                    <Count value={inSection.length} />
                  </h3>
                  <ul className="grid gap-0.5">
                    {inSection.map((tool) => (
                      <ToolRow
                        key={tool.id}
                        tool={tool}
                        environmentId={environmentId}
                        open={openId === tool.id}
                        onOpenChange={(open) => setOpenId(open ? tool.id : null)}
                      >
                        <ToolDetails
                          tool={tool}
                          computer={data.computer}
                          environmentId={environmentId}
                          cwd={cwd}
                          threadRef={threadRef}
                          chat={chat}
                          onChange={onChange}
                        />
                      </ToolRow>
                    ))}
                  </ul>
                </section>
              ))}
            {!link && !error && jobs.length + finds.length + shown.length === 0 && (
              <Empty size="compact">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Wrench />
                  </EmptyMedia>
                  <EmptyTitle>
                    {tools.length === 0 ? "No tools yet" : "No tool like that"}
                  </EmptyTitle>
                  <EmptyDescription>
                    Programs, AI models and MCP servers on this computer show up here, so agents use
                    them before they get something new.
                  </EmptyDescription>
                </EmptyHeader>
                {onInsertText && (
                  <EmptyContent>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onInsertText(findToolPrompt(query))}
                    >
                      <MessageSquarePlus />
                      Ask an agent to find one
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            )}
          </div>
        )}
      </div>
      {data && tools.length > 0 && (
        <footer className="flex min-h-9 shrink-0 items-center justify-between gap-2 border-t py-1 ps-4 pe-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">{describeComputer(data.computer)}</span>
          {onInsertText && canChange && (
            <SharedTooltipTrigger
              label="An agent writes down how this chat did it, so any chat can do it again"
              render={
                <Button size="xs" variant="ghost" onClick={() => onInsertText(saveWorkedPrompt)} />
              }
            >
              <BookmarkPlus />
              Save what worked
            </SharedTooltipTrigger>
          )}
        </footer>
      )}
      {adding && <AddToolDialog onAdd={change} onClose={() => setAdding(false)} />}
      {servers.dialog}
    </div>
  );
}

function LinkCard({
  link,
  isChecked,
  onAsk,
}: {
  link: string;
  isChecked: boolean;
  onAsk: (() => void) | undefined;
}) {
  return (
    <section className="mx-2 mt-1 grid gap-3 rounded-xl border p-3 text-xs">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"
        >
          <Link2 className="size-4.5" />
        </span>
        <div className="grid min-w-0">
          <h3 className="text-sm font-medium">
            {isChecked ? "You checked this one" : "Is it worth adding?"}
          </h3>
          <span className="truncate text-muted-foreground" dir="ltr">
            {link}
          </span>
        </div>
      </div>
      <p className="text-muted-foreground">
        An agent reads it, compares it with what you have, and checks that it is safe. Nothing is
        installed.
      </p>
      {onAsk && (
        <div>
          <Button size="sm" onClick={onAsk}>
            <MessageSquarePlus />
            {isChecked ? "Check again" : "Check it in chat"}
          </Button>
        </div>
      )}
    </section>
  );
}

function Count({ value }: { value: number }) {
  return (
    <span className="text-xs font-normal text-muted-foreground tabular-nums">
      {value.toLocaleString()}
    </span>
  );
}
