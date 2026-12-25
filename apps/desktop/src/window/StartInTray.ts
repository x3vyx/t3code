export const START_IN_TRAY_ARGUMENT = "--start-in-tray";

// Set by the tray; a window may only stay hidden while an icon exists to bring it back.
let trayActive = false;

export const setTrayActive = (active: boolean): void => {
  trayActive = active;
};

export const isTrayActive = (): boolean => trayActive;

export interface HiddenStart {
  readonly isPending: () => boolean;
  /** True once, for the automatic first reveal of a launch that should stay in the tray. */
  readonly take: (trayActive: boolean) => boolean;
  /** The user asked for the window before it finished loading, so the launch is no longer hidden. */
  readonly cancel: () => void;
}

export function makeHiddenStart(argv: readonly string[]): HiddenStart {
  let pending = argv.includes(START_IN_TRAY_ARGUMENT);
  return {
    isPending: () => pending,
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
