import { create } from "zustand";

import type { ChatCanvasMeasurements } from "./canvasStore";

/** Where the canvas lies in the window, for a chat that keeps to the middle of that. */
export interface WindowPlace {
  /** How much more of the window lies before the canvas than after it. */
  readonly lead: number;
  /** What the lead does while a panel gives the canvas one more pixel. */
  readonly leadPerPixel: -1 | 1;
}

type Measured = Pick<ChatCanvasMeasurements, "width" | "padding" | "maxChatWidth" | "windowPlace">;

export function measureWindowPlace(
  canvas: HTMLElement,
  transitions: ReadonlyArray<CSSTransition>,
): WindowPlace {
  const { left, right } = canvas.getBoundingClientRect();
  const { clientWidth } = canvas.ownerDocument.documentElement;
  const isSidebar = ({ effect }: CSSTransition) =>
    effect instanceof KeyframeEffect && effect.target?.matches('[data-slot="sidebar-gap"]');
  return { lead: left + right - clientWidth, leadPerPixel: transitions.some(isSidebar) ? -1 : 1 };
}

/** How much of the window an open panel takes after the chat. */
export const useWindowEnd = create(() => 0);

export function publishWindowEnd(chatRight: number | null) {
  const { clientWidth } = document.documentElement;
  useWindowEnd.setState(chatRight === null ? 0 : clientWidth - chatRight);
}

/** The end inset that puts the chat in the middle of the window, or as near as it fits. */
export const windowInset = ({ width, padding, maxChatWidth, windowPlace }: Measured) =>
  windowPlace ? Math.max(0, Math.min(windowPlace.lead, width - padding * 2 - maxChatWidth)) : 0;

/** The same for the live width, which the measured one trails by a frame. */
export const liveWindowInset = ({ width, padding, maxChatWidth, windowPlace }: Measured) =>
  windowPlace
    ? `clamp(0px, ${windowPlace.lead}px + (100% - ${width}px) * ${windowPlace.leadPerPixel}, 100% - ${padding * 2 + maxChatWidth}px)`
    : "0px";
