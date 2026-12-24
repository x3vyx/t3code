import { formatWorkingDurationLabel } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GameAssetEntry, GameStoryMessage } from "@t3tools/contracts/gameStudio";
import { part, plural, useGT, useMessages } from "gt-react";
import {
  Bot,
  CornerDownRight,
  File,
  MessageSquareText,
  MessagesSquare,
  SquareSplitHorizontal,
  StickyNote,
} from "lucide-react";
import { memo, useState, type CSSProperties, type ReactNode } from "react";

import { useAssetUrls } from "~/assets/assetUrls";
import { Badge } from "~/components/ui/badge";
import { Button, InlineButton } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatDayAwareTimestamp } from "~/timestampFormat";
import { SoundRow } from "../assets/SoundRow";
import { StudioContext, useStudio } from "../assets/studioContext";
import { placed, rem, type Box } from "./geometry";
import { madeResults, type StepCard } from "./stepCard";
import { useStoryActions } from "./StoryContext";
import { StoryTile, useResultMedia } from "./StoryTile";
import { plainText } from "./storyText";

const ATTACHMENTS_SHOWN = 5;

/** How a card stands out: selected, on the way to or from the one under the pointer, or neither. */
export type CardTone = "selected" | "related" | "plain";

interface StoryCardProps {
  readonly card: StepCard;
  readonly x: number;
  readonly y: number;
  readonly tone: CardTone;
  /** The version before this one and this one, where there are two to compare. */
  readonly before: GameAssetEntry | undefined;
  readonly after: GameAssetEntry | undefined;
}

/** One request of the chat with what came of it. A move of the canvas draws none of them again. */
export const StoryCard = memo(function StoryCard({
  card,
  x,
  y,
  tone,
  before,
  after,
}: StoryCardProps) {
  const { onOpen, onOpenOthers } = useStoryActions();
  /** Most cards never need their buttons, which would take longer to draw than all the rest. */
  const [isMet, setIsMet] = useState(false);
  const { step, ask, attachments, footer, hidden, reply, sounds, tiles } = card;
  const { results, others } = step;
  const lastTile = tiles.length - 1;
  return (
    <article
      data-step={step.id}
      data-selected={tone === "selected" || undefined}
      aria-label={ask.text || reply.text}
      className={cn(
        "group/step absolute rounded-xl border bg-card text-card-foreground shadow-sm/5",
        tone === "selected" && "border-primary ring-2 ring-primary/40",
        tone === "related" && "border-primary/60",
      )}
      style={placed({ x, y, width: card.width, height: card.height })}
      onPointerEnter={() => setIsMet(true)}
      onFocus={() => setIsMet(true)}
    >
      <CardHeader card={card} />
      <Clamped at={ask} className="text-sm">
        {ask.text}
      </Clamped>
      {step.ask && step.ask.attachments.length > 0 && (
        <Attachments box={attachments} message={step.ask} />
      )}
      <Clamped at={reply} className="text-xs text-muted-foreground">
        {reply.text}
      </Clamped>
      {tiles.map((tile, index) => (
        <StoryTile
          key={results[tile.result]!.asset.relativePath}
          result={results[tile.result]!}
          box={tile}
          more={index === lastTile && sounds.length === 0 ? hidden : 0}
          onOpen={() => onOpen(card, tile.result)}
        />
      ))}
      {sounds.map((row) => (
        <ResultSound key={row.result} card={card} row={row} />
      ))}
      {footer.height > 0 && (
        <footer
          className="absolute flex items-center gap-2 text-xs text-muted-foreground"
          style={placed(footer)}
        >
          <Others
            hidden={sounds.length > 0 ? hidden : 0}
            others={others}
            onOpenHidden={() => onOpen(card, sounds.at(-1)!.result)}
            onOpenOthers={() => onOpenOthers(card)}
          />
        </footer>
      )}
      {(isMet || tone === "selected") && <CardActions card={card} before={before} after={after} />}
    </article>
  );
});

function Clamped({
  at,
  className,
  children,
}: {
  at: StepCard["ask"];
  className: string;
  children: string;
}) {
  if (at.lines === 0) return null;
  return (
    <p
      dir="auto"
      className={cn("absolute line-clamp-(--lines) wrap-anywhere", className)}
      style={{ ...placed(at), "--lines": at.lines } as CSSProperties}
    >
      {children}
    </p>
  );
}

function CardHeader({ card }: { card: StepCard }) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { ask, changedFiles, endedAt, startedAt, state, talk } = card.step;
  const took = endedAt && state !== "live" ? Date.parse(endedAt) - Date.parse(startedAt) : null;
  const details = [
    formatDayAwareTimestamp(ask?.at ?? startedAt, timestampFormat, undefined, undefined, m),
    ...(took === null ? [] : [formatWorkingDurationLabel(took, m)]),
    ...(changedFiles > 0
      ? [
          gt`${plural(
            { count: changedFiles },
            {
              one: part`${{ count: changedFiles }} file changed`,
              other: part`${{ count: changedFiles }} files changed`,
            },
          )}`,
        ]
      : []),
  ];
  return (
    <header
      className="absolute flex items-center gap-1.5 text-xs text-muted-foreground"
      style={placed(card.header)}
    >
      {ask?.by === "agent" && (
        <SharedTooltipTrigger
          render={<span role="img" aria-label={gt`Asked by an agent`} />}
          label={gt`Asked by an agent`}
        >
          <Bot className="size-3.5" />
        </SharedTooltipTrigger>
      )}
      <span className="min-w-0 flex-1 truncate tabular-nums">{details.join(" · ")}</span>
      {talk.length > 0 && <Talk messages={talk} />}
      {state === "live" && (
        <Badge size="sm" variant="info">
          {gt`Working`}
        </Badge>
      )}
      {state === "failed" && (
        <Badge size="sm" variant="error">
          {gt`Failed`}
        </Badge>
      )}
      {state === "stopped" && (
        <Badge size="sm" variant="secondary">
          {gt`Stopped`}
        </Badge>
      )}
    </header>
  );
}

/** Messages that led to nothing of their own: answers, and what was added while it worked. */
function Talk({ messages }: { messages: ReadonlyArray<GameStoryMessage> }) {
  const gt = useGT();
  const m = useMessages();
  const { onShowInChat } = useStoryActions();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const label = gt`Other messages around this one: ${{ count: messages.length }}`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button size="micro" variant="ghost-muted" aria-label={label} title={label}>
            <MessagesSquare />
            {messages.length}
          </Button>
        }
      />
      <PopoverPopup width="md" padding="compact" align="end">
        <ul className="grid max-h-[min(28rem,70vh)] gap-0.5 overflow-y-auto overscroll-contain">
          {messages.map((message) => (
            <li key={message.messageId}>
              <button
                type="button"
                className="grid w-full cursor-pointer gap-0.5 rounded-md px-2 py-1.5 text-start outline-none hover:bg-accent focus-visible:bg-accent"
                onClick={() => onShowInChat(message)}
              >
                <span dir="auto" className="line-clamp-3 text-sm wrap-anywhere">
                  {plainText(message.text) ||
                    message.attachments.map(({ name }) => name).join(", ")}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatDayAwareTimestamp(message.at, timestampFormat, undefined, undefined, m)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}

/** What was sent along with the request. */
function Attachments({ box, message }: { box: Box; message: GameStoryMessage }) {
  const { environmentId } = useStudio();
  const shown = message.attachments.slice(0, ATTACHMENTS_SHOWN);
  const more = message.attachments.length - shown.length;
  return (
    <ul className="absolute flex gap-1.5" style={placed(box)}>
      <AttachedFiles environmentId={environmentId} files={shown} size={box.height} />
      {more > 0 && (
        <li className="self-center text-xs text-muted-foreground tabular-nums">+{more}</li>
      )}
    </ul>
  );
}

function AttachedFiles({
  environmentId,
  files,
  size,
}: {
  environmentId: EnvironmentId;
  files: GameStoryMessage["attachments"];
  size: number;
}) {
  const { onOpenAttachment } = useStoryActions();
  const urls = useAssetUrls(
    environmentId,
    files.map(({ id }) => ({ _tag: "attachment" as const, attachmentId: id })),
  );
  return files.map(({ id, name, mimeType }, index) => {
    const url = urls[index];
    const isPicture = mimeType.startsWith("image/");
    return (
      <li key={id} style={{ width: rem(size), height: rem(size) }}>
        <SharedTooltipTrigger
          render={
            isPicture && url ? (
              <button
                type="button"
                aria-label={name}
                className="size-full cursor-pointer overflow-hidden rounded-md bg-foreground/5 outline-none -outline-offset-2 outline-ring focus-visible:outline-2"
                onClick={() => onOpenAttachment(url, name)}
              />
            ) : (
              <span
                role="img"
                aria-label={name}
                className="grid size-full place-items-center rounded-md bg-foreground/5 text-muted-foreground"
              />
            )
          }
          label={name}
        >
          {isPicture && url ? (
            <img
              src={url}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              className="size-full object-cover"
            />
          ) : (
            <File className="size-4" />
          )}
        </SharedTooltipTrigger>
      </li>
    );
  });
}

function ResultSound({ card, row }: { card: StepCard; row: StepCard["sounds"][number] }) {
  const studio = useStudio();
  const { onOpen } = useStoryActions();
  const result = card.step.results[row.result]!;
  const media = useResultMedia(result);
  return (
    <div className="absolute" style={placed(row)} data-interactive>
      <StudioContext value={{ ...studio, media }}>
        <SoundRow
          asset={result.asset}
          width={row.width}
          onOpen={() => onOpen(card, row.result)}
          onSelect={() => undefined}
        />
      </StudioContext>
    </div>
  );
}

function Others({
  hidden,
  others,
  onOpenHidden,
  onOpenOthers,
}: {
  hidden: number;
  others: number;
  onOpenHidden: () => void;
  onOpenOthers: () => void;
}) {
  const gt = useGT();
  return (
    <>
      {hidden > 0 && (
        <InlineButton tone="muted" onClick={onOpenHidden}>
          {gt`${{ count: hidden }} more`}
        </InlineButton>
      )}
      {others > 0 && (
        <InlineButton tone="muted" onClick={onOpenOthers}>
          {gt`${plural(
            { count: others },
            {
              one: part`${{ count: others }} working file`,
              other: part`${{ count: others }} working files`,
            },
          )}`}
        </InlineButton>
      )}
    </>
  );
}

/** Kept to one size on screen, so they can be hit when the canvas is zoomed out. */
function CardActions({ card, before, after }: Pick<StoryCardProps, "card" | "before" | "after">) {
  const gt = useGT();
  const { onAddNote, onCompare, onContinue, onShowInChat } = useStoryActions();
  const { ask } = card.step;
  return (
    <div className="absolute end-1.5 top-1.5 flex origin-top-right scale-(--steady) gap-0.5 rounded-lg border bg-popover p-0.5 opacity-0 shadow-sm/10 group-hover/step:opacity-100 group-data-far/world:hidden group-data-selected/step:opacity-100 has-focus-visible:opacity-100 rtl:origin-top-left">
      {onContinue && madeResults(card.step).length > 0 && (
        <CardAction label={gt`Continue from this one`} onClick={() => onContinue(card)}>
          <CornerDownRight />
        </CardAction>
      )}
      {before && after && (
        <CardAction
          label={gt`Compare with the version before`}
          onClick={() => onCompare(before, after)}
        >
          <SquareSplitHorizontal />
        </CardAction>
      )}
      {onAddNote && (
        <CardAction label={gt`Add a note here`} onClick={() => onAddNote(card)}>
          <StickyNote />
        </CardAction>
      )}
      {ask && (
        <CardAction label={gt`Show in the chat`} onClick={() => onShowInChat(ask)}>
          <MessageSquareText />
        </CardAction>
      )}
    </div>
  );
}

function CardAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button size="icon-xs" variant="ghost" aria-label={label} onClick={onClick}>
          {children}
        </Button>
      }
      label={label}
    />
  );
}
