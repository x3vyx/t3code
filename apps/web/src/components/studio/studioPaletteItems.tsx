import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import { useRightPanelStore } from "~/rightPanelStore";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../CommandPalette.logic";
import { STUDIO_SURFACES } from "./studioSurfaces";

const ROWS = [
  {
    kind: "studio-plan",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-only copy stays out of the translation files
    title: "Show plan",
    searchTerms: [
      "plan",
      "kanban",
      "board",
      "roadmap",
      "to do",
      "progress",
      "missing",
      "needs",
      "studio",
    ],
  },
  {
    kind: "assets",
    title: msg("Show assets"),
    searchTerms: [
      "assets",
      "images",
      "videos",
      "sounds",
      "audio",
      "media",
      "models",
      "3d",
      "studio",
    ],
  },
  {
    kind: "game-server",
    title: msg("Show games"),
    searchTerms: ["games", "play", "run", "godot", "preview", "dev server", "live", "studio"],
  },
  {
    kind: "canvas",
    title: msg("Show canvas"),
    searchTerms: [
      "canvas",
      "board",
      "moodboard",
      "steps",
      "versions",
      "history",
      "notes",
      "studio",
    ],
  },
  {
    kind: "studio-tools",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-only copy stays out of the translation files
    title: "Show tools",
    searchTerms: ["tools", "programs", "software", "ai models", "blender", "mcp", "studio"],
  },
] as const;

/** The Studio's panels, for the chat on screen. */
export const studioPaletteItems = (
  threadRef: ScopedThreadRef,
  resolve: MessageResolver,
): CommandPaletteActionItem[] =>
  ROWS.map(({ kind, title, searchTerms }) => {
    const { icon: Icon } = STUDIO_SURFACES[kind];
    return {
      kind: "action",
      value: `action:studio-${kind}`,
      searchTerms,
      title: resolve(title),
      icon: <Icon className={ITEM_ICON_CLASS} />,
      run: async () => {
        useRightPanelStore.getState().open(threadRef, kind);
      },
    };
  });
