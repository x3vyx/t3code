import type { GameStoryResult, GameStoryStep } from "@t3tools/contracts/gameStudio";

import { typicalRatio } from "../assets/assetModel";
import type { Box, Point, Size } from "./geometry";
import { plainText, replyText } from "./storyText";
import { countLines } from "./textLines";

export const CARD_WIDTH = 340;
const PADDING = 12;
const GAP = 8;
const INNER = CARD_WIDTH - 2 * PADDING;
const HEADER = 20;
const ASK_LINE = 20;
const REPLY_LINE = 16;
const TILE_GAP = 6;
const ATTACHMENT = 40;
const SOUND = 48;
const MAX_SOUNDS = 5;
const FOOTER = 16;

export interface Lines extends Box {
  readonly lines: number;
}

export interface TileBox extends Box {
  /** Which of the step's results it shows. */
  readonly result: number;
}

/** What a step's card shows, and where. Lengths count from the card's corner. */
export interface StepCard extends Size {
  readonly step: GameStoryStep;
  readonly ask: Lines & { readonly text: string };
  readonly reply: Lines & { readonly text: string };
  readonly header: Box;
  readonly attachments: Box;
  readonly tiles: ReadonlyArray<TileBox>;
  readonly sounds: ReadonlyArray<TileBox>;
  /** How many more results there are than the card has room for. */
  readonly hidden: number;
  readonly footer: Box;
}

/** Columns and rows for a number of pictures of about one shape, so that none gets tiny. */
function gridFor(count: number, ratio: number) {
  const tall = ratio < 0.85;
  const wide = ratio > 1.3;
  const columns = wide
    ? count <= 2
      ? count
      : count <= 6
        ? 2
        : 3
    : count <= 3
      ? count
      : count === 4
        ? tall
          ? 4
          : 2
        : count <= 6
          ? 3
          : 4;
  return { columns, rows: Math.min(wide ? 3 : 2, Math.ceil(count / columns)) };
}

/** One tall or square picture stands beside the words, which would leave its side empty. */
const isBeside = (count: number, ratio: number) => count === 1 && ratio < 1.15;

function describeStep(step: GameStoryStep, fontFamily: string): StepCard {
  const count = (text: string, size: number, width: number, most: number) =>
    countLines(text, `${size}px ${fontFamily}`, width, most);
  const indexed = step.results.map((result, index) => ({ result, index }));
  const pictures = indexed.filter(({ result }) => result.asset.kind !== "audio");
  const sounds = indexed.filter(({ result }) => result.asset.kind === "audio");
  const ratio = Math.min(2.4, typicalRatio(pictures.map(({ result }) => result.asset)));
  const askText = plainText(step.ask?.text ?? "");
  const replied = replyText(step.reply);
  const attached = step.ask?.attachments.length ? ATTACHMENT : 0;
  const header = { x: PADDING, y: PADDING, width: INNER, height: HEADER };
  const top = PADDING + HEADER + GAP / 2;

  const beside = isBeside(pictures.length, ratio);
  const pictureWidth = ratio < 0.85 ? 132 : 156;
  const x = beside ? PADDING + pictureWidth + PADDING : PADDING;
  const width = CARD_WIDTH - PADDING - x;
  let y = top;
  const place = (height: number, after = GAP): Box => {
    const box = { x, y, width, height };
    if (height > 0) y += height + after;
    return box;
  };

  const besideHeight = beside ? pictureWidth / ratio : 0;
  const room = besideHeight - (attached ? attached + GAP : 0);
  const askLines = count(askText, 14, width, beside ? Math.max(3, Math.floor(room / ASK_LINE)) : 4);
  const ask = { ...place(askLines * ASK_LINE), lines: askLines, text: askText };
  const attachments = place(attached);
  // Beside a picture the reply takes what is left. Pictures below the words speak for themselves.
  const replyRoom = beside
    ? Math.floor((top + besideHeight - y) / REPLY_LINE)
    : step.results.length > 0
      ? 0
      : 3;
  const replyLines = replyRoom > 0 ? count(replied, 12, width, replyRoom) : 0;
  const reply = { ...place(replyLines * REPLY_LINE), lines: replyLines, text: replied };

  const tiles: TileBox[] = [];
  if (beside) {
    y = Math.max(y, top + besideHeight + GAP);
    tiles.push({
      x: PADDING,
      y: top,
      width: pictureWidth,
      height: besideHeight,
      result: pictures[0]!.index,
    });
  } else if (pictures.length > 0) {
    const { columns, rows } = gridFor(pictures.length, ratio);
    const tileWidth = (INNER - TILE_GAP * (columns - 1)) / columns;
    const tileHeight = tileWidth / ratio;
    for (const [at, { index }] of pictures.slice(0, columns * rows).entries()) {
      tiles.push({
        x: PADDING + (at % columns) * (tileWidth + TILE_GAP),
        y: y + Math.floor(at / columns) * (tileHeight + TILE_GAP),
        width: tileWidth,
        height: tileHeight,
        result: index,
      });
    }
    y += rows * (tileHeight + TILE_GAP) - TILE_GAP + GAP;
  }
  const rows = sounds.slice(0, MAX_SOUNDS).map(({ index }) => {
    const row = { x: PADDING / 2, y, width: CARD_WIDTH - PADDING, height: SOUND, result: index };
    y += SOUND;
    return row;
  });
  if (rows.length > 0) y += GAP;
  const hidden = step.results.length - tiles.length - rows.length;
  const footer = {
    x: PADDING,
    y,
    width: INNER,
    height: step.others > 0 || hidden > 0 ? FOOTER : 0,
  };
  if (footer.height > 0) y += FOOTER + GAP;
  return {
    step,
    ask,
    reply,
    header,
    attachments,
    tiles,
    sounds: rows,
    hidden,
    footer,
    width: CARD_WIDTH,
    height: Math.round(y - GAP + PADDING),
  };
}

interface Described {
  readonly fontFamily: string;
  readonly card: StepCard;
}
const described = new WeakMap<GameStoryStep, Described>();

/** A step that reads the same keeps its card, so nothing about it is drawn again. */
export function cardOf(step: GameStoryStep, fontFamily: string): StepCard {
  const known = described.get(step);
  if (known?.fontFamily === fontFamily) return known.card;
  const card = describeStep(step, fontFamily);
  described.set(step, { fontFamily, card });
  return card;
}

/** The result a line starts at: the one that was used, or the only one there is. */
function usedResult({ results }: GameStoryStep, result: number | null) {
  if (result !== null) return result;
  const made = results.flatMap(({ role }, index) => (role === "made" ? [index] : []));
  return made.length === 1 ? made[0]! : null;
}

/** Where a line leaves a card: under the result that was used. */
export function exitOf(card: StepCard, result: number | null): Point {
  const used = usedResult(card.step, result);
  const box = [...card.tiles, ...card.sounds].find((tile) => tile.result === used);
  return { x: box ? box.x + Math.min(box.width, 132) / 2 : card.width / 2, y: card.height };
}

/** Where a line enters a card: over the picture it leads to. */
export const entryOf = ({ tiles, width }: StepCard): Point => ({
  x: tiles.length === 1 ? tiles[0]!.x + tiles[0]!.width / 2 : width / 2,
  y: 0,
});

export const madeResults = ({ results }: GameStoryStep): ReadonlyArray<GameStoryResult> =>
  results.filter(({ role }) => role === "made");
