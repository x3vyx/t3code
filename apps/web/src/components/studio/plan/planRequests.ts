/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type {
  StudioPlan,
  StudioPlanKind,
  StudioPlanPart,
  StudioPlanStep,
} from "@t3tools/contracts/studioPlan";

import { filesOf, inReview, missingIn, neededParts, whyOf } from "./planModel";

/** Whoever reads one of these only sees the chat, so each says all there is to know. */
const WHOLE: Readonly<Record<StudioPlanKind, string>> = {
  game: "the game",
  app: "the app",
  video: "the videos",
  music: "the music",
  art: "the pictures",
};
const PIECE: Readonly<Partial<Record<StudioPlanKind, string>>> = {
  video: "the video",
  music: "the song",
  art: "the picture",
};

/** With more, nobody would read what they are about to send. */
const MOST_MISSING = 8;

const sentence = (text: string | undefined) => {
  const words = text?.trim();
  return words ? (/[.!?…]$/u.test(words) ? words : `${words}.`) : "";
};
const joined = (...parts: ReadonlyArray<string>) => parts.filter(Boolean).join(" ");
const names = (parts: ReadonlyArray<StudioPlanPart>) => parts.map(({ name }) => name).join(", ");
const listed = (lines: ReadonlyArray<string>) =>
  lines.map((line, index) => `${index + 1}. ${line}`).join("\n");

const tableOf = ({ tables }: StudioPlan, { tableId }: StudioPlanStep) =>
  tables.find(({ id }) => id === tableId);

/** What is left of it, or all it takes when nobody has begun. */
function needsOf(step: StudioPlanStep) {
  // What was being made when the work stopped is not there yet either.
  const open = neededParts(step).filter(({ status }) => status === "todo" || status === "making");
  if (open.length === 0) return "";
  const isBegun = step.parts?.some(({ status }) => status === "done" || status === "review");
  return `It ${isBegun ? "still needs" : "needs"}: ${names(open)}.`;
}

/** Its name and what it takes. A row such as "Kestrel" also says what it is one of. */
function told(plan: StudioPlan, step: StudioPlanStep, part?: StudioPlanPart) {
  const table = tableOf(plan, step);
  const isPiece = plan.phases.length === 0;
  const kind = table && !isPiece ? ` (${table.name})` : "";
  if (part) {
    return joined(
      isPiece ? `${part.name}.` : `${part.name} for ${step.title}${kind}.`,
      sentence(whyOf(step, part, table)),
      sentence(step.note),
    );
  }
  return joined(`${step.title}${kind}.`, sentence(step.why), sentence(step.note), needsOf(step));
}

function place({ kind, phases }: StudioPlan, step: StudioPlanStep, part?: StudioPlanPart) {
  const piece = phases.length === 0 ? PIECE[kind] : undefined;
  if (!piece) return `this for ${WHOLE[kind]}`;
  return part ? `this for ${piece} ${step.title}` : piece;
}

export const makeRequest = (plan: StudioPlan, step: StudioPlanStep, part?: StudioPlanPart) =>
  `Make ${place(plan, step, part)}: ${told(plan, step, part)}`;

export const resumeRequest = (plan: StudioPlan, step: StudioPlanStep, part?: StudioPlanPart) =>
  `Continue with ${place(plan, step, part)}: ${told(plan, step, part)} Look at what is there already, then finish it.`;

export const howToRequest = (plan: StudioPlan, step: StudioPlanStep) =>
  joined(
    `I have to do this myself for ${WHOLE[plan.kind]}: ${step.title}.`,
    sentence(step.why),
    "Show me how in plain words, step by step, and get everything ready that I need for it.",
  );

/** Its end is the user's to write. */
export function changeRequest(plan: StudioPlan, step: StudioPlanStep, part?: StudioPlanPart) {
  const judged = part ? [part] : inReview(step);
  const what = judged.length > 0 ? `${step.title}, ${names(judged)}` : step.title;
  const file = judged.find((one) => one.file)?.file ?? filesOf(step)[0];
  return `I looked at this for ${WHOLE[plan.kind]}: ${what}${file ? ` (${file})` : ""}. Please change this about it: `;
}

export const continueRequest = (plan: StudioPlan, steps: ReadonlyArray<StudioPlanStep>) =>
  steps.length === 1
    ? `Continue with ${WHOLE[plan.kind]}. Do this next, and check that it works: ${told(plan, steps[0]!)}`
    : `Continue with ${WHOLE[plan.kind]}. Do these next, one after the other, and check that each one works:\n${listed(steps.map((step) => told(plan, step)))}`;

export function missingRequest(plan: StudioPlan, steps: ReadonlyArray<StudioPlanStep>) {
  const open = steps.filter((step) => missingIn([step]).forAgents > 0).slice(0, MOST_MISSING);
  return `These are still missing in ${WHOLE[plan.kind]}. Make them one after the other, and check that each one works:\n${listed(open.map((step) => told(plan, step)))}`;
}
