import type { PlanOutline } from "./outline.ts";

const quote = (text: string) => `"""\n${text}\n"""`;
const list = (rules: ReadonlyArray<string>) => rules.map((rule) => `- ${rule}`).join("\n");

const TASK =
  "You keep the production plan of a project true. Its owner follows it on a board, while an agent does the work. The agent does not know about the plan.";

const eachTask = (count: number) =>
  `The plan has ${count} numbered tasks. Write ${count} lines, one for each from 1 to ${count}: its number, its title, a colon, and what of it is in the project now.`;

const ALL =
  "`all` when it is there, however simple, and also when nobody tried it yet. Pictures that code draws are art, and a beep is a sound.";
const DECISION =
  "For a task called a decision, write in one short sentence what the work shows was decided, such as Flat shapes in warm colors.";
const PLACEHOLDER =
  "For a task called a placeholder, put its real name in round brackets after the title, when the project has one. That is what players or viewers would call it, never a name from the code.";

const MADE = `That is \`all\`, \`none\`, or the names of the parts that are there.
${list([
  ALL,
  "Name only the parts that are there, as they are called in the plan, when others are missing or when you cannot tell.",
  "`none` when nothing of it is there, when it is only planned, or when it takes people, other machines or time to know.",
  `${DECISION} \`none\` when nobody decided.`,
  PLACEHOLDER,
])}`;

/** A project that was there before its plan lacks some of it, and does well without the rest. */
const MADE_BEFORE = `That is \`all\`, \`none\`, \`unknown\`, or the names of the parts that are there. Where it applies, add \` | missing: \` and the parts that this project should have and does not, and \` | out: \` and the parts that make no sense in it.
${list([
  `${ALL} What something else needs is there too, such as a playable build in a game with levels.`,
  "Name only the parts that are there, as they are called in the plan, when others are missing or when you cannot tell.",
  "`none` when nothing of it is there, or when it is only planned.",
  "`unknown` only when it takes people, other machines or time to know, such as whether it is fun.",
  "`missing` is for what players or viewers would look for and not find, such as a sound, a screen or a feature. Never for a document, a test or a check.",
  "`out` is for what this kind of project does without, such as Animations for somebody who only speaks, or Train units where nobody trains any.",
  `${DECISION} \`unknown\` when nobody decided.`,
  PLACEHOLDER,
])}`;

const FORM = `Then fill in this form, with \`none\` where nothing fits. A line can come more than once.
name: What the project is called there
pitch: What it is, in one sentence
row: Table | Name | Who or what it is, in a few words | The parts of it that are there
add: Milestone | Discipline | Task | Why it matters, in one plain sentence | all or none`;

const FORM_RULES = [
  "`row` is for a character, level, screen, song or piece that is there and not in the plan, nor the real name of a placeholder.",
  "`add` is for a feature that is special to this project and that no task covers, such as Boosts from fish, at most 3. It is not for chores, such as checking or moving files. The discipline is one of design, writing, code, art, audio, ui, qa, marketing or business.",
];

const REVIEW = "review: number, number";
const REVIEW_RULE =
  "`review` is for what is new and what the owner should see, hear or play first, at most 3.";

const OUT = "out: number = Why this task makes no sense in this project";
const OUT_RULE = "`out` is for what makes no sense in this project. What is only missing stays.";
const DOING = "doing: The numbers of the tasks the agent is on right now";

const MOMENTS = {
  working: "The agent is still at it. Answer at once, with your first impression of each task.",
  end: "The agent has stopped working. Answer at once, with your first impression of each task.",
  scan: "This is the project as it is now, and what was found in its files. Use the project's own names, and add a `row` for each character, level, screen or piece that the plan does not have.",
} as const;

/** Asks which tasks a request is about, before anything of it is made. */
export const beginPrompt = ({ text }: PlanOutline, evidence: string) =>
  [
    `${TASK} It has just begun with a new request, so nothing of that is made yet.`,
    "Answer with one line and nothing else: `doing:` and the numbers of the tasks the agent works on for this request, the main ones first, at most 8. `doing: none` when no task is about it.",
    `<plan>\n${text}\n</plan>`,
    evidence,
  ].join("\n\n");

/** Asks what to look for in a project, so that the tasks of its plan can be marked. */
export const looksPrompt = ({ text }: PlanOutline, evidence: string) =>
  [
    `${TASK} The project was there before the plan, so find out how far it is.`,
    `Say what to look for in its files. Answer with at most 40 lines and nothing else:
find: A word or name to search for in the names and the text of its files, such as gamepad or autosave
read: path/of/a/file.js`,
    "Look for what tells whether a task of the plan is made: search with the words that the code of this project would use, one for each task or part that is not clear yet. Read a file only when it says much, such as a list of levels, characters or sounds, at most 8.",
    `<plan>\n${text}\n</plan>`,
    evidence,
  ].join("\n\n");

/** Asks what is made. Small models forget most tasks unless they answer for each of them. */
export const marksPrompt = (
  { text, tasks }: PlanOutline,
  evidence: string,
  moment: keyof typeof MOMENTS,
  /** Nobody took out yet what this project does not need. */
  isNew: boolean,
) => {
  const isScan = moment === "scan";
  return [
    `${TASK} Read what is there and say what is made. Write in English.`,
    `${eachTask(tasks.length)} ${isScan && isNew ? MADE_BEFORE : MADE}`,
    [
      FORM,
      ...(isScan ? [] : [REVIEW]),
      ...(moment === "working" ? [DOING] : []),
      ...(isNew ? [OUT] : []),
      list([...FORM_RULES, ...(isScan ? [] : [REVIEW_RULE]), ...(isNew ? [OUT_RULE] : [])]),
    ].join("\n"),
    `<plan>\n${text}\n</plan>`,
    evidence,
    MOMENTS[moment],
  ].join("\n\n");
};

/** Asks what the project is, while it has no plan. */
export const aboutPrompt = (evidence: string, isScan: boolean) =>
  [
    isScan
      ? "Say what this project is, so that its production plan can be written."
      : "An agent has just begun to work on what its owner asked for. Say what the project is, so that its production plan can be written.",
    `Answer with these lines and nothing else. Write them in English, also when the owner writes in another language. Leave out a line when it does not fit or when you do not know:
kind: game, app, video, music, art or none
size: small or full
name: Its name
pitch: What it is, in one sentence
tags: Two to four short ones, such as Racing; 3D; Browser
genre: action, platformer, shooter, rpg, racing, puzzle, strategy, defense, survival, horror, fighting, cards, simulation, idle, sports, rhythm, story or other
platforms: browser; computer; phone
players: one, together or online
story: yes or no
characters: Name; Name
levels: Name; Name
items: Name; Name
pieces: Name; Name`,
    list([
      "`kind` is `app` for an app or a website. It is `none` when nothing whole is made: a question, a fix, a script, a setup, or one quick picture. Also when you cannot tell.",
      "`size` is `small` when the owner wants something small, simple, quick or just to try, and for a single page. Otherwise it is `full`.",
      "`name` is the one it has. When it has none, call it what it is, such as Cat Racing.",
      "`pitch` is for whoever plays, watches or uses it, and says nothing of folders or publishing.",
      "`genre`, `players`, `story` and `characters` are only for a game. `characters` are who players see in it, and not who only speaks. `levels` are its levels, tracks or maps, and for an app its screens or pages. `items` are what players use, build, drive or find, and for an app each thing it does.",
      "`pieces` are for video, music and art: one name for each whole piece, and not for its scenes.",
      "Only name characters, levels, items and pieces that are really there or asked for. Never make them up.",
    ]),
    evidence,
  ].join("\n\n");

export interface AgentWork {
  readonly chat: string;
  /** What the owner asked before in the same chat, oldest first. */
  readonly earlier: ReadonlyArray<string>;
  readonly asks: ReadonlyArray<string>;
  /** The agent's own list, when it keeps one. */
  readonly checklist: ReadonlyArray<{ readonly text: string; readonly status: string }>;
  readonly files: ReadonlyArray<string>;
  /** Functions and classes in the code it wrote. */
  readonly code: ReadonlyArray<string>;
  readonly reply: string;
}

const CHECKS: Readonly<Record<string, string>> = { completed: "[x]", running: "[>]" };

export const describeWork = ({
  chat,
  earlier,
  asks,
  checklist,
  files,
  code,
  reply,
}: AgentWork): string =>
  [
    ...(chat ? [`The chat is called "${chat}".`] : []),
    ...(earlier.length > 0
      ? [`Before, the owner asked in it:\n${earlier.map((ask) => `- ${ask}`).join("\n")}`]
      : []),
    ...(asks.length > 0 ? [`Now the owner asked:\n${quote(asks.join("\n\n"))}`] : []),
    ...(checklist.length > 0
      ? [
          `The agent's own list:\n${checklist
            .map(({ text, status }) => `${CHECKS[status] ?? "[ ]"} ${text}`)
            .join("\n")}`,
        ]
      : []),
    ...(files.length > 0 ? [`Files it wrote:\n${files.join("\n")}`] : []),
    ...(code.length > 0 ? [`Names in that code: ${code.join(", ")}`] : []),
    ...(reply ? [`What it says:\n${quote(reply)}`] : []),
  ].join("\n\n");
