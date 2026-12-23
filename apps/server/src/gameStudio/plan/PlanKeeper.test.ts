import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2RunStatus,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { StudioPlan } from "@t3tools/contracts/studioPlan";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../../config.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import { scratchFolderRoot } from "../../project/ManagedProjectFolders.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import * as KnownWorkspaces from "../../workspace/KnownWorkspaces.ts";
import * as MediaLibrary from "../MediaLibrary.ts";
import * as PlanKeeper from "./PlanKeeper.ts";
import * as StudioPlans from "./StudioPlans.ts";

const threadId = ThreadId.make("thread");
const projectId = ProjectId.make("project");
const nodeId = NodeId.make("node");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "model" };

const layer = Layer.mergeAll(
  ProviderReplayHarness.layerWithRegistry(
    { name: "plan-keeper" },
    ProviderAdapterRegistry.layerFromAdapters([]),
    { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
  ),
  ProjectStore.layer,
  StudioPlans.layer,
).pipe(
  Layer.provideMerge(MediaLibrary.layer),
  Layer.provide(
    Layer.succeed(KnownWorkspaces.KnownWorkspaces)({
      contains: () => Effect.succeed(true),
      assertContains: () => Effect.void,
    }),
  ),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-plan-keeper-" })),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(NodeCrypto.layerDigest),
  Layer.provideMerge(NodeServices.layer),
);

/** What the model says to each kind of question. Tasks are named by title, as numbers move. */
interface Answers {
  about?: string;
  doing?: ReadonlyArray<string>;
  made?: Readonly<Record<string, string>>;
  review?: ReadonlyArray<string>;
}

function answer(
  prompt: string,
  { about = "kind: none", doing = [], made = {}, review = [] }: Answers,
) {
  const numberOf = (title: string) =>
    prompt
      .split("\n")
      .find((line) => line.replace(/^\d+\. /u, "").startsWith(title))!
      .split(".")[0];
  if (prompt.includes("kind: game, app")) return about;
  if (prompt.includes("Answer with one line")) return `doing: ${doing.map(numberOf).join(", ")}`;
  return [
    ...Object.entries(made).map(([title, what]) => `${numberOf(title)}. ${title}: ${what}`),
    `review: ${review.map(numberOf).join(", ")}`,
  ].join("\n");
}

/** One chat in a new project or in none, with a keeper that asks a model which says `answers`. */
const chat = Effect.fn("test.chat")(function* ({ hasProject = true } = {}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sink = yield* EventSink.EventSinkV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const plans = yield* StudioPlans.StudioPlans;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const workspaceRoot = hasProject
    ? yield* fs.realPath(yield* fs.makeTempDirectoryScoped())
    : scratchFolderRoot(baseDir, path);
  const root = hasProject ? workspaceRoot : path.join(workspaceRoot, "own");
  yield* fs.makeDirectory(root, { recursive: true });
  const sleeps = yield* Queue.unbounded<number>();
  const answers: Answers = {};
  const prompts: string[] = [];
  const at = yield* DateTime.now;
  const iso = DateTime.formatIso(at);

  yield* projects.apply({
    aggregateKind: "project",
    aggregateId: projectId,
    occurredAt: iso,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    sequence: 1,
    eventId: EventId.make("project-created"),
    type: "project.created",
    payload: {
      projectId,
      title: "Pond",
      workspaceRoot,
      defaultModelSelection: null,
      scripts: [],
      createdAt: iso,
      updatedAt: iso,
    },
  });

  let count = 0;
  const say = <Type extends OrchestrationV2DomainEvent["type"]>(
    type: Type,
    payload: Extract<OrchestrationV2DomainEvent, { readonly type: Type }>["payload"],
  ) =>
    sink.write({
      events: [
        {
          id: EventId.make(`event-${count++}`),
          type,
          threadId,
          occurredAt: at,
          payload,
        } as OrchestrationV2DomainEvent,
      ],
    });
  yield* say("thread.created", {
    id: threadId,
    projectId,
    title: "Frog game",
    createdBy: "user",
    creationSource: "web",
    providerInstanceId: instanceId,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: hasProject ? null : root,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: at,
    deletedAt: null,
  });

  const testClock = yield* Clock.Clock;
  const clock: Clock.Clock = {
    ...testClock,
    sleep: (duration) =>
      Queue.offer(sleeps, Duration.toMillis(duration)).pipe(
        Effect.andThen(testClock.sleep(duration)),
      ),
  };
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const textGeneration = yield* TextGeneration.TextGeneration;
  yield* Layer.build(
    PlanKeeper.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          // From the first event, so that none is missed while the keeper starts.
          Layer.succeed(
            Orchestrator.OrchestratorV2,
            Orchestrator.OrchestratorV2.of({
              ...orchestrator,
              streamReactorEvents: (reactor) => orchestrator.streamReactorEvents(reactor, 0),
            }),
          ),
          Layer.succeed(
            TextGeneration.TextGeneration,
            TextGeneration.TextGeneration.of({
              ...textGeneration,
              generateTranscriptionPostProcessing: ({ prompt }) =>
                Effect.sync(() => {
                  prompts.push(prompt);
                  return { transcription: answer(prompt, answers) };
                }),
            }),
          ),
        ),
      ),
    ),
  ).pipe(Effect.provideService(Clock.Clock, clock));

  const runOf = (ordinal: number) => ({
    id: RunId.make(`run-${ordinal}`),
    threadId,
    ordinal,
    providerInstanceId: instanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`ask-${ordinal}`),
    rootNodeId: nodeId,
    activeAttemptId: null,
    requestedAt: at,
    startedAt: at,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  });

  return {
    answers,
    prompts,
    ask: Effect.fn("test.ask")(function* (ordinal: number, text: string) {
      const run = runOf(ordinal);
      yield* say("message.updated", {
        id: run.userMessageId,
        threadId,
        runId: run.id,
        nodeId,
        role: "user",
        text,
        attachments: [],
        streaming: false,
        createdBy: "user",
        creationSource: "web",
        createdAt: at,
        updatedAt: at,
      });
      yield* say("run.created", { ...run, status: "running" });
    }),
    end: (ordinal: number, status: OrchestrationV2RunStatus) =>
      say("run.updated", { ...runOf(ordinal), status, completedAt: at }),
    /** Only a project with git has the files of a turn in its checkpoint. */
    write: Effect.fn("test.write")(function* (ordinal: number, file: string, hasGit = true) {
      yield* fs.writeFileString(path.join(root, file), "function hop() {}");
      yield* say("checkpoint.captured", {
        id: CheckpointId.make(file),
        threadId,
        scopeId: CheckpointScopeId.make("scope"),
        runId: RunId.make(`run-${ordinal}`),
        nodeId,
        parentCheckpointId: null,
        ordinalWithinScope: ordinal,
        appRunOrdinal: ordinal,
        ref: CheckpointRef.make(`refs/${file}`),
        status: hasGit ? "ready" : "missing",
        files: hasGit ? [{ path: file, kind: "added", additions: 1, deletions: 0 }] : [],
        capturedAt: at,
      });
    }),
    /** Waits until the keeper pauses for this long, then lets that time pass. */
    afterPause: Effect.fn("test.afterPause")(function* (pause: Duration.Input) {
      const wanted = Duration.toMillis(pause);
      yield* Stream.fromQueue(sleeps).pipe(
        Stream.filter((ms) => ms === wanted),
        Stream.runHead,
      );
      yield* TestClock.adjust(pause);
    }),
    planWhen: (isReady: (plan: StudioPlan) => boolean) =>
      plans.subscribe({ cwd: root }).pipe(
        Stream.flatMap(({ plan }) => (plan && isReady(plan) ? Stream.succeed(plan) : Stream.empty)),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      ),
  };
});

const statusOf = ({ steps }: StudioPlan, title: string) =>
  steps.find((step) => step.title === title)?.status;
const partOf = ({ steps }: StudioPlan, title: string, name: string) =>
  steps.find((step) => step.title === title)?.parts?.find((part) => part.name === name)?.status;

it.layer(layer)("PlanKeeper", (it) => {
  it.effect("writes the plan of a new game and follows what its chat makes", () =>
    Effect.gen(function* () {
      const { afterPause, answers, ask, end, planWhen, write } = yield* chat();
      answers.about = "kind: game\nsize: small\ngenre: platformer\nname: Pond\ncharacters: Frog";
      answers.doing = ["Playable build", "Character movement", "HUD"];
      yield* ask(1, "Make a small game with a frog");
      yield* afterPause("2 seconds");
      const begun = yield* planWhen((plan) => statusOf(plan, "HUD") === "making");
      expect(begun.name).toBe("Pond");
      expect(statusOf(begun, "Playable build")).toBe("making");

      yield* write(1, "index.html");
      answers.made = { "Playable build": "all" };
      yield* afterPause("5 minutes");
      yield* planWhen((plan) => statusOf(plan, "Playable build") === "done");

      answers.made = { "Character movement": "Run", Frog: "Animations" };
      answers.review = ["Frog"];
      yield* end(1, "completed");
      yield* afterPause("2 seconds");
      const made = yield* planWhen(
        (plan) => plan.checkedAt !== undefined && statusOf(plan, "HUD") === "todo",
      );
      expect(partOf(made, "Character movement", "Run")).toBe("done");
      expect(partOf(made, "Character movement", "Jump")).toBe("todo");
      expect(statusOf(made, "Frog")).toBe("review");

      // The next request is about something else, so what the chat had shown is fine.
      answers.doing = ["HUD"];
      yield* ask(2, "Now show the lives");
      yield* afterPause("2 seconds");
      const next = yield* planWhen((plan) => statusOf(plan, "HUD") === "making");
      expect(partOf(next, "Frog", "Animations")).toBe("done");
      expect(partOf(next, "Frog", "SFX")).toBe("todo");

      yield* write(2, "hud.js", false);
      answers.made = { "Win and lose": "Lose" };
      yield* end(2, "interrupted");
      yield* afterPause("2 seconds");
      const stopped = yield* planWhen((plan) => partOf(plan, "Win and lose", "Lose") === "done");
      expect(statusOf(stopped, "HUD")).toBe("making");
    }).pipe(Effect.scoped),
  );
});

it.layer(layer)("PlanKeeper without a project", (it) => {
  it.effect("asks nothing before there is a file, and plans only the chat's own folder", () =>
    Effect.gen(function* () {
      const { afterPause, answers, ask, planWhen, prompts, write } = yield* chat({
        hasProject: false,
      });
      answers.about = "kind: game\nsize: small\ngenre: platformer\nname: Pond";
      answers.doing = ["HUD"];
      yield* ask(1, "Make a small game with a frog");
      yield* afterPause("2 seconds");
      yield* afterPause("10 seconds");
      expect(prompts).toEqual([]);

      yield* write(1, "index.html");
      yield* afterPause("10 seconds");
      const plan = yield* planWhen((plan) => statusOf(plan, "HUD") === "making");
      expect(plan.name).toBe("Pond");
    }).pipe(Effect.scoped),
  );
});
