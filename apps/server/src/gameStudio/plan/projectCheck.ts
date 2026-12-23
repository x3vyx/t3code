import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "../../config.ts";
import { scratchFolderRoot } from "../../project/ManagedProjectFolders.ts";

/**
 * Tells whether a folder is a project. All chats without one share a single project in the
 * database, whose folder holds one for each of them and is not theirs to plan.
 */
export const projectCheck = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const real = (folder: string) => fs.realPath(folder).pipe(Effect.orElseSucceed(() => folder));
  return Effect.fn("GameStudio.isProject")(function* (workspaceRoot: string) {
    return (yield* real(workspaceRoot)) !== (yield* real(scratchFolderRoot(baseDir, path)));
  });
});
