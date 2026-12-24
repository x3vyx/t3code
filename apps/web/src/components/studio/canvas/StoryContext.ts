import type { GameAssetEntry, GameStoryMessage } from "@t3tools/contracts/gameStudio";
import { createContext, use } from "react";

import type { StepCard } from "./stepCard";

/** What can be done with a step of the chat. A missing action is not available here. */
export interface StoryActions {
  readonly onOpen: (card: StepCard, result: number) => void;
  readonly onOpenOthers: (card: StepCard) => void;
  readonly onOpenAttachment: (url: string, name: string) => void;
  readonly onShowInChat: (message: GameStoryMessage) => void;
  readonly onContinue: ((card: StepCard) => void) | undefined;
  readonly onAddNote: ((card: StepCard) => void) | undefined;
  readonly onCompare: (before: GameAssetEntry, after: GameAssetEntry) => void;
}

export const StoryContext = createContext<StoryActions | null>(null);

export function useStoryActions(): StoryActions {
  const actions = use(StoryContext);
  if (!actions) throw new Error("Story cards need a StoryContext.");
  return actions;
}
