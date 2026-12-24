import { around, moved, overlaps, type Box, type Point, type Size } from "./geometry";

const ROW_GAP = 44;
export const COLUMN_GAP = 64;
const WORK_GAP = 128;
/** A longer chain goes on in the next column, like text in a newspaper. */
const TALLEST = 2_400;
/** What a branch needs below its first step, so that the next ones fit there too. */
const BRANCH_ROOM = 640;
/** Works stand side by side until their columns fill a shelf, so that all of them fit a screen. */
const SHELF_COLUMNS = 14;
/** Has room for the titles of the works below it, which grow as the canvas is zoomed out. */
const SHELF_GAP = 480;
/** How far apart lines are that pass over the columns side by side. */
export const LEVEL_GAP = 12;

export interface LayoutStep {
  readonly id: string;
  /** The day it began. A chain that is already long goes on in a new column with a new day. */
  readonly day: string;
  /** The steps it goes on from, the main one first. */
  readonly sources: ReadonlyArray<string>;
  readonly size: Size;
  /** What was put beside it. Lengths count from its corner. */
  readonly beside: ReadonlyArray<Box>;
}

/** Where a step's card is, with the free lane to the right of its column. */
export interface CardBox extends Box {
  readonly lane: number;
}

/**
 * How the line from what a step goes on from gets to it: down to the card below, straight to the
 * one beside it, or over the columns between them. Each of those that pass over the same columns
 * has a level of its own.
 */
export type Route = "below" | "beside" | { readonly level: number };

/** Steps that all go back to one request. */
export interface Work {
  readonly id: string;
  readonly steps: ReadonlyArray<string>;
  /** The first steps of the columns, those that begin beside an older step left out. */
  readonly tops: ReadonlyArray<string>;
  /** How many levels of lines pass over the columns. */
  readonly levels: number;
  readonly box: Box;
}

export interface StoryLayout {
  readonly cards: ReadonlyMap<string, CardBox>;
  readonly routes: ReadonlyMap<string, Route>;
  readonly works: ReadonlyArray<Work>;
  readonly box: Box | null;
}

interface Placed {
  readonly step: LayoutStep;
  readonly column: number;
  readonly y: number;
}

/** Steps of one work in columns, which later steps only add to. */
class Draft {
  readonly placed: Placed[] = [];
  readonly routes = new Map<string, Route>();
  columns = 0;
  /** Which columns the lines of each level pass over. */
  readonly levels: { readonly from: number; readonly to: number }[][] = [];

  start(step: LayoutStep): Placed {
    return this.put(step, 0, 0);
  }

  /** Below what it goes on from, beside it when that place is taken, or at the top of a new column. */
  add(step: LayoutStep, parent: Placed): Placed {
    const { height } = step.size;
    const y = below(parent, step.size);
    const isFree = this.isFree(parent.column, y, y + height);
    const isLong = y + height > TALLEST || (y > TALLEST / 2 && step.day !== parent.step.day);
    if (isFree && !isLong) {
      this.routes.set(step.id, "below");
      return this.put(step, parent.column, y);
    }
    const next = parent.column + 1;
    const beside = parent.y + parent.step.size.height + ROW_GAP;
    if (!isFree && this.isFree(next, beside, beside + Math.max(height, BRANCH_ROOM))) {
      this.routes.set(step.id, "beside");
      return this.put(step, next, beside);
    }
    const column = this.columns;
    this.routes.set(step.id, { level: column === next ? 0 : this.levelOver(next, column) });
    return this.put(step, column, 0);
  }

  private put(step: LayoutStep, column: number, y: number): Placed {
    const placed = { step, column, y };
    this.placed.push(placed);
    this.columns = Math.max(this.columns, column + 1);
    return placed;
  }

  private isFree(column: number, from: number, to: number) {
    return this.placed.every(
      (other) =>
        other.column !== column ||
        other.y >= to + ROW_GAP ||
        other.y + other.step.size.height + ROW_GAP <= from,
    );
  }

  private levelOver(from: number, to: number) {
    let level = this.levels.findIndex((lines) =>
      lines.every((line) => line.to < from || line.from > to),
    );
    if (level === -1) level = this.levels.push([]) - 1;
    this.levels[level]!.push({ from, to });
    return level + 1;
  }
}

/** Below a step, and below what was put there. */
function below({ step, y }: Placed, { width, height }: Size): number {
  let top = step.size.height + ROW_GAP;
  for (const note of step.beside.toSorted((a, b) => a.y - b.y)) {
    if (overlaps({ x: 0, y: top, width, height }, note)) top = note.y + note.height + ROW_GAP;
  }
  return y + top;
}

/**
 * Puts each work in columns of its own, in the order they began, with every step below or beside
 * the one it goes on from. A step's place in its work, and the shelf of the work, depend on earlier
 * steps alone, so that nothing jumps elsewhere as the chat goes on.
 */
export function layoutStory(steps: ReadonlyArray<LayoutStep>): StoryLayout {
  const known = new Map<string, { readonly placed: Placed; readonly draft: Draft }>();
  const shelves: Draft[][] = [];
  for (const step of steps) {
    const parent = step.sources.map((id) => known.get(id)).find((found) => found !== undefined);
    const draft = parent?.draft ?? new Draft();
    if (!parent) {
      const shelf = shelves.at(-1);
      const used = shelf?.reduce((sum, { columns }) => sum + columns, 0) ?? SHELF_COLUMNS;
      if (shelf && used < SHELF_COLUMNS) shelf.push(draft);
      else shelves.push([draft]);
    }
    known.set(step.id, {
      placed: parent ? draft.add(step, parent.placed) : draft.start(step),
      draft,
    });
  }

  const cards = new Map<string, CardBox>();
  const works: Work[] = [];
  let top = 0;
  for (const shelf of shelves) {
    let x = 0;
    let bottom = top;
    for (const { columns, levels, placed } of shelf) {
      for (let column = 0; column < columns; column++) {
        const own = placed.filter((each) => each.column === column);
        const beside = own.flatMap(({ step }) => step.beside);
        x -= Math.min(0, ...beside.map((note) => note.x));
        const right = Math.max(
          ...own.map(({ step }) => step.size.width),
          ...beside.map((note) => note.x + note.width),
        );
        const lane = x + right + COLUMN_GAP / 2;
        for (const { step, y } of own) {
          cards.set(step.id, { x, y: top + y, ...step.size, lane });
          const ends = step.beside.map((note) => note.y + note.height);
          bottom = Math.max(bottom, top + y + Math.max(step.size.height, ...ends));
        }
        x += right + COLUMN_GAP;
      }
      x += WORK_GAP - COLUMN_GAP;
      const ids = placed.map(({ step }) => step.id);
      works.push({
        id: ids[0]!,
        steps: ids,
        tops: placed.filter(({ y }) => y === 0).map(({ step }) => step.id),
        levels: levels.length,
        box: around(ids.map((id) => cards.get(id)!))!,
      });
    }
    top = bottom + SHELF_GAP;
  }
  const routes = new Map(shelves.flat().flatMap((draft) => [...draft.routes]));
  return { cards, routes, works, box: around(cards.values()) };
}

const CORNER = 14;
/** How near a line may come to the cards beside its lane. */
const LANE_SIDE = 8;

/** A line through right angles with round corners. */
function rounded(points: ReadonlyArray<Point>): string {
  const [first, ...rest] = points;
  let path = `M${first!.x} ${first!.y}`;
  let from = first!;
  for (const [at, corner] of rest.slice(0, -1).entries()) {
    const to = rest[at + 1]!;
    const toward = (end: Point) => {
      const length = Math.hypot(end.x - corner.x, end.y - corner.y);
      const share = length === 0 ? 0 : Math.min(CORNER, length / 2) / length;
      return `${corner.x + (end.x - corner.x) * share} ${corner.y + (end.y - corner.y) * share}`;
    };
    path += `L${toward(from)}Q${corner.x} ${corner.y} ${toward(to)}`;
    from = corner;
  }
  const last = rest.at(-1)!;
  return `${path}L${last.x} ${last.y}`;
}

/** The way from one card to another through the gaps between cards. */
export function linePath(
  from: CardBox,
  exit: Point,
  to: CardBox,
  entry: Point,
  route: Route,
): string {
  const start = moved(exit, from);
  if (route === "below") return rounded([start, { x: start.x, y: to.y }]);
  const end = moved(entry, to);
  const out = start.y + ROW_GAP / 2;
  if (route === "beside") {
    return rounded([start, { x: start.x, y: out }, { x: end.x, y: out }, end]);
  }
  const into = end.y - ROW_GAP / 2 - route.level * LEVEL_GAP;
  const lane = from.lane + Math.min(COLUMN_GAP / 2 - LANE_SIDE, route.level * LEVEL_GAP);
  return rounded([
    start,
    { x: start.x, y: out },
    { x: lane, y: out },
    { x: lane, y: into },
    { x: end.x, y: into },
    end,
  ]);
}
