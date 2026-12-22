import { getLocalStorageItem, setLocalStorageItem } from "../hooks/useLocalStorage";
import { setAppearanceMode, setTheme } from "../hooks/useTheme";
import { SCENE_THEME_ID } from "./sceneTheme";
import * as Schema from "effect/Schema";

const INTRODUCED_STORAGE_KEY = "x3:scene-introduced";

/** Turns this theme on once. What is chosen in Settings after that stays. */
export function introduceSceneTheme(): void {
  try {
    if (getLocalStorageItem(INTRODUCED_STORAGE_KEY, Schema.Boolean)) return;
    if (!setTheme(SCENE_THEME_ID) || !setAppearanceMode("dark")) return;
    setLocalStorageItem(INTRODUCED_STORAGE_KEY, true, Schema.Boolean);
  } catch (error) {
    console.error("Could not turn on the X3 Studio theme.", error);
  }
}
