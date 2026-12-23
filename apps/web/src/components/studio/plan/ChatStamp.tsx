/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";

import { AgentElapsed } from "~/components/chat/AgentElapsed";
import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { InlineButton } from "~/components/ui/button";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import { useThreadShell } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { usePlanContext } from "./planContext";

/** Who works on something and for how long, which leads to their chat. */
export function ChatStamp({ threadId, isNamed }: { threadId: ThreadId; isNamed?: boolean }) {
  const { environmentId, onOpenChat } = usePlanContext();
  const chat = useThreadShell(scopeThreadRef(environmentId, threadId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  if (!chat) return null;
  const agent = deriveProviderInstanceEntries(providers ?? []).find(
    ({ instanceId }) => instanceId === chat.providerInstanceId,
  );
  const startedAt = chat.runtime?.activityStartedAt ?? chat.latestRun?.startedAt ?? null;
  const elapsed = {
    environmentId,
    agent: { status: "running", startedAt, completedAt: null },
  } as const;
  return (
    <span className="text-xs">
      <InlineButton
        tone="muted"
        aria-label={`Open the chat ${chat.title}`}
        onClick={() => onOpenChat(threadId)}
      >
        <span className="flex items-center gap-1.5">
          {agent && (
            <ProviderInstanceIcon
              driverKind={agent.driverKind}
              displayName={agent.displayName}
              acpRegistryAgentId={agent.acpRegistryAgentId}
              acpRegistryIconUrl={agent.acpRegistryIconUrl}
              iconClassName="size-3.5"
            />
          )}
          {isNamed && agent && <span>{agent.displayName}</span>}
          <AgentElapsed {...elapsed} compact />
        </span>
      </InlineButton>
    </span>
  );
}
