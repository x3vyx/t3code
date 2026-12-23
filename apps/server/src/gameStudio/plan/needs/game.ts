import type { StudioPlanAbout, StudioPlanPlace } from "@t3tools/contracts/studioPlan";

import { GENRES, ICON, MODEL, OTHER_CASTS } from "./genres.ts";
import {
  art,
  audio,
  code,
  design,
  extra,
  forUser,
  named,
  part,
  qa,
  row,
  smallTable,
  ui,
  writing,
  type Need,
  type NeedPart,
  type NeedPhase,
  type NeedTable,
  type Needs,
} from "./need.ts";
import { launch, postLaunch, smallRelease } from "./release.ts";

const ALPHA = "Alpha";
const BETA = "Beta";
/** A stretch of a whole game. A small one makes all of it at once. */
const PRODUCTION = "Production";

const CONTROLS: Readonly<Record<StudioPlanPlace, ReadonlyArray<string>>> = {
  computer: ["Keyboard and mouse", "Gamepad", "Key remapping"],
  browser: ["Keyboard and mouse", "Touch"],
  phone: ["Touch", "Buttons a thumb can hit"],
};

const MACHINES: Readonly<Record<StudioPlanPlace, ReadonlyArray<string>>> = {
  computer: ["Laptop without a graphics card", "Steam Deck", "Small screen", "Ultrawide screen"],
  browser: ["Chrome", "Firefox", "Safari", "Phone", "Old laptop"],
  phone: ["Old Android phone", "iPhone", "Small screen", "Battery and heat"],
};

const forPlaces = (
  parts: Readonly<Record<StudioPlanPlace, ReadonlyArray<string>>>,
  places: ReadonlyArray<StudioPlanPlace>,
) => [...new Set(places.flatMap((place) => parts[place]))];

const multiplayer = (players: StudioPlanAbout["players"]): ReadonlyArray<Need> =>
  players === "online"
    ? [
        code(
          "Online multiplayer",
          "It works between two houses, not only in yours.",
          "Invite and join",
          "Everyone sees the same",
          "Slow connections",
          "Disconnects",
          "Cheating",
        ),
      ]
    : players === "together"
      ? [
          code(
            "Local multiplayer",
            "Two people on one screen.",
            "Join at any time",
            "Two gamepads",
            "Shared camera",
          ),
        ]
      : [];

/** Says "3D model" or "Sprite" once the tags of a game tell which of the two it has. */
function asDrawn(tags: ReadonlyArray<string> = []) {
  const is3d = tags.some((tag) => /\b3d\b/iu.test(tag));
  const isFlat = !is3d && tags.some((tag) => /\b2d\b|\bpixel/iu.test(tag));
  return (given: NeedPart): NeedPart =>
    is3d && given === MODEL
      ? { ...given, name: "3D model" }
      : isFlat && (given === MODEL || given === ICON)
        ? { ...given, name: "Sprite" }
        : given;
}

/** The whole production of a game, in the order that finds out early whether it is fun. */
export function gameNeeds({
  genre: genreName = "other",
  size,
  where,
  players,
  story,
  characters,
  places: givenPlaces,
  things,
  tags,
}: StudioPlanAbout): Needs {
  const genre = GENRES[genreName];
  const [place, allPlaces] = genre.place;
  const sample = genre.sample ?? place;
  const places = where?.length ? where : (["computer"] as const);
  const isSmall = size === "small";
  const hasStory = story ?? (!isSmall && genre.hasStory === true);
  const names = { characters, things };
  const isCast = (takes: "characters" | "things") =>
    genre.casts.find((cast) => cast.takes === takes);
  const casts = [
    ...genre.casts.map((cast) => ({
      ...cast,
      // Quests are things too, and the names are those of the items.
      ...named(isCast(cast.takes) === cast ? names[cast.takes] : undefined, cast, isSmall),
    })),
    ...OTHER_CASTS.filter(({ takes }) => names[takes]?.length && !isCast(takes)).map((cast) => ({
      ...cast,
      ...named(names[cast.takes], cast, isSmall),
    })),
  ];
  const levels = named(
    givenPlaces,
    { first: [[`First ${place}`]], later: [[`Second ${place}`], [`Final ${place}`]] },
    isSmall,
  );

  const content = isSmall ? PRODUCTION : BETA;
  const tables: ReadonlyArray<NeedTable> = [
    ...casts.map((cast) => ({ ...cast, phase: content, parts: cast.parts.map(asDrawn(tags)) })),
    {
      name: allPlaces,
      does: `Every ${place}, and what each one needs.`,
      discipline: "design",
      phase: content,
      parts: genre.placeParts,
    },
    {
      name: "Screens",
      does: "The menus, and everything else around the game.",
      discipline: "ui",
      phase: isSmall ? PRODUCTION : ALPHA,
      parts: [
        extra("Layout", "Where everything goes, in plain boxes first."),
        part("Visual design", "It looks like the rest of the game."),
        part("Functional", "Every button does something."),
        ...forPlaces(CONTROLS, places)
          .filter((name) => name === "Gamepad" || name === "Touch")
          .map((name) => part(name)),
        extra("UI sounds"),
        extra("Readable", "On a small screen too."),
      ],
    },
    {
      name: "Music",
      does: "Every track, and what each one needs.",
      discipline: "audio",
      phase: content,
      parts: [
        part("Composed", "Written or generated, and right for the mood."),
        part("Loops", "It repeats without a gap."),
        extra("Mixed", "Loud enough, and never over the voices and effects."),
        part("In game", "It plays at the right moment."),
      ],
    },
  ];

  const menu = row("Screens", "Main menu", "Play, continue, settings and quit.");
  const results = row("Screens", "Win and game over", "What players see when it ends.");
  const controls = ui("Controls", "However people like to play.", ...forPlaces(CONTROLS, places));
  const onboarding = design(
    "Onboarding",
    "The first minute teaches by playing, not with a wall of text.",
  );
  const firstTest = forUser(
    qa(
      "First playtest",
      "Show it to one person and explain nothing. What they ask is what is missing.",
    ),
  );
  const fixes = design("Playtest fixes", "Players are right, even when they play it wrong.");
  const loading = code("Loading time", "Few people wait.", "Small download", "Loading screen");

  const before = isSmall ? {} : { stage: "Pre-production" };
  const concept: NeedPhase = {
    name: "Concept",
    ...before,
    about: "What the game is, on one page.",
    goal: "One sentence is enough to make someone want to play it.",
    needs: [
      design("Pitch", "Who you are in it, what you do, and why it is fun, in one sentence."),
      design("Core loop", "What players do over and over. These 30 seconds are the game."),
      ...(isSmall
        ? []
        : [
            design(
              "Comparable games",
              "Three games like it: what players love in them, and what yours does differently.",
            ),
            design(
              "Scope",
              `How many ${allPlaces.toLowerCase()}, and how many minutes. Small games get finished.`,
            ),
          ]),
      ...(hasStory
        ? [
            writing(
              "Story outline",
              "Short enough to tell a friend.",
              "Setting",
              "Main character",
              "Goal",
              "Conflict",
            ),
          ]
        : []),
      art(
        "Art direction",
        "One visual style for everything.",
        ...(isSmall ? [] : ["References", "Color palette", "Typography"]),
      ),
      ...(isSmall
        ? []
        : [audio("Audio direction", "The mood of the music, and the kind of sounds.")]),
    ],
  };
  const prototype: NeedPhase = {
    name: "Prototype",
    ...before,
    about: "The core mechanic, playable with placeholder art.",
    goal: "It is fun before it looks good.",
    needs: [
      code("Playable build", "It starts with one click, every time."),
      ...genre.core,
      ...(genre.isStill
        ? []
        : [
            code(
              "Camera",
              "Players always see what matters.",
              "Follows the action",
              "Never gets stuck",
            ),
          ]),
      genre.ending,
      forUser(
        qa(
          "Fun check",
          "Play it for ten minutes. If you want to stop, change it now, while it is cheap.",
        ),
      ),
    ],
  };
  const polished: ReadonlyArray<Need> = [
    ...casts.flatMap(({ name, first }) => first.map(([title, why]) => row(name, title, why))),
    ...levels.first.map(([title], index) =>
      row(allPlaces, title, index === 0 ? "It teaches the game by playing." : undefined),
    ),
    genre.feel,
    ui("HUD", "What players see while playing. Only what they need.", ...genre.shows),
    audio(
      "Core sound effects",
      "The sounds players hear most. Without them the game feels broken.",
      ...genre.heard,
    ),
    row("Music", "Gameplay music"),
  ];
  const performance = code("Performance", "60 frames per second, on an ordinary computer too.");

  if (isSmall) {
    return {
      phases: [
        concept,
        prototype,
        {
          name: PRODUCTION,
          about: "The real art, sound, menus and levels go in.",
          goal: "Nothing is a placeholder, and nothing is silent.",
          needs: [...polished, menu, results, controls, onboarding],
        },
        {
          name: "Polish",
          about: "People try it, and what confuses them gets fixed.",
          goal: "Someone finishes it without your help.",
          needs: [
            qa(
              "Full playthrough",
              "From start to end, without getting stuck.",
              "New game",
              "Ending",
            ),
            firstTest,
            fixes,
            performance,
            loading,
          ],
        },
        smallRelease(places, "game"),
      ],
      tables: tables.map(smallTable),
    };
  }

  const phases: ReadonlyArray<NeedPhase> = [
    concept,
    prototype,
    {
      name: "Vertical slice",
      ...before,
      about: `One ${sample} at final quality, to see what the whole game will be.`,
      goal: `One ${sample} plays, looks and sounds like the finished game.`,
      needs: [...polished, performance, firstTest],
    },
    {
      name: ALPHA,
      stage: PRODUCTION,
      about: "Every feature is in, from start to end. The art can still be rough.",
      goal: "Feature complete: nothing is left to invent.",
      needs: [
        design(
          `${place.charAt(0).toUpperCase()}${place.slice(1)} blockouts`,
          `Every ${place} playable with simple shapes, before any final art.`,
        ),
        design(
          "Difficulty curve",
          "Each part asks a little more.",
          "Gentle start",
          "New challenges",
          "Hard finale",
        ),
        genre.growth,
        onboarding,
        design("Opening", "The first minute makes players stay."),
        ...(hasStory
          ? [
              writing("Ending", "It is worth getting there."),
              writing(
                "Dialogue",
                "Short lines, and you always know who speaks.",
                "Script",
                "In game",
                "Voice-over",
              ),
            ]
          : []),
        code(
          "Save system",
          "Closing the game loses nothing.",
          "Autosave",
          "Continue",
          "New game",
          "Old saves still load",
        ),
        ...multiplayer(players),
        menu,
        row("Screens", "Settings", "Sound, picture and controls."),
        row("Screens", "Pause menu"),
        results,
        controls,
      ],
    },
    {
      name: BETA,
      stage: PRODUCTION,
      about: "All the content is in. From here on it is playtests, balancing and bugs.",
      goal: "Content complete: no placeholder left, and no known bug stops a player.",
      needs: [
        ...casts.flatMap(({ name, later }) => later.map(([title, why]) => row(name, title, why))),
        ...levels.later.map(([title]) => row(allPlaces, title)),
        row("Music", "Menu theme"),
        row("Music", "Climax theme"),
        row("Music", "Win and lose stings"),
        design("Balancing", "You know the game too well to judge.", "Start", "Middle", "End"),
        fixes,
        ...(hasStory ? [writing("Subtitles", "Every spoken line can be read too.")] : []),
        writing("Localization", "More people play what they can read."),
        art("Lighting and atmosphere", "Shadows, glow, fog, rain or dust."),
        art("Style check", "Nothing looks like it came from another game."),
        art("Placeholder sweep", "No gray box, no test text and no borrowed art is left."),
        audio(
          "Final mix",
          "Nothing too loud, and nothing lost.",
          "Music",
          "Sound effects",
          ...(hasStory ? ["Voices"] : []),
        ),
        ui(
          "Accessibility",
          "Anyone can read it and play it.",
          "Text size",
          "Contrast",
          "No color-only signals",
        ),
        loading,
        qa(
          "Full playthrough",
          "From start to end, without getting stuck.",
          "New game",
          `Every ${place}`,
          "Ending",
          "Continue after closing",
        ),
        qa("Bug fixing", "No crash, and no known bug that stops a player."),
        qa(
          "Compatibility",
          "It runs well on other machines, not only on yours.",
          ...forPlaces(MACHINES, places),
        ),
        forUser(
          qa(
            "Playtest with 5 people",
            "Say nothing, and see where they stop.",
            "They know what to do",
            "They know why they lost",
            "They want to play again",
          ),
        ),
      ],
    },
    launch(places, "game", "Release"),
    postLaunch("game", "Release"),
  ];
  return { phases, tables };
}
