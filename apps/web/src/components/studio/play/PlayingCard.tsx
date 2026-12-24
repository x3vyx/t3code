import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { GamePlaySession } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { ExternalLink, Play, RotateCw, Square } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { useIsClientHostEnvironment } from "~/state/clientHostEnvironment";
import { useEnvironmentLabel } from "~/state/environments";
import { opensOwnWindow } from "./playModel";
import { TargetIcon } from "./TargetIcon";
import { isActive } from "./usePlay";

/** Windows reports a crash as a large number, which people know by its hexadecimal form. */
const exitCodeText = (code: number) =>
  Math.abs(code) > 255 ? `0x${(code >>> 0).toString(16).toUpperCase()}` : String(code);

export function PlayState({ state }: { state: GamePlaySession["state"] }) {
  const gt = useGT();
  switch (state) {
    case "running":
      return <Badge variant="success">{gt`Running`}</Badge>;
    case "starting":
      return <Badge variant="warning">{gt`Starting`}</Badge>;
    case "error":
      return <Badge variant="error">{gt`Stopped by an error`}</Badge>;
    case "stopped":
      return (
        <Badge variant="secondary">{gt({ context: "a game that no longer runs" })`Closed`}</Badge>
      );
  }
}

function useStatusText(environmentId: EnvironmentId, session: GamePlaySession) {
  const gt = useGT();
  const isHere = useIsClientHostEnvironment(environmentId);
  const computer = useEnvironmentLabel(environmentId) ?? "";
  if (session.step === "importing") {
    return gt`Godot is preparing new files. The first time can take a few minutes.`;
  }
  switch (session.problem) {
    case "exited":
      return gt`It ended with code ${{ code: exitCodeText(session.exitCode ?? 1) }}.`;
    case "godot_missing":
      return isHere || !computer
        ? gt`Godot was not found on this computer. Install it, or set the GODOT environment variable to its path.`
        : gt`Godot was not found on ${{ computer }}. Install it there, or set the GODOT environment variable to its path.`;
    case "failed":
      return gt`It could not start. The console says why.`;
    case undefined:
      break;
  }
  if (!isActive(session) || !session.target || session.url) return null;
  if (!opensOwnWindow(session.target)) return null;
  return isHere || !computer
    ? gt`It opens in its own window.`
    : gt`It opens in its own window on ${{ computer }}.`;
}

/** The game that runs, or ran last. */
export function PlayingCard({
  environmentId,
  session,
  mediaBase,
  canRun,
  onOpen,
  onOpenOutside,
  onStart,
  onStop,
}: {
  environmentId: EnvironmentId;
  session: GamePlaySession;
  mediaBase: string | null;
  canRun: boolean;
  onOpen: (url: string) => void;
  onOpenOutside?: ((url: string) => void) | undefined;
  onStart: (restart: boolean) => void;
  onStop: () => void;
}) {
  const gt = useGT();
  const status = useStatusText(environmentId, session);
  const { state, target, url } = session;
  if (!target) return null;
  const active = isActive(session);
  return (
    <div className="flex shrink-0 flex-col gap-2.5 p-3">
      <div className="flex min-w-0 items-center gap-3">
        <TargetIcon key={target.id} target={target} mediaBase={mediaBase} className="size-11" />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <span className="w-full truncate text-sm font-medium" dir="auto">
            {target.name}
          </span>
          <PlayState state={state} />
        </div>
      </div>
      {status && <p className="text-xs text-pretty text-muted-foreground">{status}</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        {active && url && (
          <Button size="sm" onClick={() => onOpen(url)}>
            <Play />
            {gt({ context: "verb, show the page of the running game" })`Open`}
          </Button>
        )}
        {!active && (
          <Button size="sm" disabled={!canRun} onClick={() => onStart(false)}>
            <Play />
            {gt`Play again`}
          </Button>
        )}
        {active && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={!canRun || state === "starting"}
              onClick={() => onStart(true)}
            >
              <RotateCw />
              {gt`Restart`}
            </Button>
            <Button size="sm" variant="outline" disabled={!canRun} onClick={onStop}>
              <Square />
              {gt({ context: "verb, end the running game" })`Stop`}
            </Button>
          </>
        )}
        {active && url && onOpenOutside && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Open in your browser`}
            title={gt`Open in your browser`}
            onClick={() => onOpenOutside(url)}
          >
            <ExternalLink />
          </Button>
        )}
      </div>
    </div>
  );
}
