import type { Plugin } from "vite-plus";
import type { Rolldown } from "vite-plus/pack";

/**
 * What this fork is called. T3 Code's name and logo are not ours to publish under. The name is
 * swapped while the apps are built, so the source, its message keys and its tests stay as upstream
 * writes them.
 */
export const APP_NAME = "X3 Studio";

/** T3 Code stays the name of the project, its source, its team, its phone app and its data. */
const THIS_APP =
  /(?<!Enjoying |helps |Get |about )T3 Code(?! is open source| source code| collects| problem| app for iPhone| phone app| on your phone)/gu;
const withAppName = (text: string) => text.replace(THIS_APP, APP_NAME);

/** The key GT gives a message that is plain text. */
async function messageKey(source: string) {
  const text = new TextEncoder().encode(JSON.stringify({ dataFormat: "MESSAGE_TREE", source }));
  return Buffer.from(await crypto.subtle.digest("SHA-256", text))
    .toString("hex")
    .slice(0, 16);
}

const CATALOG = /[\\/]i18n[\\/]translations[\\/][^\\/]+\.json$/u;
/** Upstream's own look keeps its name beside ours in the list of themes. */
const THEMES = /[\\/]ThemePreviewCircles\.tsx$/u;

export function webAppName(): Plugin[] {
  return [
    {
      name: "x3:app-name-catalogs",
      apply: "build",
      enforce: "pre",
      transform: {
        filter: { id: CATALOG },
        async handler(code, id) {
          const file = id.replace(/[^\\/]+$/u, "en.json");
          const english = JSON.parse(await this.fs.readFile(file, { encoding: "utf8" }));
          const catalog = JSON.parse(code);
          for (const [key, source] of Object.entries(english)) {
            const before = JSON.stringify(source);
            // Only the English says whether a text is about this app.
            if (!(key in catalog) || withAppName(before) === before) continue;
            catalog[key] = JSON.parse(JSON.stringify(catalog[key]).replaceAll("T3 Code", APP_NAME));
            // Plain text gets its key while the app runs, from the English with the new name.
            if (typeof source === "string") {
              catalog[await messageKey(withAppName(source))] = catalog[key];
            }
          }
          return { code: JSON.stringify(catalog), map: null };
        },
      },
    },
    {
      name: "x3:app-name",
      apply: "build",
      // After the other message keys are made from the English.
      enforce: "post",
      transform: {
        filter: {
          id: { exclude: [/[\\/]node_modules[\\/]/u, CATALOG, THEMES] },
          code: "T3 Code",
        },
        handler: (code) => ({ code: withAppName(code), map: null }),
      },
      transformIndexHtml: withAppName,
    },
  ];
}

interface Swap {
  readonly file: RegExp;
  readonly from: string;
  readonly to: string;
}

const DESKTOP_SWAPS: ReadonlyArray<Swap> = [
  {
    file: /[\\/]app[\\/]DesktopEnvironment\.ts$/u,
    from: 'const APP_BASE_NAME = "T3 Code";',
    to: `const APP_BASE_NAME = "${APP_NAME}";`,
  },
  {
    file: /[\\/]app[\\/]DesktopEnvironment\.ts$/u,
    from: "displayName: `${APP_BASE_NAME} (${stageLabel})`,",
    to: "displayName: APP_BASE_NAME,",
  },
  // The desktop's messages get all their keys while it runs, so the name is swapped after that.
  {
    file: /[\\/]i18n[\\/]messages\.ts$/u,
    from: 'export { m, onLocaleChange } from "gt-i18n";',
    to: `import { m as resolve } from "gt-i18n";
export { onLocaleChange } from "gt-i18n";
export const m = (...message) => resolve(...message)?.replaceAll("T3 Code", "${APP_NAME}");`,
  },
];

/** What the server writes into the chats. The rest of its texts are for a terminal or an agent. */
const SERVER_SWAPS: ReadonlyArray<Swap> = [
  {
    file: /[\\/]orchestration-v2[\\/]RestartContinuation\.ts$/u,
    from: '"T3 Code restarted and ',
    to: `"${APP_NAME} restarted and `,
  },
];

const swapLines = (swaps: ReadonlyArray<Swap>): Rolldown.Plugin => ({
  name: "x3:app-name",
  transform: {
    filter: { id: swaps.map(({ file }) => file) },
    handler(code, id) {
      let result = code;
      for (const { file, from, to } of swaps) {
        if (!file.test(id)) continue;
        if (!result.includes(from)) this.warn(`${id} still says T3 Code: a line has changed.`);
        result = result.replaceAll(from, to);
      }
      return { code: result, map: null };
    },
  },
});

export const desktopAppName = () => swapLines(DESKTOP_SWAPS);
export const serverAppName = () => swapLines(SERVER_SWAPS);
