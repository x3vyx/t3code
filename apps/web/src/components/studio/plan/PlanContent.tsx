/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type {
  StudioPlanPart,
  StudioPlanStep,
  StudioPlanTable,
} from "@t3tools/contracts/studioPlan";
import { ListFilter } from "lucide-react";
import { useState } from "react";

import { Button, InlineButton } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Toggle } from "~/components/ui/toggle";
import { cn } from "~/lib/utils";
import { OutOfScope } from "./OutOfScope";
import { usePlanContext } from "./planContext";
import { Cover, isPictured, StepPicture, usePicture } from "./PlanFile";
import { filesOf, isDone, neededParts, type PlanState, STATE_LABELS, stateOf } from "./planModel";
import { missingRequest } from "./planRequests";
import { rowFocusClassName } from "./Section";
import { STATE_FILLS, STATE_TEXTS, StateMark } from "./StateMark";

const ROWS_SHOWN = 12;
const TALLIED: ReadonlyArray<PlanState> = ["done", "review", "making", "paused", "missing", "todo"];

/** What the project is made of: every character, level, screen or song, and what each still lacks. */
export function PlanContent() {
  const { plan, chats, progress, onAsk } = usePlanContext();
  const [onlyMissing, setOnlyMissing] = useState(false);
  const tables = plan.tables.filter(({ parts }) => parts.length > 0);
  const ids = new Set<string | undefined>(tables.map(({ id }) => id));
  const rows = plan.steps.filter(({ tableId }) => ids.has(tableId));
  const statesOf = (row: StudioPlanStep) =>
    neededParts(row).map(({ status }) => stateOf(row, status, chats, progress.isBehind(row)));
  const states = rows.flatMap(statesOf);
  const count = (wanted: PlanState) => states.filter((state) => state === wanted).length;
  const missing = count("missing");
  const isFiltered = onlyMissing && missing > 0;
  const lacking = rows.filter((row) => statesOf(row).includes("missing"));
  return (
    <div className="flex flex-col gap-8">
      <section aria-label="All of it" className="flex flex-col gap-3">
        <div className="flex items-end gap-3">
          <p className="text-sm text-muted-foreground">
            <span className="text-2xl leading-none font-semibold text-foreground tabular-nums">
              {count("done")}
            </span>{" "}
            of {states.length} parts done
          </p>
          {missing > 0 && onAsk && (
            <span className="ms-auto shrink-0">
              <Button size="sm" onClick={() => onAsk(missingRequest(plan, lacking))}>
                Make what is missing
              </Button>
            </span>
          )}
        </div>
        <span aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full">
          {TALLIED.map((state) => {
            const amount = count(state);
            return amount > 0 ? (
              <span key={state} className={STATE_FILLS[state]} style={{ flexGrow: amount }} />
            ) : null;
          })}
        </span>
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {TALLIED.map((state) => {
            const amount = count(state);
            if (amount === 0) return null;
            return (
              <li key={state} className="flex h-6 items-center gap-1.5">
                <span aria-hidden className={cn("size-2 rounded-full", STATE_FILLS[state])} />
                <span className="tabular-nums">
                  {amount} {STATE_LABELS[state].toLowerCase()}
                </span>
              </li>
            );
          })}
          {missing > 0 && (
            <li className="ms-auto">
              <Toggle
                variant="pill"
                size="compact"
                pressed={onlyMissing}
                onPressedChange={setOnlyMissing}
              >
                <ListFilter />
                Only missing
              </Toggle>
            </li>
          )}
        </ul>
      </section>
      {tables.map((table) => {
        const isInside = ({ tableId }: StudioPlanStep) => tableId === table.id;
        const inside = rows.filter(isInside);
        const listed = isFiltered ? lacking.filter(isInside) : inside;
        if (isFiltered && listed.length === 0) return null;
        return <Table key={table.id} table={table} rows={inside} listed={listed} />;
      })}
    </div>
  );
}

function Table({
  table,
  rows,
  listed,
}: {
  table: StudioPlanTable;
  rows: ReadonlyArray<StudioPlanStep>;
  /** The rows to show, which are fewer while only what is missing is. */
  listed: ReadonlyArray<StudioPlanStep>;
}) {
  const { plan } = usePlanContext();
  const [isWhole, setIsWhole] = useState(false);
  const shown = isWhole ? listed : listed.slice(0, ROWS_SHOWN);
  const outside = (plan.notNeeded ?? []).filter(({ tableId }) => tableId === table.id);
  return (
    <section aria-label={table.name} className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h3 className="shrink-0 text-base font-semibold" dir="auto">
          {table.name}
        </h3>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {rows.filter(isDone).length} of {rows.length} done
        </span>
        {listed.length > ROWS_SHOWN && (
          <span className="ms-auto shrink-0 text-xs">
            <InlineButton tone="muted" onClick={() => setIsWhole(!isWhole)}>
              {isWhole ? "Show less" : "Show all"}
            </InlineButton>
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing in it yet.</p>
      ) : (
        <>
          <Cards rows={shown} />
          <Matrix table={table} rows={shown} />
        </>
      )}
      <OutOfScope steps={outside} />
    </section>
  );
}

/** Where a table does not fit: each row on a card, with its checklist in full. */
function Cards({ rows }: { rows: ReadonlyArray<StudioPlanStep> }) {
  const { files } = usePlanContext();
  const isPictorial = rows.some((row) => filesOf(row).some((path) => isPictured(files.get(path))));
  return (
    <ul className="grid grid-cols-2 gap-3 @xl:grid-cols-3 @4xl:hidden">
      {rows.map((row) => (
        <ContentCard key={row.id} row={row} isPictorial={isPictorial} />
      ))}
    </ul>
  );
}

function ContentCard({ row, isPictorial }: { row: StudioPlanStep; isPictorial: boolean }) {
  const { chats, progress, onSelect } = usePlanContext();
  const picture = usePicture(filesOf(row));
  const isBehind = progress.isBehind(row);
  const parts = neededParts(row);
  const done = parts.filter(({ status }) => status === "done").length;
  return (
    <li className="relative flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card">
      {isPictorial && (
        <span
          className={cn(
            "relative block aspect-4/3 w-full shrink-0 overflow-hidden",
            picture ? "bg-foreground/5" : "bg-foreground/3",
          )}
        >
          {picture ? (
            <Cover asset={picture} />
          ) : (
            <span className="absolute inset-0 grid place-items-center text-xs text-muted-foreground">
              No picture yet
            </span>
          )}
        </span>
      )}
      <button
        type="button"
        className={cn(
          "flex w-full cursor-pointer items-baseline gap-2 px-3 pt-3 pb-1.5 text-start after:absolute after:inset-0",
          rowFocusClassName,
        )}
        onClick={(event) => onSelect({ stepId: row.id, anchor: event.currentTarget })}
      >
        <span className="min-w-0 flex-1 truncate text-sm font-semibold" dir="auto">
          {row.title}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {done}/{parts.length}
        </span>
      </button>
      <ul className="flex flex-col px-1.5 pb-2 text-xs">
        {parts.map(({ name, status }) => {
          const state = stateOf(row, status, chats, isBehind);
          return (
            <li key={name}>
              <button
                type="button"
                aria-label={`${row.title}, ${name}: ${STATE_LABELS[state]}`}
                className={cn(
                  "relative z-10 flex h-6 w-full cursor-pointer items-center gap-2 rounded-md px-1.5 text-start hover:bg-accent/60",
                  state === "done" ? "text-muted-foreground" : STATE_TEXTS[state],
                  rowFocusClassName,
                )}
                onClick={(event) =>
                  onSelect({ stepId: row.id, part: name, anchor: event.currentTarget })
                }
              >
                <StateMark state={state} className="size-3" />
                <span className="truncate" dir="auto">
                  {name}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </li>
  );
}

function Matrix({ table, rows }: { table: StudioPlanTable; rows: ReadonlyArray<StudioPlanStep> }) {
  return (
    <div className="hidden overflow-x-auto rounded-xl border bg-card @4xl:block">
      <table className="w-full border-separate border-spacing-0 text-xs">
        <thead>
          <tr>
            <th className="sticky start-0 z-10 w-64 bg-card">
              <span className="sr-only">Name</span>
            </th>
            {table.parts.map(({ name, why }) => (
              <th
                key={name}
                scope="col"
                className="min-w-20 px-1.5 py-2.5 align-bottom font-medium text-balance text-muted-foreground"
              >
                {why ? (
                  <SharedTooltipTrigger render={<span tabIndex={-1} dir="auto" />} label={why}>
                    {name}
                  </SharedTooltipTrigger>
                ) : (
                  <span dir="auto">{name}</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <MatrixRow key={row.id} row={row} table={table} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MatrixRow({ row, table }: { row: StudioPlanStep; table: StudioPlanTable }) {
  const { onSelect } = usePlanContext();
  const parts = neededParts(row);
  return (
    <tr>
      <th
        scope="row"
        className="sticky start-0 z-10 border-t bg-card py-2 ps-3 pe-3 text-start font-normal"
      >
        <button
          type="button"
          className={cn(
            "flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-md text-start",
            rowFocusClassName,
          )}
          onClick={(event) => onSelect({ stepId: row.id, anchor: event.currentTarget })}
        >
          <StepPicture step={row} className="h-12 w-18 shrink-0 rounded-lg" />
          <span className="flex min-w-0 flex-col">
            <span className="line-clamp-2 text-sm font-medium text-pretty wrap-anywhere" dir="auto">
              {row.title}
            </span>
            <span className="text-muted-foreground tabular-nums">
              {parts.filter(({ status }) => status === "done").length} of {parts.length}
            </span>
          </span>
        </button>
      </th>
      {table.parts.map(({ name }) => {
        const part = row.parts?.find((one) => one.name === name);
        return (
          <td key={name} className="border-t p-1.5 text-center">
            {part && <PartCell row={row} part={part} />}
          </td>
        );
      })}
    </tr>
  );
}

const CELLS: Readonly<Record<PlanState, string>> = {
  done: "bg-success/12",
  making: "bg-info/12",
  paused: "bg-warning/10",
  review: "bg-warning/14",
  missing: "bg-destructive/10 ring-1 ring-destructive/50 ring-inset",
  todo: "bg-foreground/4",
  notNeeded: "",
};

function PartCell({ row, part }: { row: StudioPlanStep; part: StudioPlanPart }) {
  const { chats, files, progress, onSelect } = usePlanContext();
  const state = stateOf(row, part.status, chats, progress.isBehind(row));
  const asset = part.file ? files.get(part.file) : undefined;
  const picture = isPictured(asset) ? asset : undefined;
  return (
    <button
      type="button"
      aria-label={`${row.title}, ${part.name}: ${STATE_LABELS[state]}`}
      className={cn(
        "relative flex h-11 w-full cursor-pointer items-center justify-center gap-1.5 overflow-hidden rounded-lg hover:brightness-125",
        picture ? "bg-foreground/5" : CELLS[state],
        STATE_TEXTS[state],
        rowFocusClassName,
      )}
      onClick={(event) =>
        onSelect({ stepId: row.id, part: part.name, anchor: event.currentTarget })
      }
    >
      {picture ? (
        <>
          <Cover asset={picture} />
          <StateMark state={state} className="absolute end-1 bottom-1 size-4" />
        </>
      ) : (
        <>{state === "missing" ? "Missing" : <StateMark state={state} />}</>
      )}
    </button>
  );
}
