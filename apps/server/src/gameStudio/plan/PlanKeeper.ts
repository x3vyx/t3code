/**
 * Keeps the plan of each project true. A model of its own reads what a chat was asked for and what
 * it made, so the agent in the chat neither hears of the plan nor spends anything on it.
 *
 * @module PlanKeeper
 */
import type { ProjectId, RunId } from "@t3tools/contracts/baseSchemas";
import type { GameStudioError } from "@t3tools/contracts/gameStudio";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { isListedThreadLineage, type OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import {
  STUDIO_PLAN_MAX_FILES,
  type StudioPlan,
  type StudioPlanEdit,
  type StudioPlanStep,
} from "@t3tools/contracts/studioPlan";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { forkParked } from "../../serverActivation.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import { studioFailure } from "../studioPaths.ts";
import { parseAbout, parseBegin, parseMarks, parseWithout } from "./keeper/answers.ts";
import { chatWork, type ChatTurn } from "./keeper/chatWork.ts";
import { outlinePlan } from "./keeper/outline.ts";
import {
  describeProjectFiles,
  hasFiles,
  isNearlyEmpty,
  lookInto,
  readProjectFiles,
} from "./keeper/projectFiles.ts";
import {
  aboutPrompt,
  beginPrompt,
  describeWork,
  looksPrompt,
  marksPrompt,
} from "./keeper/prompts.ts";
import { projectCheck } from "./projectCheck.ts";
import * as StudioPlans from "./StudioPlans.ts";

const LIVE: ReadonlySet<string> = new Set(["preparing", "starting", "running", "waiting"]);
const OVER: ReadonlySet<string> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

const MODELS_AT_ONCE = 2;
/** What a turn asks and answers is saved a moment after its state changes. */
const SAVED_AFTER = "2 seconds";
const FIRST_FILE_EVERY = "10 seconds";
/** Someone who watches sees tasks finish, while a turn of many hours is not read all the time. */
const FIRST_LOOK_MINUTES = 5;
const LAST_LOOK_MINUTES = 30;
const NOTHING_WHOLE =
  "The files of this project do not show a game, an app, a video, a song or a picture yet, so there is nothing to plan.";
const NO_ANSWER =
  "The model for small texts did not answer. Try it again, or choose another one in Settings.";
/** A provider that starts the chat's own agent at the same moment can be too busy to answer. */
const TRY_AGAIN = { times: 2, schedule: Schedule.exponential("10 seconds") };
/** What providers call how long a model thinks. */
const EFFORTS = ["reasoningEffort", "effort"];

interface Turn extends ChatTurn {
  /** The project its plan is of. The chat can work in a checkout of its own. */
  readonly root: string;
  readonly projectId: ProjectId;
  /** Whether the project was still nearly empty when the turn began. */
  readonly isNew: boolean;
  readonly hasProject: boolean;
}

/** Sorting out what is made needs a careful reader, and not a deep thinker. */
const atLowEffort = ({ options = [], ...selection }: ModelSelection): ModelSelection => ({
  ...selection,
  options: [
    ...options.filter(({ id }) => !EFFORTS.includes(id)),
    ...EFFORTS.map((id) => ({ id, value: "low" })),
  ],
});

type StepEdit = NonNullable<StudioPlanEdit["steps"]>[number];

/** What a chat left at `from` goes to `to`, except for the tasks that something else is said of. */
function moveOn(
  { steps }: StudioPlan,
  { threadId }: OrchestrationV2Run,
  [from, to]: readonly ["making" | "review", "todo" | "done"],
  except: ReadonlyArray<StepEdit> = [],
): ReadonlyArray<StepEdit> {
  const others = new Set(except.map(({ id }) => id));
  const isLeft = (step: StudioPlanStep) => step.threadId === threadId && !others.has(step.id);
  return steps.filter(isLeft).flatMap(({ id, status, parts = [] }): StepEdit[] => {
    const left = parts.filter((part) => part.status === from);
    if (left.length > 0) return [{ id, parts: left.map(({ name }) => ({ name, status: to })) }];
    return parts.length === 0 && status === from ? [{ id, status: to }] : [];
  });
}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const isProject = yield* projectCheck;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fs = yield* FileSystem.FileSystem;
  const { keeping } = yield* StudioPlans.StudioPlans;
  const chats = yield* chatWork;
  const models = yield* Semaphore.make(MODELS_AT_ONCE);
  const followed = yield* FiberMap.make<RunId>();
  const scanning = yield* FiberMap.make<string>();
  const endings = new Map<RunId, Deferred.Deferred<OrchestrationV2Run>>();
  /** Projects without a plan that were read once, so not every turn reads them again. */
  const seen = new Set<string>();

  const now = Effect.map(DateTime.now, DateTime.formatIso);

  const ask = Effect.fn("PlanKeeper.ask")(
    function* (projectId: ProjectId | null, prompt: string) {
      const { settings } = resolveProjectSettings(yield* serverSettings.getSettings, projectId);
      // It gets everything it needs in the prompt, and must not read the instructions of a project.
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-studio-plan-" });
      const { transcription } = yield* textGeneration.generateTranscriptionPostProcessing({
        cwd,
        prompt,
        modelSelection: atLowEffort(settings.textGenerationModelSelection),
      });
      return transcription;
    },
    Effect.scoped,
    (effect) => models.withPermits(1)(effect),
    Effect.retry(TRY_AGAIN),
    Effect.mapError((cause) => studioFailure("keepPlan", cause, "runtime_error", NO_ANSWER)),
  );

  /** Compares a project with its plan, and writes that first when it has none. */
  const readProject = Effect.fn("PlanKeeper.readProject")(function* (
    root: string,
    projectId: ProjectId | null,
    isAsked: boolean,
  ) {
    const since = yield* now;
    const files = yield* Effect.promise(() => readProjectFiles(root));
    const evidence = yield* Effect.promise(() => describeProjectFiles(files));
    const known = (yield* keeping.read(root)).plan;
    const about = known ? null : parseAbout(yield* ask(projectId, aboutPrompt(evidence, true)));
    if (!known && !about) {
      return isAsked
        ? yield* studioFailure("keepPlan", null, "invalid_input", NOTHING_WHOLE)
        : undefined;
    }
    const plan = known ?? (about && (yield* keeping.start(root, about)));
    if (!plan) return;
    const outline = outlinePlan(plan);
    const looks = yield* ask(projectId, looksPrompt(outline, evidence));
    const found = yield* Effect.promise(() => lookInto(files, looks));
    const isNew = plan.checkedAt === undefined;
    const all = `${evidence}\n\nFound in its files:\n\n${found}`;
    const answer = yield* ask(projectId, marksPrompt(outline, all, "scan", isNew));
    yield* keeping.edit({
      cwd: root,
      since: known ? since : yield* now,
      isChecked: true,
      edit: () => parseMarks(answer, plan, outline, true),
      ...(isNew ? { after: (current) => parseWithout(answer, outline, current) } : {}),
    });
  });

  /** Answers false when the model did not, so that it is asked again later. */
  const begin = Effect.fn("PlanKeeper.begin")(function* (turn: Turn) {
    const { run, root, projectId, isNew } = turn;
    const work = yield* chats.begun(turn);
    // Nobody asked for anything when it only goes on with what it did.
    if (work.asks.length === 0) return true;
    const evidence = describeWork(work);
    const known = yield* keeping.read(root);
    if (!known.isOn || (!known.plan && !isNew)) return true;
    const isDone = yield* keeping.whileReading(
      root,
      Effect.gen(function* () {
        const about = known.plan
          ? null
          : parseAbout(yield* ask(projectId, aboutPrompt(evidence, false)));
        const plan = known.plan ?? (about && (yield* keeping.start(root, about)));
        if (!plan) return true;
        const since = yield* now;
        const outline = outlinePlan(plan);
        const { steps: doing = [] } = parseBegin(
          yield* ask(projectId, beginPrompt(outline, evidence)),
          outline,
        );
        yield* keeping.edit({
          cwd: root,
          threadId: run.threadId,
          since,
          // Whoever asks for something else is content with what they were shown.
          edit: (current) => ({
            steps: [...moveOn(current, run, ["review", "done"], doing), ...doing],
          }),
        });
        return true;
      }),
    );
    return isDone ?? false;
  });

  /** Marks what a turn made so far, and returns what it read for that. */
  const look = Effect.fn("PlanKeeper.look")(function* (
    turn: Turn,
    moment: "working" | "end",
    before: string,
  ) {
    const { run, root, projectId } = turn;
    const { plan, isOn } = yield* keeping.read(root);
    if (!plan || !isOn) return before;
    const { work, results } = yield* chats.done(turn);
    const evidence = describeWork(work);
    if (work.files.length === 0 || evidence === before) return before;
    const since = yield* now;
    const outline = outlinePlan(plan);
    const isNew = plan.checkedAt === undefined;
    const answer = yield* ask(projectId, marksPrompt(outline, evidence, moment, isNew));
    const { steps = [], ...marks } = parseMarks(answer, plan, outline, isNew);
    yield* keeping.edit({
      cwd: root,
      threadId: run.threadId,
      since,
      isChecked: moment === "end",
      edit: (current) => ({
        ...marks,
        steps: [
          ...(moment === "working" ? moveOn(current, run, ["making", "todo"], steps) : []),
          ...steps,
        ],
        files: results.slice(0, STUDIO_PLAN_MAX_FILES),
      }),
    });
    return evidence;
  });

  /** Reads a turn again and again until it is over. */
  const watch = Effect.fn("PlanKeeper.watch")(function* (
    turn: Turn,
    beginIfNeeded: Effect.Effect<void, GameStudioError>,
  ) {
    let read = "";
    for (let minutes = FIRST_LOOK_MINUTES; ; minutes = Math.min(minutes * 1.5, LAST_LOOK_MINUTES)) {
      yield* Effect.sleep(`${minutes} minutes`);
      yield* beginIfNeeded;
      read = (yield* keeping.whileReading(turn.root, look(turn, "working", read))) ?? read;
    }
  });

  const finish = Effect.fn("PlanKeeper.finish")(function* (turn: Turn) {
    const { run, root, projectId } = turn;
    const { plan, isOn } = yield* keeping.read(root);
    if (!isOn) return;
    if (!plan) {
      const { work } = yield* chats.done(turn);
      if (work.files.length === 0 || seen.has(root)) return;
      seen.add(root);
      const guess = yield* keeping.guess(root);
      // Most code is no app that someone wants to plan from the first idea to the launch.
      if (guess === null || guess === "app") return;
      return yield* keeping.whileReading(root, readProject(root, projectId, false));
    }
    yield* keeping.whileReading(root, look(turn, "end", ""));
    // What it stopped in the middle of waits there for whoever goes on.
    if (run.status !== "completed") return;
    yield* keeping.edit({
      cwd: root,
      threadId: run.threadId,
      since: yield* now,
      edit: (current) => ({ steps: moveOn(current, run, ["making", "todo"]) }),
    });
  });

  const turnOf = Effect.fn("PlanKeeper.turnOf")(function* (run: OrchestrationV2Run) {
    const thread = yield* orchestrator.getThreadShell(run.threadId);
    if (!thread || thread.delegatedFrom != null || !isListedThreadLineage(thread.lineage)) {
      return null;
    }
    const project = yield* projects.get(thread.projectId);
    if (Option.isNone(project)) return null;
    const { workspaceRoot } = project.value;
    const { title, worktreePath, projectId } = thread;
    const hasProject = yield* isProject(workspaceRoot);
    const root = hasProject ? workspaceRoot : worktreePath;
    if (root === null) return null;
    const isNew = yield* Effect.promise(() => isNearlyEmpty(root));
    const checkout = worktreePath ?? root;
    return { run, title, root, projectId, isNew, hasProject, checkout } satisfies Turn;
  });

  /** Waits for the first file, and answers false when the turn ends without one. */
  const makesSomething = (root: string, ending: Deferred.Deferred<OrchestrationV2Run>) => {
    const isMade = Effect.promise(() => hasFiles(root));
    return isMade.pipe(
      Effect.repeat({ until: Boolean, schedule: Schedule.spaced(FIRST_FILE_EVERY) }),
      Effect.raceFirst(Deferred.await(ending)),
      Effect.andThen(isMade),
    );
  };

  const follow = Effect.fn("PlanKeeper.follow")(
    function* (run: OrchestrationV2Run, ending: Deferred.Deferred<OrchestrationV2Run>) {
      const turn = yield* turnOf(run);
      if (!turn || !(yield* keeping.read(turn.root)).isOn) return;
      yield* Effect.sleep(SAVED_AFTER);
      // Most chats without a project are questions, and a model does not have to hear of those.
      if (!turn.hasProject && !(yield* makesSomething(turn.root, ending))) return;
      let isBegun = false;
      const beginIfNeeded = Effect.suspend(() =>
        isBegun
          ? Effect.void
          : Effect.map(begin(turn), (isDone) => {
              isBegun = isDone;
            }),
      );
      // A quick turn can be over before its plan is written, and still needs one.
      yield* beginIfNeeded;
      const last = yield* Effect.raceFirst(Deferred.await(ending), watch(turn, beginIfNeeded));
      yield* Effect.sleep(SAVED_AFTER);
      yield* beginIfNeeded;
      yield* finish({ ...turn, run: last });
    },
    Effect.catchCause((cause) => Effect.logWarning("A plan was not kept", { cause })),
  );

  const onRun = Effect.fnUntraced(function* (run: OrchestrationV2Run) {
    const ending = endings.get(run.id);
    if (OVER.has(run.status) && ending) yield* Deferred.succeed(ending, run);
    if (!LIVE.has(run.status) || ending) return;
    const next = yield* Deferred.make<OrchestrationV2Run>();
    endings.set(run.id, next);
    yield* FiberMap.run(
      followed,
      run.id,
      follow(run, next).pipe(Effect.ensuring(Effect.sync(() => endings.delete(run.id)))),
    );
  });

  yield* forkParked(
    Stream.runForEach(orchestrator.streamReactorEvents("lifecycle"), (event) =>
      event.type === "run.created" || event.type === "run.updated"
        ? onRun(event.payload)
        : Effect.void,
    ),
  );
  const scan = Effect.fn("PlanKeeper.scan")(
    function* (cwd: string) {
      const project = yield* projects.findActiveByWorkspaceRoot(cwd);
      const projectId = Option.getOrNull(Option.map(project, (row) => row.projectId));
      yield* keeping.whileReading(cwd, readProject(cwd, projectId, true));
    },
    Effect.catchCause((cause) => Effect.logWarning("A project was not read", { cause })),
  );
  yield* forkParked(
    Stream.runForEach(keeping.scans, (cwd) =>
      FiberMap.run(scanning, cwd, scan(cwd), { onlyIfMissing: true }),
    ),
  );
});

export const layer = Layer.effectDiscard(make);
