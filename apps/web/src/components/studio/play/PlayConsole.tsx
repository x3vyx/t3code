import type { GamePlayLogLine } from "@t3tools/contracts/gameStudio";
import { part, plural, useGT } from "gt-react";
import { Check, ChevronDown, ChevronRight, Copy, MessageSquarePlus } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Toggle } from "~/components/ui/toggle";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { countProblems } from "./playModel";

/** What the game writes, with its errors and warnings marked. */
export function PlayConsole({
  lines,
  open,
  problemsOnly,
  onOpenChange,
  onProblemsOnlyChange,
  onSendToChat,
}: {
  lines: ReadonlyArray<GamePlayLogLine>;
  open: boolean;
  problemsOnly: boolean;
  onOpenChange: (open: boolean) => void;
  onProblemsOnlyChange: (problemsOnly: boolean) => void;
  onSendToChat: (() => void) | undefined;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const problems = lines.filter(({ level }) => level);
  const count = countProblems(lines);
  const shown = problemsOnly && problems.length > 0 ? problems : lines;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section aria-label={gt`Console`} className={cn("flex min-h-0 flex-col", open && "flex-1")}>
      <div className="flex shrink-0 flex-wrap items-center gap-1 px-1.5 pb-1">
        <Button
          size="compact"
          variant="ghost"
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
        >
          <Chevron />
          {gt`Console`}
        </Button>
        {problems.length > 0 && (
          <Toggle
            size="compact"
            aria-label={gt`Show only the problems`}
            pressed={problemsOnly}
            onPressedChange={(pressed) => {
              onProblemsOnlyChange(pressed);
              onOpenChange(true);
            }}
          >
            <Badge variant={problems.some(({ level }) => level === "error") ? "error" : "warning"}>
              {gt`${plural(
                { count },
                { one: part`${{ count }} problem`, other: part`${{ count }} problems` },
              )}`}
            </Badge>
          </Toggle>
        )}
        <span className="ms-auto" />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Copy the console`}
          title={gt`Copy the console`}
          onClick={() => copyToClipboard(shown.map(({ text }) => text).join("\n"))}
        >
          {isCopied ? <Check /> : <Copy />}
        </Button>
        {onSendToChat && (
          <Button size="compact" variant="ghost" onClick={onSendToChat}>
            <MessageSquarePlus />
            {problems.length > 0 ? gt`Send problems to chat` : gt`Send to chat`}
          </Button>
        )}
      </div>
      {open && (
        // Reversed, so it stays at the newest line until the reader scrolls up.
        <div
          dir="ltr"
          className="flex min-h-0 flex-1 flex-col-reverse overflow-auto overscroll-contain border-t bg-muted/40 px-3 py-2"
        >
          <div className="mb-auto font-mono text-2xs whitespace-pre-wrap wrap-anywhere">
            {shown.map((line) => (
              <div
                key={line.id}
                className={
                  line.level === "error"
                    ? "text-destructive-foreground"
                    : line.level === "warning"
                      ? "text-warning-foreground"
                      : undefined
                }
              >
                {line.text || " "}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
