import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import { windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ProcessRunner from "../../processRunner.ts";
import { TOOL_RECIPES, type ToolRecipe } from "./catalog.ts";
import { expandPlace } from "./searchFolders.ts";

export interface FoundProgram {
  readonly recipe: ToolRecipe;
  readonly path?: string;
  readonly command?: string;
  readonly version?: string;
}

interface Installed {
  readonly name: string;
  readonly version?: string | undefined;
  readonly folder?: string | undefined;
  /** The program, when the list says which file that is. */
  readonly file?: string | undefined;
}

const UNINSTALL = String.raw`\Microsoft\Windows\CurrentVersion\Uninstall`;
const REGISTRY_KEYS = [
  String.raw`HKLM\SOFTWARE${UNINSTALL}`,
  String.raw`HKLM\SOFTWARE\WOW6432Node${UNINSTALL}`,
  String.raw`HKCU\SOFTWARE${UNINSTALL}`,
];

/** What a program prints, or nothing when it cannot run. */
const output = Effect.fn("installedPrograms.output")(function* (
  command: string,
  args: ReadonlyArray<string>,
) {
  const runner = yield* ProcessRunner.ProcessRunner;
  return yield* runner
    .run({
      command,
      args,
      timeout: "8 seconds",
      maxOutputBytes: 4 * 1024 * 1024,
      outputMode: "truncate",
    })
    .pipe(
      Effect.map(({ stdout }) => stdout),
      Effect.orElseSucceed(() => ""),
    );
});

/** `reg.exe` prints names in the console's own encoding, so what it could not spell is dropped. */
const spelled = (value: string | undefined) => (value && !value.includes("\uFFFD") ? value : "");
const UNINSTALLER = /[\\/](?:unins|setup)[^\\/]*$/iu;

function parseUninstallKeys(text: string): ReadonlyArray<Installed> {
  return text.split(/\r?\n(?=HKEY_)/u).flatMap((entry) => {
    const values = new Map(
      [...entry.matchAll(/^ {4}(\S.*?) {4}REG_(?:EXPAND_)?SZ {4}(.*)$/gmu)].map((match) => [
        match[1]!,
        match[2]!.trim(),
      ]),
    );
    const name = values.get("DisplayName");
    if (!name) return [];
    const icon = spelled(values.get("DisplayIcon"))
      .replace(/,-?\d+$/u, "")
      .replaceAll('"', "");
    return [
      {
        name,
        version: values.get("DisplayVersion") || undefined,
        folder: spelled(values.get("InstallLocation")).replaceAll('"', "") || undefined,
        file: /\.exe$/iu.test(icon) && !UNINSTALLER.test(icon) ? icon : undefined,
      },
    ];
  });
}

const windowsPrograms = Effect.gen(function* () {
  const environment = yield* HostProcess.Environment;
  const texts = yield* Effect.forEach(
    REGISTRY_KEYS,
    (key) => output(windowsSystem32Path(environment, "reg.exe"), ["query", key, "/s"]),
    { concurrency: "unbounded" },
  );
  return texts.flatMap(parseUninstallKeys);
});

const macPrograms = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const list = (folder: string) =>
    fs.readDirectory(folder).pipe(
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
      Effect.map((names) => names.map((name) => path.join(folder, name))),
    );
  const found: Installed[] = [];
  for (const folder of ["/Applications", path.join(home, "Applications")]) {
    for (const entry of yield* list(folder)) {
      // Larger programs come in a folder of their own.
      const programs = entry.endsWith(".app") ? [entry] : yield* list(entry);
      for (const program of programs) {
        if (!program.endsWith(".app")) continue;
        found.push({ name: path.basename(program, ".app"), file: program });
      }
    }
  }
  return found;
});

const LINUX_ENTRIES = [
  "/usr/share/applications",
  "/usr/local/share/applications",
  "/var/lib/flatpak/exports/share/applications",
  "/var/lib/snapd/desktop/applications",
];

const linuxPrograms = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const local = [".local/share/applications", ".local/share/flatpak/exports/share/applications"];
  const files = yield* Effect.forEach(
    [...LINUX_ENTRIES, ...local.map((folder) => path.join(home, folder))],
    (folder) =>
      fs.readDirectory(folder).pipe(
        Effect.orElseSucceed((): ReadonlyArray<string> => []),
        Effect.map((names) =>
          names.filter((name) => name.endsWith(".desktop")).map((name) => path.join(folder, name)),
        ),
      ),
  );
  const entries = yield* Effect.forEach(
    files.flat(),
    (file) => fs.readFileString(file).pipe(Effect.orElseSucceed(() => "")),
    { concurrency: 8 },
  );
  return entries.flatMap((text): ReadonlyArray<Installed> => {
    const name = /^Name=(.+)$/mu.exec(text)?.[1]?.trim();
    const file = /^Exec="?([^"\s]+)/mu.exec(text)?.[1];
    return name ? [{ name, file: file?.startsWith("/") ? file : undefined }] : [];
  });
});

/** Everything installed on this computer, for matching only: what is not a tool stays here. */
const installedPrograms = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  return yield* platform === "win32"
    ? windowsPrograms
    : platform === "darwin"
      ? macPrograms
      : linuxPrograms;
});

/** `5.3.1` and `4.8.stable.steam.0123abc` both start with the part people know. */
const versionIn = (text: string) =>
  /(?<![\w.])v?(\d+(?:\.\d+){1,3})(?![\w])/u.exec(text)?.[1] ??
  /(?<![\w.])v?(\d+\.\d+)/u.exec(text)?.[1];

/** A short script on the PATH can stand for a program that is somewhere else. */
const LAUNCHER = /\.(?:cmd|bat)$/iu;
const STARTED_PROGRAM = /"([a-z]:\\[^"%\r\n]+\.exe)"/iu;

const behindLauncher = Effect.fn("installedPrograms.behindLauncher")(function* (file: string) {
  if (!LAUNCHER.test(file)) return file;
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
  const program = STARTED_PROGRAM.exec(text)?.[1];
  if (!program) return file;
  const isThere = yield* fs.exists(program).pipe(Effect.orElseSucceed(() => false));
  return isThere ? program : file;
});

/** The programs an installer, the PATH or a well-known folder says are here. */
export const findPrograms = Effect.fn("installedPrograms.find")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const environment = yield* HostProcess.Environment;
  const installed = yield* installedPrograms;

  const fileIn = Effect.fnUntraced(function* (recipe: ToolRecipe, { folder, file }: Installed) {
    if (file && (!recipe.executable || recipe.executable.test(path.basename(file)))) return file;
    if (!folder || !recipe.executable) return undefined;
    for (const inside of [folder, path.join(folder, "bin")]) {
      const names = yield* fs
        .readDirectory(inside)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      const name = names.find((candidate) => recipe.executable!.test(candidate));
      if (name) return path.join(inside, name);
    }
    return undefined;
  });

  return (yield* Effect.forEach(
    TOOL_RECIPES,
    Effect.fnUntraced(function* (recipe) {
      const listed = installed.filter(({ name }) => recipe.installed?.test(name));
      // Two versions can be installed; the newest is the one to use.
      const entry = listed.toSorted((a, b) =>
        (b.version ?? "").localeCompare(a.version ?? "", undefined, { numeric: true }),
      )[0];
      let command: string | undefined;
      let onPath: string | undefined;
      for (const name of recipe.commands ?? []) {
        const found = yield* resolveCommandPath(name).pipe(Effect.orElseSucceed(() => undefined));
        if (!found) continue;
        command = name;
        onPath = found;
        break;
      }
      const places = yield* Effect.forEach(recipe.places ?? [], (place) =>
        Effect.promise(() => expandPlace(place, environment)),
      );
      const [placed] = places
        .flat()
        .toSorted((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      if (!entry && !onPath && !placed) return null;
      const file =
        (entry && (yield* fileIn(recipe, entry))) ??
        placed ??
        (onPath && (yield* behindLauncher(onPath)));
      let version = entry?.version && versionIn(entry.version);
      if (!version && recipe.versionArguments && (onPath ?? file)) {
        version = versionIn(yield* output(onPath ?? file!, recipe.versionArguments));
      }
      return {
        recipe,
        ...(file ? { path: file } : {}),
        ...(command ? { command } : {}),
        ...(version ? { version } : {}),
      } satisfies FoundProgram;
    }),
    { concurrency: 4 },
  )).filter((program) => program !== null);
});

/** The graphics card, which decides what models can run here. */
export const findGraphics = Effect.fn("installedPrograms.findGraphics")(function* () {
  const platform = yield* HostProcess.Platform;
  if (platform === "darwin") {
    const chip = (yield* output("/usr/sbin/sysctl", ["-n", "machdep.cpu.brand_string"])).trim();
    return chip ? { gpu: chip } : {};
  }
  const command = yield* resolveCommandPath("nvidia-smi").pipe(
    Effect.orElseSucceed(() => undefined),
  );
  if (!command) return {};
  const text = yield* output(command, [
    "--query-gpu=name,memory.total",
    "--format=csv,noheader,nounits",
  ]);
  const [name, megabytes] = text.split(/\r?\n/u)[0]!.split(",");
  const memory = Number(megabytes);
  if (!name?.trim()) return {};
  return {
    gpu: name.trim().slice(0, 120),
    ...(memory > 0 ? { gpuMemoryBytes: Math.round(memory * 1024 * 1024) } : {}),
  };
});
