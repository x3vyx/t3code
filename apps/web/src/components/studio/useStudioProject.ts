import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { useComposerDraftStore } from "~/composerDraftStore";
import { useProject, useThreadWorkspace } from "~/state/entities";

/**
 * The folder of all that a chat's project has. Chats without a project share a single one in the
 * database, so each of them is on its own, and has no folder before its first message.
 */
export const studioFolder = (
  { isScratch, workspaceRoot }: Pick<EnvironmentProject, "isScratch" | "workspaceRoot">,
  chat: { readonly worktreePath: string | null },
) => (isScratch ? chat.worktreePath : workspaceRoot);

/** The project a chat works on, also while the chat is still a draft. */
export function useStudioProject(threadRef: ScopedThreadRef) {
  const workspace = useThreadWorkspace(threadRef);
  const draft = useComposerDraftStore((store) => store.getDraftThreadByRef(threadRef));
  const chat = workspace ?? draft;
  const project = useProject(
    chat ? scopeProjectRef(threadRef.environmentId, chat.projectId) : null,
  );
  return { project, folder: project && chat && studioFolder(project, chat) };
}
