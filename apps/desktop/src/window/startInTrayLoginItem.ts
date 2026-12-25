import * as Effect from "effect/Effect";
import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { START_IN_TRAY_ARGUMENT } from "./StartInTray.ts";

/** Registers or removes the Windows sign-in entry that launches the app hidden. */
export const syncStartInTrayLoginItem = Effect.fn("desktop.startInTray.syncLoginItem")(function* (
  enabled: boolean,
) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  // An unpackaged run would register the bare Electron binary.
  if (environment.platform !== "win32" || !environment.isPackaged) return;
  Electron.app.setLoginItemSettings({ openAtLogin: enabled, args: [START_IN_TRAY_ARGUMENT] });
});
