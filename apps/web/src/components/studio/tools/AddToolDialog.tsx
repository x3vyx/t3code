/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { GameStudioToolsUpdateInput, StudioToolGroup } from "@t3tools/contracts/studioTools";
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
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Notice } from "../StudioControls";
import { TOOL_GROUPS } from "./toolModel";

const GROUP_LABELS = new Map(TOOL_GROUPS);

/** Adds what the search did not find, such as a website or a program without an installer. */
export function AddToolDialog({
  onAdd,
  onClose,
}: {
  /** Returns what went wrong, or null once it is saved. */
  onAdd: (tool: Extract<GameStudioToolsUpdateInput, { op: "add" }>) => Promise<string | null>;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [does, setDoes] = useState("");
  const [group, setGroup] = useState<StudioToolGroup>("visual");
  const [path, setPath] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const complete = name.trim() !== "" && does.trim() !== "";
  const submit = async () => {
    if (!complete || saving) return;
    setSaving(true);
    const place = path.trim().replaceAll(/^"|"$/gu, "");
    const problem = await onAdd({
      op: "add",
      name: name.trim(),
      does: does.trim(),
      group,
      ...(place && { path: place }),
      ...(note.trim() && { note: note.trim() }),
    });
    setSaving(false);
    setError(problem);
    if (problem === null) onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add a tool</DialogTitle>
          <DialogDescription>
            For a program, a website or a script that was not found on its own. Agents see it in
            every project.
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
            <Field id={`${id}-name`} label="Name">
              <Input
                id={`${id}-name`}
                autoFocus
                autoComplete="off"
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </Field>
            <Field id={`${id}-does`} label="What it does">
              <Input
                id={`${id}-does`}
                autoComplete="off"
                maxLength={200}
                placeholder="Makes music from text"
                value={does}
                onChange={(event) => setDoes(event.currentTarget.value)}
              />
            </Field>
            <Field id={`${id}-group`} label="What for">
              <Select value={group} onValueChange={(next) => next && setGroup(next)}>
                <SelectTrigger id={`${id}-group`}>
                  <SelectValue>{GROUP_LABELS.get(group)}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {TOOL_GROUPS.map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>
            <Field id={`${id}-path`} label="Where it is (optional)">
              <Input
                id={`${id}-path`}
                font="mono"
                autoComplete="off"
                spellCheck={false}
                dir="ltr"
                placeholder="File, folder or web address"
                value={path}
                onChange={(event) => setPath(event.currentTarget.value)}
              />
            </Field>
            <Field id={`${id}-note`} label="Note for agents (optional)">
              <Input
                id={`${id}-note`}
                autoComplete="off"
                maxLength={1_000}
                value={note}
                onChange={(event) => setNote(event.currentTarget.value)}
              />
            </Field>
            <Notice message={error} />
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={id} disabled={!complete || saving}>
            Add
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
