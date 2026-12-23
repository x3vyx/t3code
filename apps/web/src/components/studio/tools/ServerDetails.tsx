/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { useAtomValue } from "@effect/atom-react";
import type { McpServerConfig } from "@t3tools/contracts/agentTools";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import type { StudioServer, StudioServerLoads } from "@t3tools/contracts/studioTools";
import { useMessages } from "gt-react";
import { LogIn, RotateCw } from "lucide-react";
import { useState } from "react";

import { useMcpSignInDialog } from "~/components/chat/McpSignInDialog";
import { Button } from "~/components/ui/button";
import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { gameStudioEnvironment as studio } from "~/state/gameStudio";
import { useManagedPolicy } from "~/state/managedPolicy";
import { formatEnvironmentQueryError } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { RowSection } from "./Row";

const CHOICES: ReadonlyArray<readonly [loads: StudioServerLoads, label: string, detail: string]> = [
  ["always", "Every chat", "All its tools load with every chat, used or not."],
  [
    "when-needed",
    "Only when needed",
    "Takes no room in a chat. It starts when an agent with full access asks for it.",
  ],
  ["never", "Off", "Agents cannot use it."],
];
const SHOWN_TOOLS = 12;

/** Whether this person may add MCP servers, or change the one with a name. */
export function useCanChangeServers(environmentId: EnvironmentId) {
  const canManage = useAtomValue(studio.signInToServer.permissionAtom(environmentId));
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const policy = useManagedPolicy(environmentId);
  return (name?: string) =>
    canManage &&
    canWriteSettings &&
    !isManagedSettingPath(policy, name === undefined ? "mcpServers" : `mcpServers.${name}`);
}

/**
 * Settings says which servers every chat loads, and the Studio which of the others an agent may
 * start. Gives what went wrong, or null once it is done.
 */
export function useServerLoads(environmentId: EnvironmentId) {
  const m = useMessages();
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const update = useAtomCommand(studio.updateTools, { reportFailure: false });
  return async (name: string, loads: StudioServerLoads, added?: McpServerConfig) => {
    const config =
      added ??
      appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId))?.mcpServers[name];
    if (!config) return `${name} is no longer in Settings.`;
    const enabled = loads === "always";
    // Settings goes first: a server that every chat loads cannot also wait to be asked for.
    if (config.enabled !== enabled) {
      const saved = await saveSettings({
        environmentId,
        input: { patch: { mcpServers: { [name]: { ...config, enabled } } } },
      });
      if (saved._tag === "Failure") return formatEnvironmentQueryError(saved.cause, m);
    }
    if (enabled) return null;
    const result = await update({
      environmentId,
      input: { op: "set-when-needed", server: name, whenNeeded: loads === "when-needed" },
    });
    return result._tag === "Failure" ? formatEnvironmentQueryError(result.cause, m) : null;
  };
}

/** When agents get an MCP server, and what it can do. */
export function ServerDetails({
  name,
  server: { loads, external, tools, problem, needsSignIn },
  environmentId,
}: {
  name: string;
  server: StudioServer;
  environmentId: EnvironmentId;
}) {
  const setLoads = useServerLoads(environmentId);
  const canChange = useCanChangeServers(environmentId)(name);
  // The choice until the server says the same.
  const [picked, setPicked] = useState<StudioServerLoads | null>(null);
  if (picked === loads) setPicked(null);

  const choose = async (next: StudioServerLoads) => {
    setPicked(next);
    const failure = await setLoads(name, next);
    if (!failure) return;
    setPicked(null);
    toastManager.add({ type: "error", title: failure });
  };

  if (external) {
    return (
      <p className="text-muted-foreground">
        It comes from an agent's own settings, such as Claude Code or Codex. Add it to T3 Code in
        Settings to choose when it loads.
      </p>
    );
  }
  return (
    <>
      <RowSection title="When agents have it">
        <RadioGroup
          aria-label="When agents have it"
          value={picked ?? loads}
          disabled={!canChange}
          onValueChange={(next) => void choose(next)}
        >
          {CHOICES.map(([value, label, detail]) => (
            <label key={value} className="flex items-start gap-2.5">
              <Radio value={value} />
              <span className="grid">
                <span>{label}</span>
                <span className="text-muted-foreground">{detail}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </RowSection>
      {problem ? (
        <div className="grid justify-items-start gap-2 rounded-lg bg-warning/8 p-2.5 dark:bg-warning/16">
          <p className="wrap-anywhere">
            {needsSignIn ? "Sign in once, and agents can use it." : problem}
          </p>
          {canChange && needsSignIn && <SignIn server={name} environmentId={environmentId} />}
          {canChange && !needsSignIn && (
            <Button size="xs" variant="outline" onClick={() => void choose("when-needed")}>
              <RotateCw />
              Try again
            </Button>
          )}
        </div>
      ) : tools ? (
        <ServerTools tools={tools} />
      ) : (
        loads === "when-needed" && (
          <p role="status" className="text-muted-foreground">
            Checking what it can do…
          </p>
        )
      )}
    </>
  );
}

function ServerTools({ tools }: { tools: ReadonlyArray<string> }) {
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? tools : tools.slice(0, SHOWN_TOOLS);
  return (
    <RowSection title={`${tools.length.toLocaleString()} ${tools.length === 1 ? "tool" : "tools"}`}>
      <p className="wrap-anywhere text-muted-foreground" dir="ltr">
        {shown.join(", ")}
      </p>
      {shown.length < tools.length && (
        <div>
          <Button size="xs" variant="ghost" onClick={() => setShowsAll(true)}>
            Show all {tools.length.toLocaleString()}
          </Button>
        </div>
      )}
    </RowSection>
  );
}

function SignIn({ server, environmentId }: { server: string; environmentId: EnvironmentId }) {
  const m = useMessages();
  const send = useAtomCommand(studio.signInToServer, { reportFailure: false });
  const step = async (callbackUrl?: string) => {
    const result = await send({
      environmentId,
      input: { server, ...(callbackUrl === undefined ? {} : { callbackUrl }) },
    });
    return result._tag === "Failure"
      ? { ok: false as const, message: formatEnvironmentQueryError(result.cause, m) }
      : { ok: true as const, value: result.value.authorizationUrl };
  };
  const { begin, dialog } = useMcpSignInDialog({ server, start: () => step(), complete: step });
  return (
    <>
      <Button size="xs" onClick={() => void begin()}>
        <LogIn />
        Sign in
      </Button>
      {dialog}
    </>
  );
}
