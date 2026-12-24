import { GameStudioError, GameStudioPath } from "@t3tools/contracts/gameStudio";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";

import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import { isFilesystemRoot } from "../worktreesDirectory.ts";

const isStudioPath = Schema.is(GameStudioPath);
/** What Windows may also call a file with a longer name: `GIT~1` opens `.git`. */
const SHORT_NAME = /^(?=[^.]{3,8}(?:\.|$))[^.]+~\d+(?:\.[^.]{1,3})?$/u;

export function studioFailure(
  operation: string,
  cause: unknown,
  code: GameStudioError["code"] = "runtime_error",
  detail?: string,
) {
  const safeDetail =
    detail ??
    ((code === "invalid_input" || code === "unsupported_format") && cause instanceof Error
      ? cause.message.slice(0, 400)
      : undefined);
  // Preserve the local diagnostic without adding it to the wire schema.
  const error = new GameStudioError({
    operation,
    code,
    ...(safeDetail ? { detail: safeDetail } : {}),
  });
  Object.defineProperty(error, "cause", { value: cause, configurable: true });
  return error;
}

export const fileFailure = (operation: string) => (cause: PlatformError.PlatformError) =>
  studioFailure(
    operation,
    cause,
    cause.reason._tag === "NotFound"
      ? "not_found"
      : cause.reason._tag === "AlreadyExists"
        ? "conflict"
        : "runtime_error",
  );

export const studioPaths = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const workspaces = yield* KnownWorkspaces.KnownWorkspaces;

  const root = Effect.fn("GameStudio.root")(function* (cwd: string) {
    const operation = "resolveWorkspace";
    if (!path.isAbsolute(cwd) || cwd.includes("\0") || cwd.split(/[\\/]/u).includes("..")) {
      return yield* new GameStudioError({ operation, code: "outside_workspace" });
    }
    const real = yield* fs
      .realPath(path.resolve(cwd))
      .pipe(Effect.mapError(fileFailure(operation)));
    if (isFilesystemRoot(real, path) || !isStudioPath(real)) {
      return yield* new GameStudioError({ operation, code: "outside_workspace" });
    }
    yield* workspaces
      .assertContains(real)
      .pipe(Effect.mapError((cause) => studioFailure(operation, cause, "outside_workspace")));
    const info = yield* fs.stat(real).pipe(Effect.mapError(fileFailure(operation)));
    if (info.type !== "Directory")
      return yield* new GameStudioError({ operation, code: "invalid_input" });
    return real;
  });

  const resolve = Effect.fn("GameStudio.resolve")(function* (
    cwd: string,
    relativePath: string,
    options?: { directory?: boolean },
  ) {
    const operation = "resolvePath";
    const parts = relativePath.replaceAll("\\", "/").split("/");
    const target = path.resolve(cwd, ...parts);
    if (
      path.isAbsolute(relativePath) ||
      !parts[0] ||
      /[:\0]/u.test(relativePath) ||
      parts.some(
        (part) =>
          part === ".." ||
          part.toLowerCase() === ".git" ||
          (options?.directory && /~\d+(?:\.|$)/u.test(part)) ||
          ((path.sep === "\\" || options?.directory) &&
            part !== "." &&
            (/[. ]$/u.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part))),
      ) ||
      !KnownWorkspaces.isWithinRoot(path, target, cwd) ||
      target === cwd
    ) {
      return yield* new GameStudioError({ operation, code: "outside_workspace" });
    }
    const normalized = path.relative(cwd, target).replaceAll(path.sep, "/");
    if (!isStudioPath(normalized) || path.basename(target).length > 255) {
      return yield* new GameStudioError({ operation, code: "invalid_input" });
    }
    let current = cwd;
    for (const segment of normalized.split("/")) {
      current = path.join(current, segment);
      const info = yield* fs.lstat(current).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed(null),
        ),
        Effect.mapError(fileFailure(operation)),
      );
      if (!info) break;
      const alias =
        path.sep === "\\" &&
        SHORT_NAME.test(segment) &&
        !(yield* fs
          .readDirectory(path.dirname(current))
          .pipe(Effect.mapError(fileFailure(operation)))).some(
          (name) => name.toLowerCase() === segment.toLowerCase(),
        );
      if (alias || info.type === "SymbolicLink") {
        return yield* new GameStudioError({ operation, code: "outside_workspace" });
      }
      const acceptedFile = !options?.directory && current === target && info.type === "File";
      if (info.type !== "Directory" && !acceptedFile) {
        return yield* new GameStudioError({ operation, code: "invalid_input" });
      }
    }
    return { absolutePath: target, relativePath: normalized };
  });

  const replace = Effect.fn("GameStudio.replace")(function* (file: string, bytes: Uint8Array) {
    const dir = path.dirname(file);
    const temp = path.join(dir, `.studio-${yield* Random.nextInt}.tmp`);
    yield* fs.makeDirectory(dir, { recursive: true });
    const cleanup = fs.remove(temp, { force: true }).pipe(Effect.ignore);
    yield* fs
      .writeFile(temp, bytes, { flag: "wx" })
      .pipe(
        Effect.tapError((error) => (error.reason._tag === "AlreadyExists" ? Effect.void : cleanup)),
      );
    yield* fs.rename(temp, file).pipe(Effect.onError(() => cleanup));
  }, Effect.uninterruptible);

  return { root, resolve, replace };
});
