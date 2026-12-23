import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { OpenLibrary } from "../MediaLibrary.ts";
import { guessKind } from "../plan/guessKind.ts";
import { findShelves } from "./findPieces.ts";
import { FolderRoles } from "./folderRoles.ts";

/** What the project's folders hold, and the finished pieces in the ones that hold them. */
export const projectFolders = Effect.fn("GameStudio.projectFolders")(function* (
  library: OpenLibrary,
) {
  const { index, root, state } = library;
  const { config } = yield* SubscriptionRef.get(state);
  const { counts } = index.list({
    directory: "",
    recursive: true,
    showHidden: false,
    sort: "newest",
    config,
  });
  const kind = yield* Effect.promise(() => guessKind(root, counts));
  const folders = index.foldersIn("");
  const nested = folders.flatMap((folder) => index.foldersIn(folder));
  const roles = new FolderRoles([...folders, ...nested], config.folders, kind);
  const reviews = yield* SubscriptionRef.get(library.reviews);
  const approved = new Set(
    reviews.flatMap(({ relativePath, reviewedAt, verdict }) => {
      const file = verdict === "approved" ? index.find(relativePath) : undefined;
      return file && file.modifiedMs <= Date.parse(reviewedAt) ? relativePath : [];
    }),
  );
  return { config, roles, approved, shelves: findShelves(index, roles, config, approved) };
});
