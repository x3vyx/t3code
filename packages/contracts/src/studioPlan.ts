import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { GameStudioPath } from "./gameStudio.ts";

const Name = TrimmedNonEmptyString.check(Schema.isMaxLength(120));
const Line = TrimmedNonEmptyString.check(Schema.isMaxLength(400));
/** Trimmed when it is saved. An empty one takes the text away. */
const name = Schema.String.check(Schema.isMaxLength(120));
const line = Schema.String.check(Schema.isMaxLength(400));

export const STUDIO_PLAN_MAX_PHASES = 20;
export const STUDIO_PLAN_MAX_TABLES = 30;
export const STUDIO_PLAN_MAX_STEPS = 500;
export const STUDIO_PLAN_MAX_PARTS = 16;
export const STUDIO_PLAN_MAX_FILES = 12;
const MAX_TAGS = 6;

/** What a project makes, which says what it usually takes. */
export const StudioPlanKind = Schema.Literals(["game", "video", "music", "art", "app"]);
export type StudioPlanKind = typeof StudioPlanKind.Type;

export const StudioPlanGenre = Schema.Literals([
  "action",
  "platformer",
  "shooter",
  "rpg",
  "racing",
  "puzzle",
  "strategy",
  "defense",
  "survival",
  "horror",
  "fighting",
  "cards",
  "simulation",
  "idle",
  "sports",
  "rhythm",
  "story",
  "other",
]);
export type StudioPlanGenre = typeof StudioPlanGenre.Type;

export const StudioPlanPlace = Schema.Literals(["browser", "computer", "phone"]);
export type StudioPlanPlace = typeof StudioPlanPlace.Type;

/** Who does a task in a studio, which puts a long list in order. */
export const StudioPlanDiscipline = Schema.Literals([
  "design",
  "writing",
  "code",
  "art",
  "audio",
  "ui",
  "qa",
  "marketing",
  "business",
]);
export type StudioPlanDiscipline = typeof StudioPlanDiscipline.Type;

export const StudioPlanStatus = Schema.Literals(["todo", "making", "review", "done"]);
export type StudioPlanStatus = typeof StudioPlanStatus.Type;

/** `notNeeded` is what makes no sense in this project, and not what is only missing. */
export const StudioPlanPartStatus = Schema.Literals([
  "todo",
  "making",
  "review",
  "done",
  "notNeeded",
]);
export type StudioPlanPartStatus = typeof StudioPlanPartStatus.Type;

/** Made from its name, so people and agents can say it in a chat. */
export const StudioPlanId = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
export type StudioPlanId = typeof StudioPlanId.Type;

/** A milestone, from the concept to what comes after the launch. */
export const StudioPlanPhase = Schema.Struct({
  id: StudioPlanId,
  name: Name,
  /** What it is, for someone who never reached one. */
  about: Schema.optionalKey(Line),
  /** What has to be true to go on. */
  goal: Schema.optionalKey(Line),
  /** The stretch it is part of, such as Production. */
  stage: Schema.optionalKey(Name),
});
export type StudioPlanPhase = typeof StudioPlanPhase.Type;

/** What every character, level or song needs. Its rows are steps of the plan. */
export const StudioPlanTable = Schema.Struct({
  id: StudioPlanId,
  name: Name,
  does: Schema.optionalKey(Line),
  /** Where its rows belong, unless they say otherwise. */
  phaseId: Schema.optionalKey(StudioPlanId),
  discipline: Schema.optionalKey(StudioPlanDiscipline),
  parts: Schema.Array(
    Schema.Struct({
      name: Name,
      why: Schema.optionalKey(Line),
      /** The stretch of a pipeline it is part of, such as Post-production. */
      stage: Schema.optionalKey(Name),
    }),
  ).check(Schema.isMaxLength(STUDIO_PLAN_MAX_PARTS)),
});
export type StudioPlanTable = typeof StudioPlanTable.Type;

export const StudioPlanPart = Schema.Struct({
  name: Name,
  status: StudioPlanPartStatus,
  /** What shows it, such as its picture or its sound. */
  file: Schema.optionalKey(GameStudioPath),
});
export type StudioPlanPart = typeof StudioPlanPart.Type;

export const StudioPlanStep = Schema.Struct({
  id: StudioPlanId,
  title: Name,
  phaseId: Schema.optionalKey(StudioPlanId),
  /** The table it is a row of. */
  tableId: Schema.optionalKey(StudioPlanId),
  discipline: Schema.optionalKey(StudioPlanDiscipline),
  /** For someone who never made one. */
  why: Schema.optionalKey(Line),
  /** With parts, how far those are. */
  status: StudioPlanStatus,
  parts: Schema.optionalKey(
    Schema.Array(StudioPlanPart).check(Schema.isMaxLength(STUDIO_PLAN_MAX_PARTS)),
  ),
  /** Only the user can do it, such as asking friends to play. */
  byUser: Schema.optionalKey(Schema.Literal(true)),
  /** What came of it, the best one first. */
  files: Schema.Array(GameStudioPath).check(Schema.isMaxLength(STUDIO_PLAN_MAX_FILES)),
  /** What was decided about it, or what is special about it. */
  note: Schema.optionalKey(Line),
  /** The chat that works on it, or did. */
  threadId: Schema.optionalKey(ThreadId),
  changedAt: IsoDateTime,
});
export type StudioPlanStep = typeof StudioPlanStep.Type;

/** What says which tasks a game takes. */
const BriefFields = {
  genre: Schema.optionalKey(StudioPlanGenre),
  /** Where people play or use it. */
  where: Schema.optionalKey(Schema.Array(StudioPlanPlace).check(Schema.isMaxLength(3))),
  players: Schema.optionalKey(Schema.Literals(["one", "together", "online"])),
  story: Schema.optionalKey(Schema.Boolean),
};

/** Everything a project takes, and how far it is. */
export const StudioPlan = Schema.Struct({
  kind: StudioPlanKind,
  /** It leaves out what only a whole game or app takes, until it grows into one. */
  size: Schema.optionalKey(Schema.Literal("small")),
  /** What it was written from, so it can grow the same way. */
  brief: Schema.optionalKey(Schema.Struct(BriefFields)),
  name: Schema.optionalKey(Name),
  /** What it is, in a line. */
  goal: Schema.optionalKey(Line),
  /** What it is in a few words, such as "Racing", "3D" and "Browser". */
  tags: Schema.Array(Name).check(Schema.isMaxLength(MAX_TAGS)),
  /** In order. A project that makes one piece after another has none. */
  phases: Schema.Array(StudioPlanPhase).check(Schema.isMaxLength(STUDIO_PLAN_MAX_PHASES)),
  /** The one the project had reached when someone last said so. */
  phaseId: Schema.optionalKey(StudioPlanId),
  tables: Schema.Array(StudioPlanTable).check(Schema.isMaxLength(STUDIO_PLAN_MAX_TABLES)),
  /** What is still to do comes in the order to do it. */
  steps: Schema.Array(StudioPlanStep).check(Schema.isMaxLength(STUDIO_PLAN_MAX_STEPS)),
  /** Steps this project does not need, so nobody adds them again. */
  notNeeded: Schema.optionalKey(
    Schema.Array(StudioPlanStep).check(Schema.isMaxLength(STUDIO_PLAN_MAX_STEPS)),
  ),
  /** When it was last compared with what the project has or with what a chat made. */
  checkedAt: Schema.optionalKey(IsoDateTime),
  revision: NonNegativeInt,
});
export type StudioPlan = typeof StudioPlan.Type;

const Names = Schema.Array(name).check(Schema.isMaxLength(60));

/** What is known of a project, which says what its plan has to have. */
export const StudioPlanAbout = Schema.Struct({
  kind: StudioPlanKind,
  size: Schema.optionalKey(Schema.Literals(["small", "full"])),
  name: Schema.optionalKey(name),
  goal: Schema.optionalKey(line),
  tags: Schema.optionalKey(Schema.Array(name).check(Schema.isMaxLength(MAX_TAGS))),
  ...BriefFields,
  /** The videos, songs or pictures it makes. */
  pieces: Schema.optionalKey(Names),
  /** What it has, by name. What it says nothing about gets the names such a project usually has. */
  characters: Schema.optionalKey(Names),
  places: Schema.optionalKey(Names),
  things: Schema.optionalKey(Names),
});
export type StudioPlanAbout = typeof StudioPlanAbout.Type;

/** Known steps by id or name. `Step: Part` is one part of it. */
const Marks = Schema.Array(Schema.String.check(Schema.isMaxLength(400))).check(
  Schema.isMaxLength(STUDIO_PLAN_MAX_STEPS),
);

/** What a phase, table or step with a known id becomes. Any other one is new. */
export const StudioPlanEdit = Schema.Struct({
  todo: Schema.optionalKey(Marks),
  making: Schema.optionalKey(Marks),
  review: Schema.optionalKey(Marks),
  done: Schema.optionalKey(Marks),
  /** What came of the steps this marks for review or as done. */
  files: Schema.optionalKey(
    Schema.Array(GameStudioPath).check(Schema.isMaxLength(STUDIO_PLAN_MAX_FILES)),
  ),
  name: Schema.optionalKey(name),
  goal: Schema.optionalKey(line),
  tags: Schema.optionalKey(Schema.Array(name).check(Schema.isMaxLength(MAX_TAGS))),
  /** Where the project is now. */
  phase: Schema.optionalKey(name),
  phases: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.optionalKey(StudioPlanId),
        name: Schema.optionalKey(name),
        about: Schema.optionalKey(line),
        goal: Schema.optionalKey(line),
        stage: Schema.optionalKey(name),
        /** The phase it goes before, or null for the end. */
        before: Schema.optionalKey(Schema.NullOr(StudioPlanId)),
      }),
    ).check(Schema.isMaxLength(STUDIO_PLAN_MAX_PHASES)),
  ),
  tables: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.optionalKey(StudioPlanId),
        name: Schema.optionalKey(name),
        does: Schema.optionalKey(line),
        phase: Schema.optionalKey(name),
        discipline: Schema.optionalKey(StudioPlanDiscipline),
        /** What each of its rows needs. New ones are added to those it has. */
        parts: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              name,
              why: Schema.optionalKey(line),
              stage: Schema.optionalKey(name),
            }),
          ).check(Schema.isMaxLength(STUDIO_PLAN_MAX_PARTS)),
        ),
        removeParts: Schema.optionalKey(Schema.Array(name)),
      }),
    ).check(Schema.isMaxLength(STUDIO_PLAN_MAX_TABLES)),
  ),
  steps: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.optionalKey(StudioPlanId),
        title: Schema.optionalKey(name),
        /** The id or name of its phase. */
        phase: Schema.optionalKey(name),
        /** The id or name of the table it is a row of. */
        table: Schema.optionalKey(name),
        discipline: Schema.optionalKey(StudioPlanDiscipline),
        why: Schema.optionalKey(line),
        /** `notNeeded` takes it out of the plan, and any other one brings it back. */
        status: Schema.optionalKey(StudioPlanPartStatus),
        /** Known ones change, and new ones are added. */
        parts: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              name,
              status: Schema.optionalKey(StudioPlanPartStatus),
              file: Schema.optionalKey(GameStudioPath),
            }),
          ).check(Schema.isMaxLength(STUDIO_PLAN_MAX_PARTS)),
        ),
        byUser: Schema.optionalKey(Schema.Boolean),
        files: Schema.optionalKey(
          Schema.Array(GameStudioPath).check(Schema.isMaxLength(STUDIO_PLAN_MAX_FILES)),
        ),
        note: Schema.optionalKey(line),
        /** The step it goes before, or null for the end. */
        before: Schema.optionalKey(Schema.NullOr(StudioPlanId)),
      }),
    ).check(Schema.isMaxLength(STUDIO_PLAN_MAX_STEPS)),
  ),
  /** The ids of steps, or of phases and tables with everything in them. */
  remove: Schema.optionalKey(
    Schema.Array(StudioPlanId).check(Schema.isMaxLength(STUDIO_PLAN_MAX_STEPS)),
  ),
});
export type StudioPlanEdit = typeof StudioPlanEdit.Type;

export const GameStudioPlanSubscribeInput = Schema.Struct({ cwd: GameStudioPath });
export type GameStudioPlanSubscribeInput = typeof GameStudioPlanSubscribeInput.Type;

/** How the app itself keeps the plan, from what the chats of a project make. */
export const StudioPlanKeeping = Schema.Struct({
  /** Whether it does so by itself. Someone can still ask for it once. */
  isOn: Schema.Boolean,
  /** Since when it reads something right now. */
  busySince: Schema.optionalKey(IsoDateTime),
  /** Why the last time did not work. */
  problem: Schema.optionalKey(Schema.String),
});
export type StudioPlanKeeping = typeof StudioPlanKeeping.Type;

export const GameStudioPlanState = Schema.Struct({
  plan: Schema.NullOr(StudioPlan),
  /** What the project looks like to be, while it has no plan. */
  guess: Schema.NullOr(StudioPlanKind),
  keeping: StudioPlanKeeping,
});
export type GameStudioPlanState = typeof GameStudioPlanState.Type;

/** How far a project is, for places that show no more than that. */
export const GameStudioPlanProgress = Schema.Struct({
  progress: Schema.NullOr(Schema.Struct({ done: NonNegativeInt, total: NonNegativeInt })),
});
export type GameStudioPlanProgress = typeof GameStudioPlanProgress.Type;

export const GameStudioPlanUpdateInput = Schema.Struct({
  cwd: GameStudioPath,
  change: Schema.Union([
    /** Begins with everything such a project usually takes. */
    Schema.Struct({ op: Schema.Literal("start"), about: StudioPlanAbout }),
    /** Adds what a small plan leaves out. */
    Schema.Struct({ op: Schema.Literal("grow") }),
    /** Has the app read the project and mark what it has. It answers before that is done. */
    Schema.Struct({ op: Schema.Literal("scan") }),
    /** Whether the app keeps the plan by itself. */
    Schema.Struct({ op: Schema.Literal("keep"), isOn: Schema.Boolean }),
    Schema.Struct({ op: Schema.Literal("edit"), edit: StudioPlanEdit }),
    /** Puts back a plan as it was. */
    Schema.Struct({ op: Schema.Literal("restore"), plan: StudioPlan }),
    Schema.Struct({ op: Schema.Literal("delete") }),
  ]),
});
export type GameStudioPlanUpdateInput = typeof GameStudioPlanUpdateInput.Type;

export const GameStudioPlanUpdateResult = Schema.Struct({ plan: Schema.NullOr(StudioPlan) });
export type GameStudioPlanUpdateResult = typeof GameStudioPlanUpdateResult.Type;
