import type {
  GameCanvasEdge,
  GameCanvasNode,
  GameCanvasNoteNode,
  GameStoryStep,
} from "@t3tools/contracts/gameStudio";

import { madeResults, type StepCard } from "./stepCard";

const MOST_MENTIONS = 3;

/** The files a request made, or the folder they are in when there are many. */
export function mentionsOf(step: GameStoryStep): string {
  const files = madeResults(step).flatMap(({ asset, mediaUrl }) => (mediaUrl ? [] : [asset]));
  const directory = files[0]?.directory;
  if (
    files.length > MOST_MENTIONS &&
    directory &&
    files.every((asset) => asset.directory === directory)
  ) {
    return `@${directory}/`;
  }
  return files
    .slice(0, MOST_MENTIONS)
    .map(({ relativePath }) => `@${relativePath}`)
    .join(" ");
}

/** What a note says, and about which files: those it is connected to, or those of its request. */
export function noteMessage(
  note: GameCanvasNoteNode,
  nodes: ReadonlyArray<GameCanvasNode>,
  edges: ReadonlyArray<GameCanvasEdge>,
  cards: ReadonlyMap<string, StepCard>,
): string {
  const text = [note.title, note.body].filter(Boolean).join("\n");
  const connected = new Set(
    edges.flatMap(({ fromNodeId, toNodeId }) =>
      fromNodeId === note.id ? [toNodeId] : toNodeId === note.id ? [fromNodeId] : [],
    ),
  );
  const files = nodes.flatMap((node) =>
    node.kind === "asset" && connected.has(node.id) ? [`@${node.relativePath}`] : [],
  );
  const step = note.anchorId === undefined ? undefined : cards.get(note.anchorId)?.step;
  const about = files.length > 0 ? files.join(" ") : step ? mentionsOf(step) : "";
  return about ? `${about}: ${text}` : text;
}
