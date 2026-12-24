import { msg } from "gt-react";
import { Gamepad2, Images, Waypoints } from "lucide-react";

import type { RightPanelKind } from "~/rightPanelStore";

export type StudioSurfaceKind = Extract<RightPanelKind, "assets" | "game-server" | "canvas">;

/** The Studio's tabs of the right panel. */
export const STUDIO_SURFACES = {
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
} as const;

const KINDS = [
  "assets",
  "game-server",
  "canvas",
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
