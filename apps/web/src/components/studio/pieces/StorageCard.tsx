/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { formatBytes } from "~/lib/formatBytes";
import { cn } from "~/lib/utils";
import { useWeight } from "./lastWeight";
import { usePieces } from "./piecesContext";
import { sizeOf, WEIGHTS, type weightsOf } from "./piecesModel";

/** A project smaller than this has nothing worth clearing away. */
const WORTH_SHOWING = 100_000_000;

/** How much of a project are drafts, finished pieces and source. */
export function WeightBar({ weights }: { weights: ReturnType<typeof weightsOf> }) {
  const all = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
  // Less than a thousandth of it is no part that anyone could see.
  const parts = WEIGHTS.filter(({ holds }) => weights[holds] * 1000 > all);
  return (
    <div className="flex flex-col gap-2.5">
      <div aria-hidden className="flex h-2 gap-0.5">
        {parts.map(({ holds, color }) => (
          <span
            key={holds}
            className={cn("min-w-1 rounded-xs first:rounded-s-full last:rounded-e-full", color)}
            style={{ flexGrow: weights[holds], flexBasis: 0 }}
          />
        ))}
      </div>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {parts.map(({ holds, label, color }) => (
          <div key={holds} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-2 rounded-xs", color)} />
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{formatBytes(weights[holds])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function StorageCard() {
  const { onShow, storage } = usePieces();
  const weight = useWeight(storage);
  const waiting = sizeOf(storage?.setAside.flatMap(({ items }) => items) ?? []);
  if (!weight || weight.sizeBytes + waiting < WORTH_SHOWING) return null;
  const { sizeBytes, weights } = weight;
  return (
    <div
      role="group"
      aria-label="What this project weighs"
      className="flex flex-col gap-3 rounded-xl border bg-card/60 p-3.5"
    >
      <div className="flex items-center gap-2">
        <span className="text-2xl leading-none font-semibold tabular-nums">
          {formatBytes(sizeBytes)}
        </span>
        {(!storage || storage.measuring) && (
          <Spinner size="sm" tone="muted" aria-label="Still counting" />
        )}
        <span className="flex-1" />
        <Button size="sm" variant="secondary" onClick={() => onShow({ kind: "cleanUp" })}>
          {weights.drafts > 0 || waiting > 0 ? "Clean up drafts" : "What takes space"}
        </Button>
      </div>
      <WeightBar weights={weights} />
      {waiting > 0 && (
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground tabular-nums">{formatBytes(waiting)}</span>{" "}
          of drafts are set aside and wait for you to delete them for good.
        </p>
      )}
    </div>
  );
}
