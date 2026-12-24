import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  GamePlayCommand,
  GamePlayKind,
  GamePlayLogLine,
  GamePlayTarget,
} from "@t3tools/contracts/gameStudio";
import { msg, type Msg } from "gt-react";
import {
  AppWindow,
  FileTerminal,
  Gamepad2,
  Globe,
  type LucideIcon,
  SquareCode,
  SquareTerminal,
} from "lucide-react";

export const PLAY_KINDS: Record<
  GamePlayKind,
  { readonly label: string | Msg; readonly icon: LucideIcon }
> = {
  godot: { label: msg("Godot project"), icon: Gamepad2 },
  page: { label: msg("Web page"), icon: Globe },
  script: { label: msg("Dev server"), icon: SquareCode },
  program: { label: msg("Program"), icon: AppWindow },
  launcher: { label: msg("Launcher"), icon: FileTerminal },
  command: { label: msg("Command"), icon: SquareTerminal },
};

/** It opens a window on the computer it runs on, which another device cannot see. */
export const opensOwnWindow = ({ kind }: GamePlayTarget) =>
  kind === "godot" || kind === "program" || kind === "launcher";

/** Tells apart two games with the same name. */
export const playLocation = ({ kind, directory, command }: GamePlayTarget) =>
  kind === "godot"
    ? directory || "."
    : kind === "script" || kind === "command"
      ? [directory, command].filter(Boolean).join(" · ")
      : command;

/** The indented lines below a problem are its details. */
export const countProblems = (lines: ReadonlyArray<GamePlayLogLine>) =>
  lines.filter(({ level, text }) => level && !/^\s/u.test(text)).length;

const MAX_SENT_LINES = 60;
const MAX_SENT_LENGTH = 500;

/** What a game wrote, for the agent: only the problems when there are some. */
export function playReport(target: GamePlayTarget, lines: ReadonlyArray<GamePlayLogLine>) {
  const problems = lines.filter(({ level }) => level);
  const sent = (problems.length > 0 ? problems : lines).slice(-MAX_SENT_LINES);
  const what = problems.length > 0 ? "problems" : "output";
  return [
    `The ${what} of "${target.name}" (\`${target.command}\`):`,
    "```text",
    ...sent.map(({ text }) => text.slice(0, MAX_SENT_LENGTH).replaceAll("```", "'''")),
    "```",
  ].join("\n");
}

/** The id the server gives a saved command in the list. */
export const commandTargetId = ({ name }: GamePlayCommand) => `command:${name}`;

const recentKey = (environmentId: EnvironmentId, cwd: string) =>
  `t3code:studio-played:${environmentId}\0${cwd}`;
const MAX_RECENT = 20;

/** The targets played or added last, newest first. */
export function readRecent(environmentId: EnvironmentId, cwd: string): ReadonlyArray<string> {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(recentKey(environmentId, cwd)) ?? "[]",
    );
    return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function markRecent(environmentId: EnvironmentId, cwd: string, targetId: string) {
  const recent = [
    targetId,
    ...readRecent(environmentId, cwd).filter((id) => id !== targetId),
  ].slice(0, MAX_RECENT);
  try {
    window.localStorage.setItem(recentKey(environmentId, cwd), JSON.stringify(recent));
  } catch {
    // Without storage the order lasts until the panel closes.
  }
  return recent;
}

/** What was played last comes first; the rest stays in the server's order, newest first. */
export function playOrder(
  targets: ReadonlyArray<GamePlayTarget>,
  recent: ReadonlyArray<string>,
): ReadonlyArray<GamePlayTarget> {
  const rank = ({ id }: GamePlayTarget) => {
    const at = recent.indexOf(id);
    return at < 0 ? recent.length : at;
  };
  return targets.toSorted((a, b) => rank(a) - rank(b));
}
