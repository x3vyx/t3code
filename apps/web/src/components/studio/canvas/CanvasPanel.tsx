import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";

import { toastManager } from "~/components/ui/toast";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { readLocalApi } from "~/localApi";
import {
  gameStudioEnvironment as studio,
  resolveAssetImportDir,
  useStudioLibrary,
} from "~/state/gameStudio";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { SoundPlayer } from "../assets/soundPlayer";
import { StudioContext, type StudioContextValue } from "../assets/studioContext";
import { useAssetActions, type StudioChat } from "../assets/useAssetActions";
import { CanvasBoard } from "./CanvasBoard";
import { BoardDialog, CanvasOverlay, type Overlay } from "./CanvasOverlay";
import { STORY_BOARD } from "./CanvasToolbar";

const NOTHING_OPENED: ReadonlySet<string> = new Set();
const NOTHING_SELECTED: ReadonlyMap<string, GameAssetEntry> = new Map();

/** By chat. The panel unmounts with every other tab, and should come back as it was. */
const useChosenBoards = create<Readonly<Record<string, string>>>(() => ({}));

export interface CanvasPanelProps {
  environmentId: EnvironmentId;
  cwd: string;
  threadRef: ScopedThreadRef;
  chat: StudioChat;
  /** A file to put on the canvas once it is loaded. */
  pendingAssetDrop?: GameAssetEntry | null;
  onConsumePendingAssetDrop?: (() => void) | undefined;
}

export function CanvasPanel(props: CanvasPanelProps) {
  const place = `${scopedThreadKey(props.threadRef)}\0${props.cwd}`;
  return <Canvas key={place} place={place} {...props} />;
}

function Canvas({ place, ...props }: CanvasPanelProps & { place: string }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, cwd, chat } = props;
  const [sounds] = useState(() => new SoundPlayer());
  const { library } = useStudioLibrary(environmentId, cwd);
  const { config, media, reviews, revision } = library;
  const actions = useAssetActions({
    environmentId,
    cwd,
    media,
    scene: config.scene,
    reviews,
    chat,
    onDeleted: () => undefined,
  });
  const view = useOwnerWindow();
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  /** The keys work in what opens, and in the canvas again once that is closed. */
  const showOverlay = (next: Overlay | null) => {
    sounds.stop();
    if (!overlay) {
      const { activeElement } = view.document;
      opener.current = activeElement instanceof HTMLElement ? activeElement : null;
      opener.current?.blur();
    }
    flushSync(() => setOverlay(next));
    if (!next) opener.current?.focus({ preventScroll: true });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Leaving the panel ends what it plays.
  useEffect(() => () => sounds.stop(), [sounds]);

  const boardId = useChosenBoards((chosen) => chosen[place] ?? STORY_BOARD);
  const list = useEnvironmentQuery(studio.listCanvasBoards({ environmentId, input: { cwd } }));
  const boards = (list.data?.boards ?? []).filter(({ id }) => id !== STORY_BOARD);
  const title = boards.find(({ id }) => id === boardId)?.title ?? null;
  const [naming, setNaming] = useState<"new" | "rename" | null>(null);
  const create = useAtomCommand(studio.createCanvasBoard, { reportFailure: false });
  const rename = useAtomCommand(studio.applyCanvasOps, { reportFailure: false });
  const remove = useAtomCommand(studio.deleteCanvasBoard, { reportFailure: false });
  const canWrite = useAtomValue(studio.applyCanvasOps.permissionAtom(environmentId));
  const choose = (id: string) => useChosenBoards.setState({ [place]: id });

  const saveName = async (name: string) => {
    if (naming === "new") {
      const result = await create({ environmentId, input: { cwd, title: name } });
      if (result._tag === "Failure") return formatEnvironmentQueryError(result.cause, m);
      choose(result.value.board.id);
    } else {
      const ops = [{ op: "rename-board" as const, title: name }];
      const result = await rename({ environmentId, input: { cwd, boardId, ops } });
      if (result._tag === "Failure") return formatEnvironmentQueryError(result.cause, m);
    }
    list.refresh();
    return null;
  };
  const removeBoard = async () => {
    const confirmed = await readLocalApi()?.dialogs.confirm(
      gt`Delete the board ${{ name: title ?? "" }}? Its notes are deleted too, and its files stay in the project.`,
      { variant: "destructive" },
    );
    if (!confirmed) return;
    const result = await remove({ environmentId, input: { cwd, boardId } });
    if (result._tag === "Failure") {
      const description = formatEnvironmentQueryError(result.cause, m);
      toastManager.add({ type: "error", title: gt`Could not delete the board`, description });
      return;
    }
    choose(STORY_BOARD);
    list.refresh();
  };

  const context: StudioContextValue = {
    environmentId,
    cwd,
    media,
    reviews,
    sounds,
    // The canvas shows what is new by where it is.
    seenAt: Number.POSITIVE_INFINITY,
    opened: NOTHING_OPENED,
    pixelated: false,
    selected: NOTHING_SELECTED,
    onSelect: () => undefined,
    onContextMenu: (asset, event) => void actions.showMenu(asset, event),
  };
  return (
    <StudioContext value={context}>
      <section className="relative flex h-full min-h-0 flex-col bg-background text-sm">
        <div className="contents" inert={overlay !== null}>
          <CanvasBoard
            key={boardId}
            {...props}
            place={place}
            boardId={boardId}
            boards={boards}
            revision={revision}
            importDir={resolveAssetImportDir(library.config)}
            sendAsset={(asset) => actions.sendToChat([asset])}
            onOverlay={showOverlay}
            onBoard={choose}
            onBoardMenu={list.refresh}
            onNewBoard={() => setNaming("new")}
            onRenameBoard={() => setNaming("rename")}
            onDeleteBoard={() => void removeBoard()}
          />
        </div>
        {overlay && (
          <CanvasOverlay
            overlay={overlay}
            revision={revision}
            actions={actions}
            chat={chat}
            onChange={showOverlay}
          />
        )}
      </section>
      {naming && canWrite && (
        <BoardDialog
          title={naming === "new" ? null : title}
          onSave={saveName}
          onClose={() => setNaming(null)}
        />
      )}
    </StudioContext>
  );
}
