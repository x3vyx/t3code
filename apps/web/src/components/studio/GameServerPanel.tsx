import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  GameServerConfig,
  GameServerInspection,
  GameServerSnapshot,
  GameServerStartupMode,
  GameViewportPreset,
} from "@t3tools/contracts";
import { T, Var, useGT, useMessages } from "gt-react";
import {
  ExternalLink,
  MessageSquarePlus,
  Play,
  RefreshCw,
  RotateCw,
  Settings2,
  Square,
  Terminal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { resolveReachableExternalServerUrl } from "~/browser/browserTargetResolver";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Choice, Notice, Tool } from "./StudioControls";

export interface GameServerPanelProps {
  environmentId: EnvironmentId;
  cwd: string;
  onOpenInBrowserTab?: ((url: string) => void) | undefined;
  onSendLogToChat?: ((contextText: string) => void) | undefined;
}
type Workspace = Pick<GameServerPanelProps, "environmentId" | "cwd">;

function useGameServer({ environmentId, cwd }: Workspace) {
  const m = useMessages();
  const target = { environmentId, input: { cwd } };
  const subscription = useEnvironmentQuery(studio.serverEvents(target));
  const status = useEnvironmentQuery(subscription.data ? null : studio.serverStatus(target));
  const start = useAtomCommand(studio.startServer);
  const restart = useAtomCommand(studio.restartServer);
  const stop = useAtomCommand(studio.stopServer);
  const canOperate = useAtomValue(studio.startServer.permissionAtom(environmentId));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const snapshot = subscription.data ?? status.data;
  async function run(operation: "start" | "restart" | "stop") {
    setPending(true);
    const result = await { start, restart, stop }[operation](target);
    setError(result._tag === "Failure" ? formatEnvironmentQueryError(result.cause, m) : "");
    setPending(false);
    if (!subscription.data) status.refresh();
  }
  const state = snapshot?.state ?? "stopped";
  const url = state === "running" ? snapshot?.url : undefined;
  return {
    snapshot,
    state,
    url,
    run,
    disabled: !canOperate || pending || !snapshot,
    error: error || subscription.error || status.error,
  };
}

function ServerStatus({ state }: { state: GameServerSnapshot["state"] }) {
  const gt = useGT();
  const titles = {
    running: gt`Running`,
    starting: gt`Starting`,
    stopped: gt`Stopped`,
    error: gt`Error`,
  };
  return (
    <Badge
      variant={
        state === "running"
          ? "success"
          : state === "error"
            ? "error"
            : state === "starting"
              ? "warning"
              : "secondary"
      }
    >
      {titles[state]}
    </Badge>
  );
}

export function GameServerCard({
  environmentId,
  cwd,
  onOpen,
}: {
  environmentId: EnvironmentId;
  cwd: string;
  onOpen: ((url?: string) => void) | undefined;
}) {
  const { state, url, run, disabled, error } = useGameServer({ environmentId, cwd });
  const active = state === "running" || state === "starting";
  return (
    <div className="grid gap-2 p-2">
      <div>
        <ServerStatus state={state} />
      </div>
      <span className="truncate text-muted-foreground">{url}</span>
      <div className="flex flex-wrap gap-1">
        <Button size="xs" disabled={disabled} onClick={() => void run(active ? "stop" : "start")}>
          {active ? <T>Stop</T> : <T>Start</T>}
        </Button>
        {onOpen && (
          <Button size="xs" variant="outline" onClick={() => onOpen(url)}>
            <T>Open in Preview</T>
          </Button>
        )}
      </div>
      <Notice message={error} />
    </div>
  );
}

function ServerSettings({
  environmentId,
  cwd,
  inspection,
  onSaved,
}: Workspace & { inspection: GameServerInspection; onSaved: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const saved = inspection.savedConfig;
  const [mode, setMode] = useState<GameServerStartupMode>(saved?.mode ?? "auto");
  const [reload, setReload] = useState(saved?.autoReloadOnChange ?? true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = useAtomCommand(studio.saveServerConfig);
  const allowed = useAtomValue(studio.saveServerConfig.permissionAtom(environmentId));
  async function submit(form: HTMLFormElement) {
    const fields = new FormData(form);
    const read = (name: string) => String(fields.get(name) ?? "").trim();
    const rootDir = read("rootDir"),
      command = read("command"),
      script = read("script"),
      port = Number(read("port"));
    const config: GameServerConfig = {
      mode,
      autoReloadOnChange: reload,
      ...(rootDir && { rootDir }),
      ...(command && { command }),
      ...(script && { script }),
      ...(port && { port }),
    };
    setBusy(true);
    const result = await save({ environmentId, input: { cwd, config } });
    setBusy(false);
    if (result._tag === "Failure") setError(formatEnvironmentQueryError(result.cause, m));
    else onSaved();
  }
  return (
    <form
      className="grid max-h-[50%] grid-cols-[repeat(auto-fit,minmax(140px,1fr))] items-end gap-2 overflow-auto border-b p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(event.currentTarget);
      }}
    >
      <Choice<GameServerStartupMode>
        label={gt`Mode`}
        value={mode}
        onChange={setMode}
        items={[
          { value: "auto", label: gt`Automatic` },
          { value: "package-script", label: gt`Vite / Script` },
          { value: "static", label: gt`Static` },
          { value: "custom", label: gt`Custom` },
        ]}
      />
      <label>
        <T>Root directory</T>
        <Input size="compact" name="rootDir" defaultValue={saved?.rootDir} placeholder="." />
      </label>
      <label>
        <T>Script</T>
        <Input
          size="compact"
          name="script"
          list="studio-scripts"
          defaultValue={saved?.script}
          placeholder={inspection.recommendedScript}
        />
      </label>
      <datalist id="studio-scripts">
        {inspection.availableScripts.map((script) => (
          <option key={script} value={script} />
        ))}
      </datalist>
      <label>
        <T>Command</T>
        <Input
          size="compact"
          name="command"
          required={mode === "custom"}
          defaultValue={saved?.command}
        />
      </label>
      <label>
        <T>Port</T>
        <Input
          size="compact"
          name="port"
          type="number"
          min={1}
          max={65535}
          placeholder={gt`Automatic`}
          defaultValue={saved?.port}
        />
      </label>
      <label className="flex items-center gap-2">
        <Switch checked={reload} onCheckedChange={setReload} />
        <T>Reload on change</T>
      </label>
      <Button type="submit" size="compact" disabled={busy || !allowed}>
        <T>Save</T>
      </Button>
      <Notice message={error} />
    </form>
  );
}

function ServerLogs({
  logs,
  onSendLogToChat,
}: {
  logs: GameServerSnapshot["logs"];
  onSendLogToChat?: ((contextText: string) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const stderrLogs = logs.filter((entry) => entry.stream === "stderr");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scroll the console DOM node as server log entries arrive.
  useEffect(() => {
    if (open && logs.length && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, logs]);
  return (
    <div className="min-w-0 border-t p-1">
      <div className="flex items-center justify-between gap-2">
        <Button size="compact" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Terminal />
          <T>Server Logs</T> ({logs.length})
        </Button>
        {onSendLogToChat && logs.length > 0 && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              const targetLogs = (stderrLogs.length > 0 ? stderrLogs : logs).slice(-25);
              const header =
                stderrLogs.length > 0
                  ? "Live Game Server errors:"
                  : "Recent Live Game Server logs:";
              const snippet = targetLogs
                .map((entry) => `[${entry.stream}] ${entry.text}`)
                .join("\n");
              onSendLogToChat(`${header}\n\`\`\`\n${snippet}\n\`\`\``);
            }}
          >
            <MessageSquarePlus />
            {stderrLogs.length > 0 ? (
              <T>
                Send errors to chat (<Var>{stderrLogs.length}</Var>)
              </T>
            ) : (
              <T>Send logs to chat</T>
            )}
          </Button>
        )}
      </div>
      {open && (
        <div ref={log} className="h-36 overflow-auto p-2 font-mono text-2xs whitespace-pre-wrap">
          {logs.map((line) => (
            <div
              key={line.id}
              className={
                line.stream === "stderr"
                  ? "text-destructive-foreground"
                  : line.stream === "system"
                    ? "text-muted-foreground"
                    : ""
              }
            >
              <time>{new Date(line.timestamp).toLocaleTimeString()}</time> [{line.stream}]{" "}
              {line.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const dimensions = {
  "desktop-16x9": [16, 9],
  "mobile-portrait": [390, 844],
  "mobile-landscape": [844, 390],
  square: [1, 1],
} as const;
function viewportSize(preset: GameViewportPreset) {
  if (preset === "free") return undefined;
  const [width, height] = dimensions[preset];
  const mobile = preset.startsWith("mobile");
  return {
    width:
      "min(100cqw, " + (100 * width) / height + "cqh" + (mobile ? ", " + width + "px" : "") + ")",
    height:
      "min(100cqh, " + (100 * height) / width + "cqw" + (mobile ? ", " + height + "px" : "") + ")",
  };
}
function iframeUrl(environmentId: EnvironmentId, url: string) {
  try {
    const resolved = new URL(resolveReachableExternalServerUrl(environmentId, url));
    // Game modules and storage need their own origin. Never grant the app origin to a game.
    return (resolved.protocol === "http:" || resolved.protocol === "https:") &&
      resolved.origin !== window.location.origin
      ? resolved.href
      : null;
  } catch {
    return null;
  }
}

export function GameServerPanel(props: GameServerPanelProps) {
  return <ServerWorkspace key={JSON.stringify([props.environmentId, props.cwd])} {...props} />;
}

function ServerWorkspace({
  environmentId,
  cwd,
  onOpenInBrowserTab,
  onSendLogToChat,
}: GameServerPanelProps) {
  const gt = useGT();
  const { state, snapshot, url, run, disabled, error } = useGameServer({ environmentId, cwd });
  const inspection = useEnvironmentQuery(studio.inspectServer({ environmentId, input: { cwd } }));
  const [settings, setSettings] = useState(false);
  const [preset, setPreset] = useState<GameViewportPreset>("free");
  const [reload, setReload] = useState(0);
  const data = inspection.data;
  const config = data?.savedConfig;
  const mode =
    snapshot?.mode ?? (config && config.mode !== "auto" ? config.mode : data?.detectedMode);
  const active = state === "running" || state === "starting";
  const detected =
    mode === "custom"
      ? config?.command
      : mode === "static"
        ? (data?.entryHtml ?? config?.rootDir ?? "index.html")
        : mode === "package-script"
          ? [data?.packageManager ?? "npm", "run", config?.script ?? data?.recommendedScript].join(
              " ",
            )
          : null;
  const src = url ? iframeUrl(environmentId, url) : null;

  return (
    <div className="flex h-full min-h-0 flex-col text-xs">
      <div className="flex flex-wrap items-center gap-1 border-b p-2">
        <ServerStatus state={state} />
        {mode && mode !== "none" && (
          <Badge variant="outline">
            {mode === "package-script"
              ? gt`Vite / Script`
              : mode === "static"
                ? gt`Static`
                : gt`Custom`}
          </Badge>
        )}
        <Tool label={gt`Start`} disabled={disabled || active} onClick={() => void run("start")}>
          <Play />
        </Tool>
        <Tool
          label={gt`Restart`}
          disabled={disabled || state === "starting"}
          onClick={() => void run("restart")}
        >
          <RotateCw />
        </Tool>
        <Tool label={gt`Stop`} disabled={disabled || !active} onClick={() => void run("stop")}>
          <Square />
        </Tool>
        <Tool label={gt`Reload iframe`} disabled={!src} onClick={() => setReload((n) => n + 1)}>
          <RefreshCw />
        </Tool>
        <Tool
          label={gt`Open in Browser Tab`}
          disabled={!url || !onOpenInBrowserTab}
          onClick={() => {
            if (url) onOpenInBrowserTab?.(url);
          }}
        >
          <ExternalLink />
        </Tool>
        <Tool label={gt`Settings`} active={settings} onClick={() => setSettings(!settings)}>
          <Settings2 />
        </Tool>
        <Choice<GameViewportPreset>
          value={preset}
          label={gt`Viewport`}
          onChange={setPreset}
          items={[
            { value: "free", label: gt`Free` },
            { value: "desktop-16x9", label: "16:9" },
            { value: "mobile-portrait", label: gt`Mobile Portrait` },
            { value: "mobile-landscape", label: gt`Mobile Landscape` },
            { value: "square", label: gt`Square` },
          ]}
        />
      </div>
      {settings && data && (
        <ServerSettings
          environmentId={environmentId}
          cwd={cwd}
          inspection={data}
          onSaved={() => {
            inspection.refresh();
            setSettings(false);
          }}
        />
      )}
      <Notice message={error || snapshot?.lastError || inspection.error} />
      {url ? (
        <>
          <div className="flex flex-wrap justify-between gap-1 px-3 py-2 text-muted-foreground">
            <code className="truncate">{url}</code>
            <T>Agents can playtest in the Browser tab with preview tools.</T>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center bg-muted/40 [container-type:size]">
            {src ? (
              <iframe
                title={gt`Live game`}
                className="size-full border-0"
                // oxlint-disable-next-line react/iframe-missing-sandbox -- iframeUrl rejects the app origin. Vite modules need the separate game origin.
                sandbox="allow-scripts allow-pointer-lock allow-same-origin"
                allow="fullscreen; gamepad"
                referrerPolicy="no-referrer"
                key={[url, snapshot?.reloadToken, reload].join("|")}
                src={src}
                style={viewportSize(preset)}
              />
            ) : (
              <p className="p-4">
                <T>This environment requires a tunnel. Open the game in the desktop Browser tab.</T>
              </p>
            )}
          </div>
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 scrollbar-gutter-both overflow-auto p-6 text-center">
          <Play className="size-8 text-muted-foreground" />
          <p className="max-w-sm break-all text-muted-foreground">
            {state === "starting"
              ? gt`Starting game server…`
              : !data
                ? gt`Inspecting workspace…`
                : detected ||
                  gt`Add an index.html or a package script, or choose a custom command in Settings.`}
          </p>
          {detected && (
            <Button disabled={disabled || active} onClick={() => void run("start")}>
              <Play />
              <T>Start Live Game Server</T>
            </Button>
          )}
          <Button variant="ghost" size="xs" onClick={inspection.refresh}>
            <T>Check workspace again</T>
          </Button>
        </div>
      )}
      <ServerLogs logs={snapshot?.logs ?? []} onSendLogToChat={onSendLogToChat} />
    </div>
  );
}
