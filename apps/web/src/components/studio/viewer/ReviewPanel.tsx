import type {
  GameAssetEntry,
  GameAssetText,
  GameReview,
  GameReviewNote,
} from "@t3tools/contracts/gameStudio";
import { T, useGT } from "gt-react";
import {
  Check,
  CircleCheck,
  Columns2,
  Copy,
  MapPin,
  MessageSquareDot,
  MessageSquarePlus,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useState, type RefObject } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { formatBytes } from "~/lib/formatBytes";
import { cn, randomUUID } from "~/lib/utils";
import { formatDuration, formatTime } from "../assets/assetModel";
import { useStudio } from "../assets/studioContext";
import type { AssetActions } from "../assets/useAssetActions";
import { rememberedWorkspace } from "../assets/viewState";
import type { Point } from "./NotePins";
import { usePlaybackTime, type Playback } from "./playback";

/** The spot a new note is about, while it is being written. */
export interface NotePlace {
  readonly point: Point | null;
  readonly picking: boolean;
}

export function ReviewPanel({
  asset,
  review,
  versions,
  texts,
  playback,
  actions,
  place,
  noteInput,
  onPlace,
  onVersion,
  onCompare,
}: {
  asset: GameAssetEntry;
  review: GameReview | undefined;
  versions: ReadonlyArray<GameAssetEntry>;
  texts: ReadonlyArray<GameAssetText>;
  playback: Playback | null;
  actions: AssetActions;
  place: NotePlace;
  noteInput: RefObject<HTMLTextAreaElement | null>;
  onPlace: (place: NotePlace) => void;
  onVersion: (asset: GameAssetEntry) => void;
  onCompare: (assets: ReadonlyArray<GameAssetEntry>) => void;
}) {
  return (
    <div className="flex flex-col gap-3 p-3">
      <Verdict asset={asset} review={review} actions={actions} />
      {versions.length > 1 && (
        <Versions asset={asset} versions={versions} onVersion={onVersion} onCompare={onCompare} />
      )}
      <Notes
        asset={asset}
        notes={review?.notes ?? []}
        playback={playback}
        actions={actions}
        place={place}
        noteInput={noteInput}
        onPlace={onPlace}
      />
      {texts.map((text) => (
        <NearbyText key={text.relativePath} text={text} />
      ))}
      <Facts asset={asset} />
    </div>
  );
}

function Verdict({
  asset,
  review,
  actions,
}: {
  asset: GameAssetEntry;
  review: GameReview | undefined;
  actions: AssetActions;
}) {
  const gt = useGT();
  const verdict = review?.verdict;
  const choose = (next: "approved" | "changes") =>
    void actions.setVerdict([asset], verdict === next ? null : next);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {actions.canWrite && (
        <>
          <Button
            size="sm"
            variant={verdict === "approved" ? "default" : "outline"}
            aria-pressed={verdict === "approved"}
            title={gt`Approve (A)`}
            onClick={() => choose("approved")}
          >
            <Check />
            {verdict === "approved" ? <T>Approved</T> : <T>Approve</T>}
          </Button>
          <Button
            size="sm"
            variant={verdict === "changes" ? "default" : "outline"}
            aria-pressed={verdict === "changes"}
            title={gt`Needs changes (C)`}
            onClick={() => choose("changes")}
          >
            <MessageSquareDot />
            <T>Needs changes</T>
          </Button>
        </>
      )}
      <span className="flex-1" />
      {actions.canSend && (
        <Button size="sm" variant="secondary" onClick={() => actions.sendToChat([asset])}>
          <MessageSquarePlus />
          <T>Send to chat</T>
        </Button>
      )}
    </div>
  );
}

const VERSION = /(?<=[-_. ]|^)(?:v|ver|version|take|r)[-_. ]?\d+(?=[-_. ]|$)/iu;

function Versions({
  asset,
  versions,
  onVersion,
  onCompare,
}: {
  asset: GameAssetEntry;
  versions: ReadonlyArray<GameAssetEntry>;
  onVersion: (asset: GameAssetEntry) => void;
  onCompare: (assets: ReadonlyArray<GameAssetEntry>) => void;
}) {
  const gt = useGT();
  const at = versions.findIndex(({ relativePath }) => relativePath === asset.relativePath);
  const pair = at > 0 ? versions.slice(at - 1, at + 1) : versions.slice(0, 2);
  const comparable = (asset.kind === "image" || asset.kind === "video") && !asset.sequence;
  const labels = versions.map(({ name }) => VERSION.exec(name)?.[0] ?? gt`Original`);
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="me-1 text-xs text-muted-foreground">
        <T>Versions</T>
      </span>
      {versions.map((version, index) => {
        const current = version.relativePath === asset.relativePath;
        const label = labels[index]!;
        // The same version saved in two formats.
        const repeated = labels.indexOf(label) !== labels.lastIndexOf(label);
        return (
          <Button
            key={version.relativePath}
            size="xs"
            variant={current ? "secondary" : "ghost-muted"}
            aria-pressed={current}
            title={version.name}
            onClick={() => onVersion(version)}
          >
            {repeated ? `${label} ${version.extension}` : label}
          </Button>
        );
      })}
      {comparable && (
        <Button size="xs" variant="ghost" onClick={() => onCompare(pair)}>
          <Columns2 />
          <T>Compare</T>
        </Button>
      )}
    </div>
  );
}

function Notes({
  asset,
  notes,
  playback,
  actions,
  place,
  noteInput,
  onPlace,
}: {
  asset: GameAssetEntry;
  notes: ReadonlyArray<GameReviewNote>;
  playback: Playback | null;
  actions: AssetActions;
  place: NotePlace;
  noteInput: RefObject<HTMLTextAreaElement | null>;
  onPlace: (place: NotePlace) => void;
}) {
  const gt = useGT();
  const { environmentId, cwd } = useStudio();
  const [text, setText] = useState(
    () => rememberedWorkspace(environmentId, cwd).drafts.get(asset.relativePath) ?? "",
  );
  const write = (next: string) => {
    setText(next);
    rememberedWorkspace(environmentId, cwd).drafts.set(asset.relativePath, next);
  };
  const [timed, setTimed] = useState(true);
  const [saving, setSaving] = useState(false);
  const pictured = (asset.kind === "image" || asset.kind === "video") && !asset.sequence;

  const save = async () => {
    const written = text.trim();
    if (!written || saving) return;
    const atSeconds = playback && timed ? Math.round(playback.time() * 1_000) / 1_000 : undefined;
    setSaving(true);
    const saved = await actions.updateReview(asset, {
      addNote: {
        id: randomUUID(),
        text: written,
        ...(atSeconds === undefined ? {} : { atSeconds }),
        ...(place.point ? { point: place.point } : {}),
      },
    });
    setSaving(false);
    if (!saved) return;
    write("");
    onPlace({ point: null, picking: false });
  };

  return (
    <div className="flex flex-col gap-1.5">
      {notes.length > 0 && (
        <ol className="flex flex-col gap-0.5">
          {notes.map((note, index) => (
            <NoteRow
              key={note.id}
              note={note}
              number={index + 1}
              canWrite={actions.canWrite}
              onOpen={() => {
                if (note.atSeconds === undefined || !playback) return;
                playback.pause();
                playback.seek(note.atSeconds);
              }}
              onResolve={() =>
                void actions.updateReview(asset, {
                  resolveNotes: { ids: [note.id], resolved: note.resolvedAt === undefined },
                })
              }
              onRemove={() => void actions.updateReview(asset, { removeNoteId: note.id })}
            />
          ))}
        </ol>
      )}
      {actions.canWrite && (
        <div className="flex flex-col gap-1">
          <Textarea
            ref={noteInput}
            size="sm"
            rows={1}
            value={text}
            maxLength={4_000}
            placeholder={gt`Write what to change…`}
            aria-label={gt`New note`}
            onFocus={() => playback?.pause()}
            onChange={(event) => write(event.currentTarget.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void save();
              } else if (event.key === "Escape") {
                event.currentTarget.blur();
                onPlace({ point: null, picking: false });
              }
            }}
          />
          <div className="flex flex-wrap items-center gap-1">
            {playback && (
              <Button
                size="xs"
                variant={timed ? "secondary" : "ghost-muted"}
                aria-pressed={timed}
                title={gt`Pin the note to this moment`}
                onClick={() => setTimed(!timed)}
              >
                <Moment playback={playback} />
              </Button>
            )}
            {pictured && (
              <Button
                size="xs"
                variant={place.point || place.picking ? "secondary" : "ghost-muted"}
                aria-pressed={place.picking}
                onClick={() => {
                  playback?.pause();
                  onPlace({ point: null, picking: !place.point && !place.picking });
                }}
              >
                {place.point ? <X /> : <MapPin />}
                {place.picking ? (
                  <T>Click the picture</T>
                ) : place.point ? (
                  <T>Spot marked</T>
                ) : (
                  <T>Mark a spot</T>
                )}
              </Button>
            )}
            <span className="flex-1" />
            {text.trim() !== "" && (
              <Button size="xs" disabled={saving} onClick={() => void save()}>
                <T>Add note</T>
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Moment({ playback }: { playback: Playback }) {
  return (
    <span dir="ltr" className="tabular-nums">
      {formatTime(usePlaybackTime(playback), true)}
    </span>
  );
}

function NoteRow({
  note,
  number,
  canWrite,
  onOpen,
  onResolve,
  onRemove,
}: {
  note: GameReviewNote;
  number: number;
  canWrite: boolean;
  onOpen: () => void;
  onResolve: () => void;
  onRemove: () => void;
}) {
  const gt = useGT();
  const resolved = note.resolvedAt !== undefined;
  return (
    <li className="group/note -mx-1.5 flex items-start gap-1.5 rounded-md px-1.5 py-1 hover:bg-accent/50">
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer items-baseline gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={onOpen}
      >
        {note.point && (
          <span
            className={cn(
              "grid size-4 shrink-0 place-items-center self-center rounded-full text-3xs font-semibold",
              resolved ? "bg-muted text-muted-foreground" : "bg-warning text-black",
            )}
          >
            {number}
          </span>
        )}
        {note.atSeconds !== undefined && (
          <span
            dir="ltr"
            className={cn(
              "shrink-0 rounded px-1 text-2xs font-medium tabular-nums",
              resolved ? "bg-muted text-muted-foreground" : "bg-warning/20 text-warning-foreground",
            )}
          >
            {formatTime(note.atSeconds, true)}
          </span>
        )}
        <span
          dir="auto"
          className={cn(
            "min-w-0 flex-1 wrap-break-word whitespace-pre-wrap",
            resolved && "text-muted-foreground line-through",
          )}
        >
          {note.text}
        </span>
      </button>
      {canWrite && (
        <span className="flex shrink-0 opacity-0 group-hover/note:opacity-100 has-focus-visible:opacity-100 pointer-coarse:opacity-100">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={resolved ? gt`Open again` : gt`Done`}
            title={resolved ? gt`Open again` : gt`Done`}
            onClick={onResolve}
          >
            {resolved ? <Undo2 /> : <CircleCheck />}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-destructive"
            aria-label={gt`Delete the note`}
            title={gt`Delete the note`}
            onClick={onRemove}
          >
            <Trash2 />
          </Button>
        </span>
      )}
    </li>
  );
}

function NearbyText({ text }: { text: GameAssetText }) {
  const [open, setOpen] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const long = text.text.length > 280 || text.text.split("\n").length > 5;
  return (
    <section className="flex flex-col gap-1 rounded-lg border p-2">
      <header className="flex items-center gap-2">
        <span dir="ltr" className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {text.name}
        </span>
        <Button size="xs" variant="ghost" onClick={() => copyToClipboard(text.text)}>
          {isCopied ? <Check /> : <Copy />}
          {isCopied ? <T>Copied</T> : <T>Copy</T>}
        </Button>
      </header>
      <p
        dir="auto"
        className={cn(
          "text-xs wrap-break-word whitespace-pre-wrap",
          long && !open && "line-clamp-5",
        )}
      >
        {text.text}
      </p>
      {long && (
        <Button size="xs" variant="ghost-muted" onClick={() => setOpen(!open)}>
          {open ? <T>Show less</T> : <T>Show more</T>}
        </Button>
      )}
    </section>
  );
}

function Facts({ asset }: { asset: GameAssetEntry }) {
  const gt = useGT();
  const { dimensions, directory, durationSeconds, modifiedAt, sequence, sizeBytes } = asset;
  const facts = [
    dimensions && `${dimensions.width}×${dimensions.height}`,
    durationSeconds !== undefined && formatDuration(durationSeconds),
    sequence ? gt`${{ count: sequence.count }} frames` : formatBytes(sizeBytes),
  ].filter((fact) => typeof fact === "string");
  return (
    <p className="text-xs text-muted-foreground">
      <span dir="ltr">{facts.join(" · ")}</span>
      {" · "}
      <RelativeTime timestamp={modifiedAt} />
      {directory && (
        <span dir="ltr" className="block truncate">
          {directory}
        </span>
      )}
    </p>
  );
}
