import { type GameAssetConfig, type GameServerConfig } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { fileFailure, studioFailure, studioPaths } from "./studioPaths.ts";

const projectJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown), {
  space: 2,
});
const decode = Schema.decodeEffect(projectJson);
const encode = Schema.encodeEffect(projectJson);

// The runtime and asset services can be built separately. Keep gates only while saves are queued.
const saves = new Map<string, { gate: Semaphore.Semaphore; pending: number }>();

export const projectConfig = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths;

  const read = Effect.fn("GameStudioProjectConfig.read")(function* (cwd: string, strict = false) {
    const { absolutePath } = yield* paths.resolve(cwd, ".t3/game-studio.json");
    const text = yield* fs.readFileString(absolutePath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed("{}"),
      ),
      Effect.mapError(fileFailure("readConfig")),
    );
    const settings = yield* decode(text).pipe(
      Effect.catch((cause) =>
        strict
          ? Effect.fail(
              studioFailure(
                "saveConfig",
                cause,
                "invalid_input",
                "Fix the invalid .t3/game-studio.json before saving.",
              ),
            )
          : Effect.succeed<Record<string, unknown>>({}),
      ),
    );
    return { absolutePath, settings };
  });

  const save = Effect.fn("GameStudioProjectConfig.save")(function* (
    cwd: string,
    section: { assets: GameAssetConfig } | { server: GameServerConfig },
  ) {
    const key = path.sep === "\\" ? cwd.toLowerCase() : cwd;
    const lock = saves.get(key) ?? { gate: Semaphore.makeUnsafe(1), pending: 0 };
    saves.set(key, lock);
    lock.pending++;
    yield* lock.gate
      .withPermits(1)(
        Effect.gen(function* () {
          const { absolutePath, settings } = yield* read(cwd, true);
          const text = yield* encode({ ...settings, ...section }).pipe(
            Effect.mapError((cause) =>
              studioFailure(
                "saveConfig",
                cause,
                "invalid_input",
                "Could not encode the Game Studio configuration.",
              ),
            ),
          );
          yield* paths
            .replace(absolutePath, Buffer.from(text))
            .pipe(Effect.mapError(fileFailure("saveConfig")));
        }),
      )
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (--lock.pending === 0) saves.delete(key);
          }),
        ),
      );
  });

  return { read, save };
});
