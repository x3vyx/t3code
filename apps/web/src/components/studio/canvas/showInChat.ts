import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { GameStoryMessage } from "@t3tools/contracts/gameStudio";

import { openThreadFindOnQuery } from "~/components/chat/threadFindStore";
import { uncoverChat } from "../uncoverChat";
import { findablePhrase } from "./storyText";

/** Takes the chat to a message. */
export function showInChat(
  threadRef: ScopedThreadRef,
  { messageId, text }: GameStoryMessage,
  view: Window,
) {
  uncoverChat(threadRef, view);
  openThreadFindOnQuery(scopedThreadKey(threadRef), {
    query: findablePhrase(text),
    start: { entryId: messageId, occurrence: 0 },
  });
}
