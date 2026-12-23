/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  GameStudioToolsUpdateInput,
  StudioComputer,
  StudioTool,
  StudioToolMethod,
  StudioToolPlace,
} from "@t3tools/contracts/studioTools";
import { useNavigate } from "@tanstack/react-router";
import { FileCode, FolderOpen, MessageSquarePlus, Settings2, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import { MiddleTruncate } from "~/components/ui/middle-truncate";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { useFileContextMenu } from "~/fileContextMenu";
import { formatBytes } from "~/lib/formatBytes";
import { useRightPanelStore } from "~/rightPanelStore";
import type { StudioChat } from "../assets/useAssetActions";
import { Tool } from "../StudioControls";
import { RowSection } from "./Row";
import { ServerDetails } from "./ServerDetails";
import { getModelPrompt, toolPrompt } from "./toolModel";

const MAX_NOTE = 1_000;
const SHOWN_PLACES = 4;
const SHOWN_FILES = 4;

const nameOf = (path: string) =>
  path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);

/** The path in the project on screen, or null when it is somewhere else. */
function pathInside(folder: string, path: string) {
  const root = `${folder.replaceAll("\\", "/").replace(/\/+$/u, "")}/`;
  const file = path.replaceAll("\\", "/");
  return file.toLowerCase().startsWith(root.toLowerCase()) ? file.slice(root.length) : null;
}

export function ToolDetails({
  tool,
  computer,
  environmentId,
  cwd,
  threadRef,
  chat,
  onChange,
}: {
  tool: StudioTool;
  computer: StudioComputer;
  environmentId: EnvironmentId;
  cwd: string;
  threadRef: ScopedThreadRef;
  chat: StudioChat;
  /** Missing for a person who may only look. */
  onChange: ((change: GameStudioToolsUpdateInput) => void) | undefined;
}) {
  const id = useId();
  const navigate = useNavigate();
  const files = useFileContextMenu(environmentId);
  const { onInsertText } = chat;
  const toolId = tool.id;

  const showFile = (path: string) => {
    const inside = pathInside(cwd, path);
    if (inside !== null) useRightPanelStore.getState().openFile(threadRef, inside);
    else {
      void files.activate("reveal-in-folder", {
        environmentId,
        filePath: path,
        workspaceRoot: undefined,
      });
    }
  };
  const canShow = (path: string) =>
    pathInside(cwd, path) !== null || files.capabilities.revealLabel !== undefined;

  return (
    <>
      {tool.needsModel && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning/8 p-2 dark:bg-warning/16">
          <span className="min-w-0 flex-1">It runs AI models, and none is downloaded yet.</span>
          {onInsertText && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => onInsertText(getModelPrompt(tool, computer))}
            >
              <MessageSquarePlus />
              Ask an agent for one
            </Button>
          )}
        </div>
      )}

      {tool.server && (
        <ServerDetails name={tool.name} server={tool.server} environmentId={environmentId} />
      )}

      <NoteField
        key={tool.note ?? ""}
        note={tool.note ?? ""}
        onSave={onChange && ((note) => onChange({ op: "set-note", toolId, note: note || null }))}
      />

      <RowSection title="What worked">
        {tool.methods.length === 0 ? (
          <p className="text-muted-foreground">
            Nothing yet. Agents write here how they got it to work, for the next one.
          </p>
        ) : (
          <ul className="grid gap-2">
            {tool.methods.toReversed().map((method) => (
              <Method
                key={method.id}
                method={method}
                onOpen={
                  method.path && canShow(method.path) ? () => showFile(method.path!) : undefined
                }
                onRemove={
                  onChange && (() => onChange({ op: "remove-method", toolId, methodId: method.id }))
                }
              />
            ))}
          </ul>
        )}
      </RowSection>

      {tool.places.length > 0 && (
        <RowSection title="Where it is">
          <ul className="grid gap-1.5">
            {tool.places.slice(0, SHOWN_PLACES).map((place) => (
              <Place
                key={place.path}
                place={place}
                revealLabel={files.capabilities.revealLabel}
                onReveal={() =>
                  void files.activate(place.files.length > 0 ? "open" : "reveal-in-folder", {
                    environmentId,
                    filePath: place.path,
                    workspaceRoot: undefined,
                    isDirectory: place.files.length > 0,
                  })
                }
              />
            ))}
          </ul>
        </RowSection>
      )}

      {tool.scripts.length > 0 && (
        <RowSection
          title={`Used in ${tool.scriptCount.toLocaleString()} ${tool.scriptCount === 1 ? "script" : "scripts"}`}
        >
          <ul className="grid">
            {tool.scripts.map(({ path, project, modifiedAt }) => (
              <li key={path}>
                <SharedTooltipTrigger
                  variant="path"
                  label={path}
                  render={
                    <button
                      type="button"
                      disabled={!canShow(path)}
                      className="-mx-1.5 flex w-[calc(100%+--spacing(3))] min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-start outline-none enabled:cursor-pointer enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      onClick={() => showFile(path)}
                    />
                  }
                >
                  <FileCode aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate" dir="auto">
                    {nameOf(path)}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {project} · <RelativeTime timestamp={modifiedAt} />
                  </span>
                </SharedTooltipTrigger>
              </li>
            ))}
          </ul>
        </RowSection>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {onInsertText && !tool.off && (
          <Button size="xs" variant="outline" onClick={() => onInsertText(toolPrompt(tool))}>
            <MessageSquarePlus />
            Use in chat
          </Button>
        )}
        {tool.server && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => void navigate({ to: "/settings/tools" })}
          >
            <Settings2 />
            Open Settings
          </Button>
        )}
        {tool.added && onChange && (
          <Button size="xs" variant="ghost" onClick={() => onChange({ op: "remove", toolId })}>
            <Trash2 />
            Remove
          </Button>
        )}
        {onChange && !tool.server && (
          <span className="ms-auto flex items-center gap-2">
            <label htmlFor={`${id}-on`}>Agents can use it</label>
            <Switch
              id={`${id}-on`}
              size="sm"
              checked={!tool.off}
              onCheckedChange={(on) => onChange({ op: "set-off", toolId, off: !on })}
            />
          </span>
        )}
      </div>
    </>
  );
}

function NoteField({
  note,
  onSave,
}: {
  note: string;
  onSave: ((note: string) => void) | undefined;
}) {
  const id = useId();
  const [text, setText] = useState(note);
  if (!onSave) {
    return note ? (
      <RowSection title="Note">
        <p className="whitespace-pre-wrap">{note}</p>
      </RowSection>
    ) : null;
  }
  const save = () => {
    if (text.trim() !== note) onSave(text.trim());
  };
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="font-medium">
        Your note
      </label>
      <Textarea
        id={id}
        size="sm"
        rows={1}
        maxLength={MAX_NOTE}
        placeholder="Agents follow this. For example: always use this one for video."
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.currentTarget.blur();
        }}
      />
    </div>
  );
}

function Method({
  method: { how, path, project, savedAt },
  onOpen,
  onRemove,
}: {
  method: StudioToolMethod;
  onOpen: (() => void) | undefined;
  onRemove: (() => void) | undefined;
}) {
  return (
    <li className="flex min-w-0 items-start gap-1 rounded-lg bg-muted/60 p-2">
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="line-clamp-6 wrap-anywhere whitespace-pre-wrap" dir="auto">
          {how}
        </p>
        <p className="flex min-w-0 flex-wrap gap-x-1 text-muted-foreground">
          {path && (
            <SharedTooltipTrigger
              variant="path"
              label={path}
              render={
                <button
                  type="button"
                  disabled={!onOpen}
                  className="min-w-0 truncate rounded-sm outline-none enabled:cursor-pointer enabled:hover:text-foreground enabled:hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={onOpen}
                />
              }
            >
              {nameOf(path)}
            </SharedTooltipTrigger>
          )}
          {path && <span aria-hidden>·</span>}
          {project && <span dir="auto">{project}</span>}
          {project && <span aria-hidden>·</span>}
          <RelativeTime timestamp={savedAt} />
        </p>
      </div>
      {onRemove && (
        <Tool label="Forget this" onClick={onRemove}>
          <Trash2 />
        </Tool>
      )}
    </li>
  );
}

function Place({
  place: { path, files, sizeBytes, project },
  revealLabel,
  onReveal,
}: {
  place: StudioToolPlace;
  revealLabel: string | undefined;
  onReveal: () => void;
}) {
  const shown = files.slice(0, SHOWN_FILES).map(nameOf);
  const more = files.length - shown.length;
  return (
    <li className="flex min-w-0 items-center gap-1">
      <div className="grid min-w-0 flex-1">
        <MiddleTruncate dir="ltr" value={path} />
        {files.length > 0 && (
          <span className="truncate text-muted-foreground" dir="ltr">
            {[
              sizeBytes ? formatBytes(sizeBytes) : null,
              `${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
              project ? `in ${project}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
      </div>
      {revealLabel && (
        <Tool label={files.length > 0 ? "Open the folder" : revealLabel} onClick={onReveal}>
          <FolderOpen />
        </Tool>
      )}
    </li>
  );
}
