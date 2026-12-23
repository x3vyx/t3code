import { msg } from "gt-react";
import { Gamepad2, Images, ListChecks, Waypoints, Wrench } from "lucide-react";

import type { RightPanelKind } from "~/rightPanelStore";

export type StudioSurfaceKind = Extract<
  RightPanelKind,
  "studio-plan" | "assets" | "game-server" | "canvas" | "studio-tools"
>;

/** The Studio's tabs of the right panel. */
export const STUDIO_SURFACES = {
  "studio-plan": {
    // oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files
    label: "Plan",
    description: "See what the project needs, what is done and what your agents are making.",
    // oxlint-enable t3code/no-untranslated-copy
    icon: ListChecks,
    shortcut: "K",
  },
  assets: {
    label: msg("Assets"),
    description: msg("See the project's images, videos, sounds and 3D models."),
    icon: Images,
    shortcut: "I",
  },
  "game-server": {
    label: msg("Games"),
    description: msg("Run the project's games, pages and programs."),
    icon: Gamepad2,
    shortcut: "G",
  },
  canvas: {
    label: msg("Canvas"),
    description: msg("Follow what each request made, version by version, and add notes."),
    icon: Waypoints,
    shortcut: "C",
  },
  "studio-tools": {
    // oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files
    label: "Tools",
    description: "See the programs and AI models your agents can use on this computer.",
    // oxlint-enable t3code/no-untranslated-copy
    icon: Wrench,
    shortcut: "O",
  },
} as const;

const KINDS = [
  "studio-plan",
  "assets",
  "game-server",
  "canvas",
  "studio-tools",
] as const satisfies ReadonlyArray<StudioSurfaceKind>;

/** Entries for the panel's "add a tab" menus. Nothing without a project folder to look in. */
export const studioSurfaceActions = (onOpen: ((kind: StudioSurfaceKind) => void) | undefined) =>
  onOpen
    ? KINDS.map((kind) => ({
        ...STUDIO_SURFACES[kind],
        available: true,
        disabledReason: "",
        onClick: () => onOpen(kind),
      }))
    : [];

export function StudioSurfaceIcon({ kind }: { kind: StudioSurfaceKind }) {
  const { icon: Icon } = STUDIO_SURFACES[kind];
  return <Icon className="size-3 shrink-0" />;
}
