import type { StudioPlanAbout, StudioPlanKind } from "@t3tools/contracts/studioPlan";

import { part, type NeedPart, type NeedTable, type Needs } from "./need.ts";

const during = (stage: string, ...parts: ReadonlyArray<NeedPart>) =>
  parts.map((one): NeedPart => ({ ...one, stage }));

const VIDEOS: NeedTable = {
  name: "Videos",
  does: "Every video, from the brief to the upload.",
  discipline: "art",
  parts: [
    ...during(
      "Pre-production",
      part("Brief", "What happens, for whom, and why someone watches to the end."),
      part("Script and storyboard", "What is said and shown, second by second."),
    ),
    ...during(
      "Production",
      part("Footage", "The clips, in the best quality there is."),
      part("Music and voice", "What the cuts follow."),
    ),
    ...during(
      "Post-production",
      part("Rough cut", "The whole video in order, still without polish."),
      part("Hook", "The first second, which stops people from scrolling."),
      part("Motion graphics and VFX", "Text, movement and effects."),
      part("Color grade", "Every shot looks like part of the same video."),
      part("Sound mix", "Voice, music and effects at the right level."),
      part("Captions", "Many people watch without sound."),
    ),
    ...during(
      "Delivery",
      part("Export", "In the shape of where it goes: 9:16, 1:1 or 16:9."),
      part("Thumbnail", "The picture people click on."),
      part("Title and description", "What people read next to it."),
    ),
  ],
};

const SONGS: NeedTable = {
  name: "Songs",
  does: "Every song, from the first idea to the release.",
  discipline: "audio",
  parts: [
    ...during(
      "Writing",
      part("Brief", "The mood, the tempo, and songs it should sound like."),
      part("Melody", "What stays in the head."),
      part("Chords and beat", "What carries the melody."),
      part("Lyrics", "Only when someone sings."),
    ),
    ...during(
      "Recording",
      part("Arrangement", "What comes in and goes out, so it never gets boring."),
      part("Vocals", "Only when someone sings."),
    ),
    ...during(
      "Mixing and mastering",
      part("Mix", "Every instrument can be heard."),
      part("Master", "As loud as other songs, on a phone and on speakers."),
    ),
    ...during(
      "Release",
      part("Cover art", "The picture next to the title."),
      part("Licenses", "Proof that you may use the samples, the voices and what AI made."),
      part("Title and credits", "Who made what, under the right names."),
    ),
  ],
};

const PICTURES: NeedTable = {
  name: "Artworks",
  does: "Every picture, from the first sketch to the export.",
  discipline: "art",
  parts: [
    ...during(
      "Concept",
      part("Brief", "What it shows, and for whom."),
      part("References", "The mood, the pose and the colors to follow."),
      part("Sketch", "Where everything goes."),
    ),
    ...during(
      "Rendering",
      part("Line art", "Clean shapes and outlines."),
      part("Color and light", "The palette, and where the light comes from."),
      part("Detail pass", "Hands, eyes, edges and letters."),
    ),
    ...during(
      "Delivery",
      part("Export", "Large enough to post, or to print."),
      part("Title and description", "What people read next to it."),
    ),
  ],
};

const TABLES: Readonly<Partial<Record<StudioPlanKind, NeedTable>>> = {
  video: VIDEOS,
  music: SONGS,
  art: PICTURES,
};

/** These projects make one piece after another, and each one goes through the same pipeline. */
export function pieceNeeds({ kind, pieces = [] }: StudioPlanAbout): Needs {
  const table = TABLES[kind];
  return {
    phases: [],
    tables: table ? [table] : [],
    rows: table ? pieces.map((title) => ({ title, table: table.name })) : [],
  };
}
