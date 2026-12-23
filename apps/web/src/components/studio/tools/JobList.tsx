/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type {
  GameStudioToolsUpdateInput,
  StudioComputer,
  StudioFind,
  StudioJob,
  StudioTool,
} from "@t3tools/contracts/studioTools";
import {
  AudioLines,
  Box,
  Brush,
  Captions,
  Clapperboard,
  Gauge,
  ImagePlus,
  type LucideIcon,
  Maximize2,
  MessageSquarePlus,
  Mic,
  MicVocal,
  Music,
  Scissors,
  Star,
  Trash2,
  Volume2,
} from "lucide-react";
import { useId } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import type { StudioChat } from "../assets/useAssetActions";
import { FindActions, WebLink } from "./FindList";
import { Row } from "./Row";
import { bestPrompt, betterFor, compareAllPrompt, type ToolStatus } from "./toolModel";

const JOB_ICONS: Readonly<Record<string, LucideIcon>> = {
  voices: Mic,
  music: Music,
  "sound-effects": Volume2,
  "speech-to-text": Captions,
  "vocal-removal": MicVocal,
  "cleaner-sound": AudioLines,
  images: ImagePlus,
  videos: Clapperboard,
  upscaling: Maximize2,
  "background-removal": Scissors,
  "smooth-motion": Gauge,
  sprites: Brush,
  "3d-models": Box,
};
const AUTOMATIC = "automatic";

function jobStatus(
  { choice, check }: StudioJob,
  better: StudioFind | undefined,
): { readonly label: React.ReactNode; readonly tone: ToolStatus["tone"] } {
  if (better) return { label: "Better one found", tone: "attention" };
  if (choice) return { label: "Your choice", tone: "ready" };
  if (!check) return { label: "Not compared yet", tone: "quiet" };
  return {
    label: (
      <>
        Checked <RelativeTime timestamp={check.at} />
      </>
    ),
    tone: "ready",
  };
}

export function JobList({
  jobs,
  tools,
  finds,
  computer,
  openId,
  onOpenId,
  chat,
  onChange,
}: {
  jobs: ReadonlyArray<StudioJob>;
  tools: ReadonlyArray<StudioTool>;
  finds: ReadonlyArray<StudioFind>;
  computer: StudioComputer;
  openId: string | null;
  onOpenId: (id: string | null) => void;
  chat: StudioChat;
  onChange: ((change: GameStudioToolsUpdateInput) => void) | undefined;
}) {
  const { onInsertText } = chat;
  const isKnown = (job: StudioJob) =>
    job.toolIds.length > 0 || job.check !== undefined || betterFor(job, finds) !== undefined;
  const known = jobs.filter(isKnown);
  const unknown = jobs.filter((job) => !isKnown(job));
  return (
    <section>
      <div className="flex min-h-7 items-center justify-between gap-2 px-2 pb-1">
        <h3 className="text-sm font-semibold">Best for each job</h3>
        {onInsertText && jobs.length > 1 && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onInsertText(compareAllPrompt(jobs, computer))}
          >
            Compare all
          </Button>
        )}
      </div>
      <ul className="grid gap-0.5">
        {known.map((job) => {
          const better = betterFor(job, finds);
          const used = tools.find(({ id }) => id === job.toolIds[0]);
          const Icon = JOB_ICONS[job.id] ?? Star;
          return (
            <Row
              key={job.id}
              icon={<Icon />}
              title={job.name}
              subtitle={used?.name ?? "Nothing here yet"}
              status={jobStatus(job, better)}
              open={openId === job.id}
              onOpenChange={(open) => onOpenId(open ? job.id : null)}
            >
              {better && (
                <div className="grid gap-2 rounded-lg bg-warning/8 p-2.5 dark:bg-warning/16">
                  <p className="wrap-anywhere" dir="auto">
                    <span className="font-medium">{better.name}</span> may do it better.{" "}
                    {better.why}
                    {better.needsCloud && " It needs a borrowed GPU."}
                  </p>
                  <FindActions
                    find={better}
                    job={job}
                    current={used}
                    chat={chat}
                    onChange={onChange}
                  />
                </div>
              )}
              <JobChoice job={job} tools={tools} onChange={onChange} />
              <JobCheck job={job} used={used} tools={tools} />
              <div className="flex flex-wrap items-center gap-2">
                {onInsertText && (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onInsertText(bestPrompt(job, tools, computer))}
                  >
                    <MessageSquarePlus />
                    Find the best now
                  </Button>
                )}
                {job.added && onChange && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => onChange({ op: "remove-job", jobId: job.id })}
                  >
                    <Trash2 />
                    Remove
                  </Button>
                )}
              </div>
            </Row>
          );
        })}
      </ul>
      {unknown.length > 0 && onInsertText && (
        <div className="flex flex-wrap items-center gap-1.5 px-2 pt-2">
          <span className="pe-1 text-xs text-muted-foreground">Nothing here yet for</span>
          {unknown.map((job) => {
            const Icon = JOB_ICONS[job.id] ?? Star;
            return (
              <Button
                key={job.id}
                size="xs"
                variant="outline"
                aria-label={`Find the best one for ${job.name.toLowerCase()}`}
                onClick={() => onInsertText(bestPrompt(job, tools, computer))}
              >
                <Icon />
                {job.name}
              </Button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function JobChoice({
  job,
  tools,
  onChange,
}: {
  job: StudioJob;
  tools: ReadonlyArray<StudioTool>;
  onChange: ((change: GameStudioToolsUpdateInput) => void) | undefined;
}) {
  const id = useId();
  const options = [
    ...job.toolIds.flatMap((toolId) => tools.find((tool) => tool.id === toolId) ?? []),
    ...tools.filter(
      (tool) =>
        (tool.added || tool.server) &&
        tool.group === job.group &&
        !tool.off &&
        !job.toolIds.includes(tool.id),
    ),
  ];
  if (!onChange || options.length === 0) return null;
  const labels = new Map([
    [AUTOMATIC, "The best one here"],
    ...options.map(({ id: toolId, name }) => [toolId, name] as const),
  ]);
  const value = job.choice ?? AUTOMATIC;
  return (
    <div className="flex items-center gap-3">
      <label htmlFor={id} className="shrink-0 font-medium">
        Agents use
      </label>
      <div className="w-56 min-w-0">
        <Select
          value={value}
          onValueChange={(next) =>
            onChange({ op: "choose", jobId: job.id, toolId: next === AUTOMATIC ? null : next })
          }
        >
          <SelectTrigger id={id} size="xs">
            <SelectValue>{labels.get(value)}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {[...labels].map(([option, name]) => (
              <SelectItem key={option} value={option}>
                {name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
    </div>
  );
}

function JobCheck({
  job: { check },
  used,
  tools,
}: {
  job: StudioJob;
  used: StudioTool | undefined;
  tools: ReadonlyArray<StudioTool>;
}) {
  if (!check) {
    return (
      <p className="text-muted-foreground">
        Nobody compared the models for this yet. An agent does it before it makes something that
        matters.
      </p>
    );
  }
  const best = tools.find(({ id }) => id === check.toolId);
  return (
    <div className="grid gap-1.5">
      {check.why && (
        <p className="wrap-anywhere whitespace-pre-wrap" dir="auto">
          {best && best.id !== used?.id && <span className="font-medium">{best.name}: </span>}
          {check.why}
        </p>
      )}
      <p className="flex flex-wrap gap-x-2 gap-y-1 text-muted-foreground">
        <span>
          Compared <RelativeTime timestamp={check.at} />
        </span>
        {check.sources.map((url) => (
          <WebLink key={url} url={url} />
        ))}
      </p>
    </div>
  );
}
