import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { Check, Columns2, MessageSquareDot, MessageSquarePlus, X } from "lucide-react";

import { Button } from "~/components/ui/button";
import type { AssetActions } from "./useAssetActions";

const MAX_COMPARED = 4;

export function SelectionBar({
  assets,
  actions,
  onCompare,
  onClear,
}: {
  assets: ReadonlyArray<GameAssetEntry>;
  actions: AssetActions;
  onCompare: (assets: ReadonlyArray<GameAssetEntry>) => void;
  onClear: () => void;
}) {
  const gt = useGT();
  const count = assets.length;
  const comparable =
    count > 1 &&
    count <= MAX_COMPARED &&
    assets.every(({ kind }) => kind === assets[0]!.kind && (kind === "image" || kind === "video"));
  return (
    <div
      role="toolbar"
      aria-label={gt`Selected files`}
      className="flex shrink-0 flex-wrap items-center gap-1 border-t bg-background px-3 py-2"
    >
      <Button size="icon-sm" variant="ghost" aria-label={gt`Clear the selection`} onClick={onClear}>
        <X />
      </Button>
      <span className="me-auto px-1 text-xs text-muted-foreground tabular-nums">
        {gt`${{ count }} selected`}
      </span>
      {comparable && (
        <Button size="sm" variant="ghost" onClick={() => onCompare(assets)}>
          <Columns2 />
          {gt`Compare`}
        </Button>
      )}
      {actions.canWrite && (
        <>
          <Button
            size="sm"
            variant="ghost"
            title={gt`Approve`}
            onClick={() => void actions.setVerdict(assets, "approved")}
          >
            <Check />
            <span className="sr-only @xl:not-sr-only">{gt`Approve`}</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            title={gt`Needs changes`}
            onClick={() => void actions.setVerdict(assets, "changes")}
          >
            <MessageSquareDot />
            <span className="sr-only @xl:not-sr-only">{gt`Needs changes`}</span>
          </Button>
        </>
      )}
      {actions.canSend && (
        <Button size="sm" onClick={() => actions.sendToChat(assets)}>
          <MessageSquarePlus />
          {gt`Send to chat`}
        </Button>
      )}
    </div>
  );
}
