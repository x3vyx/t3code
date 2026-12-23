// oxlint-disable effecttsgo/node-builtin-import -- It needs the entry types of a few folders, which FileSystem does not return.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { StudioPlanKind } from "@t3tools/contracts/studioPlan";

import { isUnreadFolder } from "../mediaKinds.ts";

/** What the engines keep at the top of a game. */
const ENGINE =
  /^(?:project\.godot|ProjectSettings|game\.project|conf\.lua|.+\.(?:uproject|yyp|rpgproject))$/u;
const GAME_LIBRARY =
  /"(?:phaser|three|pixi\.js|babylonjs|@babylonjs\/core|kaplay|kaboom|excalibur|matter-js|playcanvas|cannon-es)"\s*:/u;
const GAME_NAME = /(?:^|[^\p{L}])(?:games?|jogos?|juegos?)(?:[^\p{L}]|$)/iu;
const APP_FILES = new Set([
  "package.json",
  "Cargo.toml",
  "go.mod",
  "pyproject.toml",
  "requirements.txt",
  "pubspec.yaml",
  "composer.json",
]);
const MAX_CHILDREN = 60;
/** Fewer than this say nothing about a project. */
const MIN_MEDIA = 4;
/** With this many, a folder is about its videos, whatever scripts it has. */
const MANY_VIDEOS = 20;

const entriesOf = (folder: string) =>
  NodeFSP.readdir(folder, { withFileTypes: true }).catch(() => []);

export async function guessKind(
  root: string,
  media: { readonly image: number; readonly video: number; readonly audio: number },
): Promise<StudioPlanKind | null> {
  const entries = await entriesOf(root);
  const names = new Set(entries.map(({ name }) => name));
  const children = entries
    .filter((entry) => entry.isDirectory() && !isUnreadFolder(entry.name))
    .slice(0, MAX_CHILDREN);
  const inside = await Promise.all(
    children.map(({ name }) => entriesOf(NodePath.join(root, name))),
  );
  if ([...entries, ...inside.flat()].some(({ name }) => ENGINE.test(name))) return "game";
  const manifest = names.has("package.json")
    ? await NodeFSP.readFile(NodePath.join(root, "package.json"), "utf8").catch(() => "")
    : "";
  if (GAME_LIBRARY.test(manifest) || GAME_NAME.test(NodePath.basename(root).replace(/\d+$/u, ""))) {
    return "game";
  }
  const { image, video, audio } = media;
  if (video >= MANY_VIDEOS) return "video";
  if (entries.some(({ name }) => APP_FILES.has(name))) return "app";
  if (Math.max(image, video, audio) < MIN_MEDIA) return null;
  if (video >= MIN_MEDIA) return "video";
  return audio > image ? "music" : "art";
}
