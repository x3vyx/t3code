import type { GamePlaySession, GamePlayTarget } from "@t3tools/contracts/gameStudio";
import { useGT, useMessages } from "gt-react";
import { Ellipsis, Pencil, Play, Trash2 } from "lucide-react";

import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { MiddleTruncate } from "~/components/ui/middle-truncate";
import { PlayState } from "./PlayingCard";
import { PLAY_KINDS, playLocation } from "./playModel";
import { TargetIcon } from "./TargetIcon";

export function TargetRow({
  target,
  mediaBase,
  state,
  disabled,
  onRun,
  onEdit,
  onRemove,
}: {
  target: GamePlayTarget;
  mediaBase: string | null;
  /** Present while this is what runs. */
  state: GamePlaySession["state"] | undefined;
  disabled: boolean;
  onRun: () => void;
  onEdit?: (() => void) | undefined;
  onRemove?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { kind, name, modifiedAt } = target;
  const action =
    kind === "page"
      ? gt({ context: "verb, open a page" })`Open`
      : kind === "script" || kind === "command"
        ? gt({ context: "verb, run a command" })`Run`
        : gt({ context: "verb, play a game" })`Play`;
  return (
    <li className="@container flex min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent/50">
      <TargetIcon target={target} mediaBase={mediaBase} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm" dir="auto">
          {name}
        </span>
        <span className="flex min-w-0 gap-1 text-xs text-muted-foreground">
          <span className="shrink-0">{m(PLAY_KINDS[kind].label)}</span>
          <span aria-hidden>·</span>
          <MiddleTruncate dir="ltr" value={playLocation(target)} />
          {modifiedAt !== undefined && (
            <span className="hidden shrink-0 gap-1 @sm:flex">
              <span aria-hidden>·</span>
              <RelativeTime timestamp={new Date(modifiedAt).toISOString()} />
            </span>
          )}
        </span>
      </div>
      {state ? (
        <PlayState state={state} />
      ) : (
        <Button
          size="sm"
          variant="outline"
          aria-label={`${action} ${name}`}
          disabled={disabled}
          onClick={onRun}
        >
          <Play />
          {action}
        </Button>
      )}
      {(onEdit || onRemove) && (
        <Menu>
          <MenuTrigger
            render={
              <Button size="icon-sm" variant="ghost" aria-label={gt`Options for ${{ name }}`} />
            }
          >
            <Ellipsis />
          </MenuTrigger>
          <MenuPopup align="end">
            {onEdit && (
              <MenuItem onClick={onEdit}>
                <Pencil />
                {gt`Edit`}
              </MenuItem>
            )}
            {onRemove && (
              <MenuItem variant="destructive" onClick={onRemove}>
                <Trash2 />
                {gt`Remove`}
              </MenuItem>
            )}
          </MenuPopup>
        </Menu>
      )}
    </li>
  );
}
