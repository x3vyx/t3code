import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import { makeHiddenStart, START_IN_TRAY_ARGUMENT } from "./StartInTray.ts";

describe("makeHiddenStart", () => {
  it("keeps the first reveal hidden once when launched at sign-in", () => {
    const hiddenStart = makeHiddenStart(["T3 Code.exe", START_IN_TRAY_ARGUMENT]);

    expect(hiddenStart.take(true)).toBe(true);
    expect(hiddenStart.take(true)).toBe(false);
  });

  it("shows the window on a normal launch", () => {
    expect(makeHiddenStart(["T3 Code.exe"]).take(true)).toBe(false);
  });

  it("shows the window when there is no tray icon to bring it back", () => {
    expect(makeHiddenStart([START_IN_TRAY_ARGUMENT]).take(false)).toBe(false);
  });

  it("shows the window when the user asked for it while it was loading", () => {
    const hiddenStart = makeHiddenStart([START_IN_TRAY_ARGUMENT]);

    hiddenStart.cancel();

    expect(hiddenStart.take(true)).toBe(false);
  });
});
