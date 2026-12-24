import { part, plural, useGT, useLocale } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { comparisonOf } from "./comparison";
import { overlaps, rem, type Box } from "./geometry";
import { StoryCard } from "./StoryCard";
import { COLUMN_GAP, LEVEL_GAP } from "./storyLayout";
import { pathThrough, type StoryLink, type StoryView, type StoryWork } from "./storyView";

const NO_PATH: ReadonlySet<string> = new Set();

/** The requests of a chat, each below the one it goes on from. */
export function StoryLayer({
  story,
  left,
  top,
  right,
  bottom,
  selected,
}: {
  story: StoryView;
  /** The part of the canvas that is drawn, in numbers, so that a small move draws nothing. */
  left: number;
  top: number;
  right: number;
  bottom: number;
  selected: string | null;
}) {
  const { boxes, cards, links, steps, works } = story;
  const area = { x: left, y: top, width: right - left, height: bottom - top };
  const path = selected !== null && cards.has(selected) ? pathThrough(story, selected) : NO_PATH;
  return (
    <>
      <StoryLines links={links} path={path} selected={selected} />
      {works.map((work) => (
        <WorkHeading key={work.id} work={work} />
      ))}
      {works.map(
        ({ levels, tops }) =>
          tops.length > 1 &&
          tops.map((id) => (
            <DayLabel
              key={id}
              box={boxes.get(id)!}
              gap={overLines(levels)}
              at={cards.get(id)!.step.startedAt}
            />
          )),
      )}
      {steps.map((step) => {
        const box = boxes.get(step.id)!;
        if (!overlaps(box, area)) return null;
        const comparison = comparisonOf(step, (id) => cards.get(id)?.step);
        return (
          <StoryCard
            key={step.id}
            card={cards.get(step.id)!}
            x={box.x}
            y={box.y}
            tone={step.id === selected ? "selected" : path.has(step.id) ? "related" : "plain"}
            before={comparison?.before}
            after={comparison?.after}
          />
        );
      })}
    </>
  );
}

/** They grow as the canvas is zoomed out, so that works can be told apart from far away. */
const TITLE_SIZE = "max(1.125rem, calc(0.8rem / var(--zoom)))";
const DETAIL_SIZE = "max(0.75rem, calc(0.7rem / var(--zoom)))";
const HEADING_GAP = rem(12);
/** Its width counts in the size of its text, so that a label with no room left can go. */
const label = "pointer-events-none @container absolute -translate-y-full";
/** The days stand over the lines that lead into the columns, and the title over the days. */
const overLines = (levels: number) => rem(30 + levels * LEVEL_GAP);

export function CanvasHeading({
  box,
  title,
  gap = HEADING_GAP,
  children,
}: {
  box: Pick<Box, "x" | "y" | "width">;
  title: string;
  gap?: string;
  children?: ReactNode;
}) {
  return (
    <header
      className={cn(label, "flex flex-col gap-0.5")}
      style={{
        left: rem(box.x),
        top: rem(box.y),
        width: rem(box.width),
        paddingBottom: gap,
        fontSize: DETAIL_SIZE,
      }}
    >
      <h3
        dir="auto"
        className="truncate leading-tight font-semibold @max-[4em]:hidden"
        style={{ fontSize: TITLE_SIZE }}
      >
        {title}
      </h3>
      <p className="truncate leading-tight text-muted-foreground tabular-nums @max-[11em]:hidden">
        {children}
      </p>
    </header>
  );
}

const isThisYear = (at: Date) => at.getFullYear() === new Date().getFullYear();

/** One day, or the days from one to another, with the year when it is not this one. */
function useDays() {
  const locale = useLocale();
  return (from: string, to = from) => {
    const [first, last] = [new Date(from), new Date(to)];
    return new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      ...(isThisYear(first) && isThisYear(last) ? {} : { year: "numeric" }),
    }).formatRange(first, last);
  };
}

function WorkHeading({
  work: { box, first, last, levels, steps, title, tops },
}: {
  work: StoryWork;
}) {
  const gt = useGT();
  const days = useDays();
  const count = steps.length;
  return (
    <CanvasHeading
      box={{ ...box, width: box.width + 96 }}
      title={title}
      gap={tops.length > 1 ? `calc(${overLines(levels)} + 1.6 * ${DETAIL_SIZE})` : HEADING_GAP}
    >
      {gt`${plural(
        { count },
        {
          one: part`${{ count }} request`,
          other: part`${{ count }} requests`,
        },
      )}`}
      {" · "}
      {days(first.startedAt, last.startedAt)}
    </CanvasHeading>
  );
}

/** The day a column of a long work begins on. */
function DayLabel({ box, gap, at }: { box: Box; gap: string; at: string }) {
  const days = useDays();
  return (
    <div
      className={label}
      style={{
        left: rem(box.x),
        top: rem(box.y),
        width: rem(box.width + COLUMN_GAP - 8),
        paddingBottom: gap,
        fontSize: DETAIL_SIZE,
      }}
    >
      <p className="truncate leading-tight text-muted-foreground tabular-nums @max-[5em]:hidden">
        {days(at)}
      </p>
    </div>
  );
}

function StoryLines({
  links,
  path,
  selected,
}: {
  links: ReadonlyArray<StoryLink>;
  path: ReadonlySet<string>;
  selected: string | null;
}) {
  const main = links.filter((link) => link.main);
  const isLit = ({ from, to }: StoryLink) => path.has(from) && path.has(to);
  // What else it used would hide what it goes on from, and shows when it is asked about.
  const used = links.filter(
    (link) => !link.main && (link.from === selected || link.to === selected),
  );
  return (
    <CanvasLines>
      <Lines links={main.filter((link) => !isLit(link))} className="text-muted-foreground/60" />
      <Lines links={main.filter(isLit)} className="text-primary" />
      <Lines links={used} className="text-primary" dashed />
    </CanvasLines>
  );
}

/** Its units are the canvas's own, whatever the font size. The lines pass behind the cards. */
export function CanvasLines({ onTop = false, children }: { onTop?: boolean; children: ReactNode }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={cn(
        "pointer-events-none absolute top-0 left-0 size-4 overflow-visible",
        !onTop && "-z-1",
      )}
    >
      {children}
    </svg>
  );
}

/** As wide on screen when the canvas is far away as when it is near. */
export const lineWidth = "[stroke-width:max(2px,calc(1.5px/var(--zoom)))]";

function Lines({
  links,
  className,
  dashed = false,
}: {
  links: ReadonlyArray<StoryLink>;
  className: string;
  dashed?: boolean;
}) {
  if (links.length === 0) return null;
  return (
    <g className={className} fill="none">
      <path
        d={links.map(({ path }) => path).join("")}
        stroke="currentColor"
        strokeLinecap="round"
        strokeDasharray={dashed ? "1 7" : undefined}
        className={lineWidth}
      />
      <path
        d={links.map(({ end: { x, y } }) => `M${x - 5} ${y - 9}h10L${x} ${y - 1}Z`).join("")}
        fill="currentColor"
      />
    </g>
  );
}
