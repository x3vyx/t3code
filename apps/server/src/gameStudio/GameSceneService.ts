import {
  GameAssetConfig,
  type GameStudioError,
  type GameStudioScene,
  type GameStudioSceneChooseInput,
  type GameStudioSceneChooseResult,
  type GameStudioSceneSubscribeInput,
} from "@t3tools/contracts/gameStudio";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Fiber from "effect/Fiber";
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

import * as ServerConfig from "../config.ts";
import { projectConfig } from "./GameStudioProjectConfig.ts";
import type { MediaItem } from "./mediaIndex.ts";
import { extensionOf, mediaTypeOf } from "./mediaKinds.ts";
import * as MediaLibrary from "./MediaLibrary.ts";
import { probeFile } from "./mediaProbe.ts";
import {
  isCoverName,
  isSamePicture,
  isSceneName,
  isShownName,
  lightOf,
  type SceneLook,
} from "./sceneLook.ts";
import * as SceneMedia from "./SceneMedia.ts";
import { StudioMediaUrls } from "./studioMedia.ts";
import { studioPaths } from "./studioPaths.ts";

const DAY_MS = 86_400_000;
/** Below this a picture is worse than the project's own light. */
const GOOD_ENOUGH = 0.3;
/** Pictures nearly as good as the best take turns, one each day. */
const NEARLY_AS_GOOD = 0.8;
const MAX_TURNS = 5;
const MAX_CHOICES = 24;
/** Of the pictures whose names say they are for others, and as many of the rest. */
const LOOKED_AT = 150;
/** An answer from this many of each comes before the others are read. */
const FIRST_LOOKED_AT = { shown: 20, others: 8 };
const PER_FOLDER = 6;
const VIEWED = 3;
const SMALLEST_FILE = 60_000;
const SMALLEST_SIDE = 620;
const PICTURE = /\.(?:png|jpe?g|webp|avif|mp4|m4v|mov|webm|mkv)$/iu;
/** Looking again waits at least this long, and longer in a project that takes long to read. */
const SHORTEST_REST_MS = 10 * 60_000;
const REST_PER_READ = 600;

const Colors = Schema.Struct({ shade: Schema.String, lamp: Schema.String, glow: Schema.String });
const SavedScene = Schema.fromJsonString(
  Schema.Struct({
    /** When to look through the project again. */
    nextAt: Schema.Finite,
    /** Best first. */
    choices: Schema.Array(Schema.Struct({ path: Schema.String, score: Schema.Finite })),
    skipped: Schema.Array(Schema.String),
    /** The last choice on view, and the day it was. */
    shown: Schema.NullOr(Schema.Struct({ path: Schema.String, day: Schema.Finite })),
    /** Of the project, for when no choice is good enough. */
    colors: Schema.NullOr(Colors),
  }),
);
type SavedScene = typeof SavedScene.Type;
const encodeSaved = Schema.encodeEffect(SavedScene);
const decodeSaved = Schema.decodeEffect(SavedScene);
const decodeConfig = Schema.decodeUnknownEffect(GameAssetConfig);

const NOTHING_SAVED: SavedScene = {
  nextAt: 0,
  choices: [],
  skipped: [],
  shown: null,
  colors: null,
};

type Scene = Omit<GameStudioScene, "relativeUrl">;

/** The picture, video or light that the app shows behind the chats of a project. */
export class GameSceneService extends Context.Service<
  GameSceneService,
  {
    readonly subscribe: (
      input: GameStudioSceneSubscribeInput,
    ) => Stream.Stream<GameStudioScene, GameStudioError>;
    readonly choose: (
      input: GameStudioSceneChooseInput,
    ) => Effect.Effect<GameStudioSceneChooseResult, GameStudioError>;
  }
>()("t3/gameStudio/GameSceneService") {}

interface Choice {
  readonly source: SceneMedia.SceneSource & { readonly relativePath: string };
  readonly look: SceneLook;
  readonly weight: number;
  readonly score: number;
}
const bestFirst = (a: Choice, b: Choice) => b.score - a.score;

/** The newest pictures of many folders. */
function sceneCandidates(
  items: ReadonlyArray<MediaItem>,
  verdicts: ReadonlyMap<string, "approved" | "changes" | undefined>,
) {
  const shown: MediaItem[] = [];
  const others: MediaItem[] = [];
  const perFolder = new Map<string, number>();
  const copies = new Set<string>();
  for (const item of items) {
    if (shown.length >= LOOKED_AT && others.length >= LOOKED_AT) break;
    if (item.sequence || item.size < SMALLEST_FILE || !PICTURE.test(item.name)) continue;
    const verdict = verdicts.get(item.path);
    if (verdict === "changes" || (verdict !== "approved" && !isSceneName(item.path))) continue;
    const group = verdict === "approved" || isShownName(item.path) ? shown : others;
    const inFolder = perFolder.get(item.directory) ?? 0;
    const copy = `${item.name}\0${item.size}`;
    if (group.length >= LOOKED_AT || copies.has(copy)) continue;
    if (inFolder >= PER_FOLDER && verdict !== "approved") continue;
    perFolder.set(item.directory, inFolder + 1);
    copies.add(copy);
    group.push(item);
  }
  // Later work counts for more, and so does what the user approved or made to present the rest.
  const weigh = (group: MediaItem[], weight: number, first: number) =>
    group.map(({ path }, rank) => ({
      path,
      isFirst: rank < first,
      weight:
        weight *
        (1 - (0.35 * rank) / LOOKED_AT) *
        (verdicts.get(path) === "approved" ? 1.35 : isCoverName(path) ? 1.2 : 1),
    }));
  return [
    ...weigh(shown, 1, FIRST_LOOKED_AT.shown),
    ...weigh(others, 0.78, FIRST_LOOKED_AT.others),
  ];
}

const dayOf = (ms: number) => Math.floor(ms / DAY_MS);

/** What to show, first one first. Today's stays until another is much better. */
function sceneOrder({ choices, skipped, shown }: SavedScene, nowMs: number) {
  const left = choices.filter(({ path, score }) => score >= GOOD_ENOUGH && !skipped.includes(path));
  const best = left[0]?.score ?? 0;
  const turns = left.filter(({ score }) => score >= best * NEARLY_AS_GOOD).slice(0, MAX_TURNS);
  const last = turns.findIndex(({ path }) => path === shown?.path);
  const first = last < 0 ? 0 : (last + (shown?.day === dayOf(nowMs) ? 0 : 1)) % turns.length;
  return [...turns.slice(first), ...turns.slice(0, first), ...left.slice(turns.length)];
}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const paths = yield* studioPaths;
  const project = yield* projectConfig;
  const libraries = yield* MediaLibrary.MediaLibrary;
  const media = yield* SceneMedia.SceneMedia;
  const urls = yield* StudioMediaUrls;
  const directory = path.join(
    (yield* ServerConfig.ServerConfig).providerStatusCacheDir,
    "studio-scenes",
  );
  /** Reading a whole project takes a while, so they take turns. The first look at one does not wait. */
  const firstLooks = yield* Semaphore.make(1);
  const otherLooks = yield* Semaphore.make(1);

  const readConfig = Effect.fn("GameSceneService.readConfig")(function* (root: string) {
    const { settings } = yield* project.read(root);
    return yield* decodeConfig(settings.assets ?? {});
  });

  const sourceOf = Effect.fn("GameSceneService.sourceOf")(
    function* (root: string, wanted: string) {
      const { absolutePath, relativePath } = yield* paths.resolve(root, wanted);
      const kind = mediaTypeOf(relativePath)?.kind;
      const info = yield* fs.stat(absolutePath);
      if (info.type !== "File" || (kind !== "image" && kind !== "video")) return null;
      const size = Number(info.size);
      const facts = yield* Effect.promise(() =>
        probeFile(absolutePath, extensionOf(relativePath), size),
      );
      if (!facts.width || !facts.height) return null;
      return {
        absolutePath,
        relativePath,
        size,
        modifiedMs: Math.floor(Option.getOrUndefined(info.mtime)?.getTime() ?? 0),
        kind,
        width: facts.width,
        height: facts.height,
        durationSeconds: facts.durationSeconds ?? 0,
        isDesigned: isCoverName(relativePath),
      };
    },
    Effect.orElseSucceed(() => null),
  );

  const candidatesOf = Effect.fn("GameSceneService.candidatesOf")(function* ({
    index,
    reviews,
    state,
  }: MediaLibrary.OpenLibrary) {
    const { config } = yield* SubscriptionRef.get(state);
    const { items } = index.list({
      directory: "",
      recursive: true,
      sort: "newest",
      showHidden: false,
      config,
    });
    return sceneCandidates(
      items,
      new Map(
        (yield* SubscriptionRef.get(reviews)).map(({ relativePath, verdict }) => [
          relativePath,
          verdict,
        ]),
      ),
    );
  });

  /** Completes when a project has a picture that was not there before. */
  const newPicture = Effect.fn("GameSceneService.newPicture")(function* (
    root: string,
    lastLookedAt: ReadonlySet<string> | undefined,
  ) {
    const library = yield* libraries.open(root);
    yield* library.scanned;
    const known =
      lastLookedAt ?? new Set((yield* candidatesOf(library)).map(({ path: found }) => found));
    yield* SubscriptionRef.changes(library.state).pipe(
      Stream.mapEffect(() => candidatesOf(library)),
      Stream.filter((candidates) => candidates.some(({ path: found }) => !known.has(found))),
      Stream.take(1),
      Stream.runDrain,
    );
  }, Effect.scoped);

  /** `publish` gets an answer as soon as there is one, and a better one when there is more to say. */
  const survey = Effect.fn("GameSceneService.survey")(function* (
    root: string,
    publish: (found: Pick<SavedScene, "nextAt" | "choices" | "colors">) => Effect.Effect<void>,
  ) {
    const library = yield* libraries.open(root);
    const [readTime] = yield* library.scanned.pipe(Effect.timed);
    const wanted = yield* candidatesOf(library);
    const nextAt =
      (yield* Clock.currentTimeMillis) +
      Math.max(SHORTEST_REST_MS, Duration.toMillis(readTime) * REST_PER_READ);
    const choices: Choice[] = [];
    const videos: Choice[] = [];
    const publishBest = Effect.suspend(() => {
      const different: Choice[] = [];
      for (const choice of choices.sort(bestFirst)) {
        const isNew = different.every(({ look }) => !isSamePicture(look, choice.look));
        if (isNew && different.length < MAX_CHOICES) different.push(choice);
      }
      const best = different[0]?.look;
      return publish({
        nextAt,
        choices: different.map(({ source, score }) => ({ path: source.relativePath, score })),
        colors: best ? { shade: best.shade, lamp: best.lamp, glow: best.glow } : null,
      });
    });
    const lookAt = Effect.fnUntraced(function* (isFirst: boolean) {
      const found = yield* Effect.forEach(
        wanted.filter((candidate) => candidate.isFirst === isFirst),
        Effect.fnUntraced(function* ({ path: wantedPath, weight }) {
          const source = yield* sourceOf(root, wantedPath);
          if (!source || Math.min(source.width, source.height) < SMALLEST_SIDE) return [];
          const look = yield* media.look(source);
          return look ? [{ source, look, weight, score: look.score * weight }] : [];
        }),
        { concurrency: 4 },
      );
      for (const choice of found.flat()) {
        (choice.source.kind === "video" ? videos : choices).push(choice);
      }
    });
    // Only the best videos are read for a part that can play, which is worth more than a still.
    const viewBest = Effect.gen(function* () {
      const viewed = yield* Effect.forEach(
        videos.sort(bestFirst).splice(0, VIEWED),
        Effect.fnUntraced(function* (video) {
          const look = yield* media.view(video.source);
          const score = (look?.score ?? 0) * video.weight * (look?.shot ? 1.15 : 0.7);
          return look ? [{ ...video, look, score }] : [];
        }),
        { concurrency: 3 },
      );
      choices.push(...viewed.flat());
      yield* publishBest;
    });
    yield* firstLooks.withPermits(1)(lookAt(true));
    if (choices.some(({ score }) => score >= GOOD_ENOUGH)) yield* publishBest;
    yield* otherLooks.withPermits(1)(
      viewBest.pipe(Effect.andThen(lookAt(false)), Effect.andThen(viewBest)),
    );
    return new Set(wanted.map(({ path: lookedAt }) => lookedAt));
  }, Effect.scoped);

  const openScene = Effect.fn("GameSceneService.openScene")(function* (root: string) {
    const key = yield* digest
      .digest(Digest.sha256, new TextEncoder().encode(root))
      .pipe(Effect.map(Hex.encode), Effect.orDie);
    const file = path.join(directory, `${key.slice(0, 40)}.json`);
    let saved = yield* fs.readFileString(file).pipe(
      Effect.flatMap(decodeSaved),
      Effect.orElseSucceed(() => NOTHING_SAVED),
    );
    const scene = yield* SubscriptionRef.make<Scene | null>(null);
    const wake = yield* Queue.sliding<void>(1);
    const save = Effect.fn("GameSceneService.save")(
      function* (next: SavedScene) {
        saved = next;
        yield* fs.makeDirectory(directory, { recursive: true });
        yield* fs.writeFileString(file, yield* encodeSaved(next));
      },
      (saving) => Effect.ignore(saving),
    );

    /** Shows one file, first still and then moving. False when it cannot be shown. */
    const showFile = Effect.fn("GameSceneService.showFile")(function* (
      wanted: string,
      pinned: boolean,
    ) {
      const source = yield* sourceOf(root, wanted);
      if (!source) return false;
      const look = yield* media.view(source);
      if (!look || (yield* media.still(source)) === null) return false;
      const show = (moves: boolean) =>
        SubscriptionRef.set(scene, {
          picture: {
            relativePath: source.relativePath,
            kind: source.kind,
            modifiedAt: DateTime.formatIso(DateTime.makeUnsafe(source.modifiedMs)),
            ...SceneMedia.sizeAfter(source, look.crop),
            moves,
          },
          colors: { shade: look.shade, lamp: look.lamp, glow: look.glow },
          dim: look.dim,
          pinned,
        });
      const loop = yield* media.loop(source).pipe(Effect.forkChild);
      const ready = yield* Fiber.join(loop).pipe(Effect.timeoutOption("400 millis"));
      yield* show(Option.isSome(ready) && ready.value !== null);
      const day = dayOf(yield* Clock.currentTimeMillis);
      if (!pinned && (saved.shown?.path !== wanted || saved.shown.day !== day)) {
        yield* save({ ...saved, shown: { path: wanted, day } });
      }
      if (Option.isNone(ready) && (yield* Fiber.join(loop)) !== null) yield* show(true);
      return true;
    });

    const show = Effect.gen(function* () {
      const config = yield* readConfig(root).pipe(
        Effect.orElseSucceed((): GameAssetConfig => ({})),
      );
      if (config.scene && (yield* showFile(config.scene, true))) return;
      for (const { path: wanted } of sceneOrder(saved, yield* Clock.currentTimeMillis)) {
        if (yield* showFile(wanted, false)) return;
      }
      yield* SubscriptionRef.set(scene, {
        picture: null,
        colors: saved.colors ?? lightOf(path.basename(root)),
        dim: 0,
        pinned: false,
      });
    });

    // Making a loop takes a while, and the next choice does not wait for the last one's.
    yield* Stream.fromQueue(wake).pipe(
      Stream.merge(
        Stream.fromPubSub(libraries.configSaves).pipe(Stream.filter((changed) => changed === root)),
      ),
      Stream.switchMap(() => Stream.fromEffect(show)),
      Stream.runDrain,
      Effect.forkScoped,
    );
    yield* Queue.offer(wake, undefined);

    let lastLookedAt: ReadonlySet<string> | undefined;
    yield* Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (now >= saved.nextAt) {
        // The chat that was just opened has the disk first.
        yield* Effect.sleep("3 seconds");
        yield* save({ ...saved, nextAt: now + SHORTEST_REST_MS });
        lastLookedAt = yield* survey(root, (found) =>
          save({ ...saved, ...found }).pipe(Effect.andThen(Queue.offer(wake, undefined))),
        ).pipe(Effect.orElseSucceed(() => lastLookedAt));
      }
      const later = yield* Clock.currentTimeMillis;
      const nextDay = (dayOf(later) + 1) * DAY_MS;
      const rest = Effect.sleep(
        Duration.millis(Math.max(1_000, Math.min(saved.nextAt, nextDay) - later)),
      );
      if (sceneOrder(saved, later).length > 0) {
        yield* rest;
      } else {
        // The first picture of a new project does not wait its turn. Where none was good enough
        // so far, as with a folder that fills with screenshots, the next ones wait a little.
        const isFirst = yield* Effect.raceFirst(
          rest.pipe(Effect.as(false)),
          newPicture(root, lastLookedAt).pipe(
            Effect.andThen(lastLookedAt?.size ? Effect.sleep("1 minute") : Effect.void),
            Effect.as(true),
            Effect.catch(() => Effect.never),
          ),
        );
        if (isFirst) saved = { ...saved, nextAt: 0 };
      }
      if (saved.nextAt > nextDay) yield* Queue.offer(wake, undefined);
    }).pipe(Effect.forever, Effect.forkScoped);

    return {
      scene,
      choose: Effect.fn("GameSceneService.chooseIn")(function* ({
        pin,
        skip,
      }: GameStudioSceneChooseInput) {
        const config = yield* readConfig(root).pipe(
          Effect.orElseSucceed((): GameAssetConfig => ({})),
        );
        if (skip) {
          const skipped = [...saved.skipped.filter((other) => other !== skip), skip];
          // Once each one was passed over, they start again from the first.
          const isLast = sceneOrder({ ...saved, skipped }, 0).length === 0;
          yield* save({ ...saved, skipped: isLast ? [skip] : skipped });
        }
        const next = pin === undefined ? (skip ? undefined : config.scene) : (pin ?? undefined);
        if (next !== config.scene) {
          const { scene: _, ...others } = config;
          const library = yield* libraries.open(root);
          yield* library.saveConfig({
            ...others,
            ...(next ? { scene: (yield* paths.resolve(root, next)).relativePath } : {}),
          });
        } else {
          yield* Queue.offer(wake, undefined);
        }
        return { pinned: next !== undefined };
      }, Effect.scoped),
    };
  });

  // Someone who only passes through a chat still finds its best picture there the next time.
  const scenes = yield* RcMap.make({ lookup: openScene, idleTimeToLive: "10 minutes" });

  const subscribe = Effect.fn("GameSceneService.subscribe")(function* (
    input: GameStudioSceneSubscribeInput,
  ) {
    const root = yield* paths.root(input.cwd);
    const { scene } = yield* RcMap.get(scenes, root);
    // An address works for at least an hour, and a new one is sent before it stops to.
    const renewals = Stream.fromEffectRepeat(
      Effect.gen(function* () {
        const { renewAt } = yield* urls.issue(root);
        const now = yield* Clock.currentTimeMillis;
        yield* Effect.sleep(Duration.millis(Math.max(1_000, renewAt - now)));
        return yield* SubscriptionRef.get(scene);
      }),
    );
    return Stream.merge(SubscriptionRef.changes(scene), renewals).pipe(
      Stream.filter((current) => current !== null),
      Stream.mapEffect((current) =>
        urls.issue(root).pipe(Effect.map(({ relativeUrl }) => ({ ...current, relativeUrl }))),
      ),
    );
  });

  return GameSceneService.of({
    subscribe: (input) => Stream.unwrap(subscribe(input)),
    choose: Effect.fn("GameSceneService.choose")(function* (input) {
      const { choose } = yield* RcMap.get(scenes, yield* paths.root(input.cwd));
      return yield* choose(input);
    }, Effect.scoped),
  });
});

export const layer = Layer.effect(GameSceneService, make);
