/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
type Fields = Record<string, unknown> | undefined;

const MAX_NAMES = 3;

const textOf = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

const VERDICTS: Readonly<Record<string, string>> = {
  add: "worth adding",
  "have-better": "you have better",
  skip: "not worth it",
};

/** What one finished Studio call found or saved, when its input and result tell. */
export function studioToolLabel(input: Fields, output: Fields): string | undefined {
  const did = textOf(output?.did);
  if (did) return did;
  const tool = textOf(input?.tool);
  const server = textOf(input?.server);
  if (tool && server) return `Used ${server}: ${tool}`;
  if (tool && textOf(input?.how)) return `Saved how to use ${textOf(output?.name) ?? tool}`;
  const verdict = VERDICTS[textOf(input?.verdict) ?? ""];
  const find = textOf(input?.name);
  if (verdict && find) return `${find}: ${verdict}`;
  const job = textOf(output?.job);
  if (job) return `Saved the best for ${job}: ${textOf(output?.best) ?? "nothing here yet"}`;
  if (!textOf(input?.need) || !Array.isArray(output?.tools)) return undefined;
  const names = output.tools.flatMap((found: { readonly name?: unknown } | null) => {
    const name = textOf(found?.name);
    return name ? [name] : [];
  });
  return names.length > 0
    ? `Checked tools: ${names.slice(0, MAX_NAMES).join(", ")}`
    : "Checked tools: nothing for this yet";
}

export const summarizeStudioCalls = (count: number, done: boolean) =>
  `${done ? "Used" : "Tried to use"} Studio ${count === 1 ? "once" : `${count} times`}`;
