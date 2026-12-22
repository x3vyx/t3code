import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import type { MediaFacts } from "./mediaProbe.ts";

const THUMBNAIL_SIZE = 480;
/** ffmpeg already uses several threads; more of these at once only slows the user's own work. */
const RENDERS_AT_ONCE = 3;
const RENDER_TIMEOUT = "45 seconds";
const MAX_CACHE_BYTES = 768 * 1024 * 1024;
const SAMPLE_RATE = 8_000;
/** 2 ms of sound to begin with, so even a click has a shape. Longer sounds use longer windows. */
const SAMPLES_PER_PEAK = 16;
const MAX_PEAKS = 1_600;
/** Raised when a preview is drawn differently, so older files are not reused. */
const CACHE_VERSION = 1;

export interface PreviewSource {
  readonly absolutePath: string;
  readonly size: number;
  readonly modifiedMs: number;
}

/** Small pictures and sound outlines, made by ffmpeg once per file and kept on disk. */
export class MediaPreviews extends Context.Service<
  MediaPreviews,
  {
    /** Without ffmpeg nothing can be made, and callers show the file itself. */
    readonly available: Effect.Effect<boolean>;
    /** The path of a WebP, or null when this file has none. */
    readonly picture: (
      source: PreviewSource,
      kind: "image" | "video",
      facts: MediaFacts,
    ) => Effect.Effect<string | null>;
    /** The path of a JSON list of loudness from 0 to 100, or null when the file has no sound. */
    readonly peaks: (source: PreviewSource) => Effect.Effect<string | null>;
    /** The path of anything else ffmpeg makes from a file, or null when it could not. */
    readonly made: <E>(
      source: PreviewSource,
      extension: string,
      render: (command: string, output: string) => Effect.Effect<void, E>,
      limit?: Duration.Input,
    ) => Effect.Effect<string | null>;
  }
>()("t3/gameStudio/MediaPreviews") {}

/** Fits the picture in a square, but keeps a long strip of frames tall enough to read. */
function pictureScale({ width, height }: MediaFacts) {
  if (!width || !height) {
    return `scale='min(${THUMBNAIL_SIZE},iw)':'min(${THUMBNAIL_SIZE},ih)':force_original_aspect_ratio=decrease`;
  }
  const longest = Math.max(width, height);
  const shortest = Math.min(width, height);
  const ratio = Math.min(
    1,
    Math.max(THUMBNAIL_SIZE / longest, Math.min(1_920 / longest, 120 / shortest)),
  );
  const side = (value: number) => Math.max(1, Math.round(value * ratio));
  return `scale=${side(width)}:${side(height)}`;
}

/** Turns signed 16-bit mono samples into the loudest value of each short window. */
function collectPeaks() {
  const windows: number[] = [];
  let samplesPerWindow = SAMPLES_PER_PEAK;
  let loudest = 0;
  let count = 0;
  let odd: number | undefined;
  const add = (sample: number) => {
    loudest = Math.max(loudest, Math.abs(sample));
    if (++count < samplesPerWindow) return;
    windows.push(loudest);
    loudest = 0;
    count = 0;
    if (windows.length < MAX_PEAKS * 2) return;
    // Twice the detail that is kept: from here on each window covers twice the time.
    for (let index = 0; index < MAX_PEAKS; index++) {
      windows[index] = Math.max(windows[index * 2]!, windows[index * 2 + 1]!);
    }
    windows.length = MAX_PEAKS;
    samplesPerWindow *= 2;
  };
  const signed = (low: number, high: number) => ((high << 24) >> 16) | low;
  return {
    write: (chunk: Uint8Array) => {
      let start = 0;
      if (odd !== undefined && chunk.length > 0) {
        add(signed(odd, chunk[0]!));
        odd = undefined;
        start = 1;
      }
      const end = start + ((chunk.length - start) & ~1);
      for (let index = start; index < end; index += 2)
        add(signed(chunk[index]!, chunk[index + 1]!));
      if (end < chunk.length) odd = chunk[end];
    },
    finish: (): ReadonlyArray<number> => {
      if (count > 0) windows.push(loudest);
      const length = Math.min(MAX_PEAKS, windows.length);
      return Array.from({ length }, (_, index) => {
        const from = Math.floor((index * windows.length) / length);
        const to = Math.max(from + 1, Math.floor(((index + 1) * windows.length) / length));
        let peak = 0;
        for (let at = from; at < to; at++) peak = Math.max(peak, windows[at]!);
        return Math.round((peak / 32_768) * 100);
      });
    },
  };
}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const config = yield* ServerConfig.ServerConfig;
  const directory = path.join(config.providerStatusCacheDir, "studio-media");
  const renders = yield* Semaphore.make(RENDERS_AT_ONCE);
  /** Files ffmpeg could not read. The key has their time and size, so a new version is tried. */
  const failed = new Set<string>();

  // Installing ffmpeg while the server runs should not need a restart.
  const ffmpeg = yield* resolveCommandPath("ffmpeg").pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.cachedWithTTL("1 minute"),
  );

  const cached = Effect.fn("MediaPreviews.cached")(function* <E>(
    source: PreviewSource,
    extension: string,
    render: (command: string, output: string) => Effect.Effect<void, E>,
    limit: Duration.Input = RENDER_TIMEOUT,
  ) {
    const key = yield* digest
      .digest(
        Digest.sha256,
        new TextEncoder().encode(
          [CACHE_VERSION, source.absolutePath, source.modifiedMs, source.size].join("\0"),
        ),
      )
      .pipe(
        Effect.map((bytes) => `${Hex.encode(bytes).slice(0, 40)}${extension}`),
        Effect.orDie,
      );
    const file = path.join(directory, key.slice(0, 2), key);
    const ready = fs.exists(file).pipe(Effect.orElseSucceed(() => false));
    if (yield* ready) return file;
    if (failed.has(key)) return null;
    const command = yield* ffmpeg;
    if (command === null) return null;
    // A client that scrolled past drops its request, and the wait here ends with it.
    return yield* renders.withPermits(1)(
      Effect.gen(function* () {
        if (yield* ready) return file;
        const temporary = `${file}.${yield* Random.nextInt}.tmp`;
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        return yield* render(command, temporary).pipe(
          Effect.andThen(fs.stat(temporary)),
          Effect.filterOrFail(
            (info) => info.size > 0,
            () => "ffmpeg wrote nothing",
          ),
          Effect.andThen(fs.rename(temporary, file)),
          Effect.as(file),
          Effect.timeout(limit),
          Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore)),
        );
      }).pipe(
        Effect.catch((error) =>
          Effect.logDebug("Could not make a media preview.", { error }).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (failed.size >= 5_000) failed.clear();
                failed.add(key);
                return null;
              }),
            ),
          ),
        ),
      ),
    );
  });

  const picture = Effect.fn("MediaPreviews.picture")(function* (
    source: PreviewSource,
    kind: "image" | "video",
    facts: MediaFacts,
  ) {
    return yield* cached(source, ".webp", (command, output) => {
      // The nearest whole frame is quick to reach, and early frames are often black.
      const seek =
        kind === "video"
          ? [
              "-noaccurate_seek",
              "-ss",
              ((facts.durationSeconds ?? 0) * 0.2).toFixed(2),
              "-skip_frame",
              "nokey",
            ]
          : [];
      return Effect.gen(function* () {
        const exitCode = yield* spawner.exitCode(
          ChildProcess.make(
            command,
            [
              "-v",
              "error",
              "-nostdin",
              "-threads",
              "2",
              ...seek,
              "-i",
              source.absolutePath,
              "-frames:v",
              "1",
              "-an",
              // The frame can be from before the moment asked for, and a negative time drops it.
              "-vf",
              `setpts=0,${pictureScale(facts)}`,
              "-c:v",
              "libwebp",
              "-quality",
              "82",
              "-f",
              "webp",
              output,
            ],
            { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true },
          ),
        );
        if (exitCode !== 0) return yield* Effect.fail("ffmpeg could not read the picture");
      });
    });
  });

  const peaks = Effect.fn("MediaPreviews.peaks")(function* (source: PreviewSource) {
    return yield* cached(source, ".json", (command, output) =>
      Effect.gen(function* () {
        const child = yield* spawner.spawn(
          ChildProcess.make(
            command,
            [
              "-v",
              "error",
              "-nostdin",
              "-i",
              source.absolutePath,
              "-map",
              "0:a:0",
              "-ac",
              "1",
              "-ar",
              String(SAMPLE_RATE),
              "-f",
              "s16le",
              "-",
            ],
            { stdin: "ignore", stderr: "ignore", windowsHide: true },
          ),
        );
        const collected = collectPeaks();
        yield* Stream.runForEach(child.stdout, (chunk) =>
          Effect.sync(() => collected.write(chunk)),
        );
        const values = collected.finish();
        if ((yield* child.exitCode) !== 0 || values.length === 0) {
          return yield* Effect.fail("ffmpeg found no sound");
        }
        yield* fs.writeFileString(output, `[${values.join(",")}]`);
      }).pipe(Effect.scoped),
    );
  });

  const prune = Effect.gen(function* () {
    const names = yield* fs.readDirectory(directory, { recursive: true });
    const files: Array<{ file: string; size: number; modifiedMs: number }> = [];
    yield* Effect.forEach(
      names,
      (name) =>
        fs.stat(path.join(directory, name)).pipe(
          Effect.map((info) => {
            if (info.type !== "File") return;
            files.push({
              file: path.join(directory, name),
              size: Number(info.size),
              modifiedMs: Option.getOrUndefined(info.mtime)?.getTime() ?? 0,
            });
          }),
          Effect.ignore,
        ),
      { concurrency: 16, discard: true },
    );
    let total = files.reduce((sum, { size }) => sum + size, 0);
    if (total <= MAX_CACHE_BYTES) return;
    for (const { file, size } of files.sort((a, b) => a.modifiedMs - b.modifiedMs)) {
      if (total <= MAX_CACHE_BYTES * 0.7) break;
      yield* fs.remove(file, { force: true }).pipe(Effect.ignore);
      total -= size;
    }
  });
  // A desktop left in the tray keeps one server running for weeks.
  yield* prune.pipe(
    Effect.ignore,
    Effect.delay("5 minutes"),
    Effect.repeat(Schedule.spaced("6 hours")),
    Effect.forkScoped,
  );

  return MediaPreviews.of({
    available: ffmpeg.pipe(Effect.map((command) => command !== null)),
    picture,
    peaks,
    made: cached,
  });
});

export const layer = Layer.effect(MediaPreviews, make);
