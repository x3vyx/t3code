import * as Effect from "effect/Effect";
import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

export const START_IN_TRAY_ARGUMENT = "--start-in-tray";

/** Registers or removes the Windows sign-in entry that launches the app hidden. */
export const syncStartInTrayLoginItem = Effect.fn("desktop.startInTray.syncLoginItem")(function* (
  enabled: boolean,
) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  // An unpackaged run would register the bare Electron binary.
  if (environment.platform !== "win32" || !environment.isPackaged) return;
  Electron.app.setLoginItemSettings({ openAtLogin: enabled, args: [START_IN_TRAY_ARGUMENT] });
});

export interface HiddenStart {
  /** True once, for the automatic first reveal of a launch that should stay in the tray. */
  readonly take: (trayActive: boolean) => boolean;
  /** The user asked for the window before it finished loading, so the launch is no longer hidden. */
  readonly cancel: () => void;
}

export function makeHiddenStart(argv: readonly string[]): HiddenStart {
  let pending = argv.includes(START_IN_TRAY_ARGUMENT);
  return {
    // Without a tray icon nothing could bring a hidden window back.
    take: (trayActive) => {
      const hidden = pending && trayActive;
      pending = false;
      return hidden;
    },
    cancel: () => {
      pending = false;
    },
  };
}

export const hiddenStart = makeHiddenStart(process.argv);
