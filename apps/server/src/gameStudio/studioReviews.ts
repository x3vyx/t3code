import {
  GameReview,
  type GameReviewNote,
  type GameStudioReviewUpdateInput,
} from "@t3tools/contracts/gameStudio";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { fileFailure, studioFailure, studioPaths } from "./studioPaths.ts";

/** Kept in the project, so a later chat or another tool can read what the user decided. */
export const REVIEWS_FILE = ".t3/studio-reviews.json";
const MAX_NOTES = 200;

const ReviewsJson = Schema.fromJsonString(Schema.Struct({ reviews: Schema.Array(GameReview) }), {
  space: 2,
});
const decode = Schema.decodeEffect(ReviewsJson);
const encode = Schema.encodeEffect(ReviewsJson);

function resolveNote(note: GameReviewNote, resolvedAt: string | null): GameReviewNote {
  const { resolvedAt: _, ...open } = note;
  return resolvedAt === null ? open : { ...open, resolvedAt: note.resolvedAt ?? resolvedAt };
}

/** Null once nothing is left to keep about the file. */
export function reviseReview(
  current: GameReview | undefined,
  input: GameStudioReviewUpdateInput,
  now: string,
): GameReview | null {
  let notes = current?.notes ?? [];
  if (input.removeNoteId) notes = notes.filter((note) => note.id !== input.removeNoteId);
  if (input.resolveNotes) {
    const ids = new Set(input.resolveNotes.ids);
    const resolvedAt = input.resolveNotes.resolved ? now : null;
    notes = notes.map((note) => (ids.has(note.id) ? resolveNote(note, resolvedAt) : note));
  }
  const { addNote } = input;
  if (addNote) {
    notes = [
      ...notes.filter((note) => note.id !== addNote.id).slice(1 - MAX_NOTES),
      { ...addNote, createdAt: now },
    ];
  }
  // A note is a request, so leaving one on an approved file takes the approval back.
  const verdict =
    input.verdict !== undefined ? input.verdict : addNote ? "changes" : (current?.verdict ?? null);
  if (verdict === null && notes.length === 0) return null;
  const judged = input.verdict !== undefined || addNote !== undefined;
  return {
    relativePath: input.relativePath,
    ...(verdict ? { verdict } : {}),
    notes,
    reviewedAt: judged ? now : (current?.reviewedAt ?? now),
  };
}

export const studioReviews = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* studioPaths;

  const read = Effect.fn("StudioReviews.read")(function* (root: string) {
    const { absolutePath } = yield* paths.resolve(root, REVIEWS_FILE);
    const text = yield* fs.readFileString(absolutePath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
      Effect.mapError(fileFailure("readReviews")),
    );
    if (text === null) return [];
    return (yield* decode(text).pipe(
      Effect.mapError((cause) =>
        studioFailure("readReviews", cause, "invalid_input", `Fix the invalid ${REVIEWS_FILE}.`),
      ),
    )).reviews;
  });

  const write = Effect.fn("StudioReviews.write")(function* (
    root: string,
    reviews: ReadonlyArray<GameReview>,
  ) {
    const { absolutePath } = yield* paths.resolve(root, REVIEWS_FILE);
    const text = yield* encode({ reviews }).pipe(
      Effect.mapError((cause) => studioFailure("writeReviews", cause, "invalid_input")),
    );
    yield* paths
      .replace(absolutePath, Buffer.from(text))
      .pipe(Effect.mapError(fileFailure("writeReviews")));
  });

  return { read, write };
});
