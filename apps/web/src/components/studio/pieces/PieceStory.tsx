/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type {
  GameStudioPieceReadResult,
  GameStudioPieceStoryResult,
  StudioPieceStep,
} from "@t3tools/contracts/studioPieces";
import { MessageSquare, ScanSearch } from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { RelativeTime } from "~/components/RelativeTime";
import { Button, InlineButton } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { AssetThumbnail } from "../assets/AssetThumbnail";
import { useStudio } from "../assets/studioContext";
import { plainText } from "../canvas/storyText";
import { usePieces } from "./piecesContext";
import { counted, findOutPrompt } from "./piecesModel";

const LONG_ASK = 240;
const LONG_NOTES = 900;

function StoryStep({ step: { ask, chat, files, threadId } }: { step: StudioPieceStep }) {
  const { onOpen, onOpenChat } = usePieces();
  const [isWhole, setIsWhole] = useState(false);
  const text = plainText(ask.text);
  return (
    <li className="group/step relative flex flex-col gap-1.5 ps-5 pb-5 last:pb-0">
      <span
        aria-hidden
        className="absolute start-1 top-3 -bottom-1.5 w-px bg-border group-last/step:hidden"
      />
      <span
        aria-hidden
        className="absolute start-0 top-1.25 size-2.25 rounded-full border-2 border-info bg-background"
      />
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span className="shrink-0">
          {ask.by === "agent" ? "An agent asked" : "You asked"} <RelativeTime timestamp={ask.at} />
        </span>
        <span aria-hidden>·</span>
        <span className="min-w-0">
          <InlineButton
            tone="muted"
            className="max-w-full min-w-0 shrink"
            onClick={() => onOpenChat(threadId, ask)}
          >
            <MessageSquare aria-hidden className="me-1 size-3 shrink-0" />
            <span className="truncate" dir="auto">
              {plainText(chat)}
            </span>
          </InlineButton>
        </span>
      </div>
      <p dir="auto" className={cn("text-sm text-pretty wrap-anywhere", !isWhole && "line-clamp-4")}>
        {text}
      </p>
      {text.length > LONG_ASK && (
        <span className="self-start text-xs">
          <InlineButton tone="muted" onClick={() => setIsWhole(!isWhole)}>
            {isWhole ? "Show less" : "Show all of it"}
          </InlineButton>
        </span>
      )}
      {files.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {files.map((file) => (
            <button
              key={file.relativePath}
              type="button"
              data-small
              aria-label={`Open ${file.name}`}
              className="group/thumb relative h-12 w-20 cursor-pointer overflow-hidden rounded-md bg-foreground/5 outline-none -outline-offset-2 outline-ring focus-visible:outline-2"
              onClick={() => onOpen(file, { kind: "list", assets: files })}
            >
              <AssetThumbnail asset={file} fit="cover" width={80} />
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

/** Agents write these in Markdown, for the next one that makes something like it. */
function Notes({ text }: { text: string }) {
  const { environmentId, cwd } = useStudio();
  const { threadRef } = usePieces();
  const [isWhole, setIsWhole] = useState(false);
  const isLong = text.length > LONG_NOTES;
  return (
    <div className="flex flex-col items-start gap-1.5 rounded-xl border bg-card/60 p-3.5">
      <div className={cn("w-full min-w-0", isLong && !isWhole && "max-h-56 overflow-hidden")}>
        <ChatMarkdown
          text={text}
          cwd={cwd}
          environmentId={environmentId}
          threadRef={threadRef}
          isStreaming={false}
          headingLevelOffset={3}
        />
      </div>
      {isLong && (
        <span className="text-xs">
          <InlineButton tone="muted" onClick={() => setIsWhole(!isWhole)}>
            {isWhole ? "Show less" : "Show all notes"}
          </InlineButton>
        </span>
      )}
    </div>
  );
}

/** What was asked for on the way to a piece, and what it was made with. */
export function PieceStory({
  read,
  story,
}: {
  read: GameStudioPieceReadResult;
  /** Null until the chats were searched. */
  story: GameStudioPieceStoryResult | null;
}) {
  const { onAsk } = usePieces();
  const { notes } = read;
  const { steps = [], left = 0, madeWith = [] } = story ?? {};
  const isUnknown = story !== null && steps.length === 0 && !notes;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h3 className="text-sm font-semibold">How it was made</h3>
      {madeWith.length > 0 && (
        <p className="text-xs text-pretty">
          <span className="text-muted-foreground">Made with</span> {madeWith.join(", ")}
        </p>
      )}
      {notes && <Notes key={notes.relativePath} text={notes.text} />}
      {steps.length > 0 && (
        <ol>
          {steps.slice(0, 1).map((step) => (
            <StoryStep key={step.ask.messageId} step={step} />
          ))}
          {left > 0 && (
            <li className="relative ps-5 pb-5 text-xs text-muted-foreground">
              <span aria-hidden className="absolute start-1 top-0 -bottom-1.5 w-px bg-border" />
              {counted(left, "more request")} in between
            </li>
          )}
          {steps.slice(1).map((step) => (
            <StoryStep key={step.ask.messageId} step={step} />
          ))}
        </ol>
      )}
      {isUnknown && (
        <div className="flex flex-col items-start gap-2 rounded-xl border bg-card/60 p-3.5 text-xs">
          <p className="text-pretty text-muted-foreground">
            No chat in this project says how. An agent can find out from its files and scripts, and
            keep it here as notes.
          </p>
          {onAsk && (
            <Button size="xs" variant="outline" onClick={() => onAsk(findOutPrompt(read))}>
              <ScanSearch />
              Find out how it was made
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
