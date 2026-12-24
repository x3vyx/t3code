import type { GamePlayCommand } from "@t3tools/contracts/gameStudio";
import { useGT } from "gt-react";
import { useId, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Notice } from "../StudioControls";

const EXAMPLE_COMMAND = "python tools/serve.py --port {port}";
const EXAMPLE_FOLDER = "builds/web";
const PORT_PLACEHOLDER = "{port}";

/** Adds a command to the project's list, or changes one. */
export function CommandDialog({
  command: saved,
  onSave,
  onClose,
}: {
  command: GamePlayCommand | null;
  /** Returns what went wrong, or null once it is saved. */
  onSave: (command: GamePlayCommand) => Promise<string | null>;
  onClose: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const [name, setName] = useState(saved?.name ?? "");
  const [command, setCommand] = useState(saved?.command ?? "");
  const [directory, setDirectory] = useState(saved?.directory ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const complete = name.trim() !== "" && command.trim() !== "";
  const submit = async () => {
    if (!complete || saving) return;
    setSaving(true);
    const folder = directory.trim();
    const problem = await onSave({
      name: name.trim(),
      command: command.trim(),
      ...(folder && { directory: folder }),
    });
    setSaving(false);
    setError(problem);
    if (problem === null) onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{saved ? gt`Edit command` : gt`Add a command`}</DialogTitle>
          <DialogDescription>
            {gt`For a game or a tool that is not found on its own. If the command serves a page, it opens in the Browser tab.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id={id}
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-name`}>{gt`Name`}</Label>
              <Input
                id={`${id}-name`}
                autoFocus
                autoComplete="off"
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-command`}>{gt`Command`}</Label>
              <Input
                id={`${id}-command`}
                font="mono"
                autoComplete="off"
                spellCheck={false}
                dir="ltr"
                placeholder={EXAMPLE_COMMAND}
                value={command}
                onChange={(event) => setCommand(event.currentTarget.value)}
              />
              <p className="text-xs text-muted-foreground">
                {gt`Write ${{ placeholder: PORT_PLACEHOLDER }} where the command takes a port, and a free one is filled in.`}
              </p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-folder`}>{gt`Folder (optional)`}</Label>
              <Input
                id={`${id}-folder`}
                font="mono"
                autoComplete="off"
                spellCheck={false}
                dir="ltr"
                placeholder={EXAMPLE_FOLDER}
                value={directory}
                onChange={(event) => setDirectory(event.currentTarget.value)}
              />
            </div>
            <Notice message={error} />
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{gt`Cancel`}</Button>
          <Button type="submit" form={id} disabled={!complete || saving}>{gt`Save`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
