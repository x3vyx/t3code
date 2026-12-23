import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { GameStudioEntityId, GameStudioPath } from "./gameStudio.ts";

const Label = TrimmedNonEmptyString.check(Schema.isMaxLength(120));
const Line = TrimmedNonEmptyString.check(Schema.isMaxLength(240));

export const StudioToolId = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
export type StudioToolId = typeof StudioToolId.Type;

export const StudioToolKind = Schema.Literals(["program", "model", "service"]);
export type StudioToolKind = typeof StudioToolKind.Type;

/** What it helps to make. */
export const StudioToolGroup = Schema.Literals(["3d", "visual", "audio", "web", "other"]);
export type StudioToolGroup = typeof StudioToolGroup.Type;

export const StudioToolPlace = Schema.Struct({
  /** The program itself, or the folder its models are in. */
  path: GameStudioPath,
  /** The project it is part of. */
  project: Schema.optionalKey(Label),
  /** The models there. */
  files: Schema.Array(Label).check(Schema.isMaxLength(60)),
  sizeBytes: Schema.optionalKey(NonNegativeInt),
});
export type StudioToolPlace = typeof StudioToolPlace.Type;

/** A script of a project that already uses the tool, so it shows how. */
export const StudioToolScript = Schema.Struct({
  path: GameStudioPath,
  project: Label,
  modifiedAt: IsoDateTime,
});
export type StudioToolScript = typeof StudioToolScript.Type;

/** How to do something with a tool again, written by whoever got it to work. */
export const StudioToolMethod = Schema.Struct({
  id: GameStudioEntityId,
  how: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  /** A script or file that does it. */
  path: Schema.optionalKey(GameStudioPath),
  project: Schema.optionalKey(Label),
  by: Schema.Literals(["user", "agent"]),
  savedAt: IsoDateTime,
});
export type StudioToolMethod = typeof StudioToolMethod.Type;

const ToolNote = TrimmedNonEmptyString.check(Schema.isMaxLength(1_000));
const Reason = TrimmedNonEmptyString.check(Schema.isMaxLength(600));

export const StudioServerLoads = Schema.Literals(["always", "when-needed", "never"]);
export type StudioServerLoads = typeof StudioServerLoads.Type;

/** An MCP server. */
export const StudioServer = Schema.Struct({
  /** One that loads when it is needed costs a chat nothing until an agent asks for it. */
  loads: StudioServerLoads,
  /** An agent brings it from its own settings, so T3 Code does not decide when it loads. */
  external: Schema.optionalKey(Schema.Literal(true)),
  /** What it can do, known once T3 Code has started it. */
  tools: Schema.optionalKey(Schema.Array(Label).check(Schema.isMaxLength(200))),
  /** Why it did not start. */
  problem: Schema.optionalKey(Reason),
  /** It starts once the user has signed in. */
  needsSignIn: Schema.optionalKey(Schema.Literal(true)),
});
export type StudioServer = typeof StudioServer.Type;

/** A program, model or service that agents can use on this computer. */
export const StudioTool = Schema.Struct({
  id: StudioToolId,
  name: Label,
  does: Line,
  kind: StudioToolKind,
  group: StudioToolGroup,
  version: Schema.optionalKey(Label),
  /** What runs it in a terminal, when it is on the PATH. */
  command: Schema.optionalKey(Label),
  places: Schema.Array(StudioToolPlace).check(Schema.isMaxLength(20)),
  /** The newest ones. */
  scripts: Schema.Array(StudioToolScript).check(Schema.isMaxLength(6)),
  scriptCount: NonNegativeInt,
  methods: Schema.Array(StudioToolMethod).check(Schema.isMaxLength(30)),
  /** What the user wants agents to know about it. */
  note: Schema.optionalKey(ToolNote),
  /** The user does not want agents to use it. */
  off: Schema.Boolean,
  /** It runs models and has none yet. */
  needsModel: Schema.optionalKey(Schema.Literal(true)),
  server: Schema.optionalKey(StudioServer),
  /** Someone added it, so it can be removed. */
  added: Schema.optionalKey(Schema.Literal(true)),
});
export type StudioTool = typeof StudioTool.Type;

export const StudioWebAddress = TrimmedNonEmptyString.check(
  Schema.isMaxLength(2_000),
  Schema.isPattern(/^https?:\/\/\S+$/u),
);

export const StudioJobId = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
export type StudioJobId = typeof StudioJobId.Type;

/** Whether something new is worth having, next to what is already here. */
export const StudioFindVerdict = Schema.Literals(["add", "have-better", "skip"]);
export type StudioFindVerdict = typeof StudioFindVerdict.Type;

/** A tool on the web that an agent looked at. It is not on this computer. */
export const StudioFind = Schema.Struct({
  id: GameStudioEntityId,
  name: Label,
  does: Line,
  url: Schema.optionalKey(StudioWebAddress),
  verdict: StudioFindVerdict,
  why: Reason,
  /** The job it does better than what is here. */
  jobId: Schema.optionalKey(StudioJobId),
  /** Too heavy for this computer, so it needs a borrowed one. */
  needsCloud: Schema.optionalKey(Schema.Boolean),
  foundAt: IsoDateTime,
});
export type StudioFind = typeof StudioFind.Type;

/** What an agent found when it compared everything that does the job. */
export const StudioJobCheck = Schema.Struct({
  at: IsoDateTime,
  /** The best one that was here then. */
  toolId: Schema.optionalKey(StudioToolId),
  why: Schema.optionalKey(Reason),
  sources: Schema.Array(StudioWebAddress).check(Schema.isMaxLength(6)),
});
export type StudioJobCheck = typeof StudioJobCheck.Type;

/** Work that one tool does better than another, such as making voices. */
export const StudioJob = Schema.Struct({
  id: StudioJobId,
  name: Label,
  does: Line,
  group: StudioToolGroup,
  /** The ones here that do it. Agents use the first. */
  toolIds: Schema.Array(StudioToolId),
  /** The one the user chose, which nothing else replaces. */
  choice: Schema.optionalKey(StudioToolId),
  check: Schema.optionalKey(StudioJobCheck),
  /** Someone added it, so it can be removed. */
  added: Schema.optionalKey(Schema.Literal(true)),
});
export type StudioJob = typeof StudioJob.Type;

export const StudioComputer = Schema.Struct({
  gpu: Schema.optionalKey(Label),
  gpuMemoryBytes: Schema.optionalKey(NonNegativeInt),
  memoryBytes: NonNegativeInt,
});
export type StudioComputer = typeof StudioComputer.Type;

export const StudioTools = Schema.Struct({
  tools: Schema.Array(StudioTool),
  jobs: Schema.Array(StudioJob),
  /** The newest first. */
  finds: Schema.Array(StudioFind),
  computer: StudioComputer,
  /** Still looking, so more can come. */
  searching: Schema.Boolean,
});
export type StudioTools = typeof StudioTools.Type;

export const GameStudioToolsSubscribeInput = Schema.Struct({});
export type GameStudioToolsSubscribeInput = typeof GameStudioToolsSubscribeInput.Type;

export const GameStudioToolsUpdateInput = Schema.Union([
  Schema.Struct({ op: Schema.Literal("search-again") }),
  Schema.Struct({
    op: Schema.Literal("set-note"),
    toolId: StudioToolId,
    note: Schema.NullOr(ToolNote),
  }),
  Schema.Struct({ op: Schema.Literal("set-off"), toolId: StudioToolId, off: Schema.Boolean }),
  Schema.Struct({
    op: Schema.Literal("remove-method"),
    toolId: StudioToolId,
    methodId: GameStudioEntityId,
  }),
  Schema.Struct({
    op: Schema.Literal("add"),
    name: Label,
    does: Line,
    group: StudioToolGroup,
    /** A file, a folder or a web address. */
    path: Schema.optionalKey(GameStudioPath),
    note: Schema.optionalKey(ToolNote),
  }),
  Schema.Struct({ op: Schema.Literal("remove"), toolId: StudioToolId }),
  Schema.Struct({
    op: Schema.Literal("set-when-needed"),
    /** The name of an MCP server that Settings has turned off for chats. */
    server: Label,
    whenNeeded: Schema.Boolean,
  }),
  Schema.Struct({
    op: Schema.Literal("choose"),
    jobId: StudioJobId,
    /** Null lets the last check decide again. */
    toolId: Schema.NullOr(StudioToolId),
  }),
  Schema.Struct({ op: Schema.Literal("remove-job"), jobId: StudioJobId }),
  Schema.Struct({
    op: Schema.Literal("set-verdict"),
    findId: GameStudioEntityId,
    /** Null forgets it. */
    verdict: Schema.NullOr(StudioFindVerdict),
  }),
]);
export type GameStudioToolsUpdateInput = typeof GameStudioToolsUpdateInput.Type;

export const GameStudioToolsUpdateResult = Schema.Struct({
  /** The tool that changed or was added. */
  toolId: Schema.NullOr(StudioToolId),
});
export type GameStudioToolsUpdateResult = typeof GameStudioToolsUpdateResult.Type;

/** The user approves on a web page and pastes back the address it ends on. */
export const GameStudioToolsSignInInput = Schema.Struct({
  /** The name of an MCP server that starts when it is needed. */
  server: Label,
  /** Missing at the start. */
  callbackUrl: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(16_384))),
});
export type GameStudioToolsSignInInput = typeof GameStudioToolsSignInInput.Type;

export const GameStudioToolsSignInResult = Schema.Struct({
  /** The page to approve on, or null once signed in. */
  authorizationUrl: Schema.NullOr(Schema.String),
});
export type GameStudioToolsSignInResult = typeof GameStudioToolsSignInResult.Type;
