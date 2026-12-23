// oxlint-disable effecttsgo/node-builtin-import -- A chat's instructions are put together without a runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { StudioFolder } from "@t3tools/contracts/gameStudio";

import { describeSaidFolders, type SaidFolders } from "./folderOrder.ts";

const CONFIG_FILE = ".t3/game-studio.json";

const MAX_FOLDERS = 8;

/** A worktree has a file in place of the `.git` folder, which leads to the main checkout. */
function mainCheckout(cwd: string) {
  try {
    const pointer = NodeFS.readFileSync(NodePath.join(cwd, ".git"), "utf8");
    return /^gitdir: (.+)[\\/]\.git[\\/]worktrees[\\/]/u.exec(pointer)?.[1];
  } catch {
    return undefined;
  }
}

/** What someone said the folders hold. The app's own guesses can change with every new folder. */
function saidFolders(root: string): SaidFolders | undefined {
  try {
    const { assets } = JSON.parse(
      NodeFS.readFileSync(NodePath.join(root, CONFIG_FILE), "utf8"),
    ) as {
      readonly assets?: { readonly folders?: ReadonlyArray<StudioFolder> };
    };
    const said = (assets?.folders ?? []).filter(({ holds }) => holds !== undefined);
    if (said.length === 0) return undefined;
    const holding = Map.groupBy(said, ({ holds }) => holds!);
    return Object.fromEntries(
      [...holding].map(([holds, folders]) => [
        holds,
        folders
          .map(({ path }) => path)
          .toSorted()
          .slice(0, MAX_FOLDERS),
      ]),
    );
  } catch {
    return undefined;
  }
}

/** What a chat is told about its project, which is nothing until someone says what its folders hold. */
export function describeProject(cwd: string) {
  const checkout = mainCheckout(cwd);
  const roots = checkout === undefined ? [cwd] : [cwd, checkout];
  const said = roots.map(saidFolders).find((folders) => folders !== undefined);
  return said ? `<project_folders>\n${describeSaidFolders(said)}\n</project_folders>` : "";
}
