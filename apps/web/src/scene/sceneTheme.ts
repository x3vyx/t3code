import { GameStudioScene } from "@t3tools/contracts/gameStudio";
import {
  createVividThemeColors,
  mixThemeRgbColors,
  parseThemeColor,
  themeOklchToRgb,
  themeRgbToHexColor,
} from "@t3tools/shared/themeColors";
import type { ThemeColors, ThemeDefinition } from "@t3tools/shared/themePalettes";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";

export const SCENE_THEME_ID = "x3-studio";
const LOOK_STORAGE_KEY = "x3:scene-look";

const SceneLook = Schema.Struct({
  ...GameStudioScene.fields.colors.fields,
  dim: GameStudioScene.fields.dim,
});
type SceneLook = typeof SceneLook.Type;

/** Until a project shows its own, and for chats without one. */
export const FIRST_LOOK: SceneLook = { shade: "#040e12", lamp: "#f6b45c", glow: "#0e5a66", dim: 0 };

const NEUTRAL = { L: 0, C: 0, h: 0 };

/** Near-black surfaces in the hue of the picture's shadows, with its lamp on what is active. */
function sceneThemeColors({ shade, lamp }: Pick<SceneLook, "shade" | "lamp">): ThemeColors {
  const { C, h } = parseThemeColor(shade)?.color ?? NEUTRAL;
  const tone = (L: number, strength = 1) =>
    themeOklchToRgb({ L, C: Math.min(C, 0.05) * strength, h });
  const hex = (L: number, strength?: number) => themeRgbToHexColor(tone(L, strength));
  const lit = (amount: number) =>
    themeRgbToHexColor(
      mixThemeRgbColors(
        tone(0.155),
        themeOklchToRgb(parseThemeColor(lamp)?.color ?? NEUTRAL),
        amount,
      ),
    );
  const canvas = hex(0.155);
  const surface = hex(0.21, 1.2);
  const raised = hex(0.25, 1.4);
  const hover = hex(0.29, 1.5);
  const line = hex(0.31, 1.6);
  const text = hex(0.965, 0.1);
  const quiet = hex(0.79, 0.7);
  return {
    ...createVividThemeColors("dark", canvas, lamp),
    canvas,
    chrome: canvas,
    // The backdrop shows through the header.
    toolbar: "transparent",
    toolbarForeground: text,
    toolbarBorder: line,
    toolbarControl: raised,
    toolbarControlForeground: text,
    toolbarControlHover: hover,
    surface,
    surfaceRaised: raised,
    surfaceOverlay: surface,
    text,
    textMuted: quiet,
    border: line,
    input: hex(0.34, 1.6),
    focus: lamp,
    accent: lamp,
    accentForeground: canvas,
    secondary: raised,
    secondaryForeground: text,
    muted: surface,
    mutedForeground: quiet,
    placeholder: hex(0.66, 0.9),
    secondaryLabel: quiet,
    iconMuted: quiet,
    update: lamp,
    updateForeground: lamp,
    updateSurface: lit(0.16),
    accentSurface: hover,
    accentSurfaceForeground: text,
    messageSurface: lit(0.2),
    messageForeground: text,
    messageAction: lamp,
    messageActionForeground: canvas,
    messageActionHover: "#ffffff",
    codeBackground: hex(0.185, 1.1),
    codeForeground: text,
    sidebar: canvas,
    sidebarForeground: text,
    sidebarMutedForeground: quiet,
    sidebarControlSurface: raised,
    sidebarRowHover: raised,
    sidebarRowActive: lit(0.3),
    sidebarRowSelected: lit(0.2),
    sidebarBorder: line,
    terminalBackground: canvas,
    terminalForeground: text,
    terminalCursor: lamp,
  };
}

let shown: { readonly look: SceneLook; readonly colors: ThemeColors } | null = null;

const show = (look: SceneLook) => (shown = { look, colors: sceneThemeColors(look) });
const current = () => shown ?? show(readLocalStorageValue(LOOK_STORAGE_KEY, FIRST_LOOK, SceneLook));

/** What the last scene looked like, so the app starts in its colors. */
export const readSceneLook = () => current().look;

/** Whether the theme has other colors now. */
export function saveSceneLook(look: SceneLook) {
  const { shade, lamp, glow, dim } = current().look;
  if (look.shade === shade && look.lamp === lamp && look.glow === glow && look.dim === dim) {
    return false;
  }
  show(look);
  writeLocalStorageValue(LOOK_STORAGE_KEY, look, FIRST_LOOK, SceneLook);
  return true;
}

/** A theme whose colors are those of the scene behind the chats. */
export const SCENE_THEME: ThemeDefinition = {
  id: SCENE_THEME_ID,
  // oxlint-disable-next-line t3code/no-untranslated-copy -- the theme's name
  label: "X3 Studio",
  appearance: "dark",
  get colors() {
    return current().colors;
  },
};
