import type { GameAssetEntry, GameAssetKind } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { ArrowLeft } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import type { AssetActions, StudioChat } from "../assets/useAssetActions";
import type { OpenAsset } from "../assets/viewState";
import { Notice } from "../StudioControls";
import { AssetViewer } from "../viewer/AssetViewer";
import { CompareView } from "../viewer/CompareView";

/** What is looked at up close, over the canvas it was opened from. */
export type Overlay =
  | { readonly kind: "asset"; readonly open: OpenAsset }
  | { readonly kind: "compare"; readonly assets: ReadonlyArray<GameAssetEntry> }
  /** A file outside the project, or one sent in the chat. */
  | {
      readonly kind: "outside";
      readonly url: string;
      readonly name: string;
      readonly type: GameAssetKind;
    };

export function CanvasOverlay({
  overlay,
  revision,
  actions,
  chat,
  onChange,
}: {
  overlay: Overlay;
  revision: string | null;
  actions: AssetActions;
  chat: StudioChat;
  onChange: (overlay: Overlay | null) => void;
}) {
  const close = () => onChange(null);
  const compare = (assets: ReadonlyArray<GameAssetEntry>) => onChange({ kind: "compare", assets });
  return (
    <div className="@container absolute inset-0 z-10 flex min-h-0 flex-col bg-background">
      {overlay.kind === "asset" ? (
        <AssetViewer
          open={overlay.open}
          revision={revision}
          actions={actions}
          chat={chat}
          onOpen={(asset, source) => onChange({ kind: "asset", open: { asset, source } })}
          onClose={close}
          onCompare={compare}
        />
      ) : overlay.kind === "compare" ? (
        <CompareView
          assets={overlay.assets}
          actions={actions}
          onOpen={(asset) =>
            onChange({
              kind: "asset",
              open: { asset, source: { kind: "list", assets: overlay.assets } },
            })
          }
          onClose={close}
        />
      ) : (
        <OutsideFile {...overlay} onClose={close} />
      )}
    </div>
  );
}

function OutsideFile({
  url,
  name,
  type,
  onClose,
}: {
  url: string;
  name: string;
  type: GameAssetKind;
  onClose: () => void;
}) {
  const gt = useGT();
  return (
    <section
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5">
        <Button autoFocus size="sm" variant="ghost" onClick={onClose}>
          <ArrowLeft />
          {gt`Back`}
        </Button>
        <span dir="ltr" className="min-w-0 truncate text-sm">
          {name}
        </span>
      </div>
      <div className="grid min-h-0 flex-1 place-items-center p-3">
        {type === "video" ? (
          <video src={url} controls autoPlay className="max-h-full max-w-full" />
        ) : type === "audio" ? (
          <audio src={url} controls autoPlay className="w-full max-w-md" />
        ) : (
          <img src={url} alt={name} className="max-h-full max-w-full object-contain" />
        )}
      </div>
    </section>
  );
}

/** Names a new board, or gives one another name. */
export function BoardDialog({
  title,
  onSave,
  onClose,
}: {
  /** Null for a new board. */
  title: string | null;
  /** Returns what went wrong, or null once it is saved. */
  onSave: (title: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const [name, setName] = useState(title ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const problem = await onSave(name.trim());
    setError(problem);
    if (problem === null) onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title === null ? gt`New board` : gt`Rename board`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form id={id} onSubmit={(event) => void save(event)}>
            <Input
              autoFocus
              autoComplete="off"
              aria-label={gt`Name`}
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            <Notice message={error} />
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{gt`Cancel`}</Button>
          <Button type="submit" form={id} disabled={name.trim() === ""}>{gt`Save`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
