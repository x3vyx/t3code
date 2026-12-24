// oxlint-disable effecttsgo/node-builtin-import -- The check compares the times of every picture, sound and model of a project; one effect per file costs more than the read.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";

const NAMES = ["godot", "godot4", "Godot"];
const MAC_APP = "/Applications/Godot.app/Contents/MacOS/Godot";

/** The Godot of this computer: `GODOT`, then PATH. Null when there is none. */
export const findGodot = Effect.fn("godot.find")(function* () {
  const environment = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const candidates = [
    ...(environment.GODOT ? [environment.GODOT] : []),
    ...NAMES,
    ...(platform === "darwin" ? [MAC_APP] : []),
  ];
  for (const candidate of candidates) {
    const found = yield* resolveCommandPath(candidate).pipe(Effect.orElseSucceed(() => null));
    if (found !== null) return found;
  }
  return null;
});

/** What Godot copies into its cache before a game can load it. */
const IMPORTED =
  /\.(?:png|jpe?g|webp|svg|bmp|tga|exr|hdr|wav|ogg|mp3|glb|gltf|fbx|obj|dae|blend|ttf|otf|woff2?)$/iu;
const FOLDERS_AT_ONCE = 16;

const timeOf = (path: string) =>
  NodeFSP.stat(path).then(
    (info) => info.mtimeMs,
    () => undefined,
  );

/**
 * Whether the project holds files its cache does not. The editor imports them when it gets focus,
 * but a file an agent just wrote is missing from the game until something does the same.
 */
export async function needsImport(project: string, importedAt: number): Promise<boolean> {
  const cache = NodePath.join(project, ".godot", "imported");
  if ((await timeOf(cache)) === undefined) return true;
  let level = [""];
  while (level.length > 0) {
    const next: string[] = [];
    for (let start = 0; start < level.length; start += FOLDERS_AT_ONCE) {
      const stale = await Promise.all(
        level.slice(start, start + FOLDERS_AT_ONCE).map(async (folder) => {
          const directory = NodePath.join(project, folder);
          const entries = await NodeFSP.readdir(directory, { withFileTypes: true }).catch(() => []);
          const names = new Set(entries.map((entry) => entry.name));
          // Godot skips these too; the second is another project's folder.
          if (names.has(".gdignore") || (folder && names.has("project.godot"))) return false;
          for (const entry of entries) {
            const path = folder ? `${folder}/${entry.name}` : entry.name;
            if (entry.isDirectory()) {
              if (!entry.name.startsWith(".")) next.push(path);
              continue;
            }
            if (!IMPORTED.test(entry.name)) continue;
            const changed = await timeOf(NodePath.join(directory, entry.name));
            if (changed === undefined || changed <= importedAt) continue;
            if (!names.has(`${entry.name}.import`)) return true;
            const key = NodeCrypto.createHash("md5").update(`res://${path}`).digest("hex");
            const cached = await timeOf(NodePath.join(cache, `${entry.name}-${key}.md5`));
            // Without a stamp the project keeps this file as it is, and there is nothing to import.
            if (cached !== undefined && changed > cached) return true;
          }
          return false;
        }),
      );
      if (stale.includes(true)) return true;
    }
    level = next;
  }
  return false;
}
