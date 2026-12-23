import type { GameAssetText } from "@t3tools/contracts/gameStudio";
import { T } from "gt-react";
import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";

/** Notes are often Markdown, whose marks are only noise in a small plain box. */
const withoutMarks = (text: string) =>
  text
    .replace(/^#{1,6} +/gm, "")
    .replace(/\*\*(\S(?:.*?\S)??)\*\*/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1");

/** A text that goes with a file, such as what to write when it is posted. */
export function NearbyText({ text }: { text: GameAssetText }) {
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
        {withoutMarks(text.text)}
      </p>
      {long && (
        <Button size="xs" variant="ghost-muted" onClick={() => setOpen(!open)}>
          {open ? <T>Show less</T> : <T>Show more</T>}
        </Button>
      )}
    </section>
  );
}
