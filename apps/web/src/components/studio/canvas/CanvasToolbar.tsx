import type { GameStoryResult } from "@t3tools/contracts/gameStudio";
import { part, plural, useGT } from "gt-react";
import {
  ChevronDown,
  Frame,
  Gamepad2,
  ImageUp,
  ListTree,
  Pencil,
  Plus,
  Redo2,
  StickyNote,
  Trash2,
  Undo2,
} from "lucide-react";
import { useRef } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Popover, PopoverClose, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Tool } from "../StudioControls";
import type { StepCard } from "./stepCard";
import type { StoryWork } from "./storyView";
import { ResultThumbnail } from "./StoryTile";

export const STORY_BOARD = "main";

interface BoardChoice {
  readonly id: string;
  readonly title: string;
}

/** What goes on the canvas from the toolbar. */
export type Addition = "note" | "frame" | "game";

export function CanvasToolbar({
  boardId,
  boards,
  works,
  cards,
  writable,
  undo,
  redo,
  onBoard,
  onBoardMenu,
  onNewBoard,
  onRenameBoard,
  onDeleteBoard,
  onWork,
  onAdd,
  onAdded,
  onFiles,
}: {
  boardId: string;
  /** The boards besides the chat's own. */
  boards: ReadonlyArray<BoardChoice>;
  works: ReadonlyArray<StoryWork>;
  cards: ReadonlyMap<string, StepCard>;
  writable: boolean;
  undo: (() => void) | undefined;
  redo: (() => void) | undefined;
  onBoard: (id: string) => void;
  /** The list of boards opens. An agent may have made one since it was read. */
  onBoardMenu: () => void;
  onNewBoard: () => void;
  onRenameBoard: () => void;
  onDeleteBoard: () => void;
  onWork: (work: StoryWork) => void;
  onAdd: (addition: Addition) => void;
  /** Once the menu is gone, which had the focus. */
  onAdded: () => void;
  onFiles: (files: File[]) => void;
}) {
  const gt = useGT();
  const isStory = boardId === STORY_BOARD;
  return (
    <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1.5">
      <BoardMenu
        boardId={boardId}
        boards={boards}
        writable={writable}
        onBoard={onBoard}
        onOpen={onBoardMenu}
        onNew={onNewBoard}
        onRename={onRenameBoard}
        onDelete={onDeleteBoard}
      />
      {isStory && works.length > 1 && <WorksMenu works={works} cards={cards} onWork={onWork} />}
      <span className="min-w-0 flex-1" />
      {writable && (undo || redo) && (
        <>
          <Tool label={gt`Undo`} disabled={!undo} onClick={() => undo?.()}>
            <Undo2 />
          </Tool>
          <Tool label={gt`Redo`} disabled={!redo} onClick={() => redo?.()}>
            <Redo2 />
          </Tool>
        </>
      )}
      {writable && <AddMenu isStory={isStory} onAdd={onAdd} onAdded={onAdded} onFiles={onFiles} />}
    </div>
  );
}

function BoardMenu({
  boardId,
  boards,
  writable,
  onBoard,
  onOpen,
  onNew,
  onRename,
  onDelete,
}: {
  boardId: string;
  boards: ReadonlyArray<BoardChoice>;
  writable: boolean;
  onBoard: (id: string) => void;
  onOpen: () => void;
  onNew: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const gt = useGT();
  const thisChat = gt`This chat`;
  const title = boards.find(({ id }) => id === boardId)?.title ?? thisChat;
  return (
    <Menu onOpenChange={(open) => open && onOpen()}>
      <MenuTrigger
        render={<Button size="sm" variant="ghost" aria-label={gt`Board: ${{ title }}`} />}
      >
        <span dir="auto" className="max-w-40 truncate">
          {title}
        </span>
        <ChevronDown />
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup value={boardId} onValueChange={onBoard}>
          <MenuRadioItem value={STORY_BOARD} closeOnClick>
            {thisChat}
          </MenuRadioItem>
          {boards.map((board) => (
            <MenuRadioItem key={board.id} value={board.id} closeOnClick>
              <span dir="auto" className="block max-w-60 truncate">
                {board.title}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        {writable && (
          <>
            <MenuSeparator />
            <MenuItem onClick={onNew}>
              <Plus />
              {gt`New board…`}
            </MenuItem>
            {boardId !== STORY_BOARD && (
              <>
                <MenuItem onClick={onRename}>
                  <Pencil />
                  {gt`Rename…`}
                </MenuItem>
                <MenuItem variant="destructive" onClick={onDelete}>
                  <Trash2 />
                  {gt`Delete board`}
                </MenuItem>
              </>
            )}
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

/** The newest picture or video a work has to show. */
function pictureOf({ steps }: StoryWork, cards: ReadonlyMap<string, StepCard>) {
  for (const id of steps.toReversed()) {
    const { results } = cards.get(id)!.step;
    const picture = results.find(({ asset }) => asset.kind === "video" || asset.kind === "image");
    if (picture) return picture;
  }
  return null;
}

/** What the chat is about, one thing after another, to go to any of them. */
function WorksMenu({
  works,
  cards,
  onWork,
}: {
  works: ReadonlyArray<StoryWork>;
  cards: ReadonlyMap<string, StepCard>;
  onWork: (work: StoryWork) => void;
}) {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="ghost" />}>
        <ListTree />
        {gt({ context: "the things a chat is about" })`Topics`}
        <span className="text-muted-foreground tabular-nums">{works.length}</span>
      </PopoverTrigger>
      <PopoverPopup width="md" padding="compact" align="start">
        <ul className="grid max-h-[min(28rem,70vh)] gap-0.5 overflow-y-auto overscroll-contain">
          {works
            .toSorted((a, b) => b.last.ordinal - a.last.ordinal)
            .map((work) => (
              <li key={work.id}>
                <PopoverClose
                  render={
                    <button
                      type="button"
                      className="flex w-full cursor-pointer items-center gap-3 rounded-lg p-1.5 text-start outline-none hover:bg-accent focus-visible:bg-accent"
                      onClick={() => onWork(work)}
                    />
                  }
                >
                  <WorkPicture picture={pictureOf(work, cards)} />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span dir="auto" className="truncate text-sm">
                      {work.title}
                    </span>
                    <span className="truncate text-xs text-muted-foreground tabular-nums">
                      {gt`${plural(
                        { count: work.steps.length },
                        {
                          one: part`${{ count: work.steps.length }} request`,
                          other: part`${{ count: work.steps.length }} requests`,
                        },
                      )}`}
                      {" · "}
                      <RelativeTime timestamp={work.last.startedAt} />
                    </span>
                  </span>
                </PopoverClose>
              </li>
            ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}

function WorkPicture({ picture }: { picture: GameStoryResult | null }) {
  return (
    <span
      data-small
      className="group/thumb relative size-10 shrink-0 overflow-hidden rounded-md bg-foreground/5"
    >
      {picture && <ResultThumbnail result={picture} fit="cover" width={40} />}
    </span>
  );
}

function AddMenu({
  isStory,
  onAdd,
  onAdded,
  onFiles,
}: {
  isStory: boolean;
  onAdd: (addition: Addition) => void;
  onAdded: () => void;
  onFiles: (files: File[]) => void;
}) {
  const gt = useGT();
  const picker = useRef<HTMLInputElement>(null);
  const isAdded = useRef(false);
  const add = (addition: Addition) => {
    isAdded.current = true;
    onAdd(addition);
  };
  return (
    <Menu>
      <MenuTrigger render={<Button size="sm" variant="outline" />}>
        <Plus />
        {gt({ context: "verb, put something on the canvas" })`Add`}
      </MenuTrigger>
      <MenuPopup
        align="end"
        finalFocus={() => {
          if (!isAdded.current) return true;
          isAdded.current = false;
          onAdded();
          return false;
        }}
      >
        <MenuItem onClick={() => add("note")}>
          <StickyNote />
          {gt({ context: "a note someone wrote" })`Note`}
        </MenuItem>
        <MenuItem onClick={() => picker.current?.click()}>
          <ImageUp />
          {gt`Images, videos or sounds…`}
        </MenuItem>
        {!isStory && (
          <>
            <MenuItem onClick={() => add("frame")}>
              <Frame />
              {gt({ context: "a box that groups cards" })`Frame`}
            </MenuItem>
            <MenuItem onClick={() => add("game")}>
              <Gamepad2 />
              {gt`Game`}
            </MenuItem>
          </>
        )}
      </MenuPopup>
      <input
        ref={picker}
        hidden
        multiple
        type="file"
        accept="image/*,video/*,audio/*"
        onChange={(event) => {
          onFiles([...(event.currentTarget.files ?? [])]);
          event.currentTarget.value = "";
        }}
      />
    </Menu>
  );
}
