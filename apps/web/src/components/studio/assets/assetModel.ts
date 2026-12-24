import type { GameAssetEntry, GameReview, GameReviewNote } from "@t3tools/contracts/gameStudio";

/** `updated` means the file, or the answer to its notes, is newer than what the user said. */
export type AssetStatus = "approved" | "changes" | "updated";

const isOpen = (note: GameReviewNote) => note.resolvedAt === undefined;

export function assetStatus(
  asset: Pick<GameAssetEntry, "modifiedAt">,
  review: GameReview | undefined,
): AssetStatus | null {
  if (!review) return null;
  if (Date.parse(asset.modifiedAt) > Date.parse(review.reviewedAt)) return "updated";
  const answered = review.notes.length > 0 && !review.notes.some(isOpen);
  if (review.verdict === "changes" && answered) return "updated";
  return review.verdict ?? null;
}

/** One cell shape for a whole grid: the shape its pictures typically have, within reason. */
export function typicalRatio(assets: ReadonlyArray<GameAssetEntry>): number {
  const ratios = assets
    .flatMap(({ dimensions }) => (dimensions ? [dimensions.width / dimensions.height] : []))
    .sort((a, b) => a - b);
  return Math.min(2, Math.max(0.5, ratios[Math.floor(ratios.length / 2)] ?? 1));
}

/** Small pictures are pixel art or icons, which smoothing only blurs. */
export const isSmallPicture = ({ dimensions }: Pick<GameAssetEntry, "dimensions">) =>
  dimensions !== undefined && Math.max(dimensions.width, dimensions.height) <= 128;

/** Whether pointing at a file can show it moving. */
export const isMoving = ({ kind, durationSeconds }: GameAssetEntry) =>
  kind === "video" || (kind === "image" && durationSeconds !== undefined);

const pad = (value: number) => String(value).padStart(2, "0");

/** `0:07`, `1:02:05`, or with hundredths where single frames matter. */
export function formatTime(seconds: number, precise = false): string {
  const total = Math.max(0, seconds);
  const whole = Math.floor(total);
  const hours = Math.floor(whole / 3_600);
  const minutes = Math.floor((whole % 3_600) / 60);
  const clock = hours
    ? `${hours}:${pad(minutes)}:${pad(whole % 60)}`
    : `${minutes}:${pad(whole % 60)}`;
  return precise ? `${clock}.${pad(Math.floor((total - whole) * 100))}` : clock;
}

/** A length, with tenths where whole seconds would say nothing, as for a sound effect. */
export const formatDuration = (seconds: number) =>
  seconds < 10 ? `${seconds.toFixed(1)}s` : formatTime(seconds);

/** Files in a folder of sounds read better as rows with a waveform than as pictures. */
export const isMostlySound = (assets: ReadonlyArray<GameAssetEntry>) =>
  assets.length > 0 && assets.filter(({ kind }) => kind === "audio").length * 2 > assets.length;

/** What a chat message says about one reviewed file, so the agent can act on it without tools. */
export function reviewMessage(asset: GameAssetEntry, review: GameReview | undefined): string {
  const notes = (review?.notes ?? []).filter(isOpen);
  const heading =
    review?.verdict === "approved" && notes.length === 0
      ? `@${asset.relativePath} is approved.`
      : `Change @${asset.relativePath}:`;
  if (notes.length === 0) return review?.verdict ? heading : `@${asset.relativePath}`;
  const lines = notes
    .toSorted((a, b) => (a.atSeconds ?? -1) - (b.atSeconds ?? -1))
    .map(({ text, atSeconds, point }) => {
      const where = [
        ...(atSeconds !== undefined ? [`at ${formatTime(atSeconds, true)}`] : []),
        ...(point
          ? [
              `${Math.round(point.x * 100)}% from the left, ${Math.round(point.y * 100)}% from the top`,
            ]
          : []),
      ].join(", ");
      return `- ${where ? `(${where}) ` : ""}${text}`;
    });
  return [heading, ...lines].join("\n");
}
