import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GameStudioSceneChooseInput } from "@t3tools/contracts/gameStudio";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { studioFolder } from "~/components/studio/useStudioProject";
import { toastManager } from "~/components/ui/toast";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useTheme } from "~/hooks/useTheme";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { useProject, useQuietThreadShell } from "~/state/entities";
import { gameStudioEnvironment, studioMediaUrl } from "~/state/gameStudio";
import { formatEnvironmentQueryError, useEnvironmentQueryData } from "~/state/query";
import { usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { resolveThemeHalf } from "~/themePalette";
import { FIRST_LOOK, SCENE_THEME_ID } from "./sceneTheme";

/** A picture narrower than this for its height stands at the right instead of filling the window. */
const NARROW = 1.25;
const NO_PICTURE = { picture: null, look: FIRST_LOOK, pinned: false };

export interface SceneWorkspace {
  readonly environmentId: EnvironmentId;
  /** Null for a chat without a project that has made nothing yet. */
  readonly cwd: string | null;
  readonly hasProject: boolean;
  /** The chat it was found through. */
  readonly threadRef: ScopedThreadRef;
}

export interface ScenePicture {
  /** Stays the same while the server renews the addresses. */
  readonly key: string;
  readonly path: string;
  readonly still: string;
  readonly loop: string;
  readonly moves: boolean;
  readonly dim: number;
  /** Width by height of one that stands at the right. */
  readonly narrow: number | null;
}

export function useSceneThemeActive() {
  const { theme, themeHalves, resolvedTheme } = useTheme();
  return resolveThemeHalf(theme, themeHalves, resolvedTheme) === SCENE_THEME_ID;
}

/** The project of the open chat, or null on a page of the app itself. */
export function useSceneWorkspace(): SceneWorkspace | null {
  const target = useThreadRouteTarget();
  const draft = useComposerDraftStore((store) =>
    target?.kind === "draft" ? store.getDraftSession(target.draftId) : null,
  );
  const thread = useQuietThreadShell(target?.kind === "server" ? target.threadRef : null);
  const chat = draft ?? thread;
  const project = useProject(chat ? scopeProjectRef(chat.environmentId, chat.projectId) : null);
  if (!chat || !project) return null;
  const { environmentId, isScratch } = project;
  const threadId = target?.kind === "server" ? target.threadRef.threadId : draft?.threadId;
  if (!threadId) return null;
  return {
    environmentId,
    cwd: studioFolder(project, chat),
    hasProject: !isScratch,
    threadRef: scopeThreadRef(environmentId, threadId),
  };
}

export function useScene(workspace: Omit<SceneWorkspace, "threadRef"> | null) {
  const cwd = workspace?.cwd ?? null;
  const scene = useEnvironmentQueryData(
    workspace && cwd
      ? gameStudioEnvironment.scene({ environmentId: workspace.environmentId, input: { cwd } })
      : null,
  );
  const connection = usePreparedConnection(workspace?.environmentId ?? null);
  if (workspace && !cwd) return NO_PICTURE;
  if (!workspace || !scene || connection._tag === "None") return null;
  const { picture, colors, dim, pinned } = scene;
  const base = resolveAssetUrl(connection.value.httpBaseUrl, scene.relativeUrl);
  const ratio = picture ? picture.width / picture.height : 0;
  const shown: ScenePicture | null =
    picture && base
      ? {
          key: `${workspace.environmentId}\0${cwd}\0${picture.relativePath}\0${picture.modifiedAt}`,
          path: picture.relativePath,
          still: studioMediaUrl({ base }, "scene", picture.relativePath, picture.modifiedAt),
          loop: studioMediaUrl({ base }, "loop", picture.relativePath, picture.modifiedAt),
          moves: picture.moves,
          dim,
          narrow: ratio < NARROW ? ratio : null,
        }
      : null;
  if (!shown && !workspace.hasProject) return NO_PICTURE;
  return { picture: shown, look: { ...colors, dim }, pinned };
}

/** Whether the scene may move here. It is this device's own choice: one can be slower than another. */
export function useSceneMotion() {
  const [wanted, setWanted] = useLocalStorage("x3:scene-motion", true, Schema.Boolean);
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const covered = useMediaQuery("max-md");
  return { wanted, setWanted, allowed: wanted && !reduced && !covered };
}

/** Keeps one file behind the chats, passes over one, or leaves the choice to the app. */
export function useChooseScene(environmentId: EnvironmentId, cwd: string | null) {
  const gt = useGT();
  const m = useMessages();
  const run = useAtomCommand(gameStudioEnvironment.chooseScene, { reportFailure: false });
  const canChoose = useAtomValue(gameStudioEnvironment.chooseScene.permissionAtom(environmentId));
  const chooseScene = async (choice: Omit<GameStudioSceneChooseInput, "cwd">) => {
    if (cwd === null) return;
    const result = await run({ environmentId, input: { cwd, ...choice } });
    if (result._tag === "Success") return;
    toastManager.add({
      type: "error",
      title: gt`Could not change the scene`,
      description: formatEnvironmentQueryError(result.cause, m),
    });
  };
  return { canChoose, chooseScene };
}
