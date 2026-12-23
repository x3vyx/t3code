import type {
  StudioFind,
  StudioJob,
  StudioJobCheck,
  StudioTool,
  StudioToolGroup,
} from "@t3tools/contracts/studioTools";
import { hasWord, isCommon, wordsOf } from "./words.ts";

interface JobRecipe {
  readonly id: string;
  readonly name: string;
  readonly does: string;
  readonly group: StudioToolGroup;
  /** Other words for it, for an agent that says what it needs. */
  readonly words: string;
  /** Catalog ids. Until someone compares them, the first one here is the one to use. */
  readonly tools: ReadonlyArray<string>;
}

/** Only work where new models keep passing the old ones. A video editor stays the same choice. */
const JOB_RECIPES: ReadonlyArray<JobRecipe> = [
  {
    id: "voices",
    name: "Voices",
    does: "read text aloud in a natural voice",
    group: "audio",
    words: "tts speech voiceover narration narrator speak dub dubbing clone cloning",
    tools: ["fish-audio", "voice-maker", "kokoro"],
  },
  {
    id: "music",
    name: "Music",
    does: "make music from text",
    group: "audio",
    words: "song beat soundtrack melody instrumental vocals",
    tools: ["song-maker"],
  },
  {
    id: "sound-effects",
    name: "Sound effects",
    does: "make sound effects",
    group: "audio",
    words: "sfx foley ambience",
    tools: ["sound-maker"],
  },
  {
    id: "speech-to-text",
    name: "Speech to text",
    does: "turn speech and singing into timed text",
    group: "audio",
    words: "transcribe transcription transcript subtitles captions lyrics stt",
    tools: ["whisper", "parakeet"],
  },
  {
    id: "vocal-removal",
    name: "Vocal removal",
    does: "separate the voice from a song",
    group: "audio",
    words: "stems instrumental karaoke acapella isolate extract split",
    tools: ["vocal-remover"],
  },
  {
    id: "cleaner-sound",
    name: "Cleaner sound",
    does: "remove noise from a recording",
    group: "audio",
    words: "denoise clean hiss echo reverb enhance",
    tools: ["voice-cleaner"],
  },
  {
    id: "images",
    name: "Images",
    does: "make images from text",
    group: "visual",
    words: "picture photo art anime illustration drawing",
    tools: ["image-maker", "comfyui", "invokeai", "stable-diffusion-webui"],
  },
  {
    id: "videos",
    name: "Videos",
    does: "make video from text or an image",
    group: "visual",
    words: "clip animate i2v t2v",
    tools: ["video-maker", "comfyui"],
  },
  {
    id: "upscaling",
    name: "Upscaling",
    does: "make images and video sharper and larger",
    group: "visual",
    words: "enhance resolution 4k restore blurry quality",
    tools: ["real-esrgan", "seedvr"],
  },
  {
    id: "background-removal",
    name: "Background removal",
    does: "separate people and characters from the background, video too",
    group: "visual",
    words: "cutout matting alpha mask transparent",
    tools: ["background-remover"],
  },
  {
    id: "smooth-motion",
    name: "Smooth motion",
    does: "add frames so video moves smoothly",
    group: "visual",
    words: "interpolation interpolate fps slow",
    tools: ["smooth-motion"],
  },
  {
    id: "sprites",
    name: "Sprites",
    does: "make and animate pixel art sprites",
    group: "3d",
    words: "spritesheet tileset",
    tools: ["aseprite"],
  },
  {
    id: "3d-models",
    name: "3D models",
    does: "make a 3D model from an image",
    group: "3d",
    words: "mesh object",
    tools: ["image-to-3d"],
  },
];

/** What the user chose and what agents found for one job. */
export interface SavedJob {
  readonly choice?: string;
  readonly check?: StudioJobCheck;
  /** Only for a job someone added. */
  readonly added?: { readonly name: string; readonly group: StudioToolGroup };
}

export function listJobs(
  tools: ReadonlyArray<StudioTool>,
  saved: ReadonlyMap<string, SavedJob>,
): ReadonlyArray<StudioJob> {
  const usable = new Set(
    tools.filter(({ off, needsModel }) => !off && !needsModel).map(({ id }) => id),
  );
  const describe = (
    { id, name, does, group, tools: ranked }: Omit<JobRecipe, "words">,
    isAdded: boolean,
  ): StudioJob => {
    const { choice, check } = saved.get(id) ?? {};
    const inOrder = [choice, check?.toolId, ...ranked].filter(
      (tool): tool is string => tool !== undefined && usable.has(tool),
    );
    return {
      id,
      name,
      does,
      group,
      toolIds: [...new Set(inOrder)],
      ...(choice && usable.has(choice) ? { choice } : {}),
      ...(check ? { check } : {}),
      ...(isAdded ? { added: true } : {}),
    };
  };
  return [
    ...JOB_RECIPES.map((recipe) => describe(recipe, false)),
    ...[...saved].flatMap(([id, { added }]) =>
      added ? [describe({ id, ...added, does: added.name, tools: [] }, true)] : [],
    ),
  ];
}

/** One address can be written with and without its last slash, and with `www.` or not. */
export const plainAddress = (url: string) =>
  url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:www\.)?/u, "")
    .replace(/[/?#]+$/u, "");

const recipeWords = new Map(JOB_RECIPES.map(({ id, words }) => [id, words]));
const MOST_JOBS = 2;
const MOST_FINDS = 5;

/** The jobs that what an agent needs can be. It knows which one it is by what each one does. */
export function jobsFor(jobs: ReadonlyArray<StudioJob>, need: string) {
  const asked = wordsOf(need);
  const scored = jobs.map((job) => {
    const isNamed = hasWord(`${job.name} ${recipeWords.get(job.id) ?? ""}`);
    const isDescribed = hasWord(job.does);
    let score = 0;
    let matched = 0;
    for (const word of asked) {
      const weight = isNamed(word) ? 2 : isDescribed(word) ? 1 : 0;
      score += isCommon(word) ? weight / 2 : weight;
      if (weight > 0) matched++;
    }
    return { job, score: score >= 2 || matched === asked.length ? score : 0 };
  });
  const best = Math.max(...scored.map(({ score }) => score));
  return scored
    .filter(({ score }) => score > 0 && score === best)
    .slice(0, MOST_JOBS)
    .map(({ job }) => job);
}

/** What agents already looked at for a job, or at the address that `need` has in it. */
export function findsFor(
  finds: ReadonlyArray<StudioFind>,
  jobs: ReadonlyArray<StudioJob>,
  need: string,
) {
  const asked = wordsOf(need);
  return finds
    .map((find) => {
      if (find.url && need.toLowerCase().includes(plainAddress(find.url))) {
        return { find, score: Infinity };
      }
      const isNamed = hasWord(`${find.name} ${find.does}`);
      const forJob = jobs.some(({ id }) => id === find.jobId);
      return { find, score: asked.filter(isNamed).length + (forJob ? 2 : 0) };
    })
    .filter(({ score }) => score >= Math.min(2, asked.length))
    .toSorted((a, b) => b.score - a.score)
    .slice(0, MOST_FINDS)
    .map(({ find }) => find);
}
