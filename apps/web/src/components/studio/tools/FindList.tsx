/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type {
  GameStudioToolsUpdateInput,
  StudioFind,
  StudioJob,
  StudioTool,
} from "@t3tools/contracts/studioTools";
import { ExternalLink, Link2, MessageSquarePlus, Trash2, X } from "lucide-react";
import { useState } from "react";

import { MarkdownExternalLinkContent } from "~/components/chat/MarkdownExternalLink";
import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import type { StudioChat } from "../assets/useAssetActions";
import { Row } from "./Row";
import { hostOf, tryPrompt, VERDICTS } from "./toolModel";

const FIRST = 5;

interface FindContext {
  readonly chat: StudioChat;
  readonly onChange: ((change: GameStudioToolsUpdateInput) => void) | undefined;
}

/** What agents looked at on the web and what they think of it. */
export function FindList({
  finds,
  jobs,
  tools,
  openId,
  onOpenId,
  ...context
}: FindContext & {
  finds: ReadonlyArray<StudioFind>;
  jobs: ReadonlyArray<StudioJob>;
  tools: ReadonlyArray<StudioTool>;
  openId: string | null;
  onOpenId: (id: string | null) => void;
}) {
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? finds : finds.slice(0, FIRST);
  return (
    <section>
      <h3 className="flex items-baseline gap-1.5 px-2 pb-1 text-sm font-semibold">
        Links you checked
        <span className="text-xs font-normal text-muted-foreground tabular-nums">
          {finds.length.toLocaleString()}
        </span>
      </h3>
      <ul className="grid gap-0.5">
        {shown.map((find) => {
          const job = jobs.find(({ id }) => id === find.jobId);
          return (
            <Row
              key={find.id}
              icon={<Link2 />}
              title={find.name}
              subtitle={find.does}
              status={VERDICTS[find.verdict]}
              extra={<RelativeTime timestamp={find.foundAt} />}
              open={openId === find.id}
              onOpenChange={(open) => onOpenId(open ? find.id : null)}
            >
              <p className="wrap-anywhere whitespace-pre-wrap" dir="auto">
                {find.why}
                {find.needsCloud && " It needs a borrowed GPU."}
              </p>
              <FindActions
                find={find}
                job={job}
                current={tools.find(({ id }) => id === job?.toolIds[0])}
                {...context}
              />
            </Row>
          );
        })}
      </ul>
      {finds.length > FIRST && !showsAll && (
        <Button size="xs" variant="ghost" onClick={() => setShowsAll(true)}>
          Show all {finds.length.toLocaleString()}
        </Button>
      )}
    </section>
  );
}

export function FindActions({
  find,
  job,
  current,
  chat: { onInsertText },
  onChange,
}: FindContext & {
  find: StudioFind;
  job: StudioJob | undefined;
  /** The one that does the job now. */
  current: StudioTool | undefined;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {onInsertText && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => onInsertText(tryPrompt(find, job, current))}
        >
          <MessageSquarePlus />
          Try it
        </Button>
      )}
      {find.url && (
        <Button
          size="xs"
          variant="ghost"
          render={<a href={find.url} target="_blank" rel="noopener noreferrer" />}
        >
          <ExternalLink />
          {hostOf(find.url)}
        </Button>
      )}
      {onChange && find.verdict === "add" ? (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => onChange({ op: "set-verdict", findId: find.id, verdict: "skip" })}
        >
          <X />
          Skip it
        </Button>
      ) : (
        onChange && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onChange({ op: "set-verdict", findId: find.id, verdict: null })}
          >
            <Trash2 />
            Forget it
          </Button>
        )
      )}
    </div>
  );
}

export function WebLink({ url }: { url: string }) {
  const host = hostOf(url);
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <MarkdownExternalLinkContent host={host} plainText={host}>
        {host}
      </MarkdownExternalLinkContent>
    </a>
  );
}
