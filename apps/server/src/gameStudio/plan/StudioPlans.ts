import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { GameStudioError } from "@t3tools/contracts/gameStudio";
import {
  StudioPlan,
  type GameStudioPlanProgress,
  type GameStudioPlanState,
  type GameStudioPlanSubscribeInput,
  type GameStudioPlanUpdateInput,
  type GameStudioPlanUpdateResult,
  type StudioPlanAbout,
  type StudioPlanEdit,
  type StudioPlanKeeping,
  type StudioPlanKind,
} from "@t3tools/contracts/studioPlan";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";

import * as ServerConfig from "../../config.ts";
import * as MediaLibrary from "../MediaLibrary.ts";
import { fileFailure, studioFailure, studioPaths } from "../studioPaths.ts";
import { guessKind } from "./guessKind.ts";
import { editPlan, growPlan, startPlan, type PlanEditOutcome } from "./planEdits.ts";

/** What the app keeps about a project's plan, beside its other data and never in the project. */
const SavedPlan = Schema.Struct({
  /** The folder it is about, for whoever finds the file. */
  project: Schema.String,
  /** Someone keeps the plan by hand, or wants none. */
  isOff: Schema.optionalKey(Schema.Literal(true)),
  plan: Schema.NullOr(StudioPlan),
});
type SavedPlan = typeof SavedPlan.Type;

const SavedJson = Schema.fromJsonString(SavedPlan, { space: 1 });
const decode = Schema.decodeEffect(SavedJson);
const encode = Schema.encodeEffect(SavedJson);
const now = Effect.map(DateTime.now, DateTime.formatIso);

/** How often the plan is being read against its project right now, and why that last failed. */
interface Reading {
  readonly count: number;
  readonly since?: string;
  readonly problem?: string;
}
const NOT_READING: Reading = { count: 0 };

export interface KeeperEdit {
  readonly cwd: string;
  readonly threadId?: ThreadId | undefined;
  /** When the keeper began to look. What someone changed after that stays as they left it. */
  readonly since: string;
  readonly isChecked?: boolean;
  readonly edit: (plan: StudioPlan) => StudioPlanEdit;
  /** What follows once that is in the plan. */
  readonly after?: (plan: StudioPlan) => StudioPlanEdit;
}

/** What the app itself does with a plan while chats work on its project. */
export interface PlanKeeping {
  readonly read: (
    cwd: string,
  ) => Effect.Effect<{ readonly plan: StudioPlan | null; readonly isOn: boolean }, GameStudioError>;
  /** Writes the plan of a project that still has none and is not to go without. */
  readonly start: (
    cwd: string,
    about: StudioPlanAbout,
  ) => Effect.Effect<StudioPlan | null, GameStudioError>;
  readonly edit: (input: KeeperEdit) => Effect.Effect<StudioPlan | null, GameStudioError>;
  /** Shows that the plan is being compared with the project, and why it could not be. */
  readonly whileReading: <A, R>(
    cwd: string,
    look: Effect.Effect<A, GameStudioError, R>,
  ) => Effect.Effect<A | null, never, R>;
  /** What a project without a plan looks like to be. */
  readonly guess: (cwd: string) => Effect.Effect<StudioPlanKind | null>;
  /** The projects someone asked to have read. */
  readonly scans: Stream.Stream<string>;
}

export interface AgentPlanEdit {
  readonly cwd: string;
  readonly edit: StudioPlanEdit;
  readonly threadId?: ThreadId | undefined;
}

export class StudioPlans extends Context.Service<
  StudioPlans,
  {
    /** The plan as it is now, then again after each change. */
    readonly subscribe: (
      input: GameStudioPlanSubscribeInput,
    ) => Stream.Stream<GameStudioPlanState, GameStudioError>;
    /** Only how far it is, so every open chat can show it. */
    readonly progress: (
      input: GameStudioPlanSubscribeInput,
    ) => Stream.Stream<GameStudioPlanProgress, GameStudioError>;
    readonly update: (
      input: GameStudioPlanUpdateInput,
    ) => Effect.Effect<GameStudioPlanUpdateResult, GameStudioError>;
    readonly read: (cwd: string) => Effect.Effect<StudioPlan | null, GameStudioError>;
    readonly editAsAgent: (
      input: AgentPlanEdit,
    ) => Effect.Effect<PlanEditOutcome & { readonly before: StudioPlan }, GameStudioError>;
    readonly keeping: PlanKeeping;
  }
>()("t3/gameStudio/plan/StudioPlans") {}

/** Leaves out what is gone by now, and what someone changed while the keeper was reading. */
function stillOpen(plan: StudioPlan, edit: StudioPlanEdit, since: string): StudioPlanEdit {
  const steps = edit.steps?.filter(({ id }) => {
    if (id === undefined) return true;
    const step = plan.steps.find((candidate) => candidate.id === id);
    return step !== undefined && Date.parse(step.changedAt) <= Date.parse(since);
  });
  return { ...edit, ...(steps ? { steps } : {}) };
}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const paths = yield* studioPaths;
  const libraries = yield* MediaLibrary.MediaLibrary;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const directory = path.join(stateDir, "studio-plans");
  const scans = yield* Queue.unbounded<string>();
  const readings = yield* SubscriptionRef.make<ReadonlyMap<string, Reading>>(new Map());

  const fileFor = Effect.fn("StudioPlans.fileFor")(function* (root: string) {
    const key = yield* digest
      .digest(Digest.sha256, new TextEncoder().encode(root))
      .pipe(Effect.map(Hex.encode), Effect.orDie);
    const name = path.basename(root).replaceAll(/[^\p{L}\p{N}]+/gu, "-");
    return path.join(directory, `${name.slice(0, 40)}-${key.slice(0, 16)}.json`);
  });

  const load = Effect.fn("StudioPlans.load")(function* (root: string, file: string) {
    const nothing: SavedPlan = { project: root, plan: null };
    const text = yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
      Effect.mapError(fileFailure("readPlan")),
    );
    if (text === null) return nothing;
    return yield* decode(text).pipe(
      // Another version may read it, so it is kept.
      Effect.tapError(() => fs.rename(file, `${file}.unreadable`).pipe(Effect.ignore)),
      Effect.tapError((cause) => Effect.logWarning("A saved plan cannot be read", { file, cause })),
      Effect.orElseSucceed(() => nothing),
    );
  });

  const guess = Effect.fn("StudioPlans.guess")(
    function* (root: string) {
      const library = yield* libraries.open(root);
      // The first folders of a large project already say what it is.
      yield* library.scanned.pipe(Effect.timeoutOption("3 seconds"));
      const { config } = yield* SubscriptionRef.get(library.state);
      const { counts } = library.index.list({
        directory: "",
        recursive: true,
        showHidden: false,
        sort: "newest",
        config,
      });
      return yield* Effect.promise(() => guessKind(root, counts));
    },
    Effect.scoped,
    Effect.orElseSucceed(() => null),
  );

  const plans = yield* RcMap.make({
    lookup: Effect.fn("StudioPlans.open")(function* (root: string) {
      const file = yield* fileFor(root);
      return {
        file,
        lock: yield* Semaphore.make(1),
        state: yield* SubscriptionRef.make(yield* load(root, file)),
      };
    }),
    idleTimeToLive: 0,
  });
  const open = Effect.fn("StudioPlans.openPlan")(function* (cwd: string) {
    const root = yield* paths.root(cwd);
    return { root, ...(yield* RcMap.get(plans, root)) };
  });

  const change = Effect.fn("StudioPlans.change")(function* <A>(
    cwd: string,
    use: (
      root: string,
      saved: SavedPlan,
    ) => Effect.Effect<readonly [SavedPlan, A], GameStudioError>,
  ) {
    const { root, file, lock, state } = yield* open(cwd);
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const before = yield* SubscriptionRef.get(state);
        const [next, answer] = yield* use(root, before);
        if (next === before) return answer;
        const text = yield* encode(next).pipe(
          Effect.mapError((cause) => studioFailure("writePlan", cause, "invalid_input")),
        );
        yield* paths
          .replace(file, Buffer.from(text))
          .pipe(Effect.mapError(fileFailure("writePlan")));
        yield* SubscriptionRef.set(state, next);
        return answer;
      }).pipe(Effect.uninterruptible),
    );
  }, Effect.scoped);

  const findFiles = Effect.fn("StudioPlans.findFiles")(function* (
    root: string,
    { steps = [], files: results = [] }: StudioPlanEdit,
  ) {
    const found = new Map<string, string>();
    const given = [
      ...results,
      ...steps.flatMap(({ files = [], parts = [] }) => [
        ...files,
        ...parts.flatMap(({ file }) => file ?? []),
      ]),
    ];
    for (const written of new Set(given)) {
      const relative = path.relative(root, path.resolve(root, written));
      const file = yield* paths.resolve(root, relative).pipe(Effect.option);
      if (file._tag === "None") continue;
      const info = yield* fs.stat(file.value.absolutePath).pipe(Effect.option);
      if (info._tag === "Some" && info.value.type === "File") {
        found.set(written, file.value.relativePath);
      }
    }
    return (written: string) => found.get(written) ?? null;
  });

  const noPlan = () =>
    new GameStudioError({
      operation: "editPlan",
      code: "not_found",
      detail: "This project has no plan yet.",
    });

  const update = Effect.fn("StudioPlans.update")(function* ({
    cwd,
    change: wanted,
  }: GameStudioPlanUpdateInput) {
    const at = yield* now;
    const context = { now: at, findFile: () => null };
    const plan = yield* change(
      cwd,
      Effect.fnUntraced(function* (root, before) {
        const { isOff: _isOff, ...rest } = before;
        const { plan } = before;
        const save = (next: SavedPlan) => [next, next.plan] as const;
        switch (wanted.op) {
          case "start":
            return save({ ...rest, plan: startPlan(wanted.about, context) });
          case "grow":
            if (!plan) return yield* noPlan();
            return save({ ...before, plan: growPlan(plan, context) });
          case "scan":
            return save(rest);
          case "keep":
            return save(wanted.isOn ? rest : { ...rest, isOff: true });
          case "delete":
            // Whoever removes it does not want to find it there again.
            return save({ ...rest, isOff: true, plan: null });
          case "restore":
            return save({
              ...rest,
              plan: { ...wanted.plan, revision: (plan?.revision ?? 0) + 1 },
            });
          case "edit": {
            if (!plan) return yield* noPlan();
            const { edit } = wanted;
            const findFile = yield* findFiles(root, edit);
            const outcome = editPlan(plan, edit, { now: at, findFile });
            const [problem] = outcome.problems;
            if (problem && outcome.changed.length === 0 && !edit.remove) {
              return yield* new GameStudioError({
                operation: "editPlan",
                code: "invalid_input",
                detail: problem,
              });
            }
            return save({ ...before, plan: outcome.plan });
          }
        }
      }),
    );
    if (wanted.op === "scan") yield* Queue.offer(scans, cwd);
    return { plan };
  });

  const editAsAgent = Effect.fn("StudioPlans.editAsAgent")(function* ({
    cwd,
    edit,
    threadId,
  }: AgentPlanEdit) {
    const at = yield* now;
    return yield* change(
      cwd,
      Effect.fnUntraced(function* (root, saved) {
        const { plan } = saved;
        if (!plan) return yield* noPlan();
        const findFile = yield* findFiles(root, edit);
        const outcome = editPlan(plan, edit, { now: at, threadId, findFile });
        return [
          { ...saved, plan: outcome.plan },
          { ...outcome, before: plan },
        ] as const;
      }),
    );
  });

  const changeReading = (root: string, next: (reading: Reading) => Reading) =>
    SubscriptionRef.update(readings, (all) =>
      new Map(all).set(root, next(all.get(root) ?? NOT_READING)),
    );

  const keeping: PlanKeeping = {
    read: Effect.fn("StudioPlans.keeping.read")(function* (cwd) {
      const { state } = yield* open(cwd);
      const { plan, isOff } = yield* SubscriptionRef.get(state);
      return { plan, isOn: !isOff };
    }, Effect.scoped),
    start: Effect.fn("StudioPlans.keeping.start")(function* (cwd, about) {
      const at = yield* now;
      return yield* change(cwd, (_root, saved) => {
        const isWanted = !saved.plan && !saved.isOff;
        const next = isWanted
          ? { ...saved, plan: startPlan(about, { now: at, findFile: () => null }) }
          : saved;
        return Effect.succeed([next, next.plan] as const);
      });
    }),
    edit: Effect.fn("StudioPlans.keeping.edit")(function* ({
      cwd,
      threadId,
      since,
      isChecked,
      edit: describe,
      after,
    }) {
      const at = yield* now;
      return yield* change(
        cwd,
        Effect.fnUntraced(function* (root, saved) {
          const { plan } = saved;
          if (!plan) return [saved, null] as const;
          const edit = stillOpen(plan, describe(plan), since);
          const findFile = yield* findFiles(root, edit);
          const context = { now: at, threadId, findFile };
          const edited = editPlan(plan, edit, context).plan;
          const whole = after ? editPlan(edited, after(edited), context).plan : edited;
          const next = isChecked ? { ...whole, checkedAt: at } : whole;
          return [{ ...saved, plan: next }, next] as const;
        }),
      );
    }),
    whileReading: Effect.fn("StudioPlans.keeping.whileReading")(function* (cwd, look) {
      const root = yield* paths.root(cwd).pipe(Effect.option);
      if (Option.isNone(root)) return null;
      const at = yield* now;
      yield* changeReading(root.value, ({ count, since = at }) => ({ count: count + 1, since }));
      const [problem, answer] = yield* look.pipe(
        Effect.map((found) => [undefined, found] as const),
        Effect.catch((error) => Effect.succeed([error.detail ?? error.message, null] as const)),
        Effect.onExit(() => changeReading(root.value, leaveReading)),
      );
      if (problem) yield* changeReading(root.value, (reading) => ({ ...reading, problem }));
      return answer;
    }),
    guess,
    scans: Stream.fromQueue(scans),
  };

  const describeKeeping = ({ isOff }: SavedPlan, reading: Reading): StudioPlanKeeping => ({
    isOn: !isOff,
    ...(reading.count > 0 && reading.since ? { busySince: reading.since } : {}),
    ...(reading.problem ? { problem: reading.problem } : {}),
  });

  return StudioPlans.of({
    subscribe: ({ cwd }) =>
      Stream.unwrap(
        Effect.map(open(cwd), ({ root, state }) => {
          const readingHere = SubscriptionRef.changes(readings).pipe(
            Stream.map((all) => all.get(root) ?? NOT_READING),
            Stream.changesWith((a, b) => a === b),
          );
          const guesses = SubscriptionRef.changes(state).pipe(
            Stream.switchMap((saved) => {
              const known = Stream.succeed({ saved, guess: null });
              // Looking through a large project takes a while, which nobody has to wait for.
              return saved.plan
                ? known
                : Stream.concat(
                    known,
                    Stream.fromEffect(Effect.map(guess(root), (kind) => ({ saved, guess: kind }))),
                  );
            }),
          );
          return Stream.zipLatestWith(
            guesses,
            readingHere,
            ({ saved, guess: kind }, reading): GameStudioPlanState => ({
              plan: saved.plan,
              guess: kind,
              keeping: describeKeeping(saved, reading),
            }),
          );
        }),
      ),
    progress: ({ cwd }) =>
      Stream.unwrap(
        Effect.map(open(cwd), ({ state }) =>
          SubscriptionRef.changes(state).pipe(
            Stream.map(({ plan }): GameStudioPlanProgress => ({
              progress: plan && {
                done: plan.steps.filter(({ status }) => status === "done").length,
                total: plan.steps.length,
              },
            })),
            Stream.changesWith(
              ({ progress: a }, { progress: b }) => a?.done === b?.done && a?.total === b?.total,
            ),
          ),
        ),
      ),
    update,
    read: Effect.fn("StudioPlans.read")(function* (cwd) {
      const { plan } = yield* keeping.read(cwd);
      return plan;
    }),
    editAsAgent,
    keeping,
  });
});

/** The last one to finish says that nobody reads any more. */
const leaveReading = ({ count, since }: Reading): Reading =>
  count > 1 && since ? { count: count - 1, since } : NOT_READING;

export const layer = Layer.effect(StudioPlans, make);
