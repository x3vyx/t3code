import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as MediaPreviews from "./MediaPreviews.ts";
import type { PreviewSource } from "./MediaPreviews.ts";
import {
  type Crop,
  CROP_READ_SIZE,
  type CropFacts,
  findCrop,
  lumaOf,
  shrink,
  WHOLE,
} from "./sceneCrop.ts";
import { LOOK_SIZE, readLook, type SceneLook } from "./sceneLook.ts";
import { calmShots, type Shot } from "./sceneShot.ts";

/** A film is what someone cuts from, not what they made. */
const LONGEST_VIDEO_SECONDS = 600;
const KEYFRAMES = 40;
/** Up to this length and this many pixels times seconds, a video is read from start to end. */
const SHORT = { seconds: 120, pixels: 160_000_000 };
/** Of a longer one, the parts around its best moments. */
const WINDOWS = 5;
const WINDOW_SECONDS = 6;
/** Of these a full picture is read, to see the menus and words on it. */
const CLOSER_LOOKS = 5;
const FRAMES_PER_SECOND = 8;
/** A short shot is slowed more, so its loop still lasts a few seconds. */
const slowdown = ({ from, to }: Pick<Shot, "from" | "to">) =>
  Math.min(3, Math.max(2, 4 / (to - from)));
/** Next to its best moment, a shot this much worse is not worth the movement. */
const WORTH_MOVING = 0.5;

const Look = Schema.Struct({
  score: Schema.Finite,
  shade: Schema.String,
  lamp: Schema.String,
  glow: Schema.String,
  dim: Schema.Finite,
  shape: Schema.String,
  /** Borders, and the menus of a game. */
  crop: Schema.Struct({
    top: Schema.Finite,
    right: Schema.Finite,
    bottom: Schema.Finite,
    left: Schema.Finite,
  }),
});
const Looks = Schema.Struct({
  ...Look.fields,
  /** Seconds into a video with its best pictures, best first. */
  moments: Schema.Array(Schema.Finite),
});
const LooksFile = Schema.fromJsonString(Looks);
const encodeLooks = Schema.encodeEffect(LooksFile);
const decodeLooks = Schema.decodeEffect(LooksFile);

const View = Schema.Struct({
  ...Look.fields,
  /** Seconds into a video with its still picture. */
  at: Schema.Finite,
  /** The part that can play, or null when none is calm enough. */
  shot: Schema.NullOr(Schema.Struct({ from: Schema.Finite, to: Schema.Finite })),
});
export type SceneView = typeof View.Type;
const ViewFile = Schema.fromJsonString(View);
const encodeView = Schema.encodeEffect(ViewFile);
const decodeView = Schema.decodeEffect(ViewFile);

export interface SceneSource extends PreviewSource {
  readonly kind: "image" | "video";
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number;
  readonly isDesigned: CropFacts["isDesigned"];
}

/** The size of what a crop leaves. */
export const sizeAfter = (
  { width, height }: { readonly width: number; readonly height: number },
  { top, right, bottom, left }: Crop,
) => ({
  width: 2 * Math.floor((width * (1 - left - right)) / 2),
  height: 2 * Math.floor((height * (1 - top - bottom)) / 2),
});

/** What a picture or a video looks like behind a chat, and the copies made to stand there. */
export class SceneMedia extends Context.Service<
  SceneMedia,
  {
    /** Quick to read: of a video, only its best moment. */
    readonly look: (source: SceneSource) => Effect.Effect<SceneLook | null>;
    /** What would stand behind a chat, which for a video takes a few seconds to find. */
    readonly view: (source: SceneSource) => Effect.Effect<SceneView | null>;
    /** The path of a picture as large as a window needs. */
    readonly still: (source: SceneSource) => Effect.Effect<string | null>;
    /** The path of its calm shot in slow motion, there and back. */
    readonly loop: (source: SceneSource) => Effect.Effect<string | null>;
  }
>()("t3/gameStudio/SceneMedia") {}

function smallSize({ width, height }: SceneSource, longest: number) {
  const ratio = longest / Math.max(width, height);
  return {
    width: Math.max(24, Math.round(width * ratio)),
    height: Math.max(24, Math.round(height * ratio)),
  };
}

const isScreen = ({ width, height }: SceneSource) =>
  height >= 720 && (width * 9 === height * 16 || width * 10 === height * 16);

/** A graphics card reads a large video several times faster. A small one ends before it starts. */
const reader = ({ width, height }: SceneSource) =>
  Math.min(width, height) >= 1_000 ? ["-hwaccel", "auto"] : [];

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const previews = yield* MediaPreviews.MediaPreviews;

  const run = Effect.fn("SceneMedia.run")(function* (command: string, args: ReadonlyArray<string>) {
    const child = yield* spawner.spawn(
      ChildProcess.make(
        command,
        ["-hide_banner", "-nostdin", "-nostats", "-threads", "2", ...args],
        {
          stdin: "ignore",
          windowsHide: true,
        },
      ),
    );
    const chunks: Uint8Array[] = [];
    const [log] = yield* Effect.all(
      [
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
        Stream.runForEach(child.stdout, (chunk) => Effect.sync(() => void chunks.push(chunk))),
      ],
      { concurrency: 2 },
    );
    if ((yield* child.exitCode) !== 0) return yield* Effect.fail("ffmpeg could not read the file");
    return { bytes: Buffer.concat(chunks), log };
  }, Effect.scoped);

  /** Small RGBA copies of the frames `input` and `filter` let through. */
  const readFrames = Effect.fn("SceneMedia.readFrames")(function* (
    command: string,
    source: SceneSource,
    input: ReadonlyArray<string>,
    filter: string,
    { longest = LOOK_SIZE, output = [] as ReadonlyArray<string> } = {},
  ) {
    const size = smallSize(source, longest);
    const { bytes, log } = yield* run(command, [
      "-v",
      "info",
      ...input,
      "-i",
      source.absolutePath,
      "-an",
      "-vf",
      `${filter}scale=${size.width}:${size.height}:flags=area,format=rgba,showinfo=checksum=0`,
      "-fps_mode",
      "passthrough",
      ...output,
      "-f",
      "rawvideo",
      "-",
    ]);
    const length = size.width * size.height * 4;
    const frames = Array.from({ length: Math.floor(bytes.length / length) }, (_, index) =>
      bytes.subarray(index * length, (index + 1) * length),
    );
    if (frames.length === 0) return yield* Effect.fail("ffmpeg found no picture");
    const times = [...log.matchAll(/ pts_time:\s*(-?[\d.]+)/gu)].map(([, time]) => Number(time));
    return { ...size, frames, times };
  });

  /** A closer look at one picture, without its borders and menus. */
  const readPicture = Effect.fn("SceneMedia.readPicture")(function* (
    command: string,
    source: SceneSource,
    at: number,
  ) {
    const { width, height, frames } = yield* readFrames(
      command,
      source,
      source.kind === "video" ? [...reader(source), "-ss", at.toFixed(3)] : [],
      "",
      { longest: CROP_READ_SIZE, output: ["-frames:v", "1"] },
    );
    const { crop, calm } = findCrop(lumaOf(frames[0]!), width, height, {
      isDesigned: source.isDesigned,
      isScreen: isScreen(source),
    });
    const small = shrink(frames[0]!, { width, height }, crop, LOOK_SIZE);
    const read = readLook(small.rgba, small, sizeAfter(source, crop));
    return { ...read, score: read.score * calm, crop };
  });

  const look = Effect.fn("SceneMedia.look")(function* (source: SceneSource) {
    if (source.durationSeconds > LONGEST_VIDEO_SECONDS) return null;
    const file = yield* previews.made(source, ".seen.json", (command, output) =>
      Effect.gen(function* () {
        if (source.kind === "image") {
          const read = yield* readPicture(command, source, 0);
          return yield* fs.writeFileString(output, yield* encodeLooks({ ...read, moments: [] }));
        }
        const { width, height, frames, times } = yield* readFrames(
          command,
          source,
          [...reader(source), "-skip_frame", "nokey"],
          source.durationSeconds > 0
            ? `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${(source.durationSeconds / KEYFRAMES).toFixed(3)})',`
            : "",
        );
        const looks = frames
          .map((frame, index) => ({
            at: times[index] ?? 0,
            ...readLook(frame, { width, height }, source),
          }))
          .toSorted((a, b) => b.score - a.score);
        const { at: _, ...best } = looks[0]!;
        const moments = looks.filter(({ score }) => score > 0).map(({ at }) => at);
        yield* fs.writeFileString(
          output,
          yield* encodeLooks({ ...best, crop: WHOLE, moments: moments.slice(0, 12) }),
        );
      }),
    );
    if (file === null) return null;
    return yield* fs.readFileString(file).pipe(
      Effect.flatMap(decodeLooks),
      Effect.orElseSucceed(() => null),
    );
  });

  const view = Effect.fn("SceneMedia.view")(function* (source: SceneSource) {
    const looks = yield* look(source);
    if (looks === null) return null;
    const { moments, ...best } = looks;
    const still = { ...best, at: moments[0] ?? 0, shot: null };
    if (source.kind === "image") return still;
    const file = yield* previews.made(
      source,
      ".shot.json",
      (command, output) =>
        Effect.gen(function* () {
          const { durationSeconds, width, height } = source;
          const isShort =
            durationSeconds <= SHORT.seconds && durationSeconds * width * height <= SHORT.pixels;
          const length = isShort ? SHORT.seconds : WINDOW_SECONDS;
          const starts: number[] = isShort ? [0] : [];
          for (const moment of moments) {
            if (isShort || starts.length === WINDOWS) break;
            const start = Math.max(0, moment - length / 2);
            if (starts.every((other) => Math.abs(other - start) >= length / 2)) starts.push(start);
          }
          const shots: Shot[] = [];
          for (const from of starts) {
            const read = yield* readFrames(
              command,
              source,
              // Half the frames are enough to find its cuts.
              [
                ...reader(source),
                "-skip_frame",
                "noref",
                "-skip_loop_filter",
                "all",
                "-ss",
                from.toFixed(3),
                "-t",
                String(length),
              ],
              `fps=${FRAMES_PER_SECOND},`,
            ).pipe(Effect.option);
            if (read._tag === "None") continue;
            shots.push(...calmShots({ ...read.value, from, step: 1 / FRAMES_PER_SECOND }, source));
          }
          const closer = <Part>(parts: ReadonlyArray<Part>, startOf: (part: Part) => number) =>
            Effect.forEach(
              parts.slice(0, CLOSER_LOOKS),
              (part) => {
                const at = startOf(part);
                return readPicture(command, source, at).pipe(
                  Effect.map((shown) => ({ part, shown: { ...shown, at } })),
                );
              },
              { concurrency: 2 },
            );
          const moving = (yield* closer(
            shots.sort((a, b) => b.score - a.score),
            ({ from }) => from,
          )).sort((a, b) => b.shown.score * b.part.calm - a.shown.score * a.part.calm)[0];
          const resting = (yield* closer(moments, (moment) => moment)).sort(
            (a, b) => b.shown.score - a.shown.score,
          )[0];
          const isWorthIt =
            moving && moving.shown.score > (resting?.shown.score ?? 0) * WORTH_MOVING;
          const view: SceneView = isWorthIt
            ? { ...moving.shown, shot: { from: moving.part.from, to: moving.part.to } }
            : { ...(resting?.shown ?? still), shot: null };
          yield* fs.writeFileString(output, yield* encodeView(view));
        }),
      "90 seconds",
    );
    if (file === null) return still;
    return yield* fs.readFileString(file).pipe(
      Effect.flatMap(decodeView),
      Effect.orElseSucceed(() => still),
    );
  });

  /** Tall pictures stand at the side of a window, and wide ones fill it. */
  const fit = (source: SceneSource, crop: Crop, longest: number) => {
    const { width, height } = sizeAfter(source, crop);
    const [x, y] = [crop.left * source.width, crop.top * source.height].map(Math.floor);
    const scale =
      width >= height
        ? `${2 * Math.round(Math.min(width, longest) / 2)}:-2`
        : `-2:${2 * Math.round(Math.min(height, longest * 0.7) / 2)}`;
    return `crop=${width}:${height}:${x}:${y},scale=${scale}`;
  };

  const still = Effect.fn("SceneMedia.still")(function* (source: SceneSource) {
    const { at, crop } = (yield* view(source)) ?? { at: 0, crop: WHOLE };
    return yield* previews.made(source, ".scene.webp", (command, output) =>
      run(command, [
        "-v",
        "error",
        ...(source.kind === "video" ? ["-ss", at.toFixed(3)] : []),
        "-i",
        source.absolutePath,
        "-frames:v",
        "1",
        "-an",
        "-vf",
        `${fit(source, crop, 2_200)}:flags=lanczos`,
        "-c:v",
        "libwebp",
        "-quality",
        "86",
        "-f",
        "webp",
        output,
      ]).pipe(Effect.asVoid),
    );
  });

  const loop = Effect.fn("SceneMedia.loop")(function* (source: SceneSource) {
    if (source.kind !== "video") return null;
    const { crop, shot } = (yield* view(source)) ?? {};
    if (!crop || !shot) return null;
    const length = shot.to - shot.from;
    const seconds = length * slowdown(shot);
    // Swings like a pendulum, so neither end of the loop shows where it turns.
    const swing = `${(seconds / Math.PI).toFixed(4)}*acos(clip(1-2*(PTS-STARTPTS)*TB/${length.toFixed(4)},-1,1))/TB`;
    return yield* previews.made(
      source,
      ".loop.mp4",
      (command, output) =>
        run(command, [
          "-v",
          "error",
          "-y",
          "-ss",
          shot.from.toFixed(3),
          "-t",
          length.toFixed(3),
          "-i",
          source.absolutePath,
          "-an",
          "-filter_complex",
          `[0:v]${fit(source, crop, 1_440)},setpts='${swing}',minterpolate=fps=24:mi_mode=blend,format=yuv420p,split[a][b];[b]reverse[back];[a][back]concat=n=2:v=1`,
          "-c:v",
          "libx264",
          "-preset",
          "medium",
          "-crf",
          "23",
          "-movflags",
          "+faststart",
          "-f",
          "mp4",
          output,
        ]).pipe(Effect.asVoid),
      "3 minutes",
    );
  });

  return SceneMedia.of({ look, view, still, loop });
});

export const layer = Layer.effect(SceneMedia, make);
