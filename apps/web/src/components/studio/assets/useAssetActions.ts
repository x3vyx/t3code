import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  GameAssetEntry,
  GameReview,
  GameReviewVerdict,
  GameStudioReviewUpdateInput,
} from "@t3tools/contracts/gameStudio";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { useGT, useMessages } from "gt-react";

import {
  type AttachPreviewFile,
  readMediaBlob,
  readMediaPng,
} from "~/components/media/mediaContent";
import { toastManager } from "~/components/ui/toast";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { useFileContextMenu, type FileContextMenuAction } from "~/fileContextMenu";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { readLocalApi } from "~/localApi";
import { gameStudioEnvironment, studioMediaUrl, type StudioMedia } from "~/state/gameStudio";
import { useChooseScene } from "~/scene/useScene";
import { formatEnvironmentQueryError } from "~/state/query";
import { pictureFile, pictureUrl } from "~/state/studioMedia";
import { useAtomCommand } from "~/state/use-atom-command";
import { focusedClipboard } from "~/threadPopoutStore";
import { reviewMessage } from "./assetModel";
import type { AssetMenuEvent } from "./studioContext";

/** What the chat beside the panel accepts from it. */
export interface StudioChat {
  readonly onInsertText?: ((text: string) => void) | undefined;
  readonly onAttachFile?: AttachPreviewFile | undefined;
}

type ReviewChange = Omit<GameStudioReviewUpdateInput, "cwd" | "relativePath">;

type AssetAction =
  | FileContextMenuAction
  | "approve"
  | "request-changes"
  | "clear-review"
  | "mention"
  | "attach"
  | "copy-image"
  | "copy-path"
  | "download"
  | "add-to-canvas"
  | "use-as-scene"
  | "delete";

const absolutePath = (cwd: string, relativePath: string) => {
  const root = cwd.replace(/[\\/]+$/u, "");
  return root.includes("\\")
    ? `${root}\\${relativePath.replaceAll("/", "\\")}`
    : `${root}/${relativePath}`;
};

export function useAssetActions({
  environmentId,
  cwd,
  media,
  scene,
  reviews,
  chat,
  onAddToCanvas,
  onDeleted,
}: {
  environmentId: EnvironmentId;
  cwd: string;
  media: StudioMedia | null;
  /** The file someone chose to keep behind the project's chats. */
  scene: string | undefined;
  reviews: ReadonlyMap<string, GameReview>;
  chat: StudioChat;
  onAddToCanvas?: ((asset: GameAssetEntry) => void) | undefined;
  onDeleted: (asset: GameAssetEntry) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const files = useFileContextMenu(environmentId);
  const update = useAtomCommand(gameStudioEnvironment.updateReview, { reportFailure: false });
  const remove = useAtomCommand(gameStudioEnvironment.deleteAsset, { reportFailure: false });
  const canWrite = useAtomValue(gameStudioEnvironment.updateReview.permissionAtom(environmentId));
  const { canChoose, chooseScene } = useChooseScene(environmentId, cwd);

  const report = (title: string, error: unknown) =>
    void toastManager.add({ type: "error", title, description: thrownErrorMessage(error, m) });

  const updateReview = async (asset: GameAssetEntry, change: ReviewChange) => {
    const result = await update({
      environmentId,
      input: { cwd, relativePath: asset.relativePath, ...change },
    });
    if (result._tag === "Success") return true;
    toastManager.add({
      type: "error",
      title: gt`Could not save the review`,
      description: formatEnvironmentQueryError(result.cause, m),
    });
    return false;
  };

  const setVerdict = async (
    assets: ReadonlyArray<GameAssetEntry>,
    verdict: GameReviewVerdict | null,
  ) => {
    for (const asset of assets) {
      if (!(await updateReview(asset, { verdict }))) return;
    }
  };

  const sendToChat = (assets: ReadonlyArray<GameAssetEntry>) =>
    chat.onInsertText?.(
      assets.map((asset) => reviewMessage(asset, reviews.get(asset.relativePath))).join("\n\n"),
    );

  const attachToChat = (asset: GameAssetEntry) => {
    if (!media || !chat.onAttachFile) return;
    const url = pictureUrl(media, asset);
    void chat.onAttachFile(async () => pictureFile(asset, await readMediaBlob(url)));
  };

  const copyPath = (asset: GameAssetEntry) =>
    writeTextToClipboard(absolutePath(cwd, asset.relativePath)).then(
      () => void toastManager.add({ type: "success", title: gt`Path copied` }),
      (error: unknown) => report(gt`Could not copy the path`, error),
    );

  const copyImage = async (asset: GameAssetEntry) => {
    if (!media) return;
    // The clipboard takes the promise, so the copy still counts as part of the click.
    const item = new ClipboardItem({ "image/png": readMediaPng(pictureUrl(media, asset)) });
    await focusedClipboard()
      .write([item])
      .then(
        () => void toastManager.add({ type: "success", title: gt`Image copied` }),
        (error: unknown) => report(gt`Could not copy the image`, error),
      );
  };

  const download = (asset: GameAssetEntry) => {
    if (!media) return;
    const url = studioMediaUrl(media, "file", asset.relativePath, asset.modifiedAt);
    const anchor = document.createElement("a");
    // The server names the file, so a video of any size saves without passing through memory.
    anchor.href = `${url}&download`;
    anchor.download = asset.name;
    anchor.click();
  };

  const deleteAsset = async (asset: GameAssetEntry, after?: () => void) => {
    const { name, relativePath } = asset;
    const confirmed = await readLocalApi()?.dialogs.confirm(
      gt`Delete ${{ name }}? This removes the file from the project.`,
      { variant: "destructive" },
    );
    if (!confirmed) return;
    const result = await remove({ environmentId, input: { cwd, relativePath } });
    if (result._tag === "Success") {
      onDeleted(asset);
      after?.();
    } else {
      toastManager.add({
        type: "error",
        title: gt`Could not delete the file`,
        description: formatEnvironmentQueryError(result.cause, m),
      });
    }
  };

  const menuItems = (asset: GameAssetEntry): ContextMenuItem<AssetAction>[] => {
    const review = reviews.get(asset.relativePath);
    const separated = (items: ContextMenuItem<AssetAction>[]) =>
      items.map((item, index) => (index === 0 ? { ...item, separatorBefore: true } : item));
    return [
      ...(canWrite
        ? [
            {
              id: "approve" as const,
              label: gt`Approve`,
              checked: review?.verdict === "approved",
            },
            {
              id: "request-changes" as const,
              label: gt`Needs changes`,
              checked: review?.verdict === "changes",
            },
            ...(review?.verdict
              ? [{ id: "clear-review" as const, label: gt`Clear the verdict` }]
              : []),
          ]
        : []),
      ...separated([
        ...(chat.onInsertText ? [{ id: "mention" as const, label: gt`Send to chat` }] : []),
        ...(chat.onAttachFile && asset.kind === "image"
          ? [{ id: "attach" as const, label: gt`Attach to chat` }]
          : []),
        ...(onAddToCanvas && canWrite
          ? [{ id: "add-to-canvas" as const, label: gt`Add to canvas` }]
          : []),
        ...(canChoose && !asset.sequence && (asset.kind === "image" || asset.kind === "video")
          ? [
              {
                id: "use-as-scene" as const,
                label:
                  asset.relativePath === scene
                    ? gt`Stop using behind the chats`
                    : gt`Use behind the chats`,
              },
            ]
          : []),
      ]),
      ...separated([
        ...files.buildItems({
          environmentId,
          filePath: asset.relativePath,
          workspaceRoot: cwd,
        }),
      ]),
      ...separated([
        ...(asset.kind === "image" && !asset.sequence
          ? [{ id: "copy-image" as const, label: gt`Copy image` }]
          : []),
        { id: "copy-path", label: gt`Copy path` },
        { id: "download", label: gt`Save a copy` },
      ]),
      ...(canWrite && !asset.sequence
        ? separated([{ id: "delete", label: gt`Delete`, destructive: true }])
        : []),
    ];
  };

  const showMenu = async (
    asset: GameAssetEntry,
    event: AssetMenuEvent,
    afterDelete?: () => void,
  ) => {
    event.preventDefault();
    const action = await readLocalApi()?.contextMenu.show(
      menuItems(asset),
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    switch (action) {
      case null:
      case undefined:
        return;
      case "approve":
        return void setVerdict([asset], "approved");
      case "request-changes":
        return void setVerdict([asset], "changes");
      case "clear-review":
        return void setVerdict([asset], null);
      case "mention":
        return sendToChat([asset]);
      case "attach":
        return attachToChat(asset);
      case "copy-image":
        return void copyImage(asset);
      case "copy-path":
        return void copyPath(asset);
      case "download":
        return download(asset);
      case "add-to-canvas":
        return onAddToCanvas?.(asset);
      case "use-as-scene":
        return void chooseScene({ pin: asset.relativePath === scene ? null : asset.relativePath });
      case "delete":
        return void deleteAsset(asset, afterDelete);
      default:
        return void files.activate(action, {
          environmentId,
          filePath: asset.relativePath,
          workspaceRoot: cwd,
        });
    }
  };

  return {
    canWrite,
    canSend: chat.onInsertText !== undefined,
    canAttach: chat.onAttachFile !== undefined,
    updateReview,
    setVerdict,
    sendToChat,
    deleteAsset,
    showMenu,
  };
}

export type AssetActions = ReturnType<typeof useAssetActions>;
