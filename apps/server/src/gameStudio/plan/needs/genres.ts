import type { StudioPlanGenre } from "@t3tools/contracts/studioPlan";

import {
  art,
  audio,
  code,
  design,
  extra,
  part,
  ui,
  type Need,
  type NeedPart,
  type NeedTable,
} from "./need.ts";

type Rows = ReadonlyArray<readonly [title: string, why?: string]>;

export interface Cast extends NeedTable {
  /** Which of the names a project gives are its rows. */
  readonly takes: "characters" | "things";
  /** What the vertical slice needs of it. */
  readonly first: Rows;
  readonly later: Rows;
}

export interface Genre {
  /** What people call one of its places, and all of them. */
  readonly place: readonly [one: string, all: string];
  /** What the vertical slice is, when it is not one of its places. */
  readonly sample?: string;
  readonly placeParts: ReadonlyArray<NeedPart>;
  /** Whether everything fits on the screen, so there is no camera to follow anyone. */
  readonly isStill?: true;
  /** What has to be fun before anything else is made. */
  readonly core: ReadonlyArray<Need>;
  readonly ending: Need;
  readonly feel: Need;
  readonly shows: ReadonlyArray<string>;
  readonly heard: ReadonlyArray<string>;
  readonly growth: Need;
  readonly casts: ReadonlyArray<Cast>;
  readonly hasStory?: true;
}

const IN_GAME = part("In game", "It works where it belongs, not only in its file.");
const CONCEPT = extra("Concept art", "How it looks, before anyone builds it.");
export const MODEL = part("Model or sprite", "Easy to tell apart, even when it is small.");
export const ICON = part("Icon or model", "Easy to tell apart, even when it is small.");
const VFX = extra("VFX", "Visual effects, such as flashes, sparks, smoke and trails.");
const SFX = part("SFX", "Sound effects.");
const BALANCE = extra("Balance", "Useful, and never the only good choice.");
const DESCRIPTION = extra("Description", "One line that says what it does.");
const PLAYTESTED = part("Playtested", "Someone finished it without help.");
const AMBIENCE = part("Ambience", "Its music, and sounds such as wind, rain or machines.");
const LIGHTING = extra("Lighting", "It shows where to go, and sets the mood.");

const PLACE_PARTS: ReadonlyArray<NeedPart> = [
  part("Blockout", "The layout in simple shapes: where players go, fight and rest."),
  part("Environment art", "Ground, walls, background and props in one style."),
  LIGHTING,
  part("Encounters", "Enemies, traps and things to pick up."),
  extra("Secrets", "Something for players who look around."),
  AMBIENCE,
  PLAYTESTED,
];

const CHARACTER_PARTS: ReadonlyArray<NeedPart> = [
  CONCEPT,
  MODEL,
  part("Animations", "Idle, moving, attacking, getting hurt and dying."),
  part("Gameplay", "What it can do, and when it does it."),
  VFX,
  part("SFX", "Steps, attacks, pain and death."),
  BALANCE,
  IN_GAME,
];

const characters = (enemies: ReadonlyArray<string> = ["Second enemy", "Third enemy"]): Cast => ({
  name: "Characters",
  does: "Everyone in the game, and what each one needs.",
  discipline: "art",
  takes: "characters",
  parts: CHARACTER_PARTS,
  first: [
    ["Player character", "Who you play."],
    ["First enemy", "It teaches how to fight."],
  ],
  later: [
    ...enemies.map((title) => [title, "It makes you play in another way."] as const),
    ["Boss", "One big fight that stands out from the rest."],
  ],
});

const things = (
  name: string,
  does: string,
  parts: ReadonlyArray<NeedPart>,
  first: Rows,
  later: Rows = [],
): Cast => ({ name, does, discipline: "design", takes: "things", parts, first, later });

const people = (...given: Parameters<typeof things>): Cast => ({
  ...things(...given),
  discipline: "art",
  takes: "characters",
});

/** For a game that has some, although its kind usually does without. */
export const OTHER_CASTS: ReadonlyArray<Cast> = [
  people(
    "Characters",
    "Everyone in the game, and what each one needs.",
    [MODEL, part("Animations"), part("Voice and SFX"), IN_GAME],
    [],
  ),
  things(
    "Items",
    "What players use or find, and what each one needs.",
    [ICON, part("Function", "What it does."), SFX, IN_GAME],
    [],
  ),
];

const weapons = (...later: ReadonlyArray<string>): Cast =>
  things(
    "Weapons and abilities",
    "What the player can do, and what each one needs.",
    [
      ICON,
      part("VFX", "What players see when they use it."),
      SFX,
      BALANCE,
      extra("Description", "Players know what it does before they pick it."),
      IN_GAME,
    ],
    [["First weapon"]],
    later.map((title) => [title]),
  );

const movement = (why: string, ...parts: ReadonlyArray<string>) =>
  code("Character movement", why, ...parts);

const HITS = art(
  "Hit feedback",
  "What makes the same punch feel strong.",
  "Flash",
  "Particles",
  "Hit stop",
  "Screen shake",
  "Sound",
);
const ENDING = design(
  "Win and lose",
  "It ends, players see why, and they can go again in a second.",
  "Win",
  "Lose",
  "Retry",
);
const GROWTH = design(
  "Progression and rewards",
  "New powers, items or places that make going on worth it.",
  "Rewards",
  "Upgrades",
  "Rare finds",
);
const ENEMY = code(
  "Enemy AI",
  "It can beat you, and you see why you lost.",
  "Notices the player",
  "Attacks",
  "Can be beaten",
);
const opponent = (why: string, ...parts: ReadonlyArray<string>) =>
  code("Opponent AI", why, ...parts);

const ACTION: Genre = {
  place: ["level", "Levels"],
  placeParts: PLACE_PARTS,
  core: [
    movement("It reacts at once, and you want to keep moving.", "Run", "Turn", "Stop", "Dodge"),
    code("Combat", "Players do it a thousand times.", "Attack", "Hit", "Miss", "Combo"),
    ENEMY,
  ],
  ending: ENDING,
  feel: HITS,
  shows: ["Health", "Weapon or ability", "Collected items", "Objective"],
  heard: ["Footsteps", "Attack", "Damage", "Pickup"],
  growth: GROWTH,
  casts: [characters(), weapons("Second weapon", "First ability")],
};

const other = (change: Partial<Genre>): Genre => ({ ...ACTION, ...change });

/** What sets one kind of game apart from another. */
export const GENRES: Readonly<Record<StudioPlanGenre, Genre>> = {
  action: ACTION,
  other: ACTION,
  platformer: other({
    core: [
      movement(
        "Running and jumping react at once, and forgive being a little late.",
        "Run",
        "Jump",
        "Short and long jumps",
        "Landing",
        "Air control",
      ),
      design(
        "Obstacles",
        "They can beat you, and you see why you lost.",
        "Gaps",
        "Moving platforms",
        "Spikes",
        "One enemy",
      ),
    ],
    shows: ["Lives", "Collected items", "Level name"],
    heard: ["Jump", "Landing", "Damage", "Pickup"],
    casts: [
      characters(),
      things(
        "Collectibles",
        "What players pick up, and what each one needs.",
        [
          ICON,
          part("Function", "What it does."),
          part("Animation", "A small bounce or shine."),
          SFX,
          IN_GAME,
        ],
        [["Main collectible", "There is one wherever players should go."]],
        [["Power-up"], ["Hidden collectible"]],
      ),
    ],
  }),
  shooter: other({
    place: ["map", "Maps"],
    core: [
      movement(
        "Smooth, exact, and at the speed each player likes.",
        "Move",
        "Aim",
        "Stop",
        "Dodge",
      ),
      code("Shooting", "It is what players do most.", "Fire", "Recoil", "Hit detection", "Reload"),
      ENEMY,
    ],
    shows: ["Crosshair", "Health", "Ammo or score", "Danger direction"],
    heard: ["Shot", "Hit", "Explosion", "Damage", "Pickup"],
    casts: [characters(), weapons("Second weapon", "Heavy weapon")],
  }),
  rpg: other({
    place: ["area", "Areas"],
    hasStory: true,
    core: [
      code("Exploration", "Players do it for hours.", "Walk", "Talk", "Open", "Enter"),
      code(
        "Combat",
        "Players choose, and the choice matters.",
        "Attack",
        "Defend",
        "Skill or magic",
        "Loot",
      ),
      design(
        "Character growth",
        "Players feel the difference.",
        "Experience",
        "Level up",
        "New skills",
        "Equipment",
      ),
    ],
    shows: ["Health", "Mana", "Level", "Current quest", "Minimap"],
    heard: ["Footsteps", "Attack", "Magic", "Damage", "Level up"],
    casts: [
      characters(),
      things(
        "Items",
        "What players carry, and what each one needs.",
        [ICON, part("Function", "What it does."), part("Price"), DESCRIPTION, IN_GAME],
        [["First weapon"], ["Healing item"]],
        [["Better weapon"], ["Armor"], ["Rare item"]],
      ),
      {
        ...things(
          "Quests",
          "What players are asked to do, and what each one needs.",
          [
            extra("Quest giver", "Who asks, and why."),
            part("Objective", "Clear without a guide."),
            part("Dialogue", "Before, during and after."),
            part("Reward"),
            IN_GAME,
          ],
          [["First quest"]],
          [["Main quest"], ["Side quest"]],
        ),
        discipline: "writing",
      },
    ],
  }),
  racing: other({
    place: ["track", "Tracks"],
    placeParts: [
      part("Track layout", "Wide enough to pass, with corners players remember."),
      part("Environment art", "What goes by, near and far."),
      LIGHTING,
      extra("Shortcut", "Risky, and worth it."),
      extra("Signature moment", "A jump, a tunnel or a corner everyone talks about."),
      AMBIENCE,
      PLAYTESTED,
    ],
    core: [
      code(
        "Vehicle handling",
        "It is the whole game, so it comes first.",
        "Acceleration",
        "Steering",
        "Drift",
        "Braking",
        "Collisions",
      ),
      opponent(
        "Close to you, and never perfect.",
        "Drives the track",
        "Makes mistakes",
        "Overtakes",
      ),
    ],
    ending: design(
      "Race flow",
      "The next race starts in a second.",
      "Countdown",
      "Laps",
      "Finish line",
      "Results",
      "Restart",
    ),
    feel: art(
      "Sense of speed",
      "What makes the same car feel fast.",
      "Camera",
      "Speed lines",
      "Smoke and dust",
      "Screen shake",
      "Sound",
    ),
    shows: ["Position", "Lap", "Speed", "Timer", "Minimap"],
    heard: ["Engine", "Tires", "Crash", "Countdown", "Overtake"],
    growth: design(
      "Progression and rewards",
      "New cars, tracks or looks that make one more race worth it.",
      "Rewards",
      "Unlocks",
      "Rare finds",
    ),
    casts: [
      people(
        "Racers",
        "Everyone who races, on wheels or on foot, and what each one needs.",
        [
          CONCEPT,
          MODEL,
          part("Handling", "How it drives. Each one feels different."),
          part("SFX", "Engine, tires and crashes. Or steps and hooves."),
          extra("Hit reaction", "It shows that the crash counted."),
          extra("Win and lose animations"),
          extra("Balance", "Nobody always wins."),
          IN_GAME,
        ],
        [["Player vehicle"], ["First rival"]],
        [["Second rival"], ["Champion", "The fastest one, saved for the end."]],
      ),
    ],
  }),
  puzzle: other({
    place: ["puzzle", "Puzzles"],
    isStill: true,
    placeParts: [
      part("Layout"),
      part("Solvable", "Someone solved it, and the solution is written down."),
      part("New idea", "It asks for something the last one did not."),
      part("Visual design"),
      SFX,
      PLAYTESTED,
    ],
    core: [
      code("Core interaction", "Every move answers at once.", "Pick up", "Move", "Drop", "Undo"),
      design(
        "Core rule",
        "Simple to learn, hard to master.",
        "Clear without text",
        "Can get hard",
        "Can surprise",
      ),
    ],
    ending: design(
      "Solved or stuck",
      "Being stuck is fine, as long as there is a way out.",
      "Solved",
      "Restart",
      "Hint",
      "Next puzzle",
    ),
    feel: art(
      "Touch feedback",
      "Small things that make players smile.",
      "Easing",
      "Snap",
      "Celebration",
      "Sound",
    ),
    shows: ["Level number", "Moves or time", "Hint", "Restart"],
    heard: ["Pick up", "Drop", "Wrong move", "Solved"],
    casts: [
      things(
        "Pieces",
        "What players move, and what each one needs.",
        [
          ICON,
          part("Animation"),
          SFX,
          extra("Introduction", "A puzzle explains it, not a text."),
          IN_GAME,
        ],
        [["First piece"], ["Second piece"]],
        [["Rule-changing piece"]],
      ),
    ],
  }),
  strategy: other({
    place: ["map", "Maps"],
    core: [
      code(
        "Unit control",
        "Players think about the plan, not about the buttons.",
        "Select",
        "Move",
        "Attack",
        "Pan the map",
      ),
      design(
        "Economy",
        "What players do now pays off later.",
        "Gather",
        "Build",
        "Train units",
        "Run out",
      ),
      opponent("It has a plan, and makes mistakes.", "Builds", "Attacks", "Defends", "Can lose"),
    ],
    shows: ["Resources", "Selection", "Minimap", "Alerts"],
    heard: ["Select", "Orders", "Combat", "Ready", "Alert"],
    casts: [
      people(
        "Units",
        "Everyone players command, and what each one needs.",
        [
          ...CHARACTER_PARTS.slice(0, -2),
          extra("Balance", "Strong against one, weak against another."),
          IN_GAME,
        ],
        [["First unit"], ["First enemy unit"]],
        [["Second unit"], ["Heavy unit"]],
      ),
      things(
        "Buildings",
        "What players build, and what each one needs.",
        [
          MODEL,
          extra("Construction", "How it looks while it is built."),
          part("Function", "What it does."),
          extra("Destruction", "How it falls."),
          BALANCE,
          IN_GAME,
        ],
        [["Base"]],
        [["Resource building"], ["Defense building"]],
      ),
    ],
  }),
  defense: other({
    place: ["map", "Maps"],
    placeParts: [
      part("Layout", "Where enemies come from, and where defenses can stand."),
      part("Environment art", "Ground, buildings, background and props in one style."),
      LIGHTING,
      part("Waves", "Who comes and when, and what changes from one wave to the next."),
      AMBIENCE,
      PLAYTESTED,
    ],
    core: [
      code(
        "Building",
        "Players do it all the time, so it has to be quick.",
        "Pick",
        "Place",
        "Upgrade",
        "Sell",
      ),
      code(
        "Defenses in action",
        "They fight on their own, and players see why they hit or miss.",
        "Find a target",
        "Aim",
        "Fire",
        "Hit",
      ),
      code(
        "Enemy waves",
        "Each one asks for something the last one did not.",
        "Paths",
        "Timing",
        "Mixed enemies",
        "Harder over time",
      ),
      design("Economy", "What players spend now is missing later.", "Earn", "Spend", "Run out"),
    ],
    ending: design(
      "Win and lose",
      "Losing is close, players see why, and they can go again in a second.",
      "Last wave",
      "Base destroyed",
      "Retry",
    ),
    feel: art(
      "Hit feedback",
      "What makes the same shot feel strong.",
      "Flash",
      "Particles",
      "Screen shake",
      "Sound",
    ),
    shows: ["Money", "Base health", "Wave number", "Next wave", "Selected defense"],
    heard: ["Place and upgrade", "Shots", "Explosion", "Base under attack", "Wave starts"],
    growth: design(
      "Progression and rewards",
      "New defenses, upgrades or maps that make going on worth it.",
      "Rewards",
      "Upgrades",
      "Unlocks",
    ),
    casts: [
      things(
        "Defenses",
        "What players build, and what each one needs.",
        [
          CONCEPT,
          MODEL,
          part("Function", "What it hits, how far and how fast."),
          VFX,
          SFX,
          extra("Upgrades", "Each level is easy to see."),
          BALANCE,
          IN_GAME,
        ],
        [["First defense", "Players build it without thinking twice."]],
        [["Slowing defense"], ["Area damage defense"], ["Heavy defense"]],
      ),
      people(
        "Enemies",
        "Everyone who attacks, and what each one needs.",
        CHARACTER_PARTS,
        [["First enemy", "It teaches how a wave works."]],
        [["Fast enemy"], ["Tough enemy"], ["Boss", "One big enemy that stands out from the rest."]],
      ),
    ],
  }),
  survival: other({
    place: ["area", "Areas"],
    core: [
      movement("Players do it for hours.", "Walk", "Run", "Jump", "Look around"),
      code("Gathering", "Each hit gives something back.", "Chop", "Mine", "Pick up", "Carry"),
      code(
        "Crafting",
        "What players make lets them do more.",
        "Recipes",
        "First tool",
        "Campfire",
        "Shelter",
      ),
      design(
        "Survival needs",
        "They worry players, and never bore them.",
        "Health",
        "Hunger",
        "Night or cold",
        "Rest",
      ),
    ],
    shows: ["Health", "Hunger", "Held item", "Time of day"],
    heard: ["Footsteps", "Chopping and mining", "Damage", "Night", "Item crafted"],
    casts: [
      characters(["Second creature", "Night creature"]),
      things(
        "Craftables",
        "Everything players can build or craft, and what each one needs.",
        [
          ICON,
          part("Recipe", "What it takes."),
          part("Function", "What it does."),
          SFX,
          DESCRIPTION,
          IN_GAME,
        ],
        [["First tool"], ["Campfire"]],
        [["Shelter"], ["Clothing"], ["Better tool"]],
      ),
    ],
  }),
  horror: other({
    place: ["location", "Locations"],
    hasStory: true,
    core: [
      movement("Heavy steps. Players never feel safe.", "Walk", "Run", "Hide", "Flashlight"),
      code(
        "Stalker AI",
        "You hear it before you see it.",
        "Heard first",
        "Finds the player",
        "Can be escaped",
        "Unpredictable",
      ),
      design(
        "Tension",
        "What players imagine is worse than what they see.",
        "Darkness",
        "Silence",
        "Distant sounds",
      ),
    ],
    feel: design(
      "Scares",
      "A few good ones, with a long wait between them.",
      "Build-up",
      "Light",
      "Sound",
      "Never the same twice",
    ),
    shows: ["Flashlight", "Inventory", "Interaction hint"],
    heard: ["Footsteps", "Breathing", "Doors", "Distant sounds", "Getting caught"],
    casts: [
      {
        ...characters([]),
        first: [
          ["Player character", "Who you play."],
          ["Stalker", "What hunts you."],
        ],
        later: [["Second character", "Someone else in here."]],
      },
      things(
        "Items and notes",
        "Keys, notes and tools, and what each one needs.",
        [
          ICON,
          part("Function", "What it does."),
          extra("Lore", "What it tells about the story."),
          SFX,
          IN_GAME,
        ],
        [["Light source"], ["First key"]],
        [["Story note"]],
      ),
    ],
  }),
  fighting: other({
    place: ["stage", "Stages"],
    sample: "fight",
    core: [
      movement("Exact, down to the step.", "Walk", "Jump", "Crouch", "Dash"),
      code(
        "Attacks",
        "Players do them a thousand times.",
        "Light attack",
        "Heavy attack",
        "Block",
        "Throw",
        "Combo",
      ),
      opponent("It gives you a chance.", "Attacks", "Blocks", "Makes mistakes"),
    ],
    ending: design(
      "Round flow",
      "Best of three, and again in a second.",
      "Countdown",
      "Knockout",
      "Time out",
      "Win screen",
      "Rematch",
    ),
    shows: ["Health bars", "Timer", "Rounds won", "Special meter"],
    heard: ["Light hit", "Heavy hit", "Block", "Knockdown", "Announcer"],
    casts: [
      people(
        "Fighters",
        "Everyone you can play, and what each one needs.",
        [
          CONCEPT,
          MODEL,
          part("Animations"),
          part("Moveset", "Light, heavy and a throw."),
          extra("Special move", "What only this one can do."),
          extra("Hit reaction"),
          extra("Win and lose poses"),
          part("Voice and SFX"),
          BALANCE,
          IN_GAME,
        ],
        [["First fighter"], ["Second fighter"]],
        [["Third fighter"], ["Boss"]],
      ),
    ],
  }),
  cards: other({
    place: ["opponent", "Opponents"],
    sample: "match",
    isStill: true,
    placeParts: [
      part("Portrait"),
      part("Deck"),
      part("Strategy", "Players can read it, and beat it."),
      extra("Table", "Where you play, and its mood."),
      part("Music and SFX"),
      PLAYTESTED,
    ],
    core: [
      code(
        "Card interaction",
        "Players know what a card does before they play it.",
        "Draw",
        "Zoom",
        "Play",
        "Effect",
      ),
      design("Turn structure", "Few rules, and hard choices.", "Draw", "Pay", "Play", "End turn"),
      opponent("It has a plan players can read.", "Plays well", "Shows its intent", "Can lose"),
    ],
    feel: art(
      "Card feel",
      "What makes players want to touch them.",
      "Tilt and shadow",
      "Flight to the table",
      "Impact of big cards",
      "Sound",
    ),
    shows: ["Hand", "Resources", "Health of both", "Cards left"],
    heard: ["Draw", "Play", "Strong card", "Your turn"],
    casts: [
      things(
        "Cards",
        "Every card, and what each one needs.",
        [
          part("Rules text", "In one line."),
          part("Illustration"),
          extra("Readable", "On a small screen too."),
          extra("VFX and SFX"),
          extra("Balance", "Good, and never in every deck."),
          IN_GAME,
        ],
        [["First card"], ["Defense card"]],
        [["Finisher card"], ["Wild card"]],
      ),
    ],
  }),
  simulation: other({
    place: ["location", "Locations"],
    core: [
      code(
        "Building tools",
        "Players think about what, not about how.",
        "Select",
        "Place",
        "Rotate",
        "Remove",
      ),
      design(
        "Economy",
        "One thing players change moves the rest.",
        "Production",
        "Demand",
        "Sales",
        "Running out",
      ),
      code(
        "Visitor AI",
        "They tell players how they are doing.",
        "Arrive",
        "Want something",
        "Get happy",
        "Leave",
      ),
    ],
    ending: design(
      "Goals",
      "Always one goal close, and one far.",
      "First goal",
      "Going broke",
      "Free play",
    ),
    feel: art(
      "Living world",
      "Players can watch it for minutes.",
      "People walk around",
      "Machines move",
      "Day and night",
      "Sound",
    ),
    shows: ["Money", "Time and speed", "Needs", "Alerts"],
    heard: ["Placing", "Money", "Machines", "People", "Alert"],
    casts: [
      things(
        "Buildings and machines",
        "What players place, and what each one needs.",
        [
          MODEL,
          extra("Construction", "How it looks while it is built."),
          part("Function", "What it does."),
          part("Price"),
          SFX,
          IN_GAME,
        ],
        [["First building"], ["First business"]],
        [["Decoration"], ["Landmark"]],
      ),
      people(
        "Visitors",
        "Who comes, and what each one needs.",
        [
          MODEL,
          part("Animations"),
          part("Needs", "What they want."),
          extra("Moods", "Happy, bored and angry."),
          SFX,
          IN_GAME,
        ],
        [["First visitor"]],
        [["Difficult visitor"]],
      ),
    ],
  }),
  idle: other({
    place: ["stage", "Stages"],
    isStill: true,
    core: [
      code(
        "Main click",
        "It is the first thing players do.",
        "Press",
        "Number goes up",
        "Bounce",
        "Sound",
      ),
      design(
        "Idle income",
        "Coming back always feels good.",
        "Buy",
        "Earns by itself",
        "Offline earnings",
      ),
    ],
    ending: design(
      "Prestige",
      "Starting over is worth it.",
      "What you lose",
      "What you keep",
      "Faster next time",
    ),
    feel: art(
      "Click feedback",
      "Small things that make players smile.",
      "Flying numbers",
      "Bounce",
      "Big moments",
      "Sound",
    ),
    shows: ["Total", "Per second", "Next purchase"],
    heard: ["Click", "Purchase", "Unlock", "Prestige"],
    casts: [
      things(
        "Upgrades",
        "Everything that earns, and what each one needs.",
        [ICON, part("Income"), part("Price"), DESCRIPTION, SFX, IN_GAME],
        [["First upgrade"], ["Second upgrade"]],
        [["Game-changing upgrade"]],
      ),
    ],
  }),
  sports: other({
    place: ["arena", "Arenas"],
    sample: "match",
    core: [
      code("Ball control", "It is the whole game.", "Run", "Pass", "Shoot", "Steal"),
      design(
        "Rules",
        "Everyone knows what just happened.",
        "Scoring",
        "Fouls",
        "Out of play",
        "Match time",
      ),
      opponent("It plays as a team.", "Attacks", "Defends", "Makes mistakes"),
    ],
    ending: design(
      "Match flow",
      "The next match starts in a second.",
      "Kickoff",
      "Halftime",
      "Final whistle",
      "Rematch",
    ),
    feel: art(
      "Goal celebration",
      "The moment people play for.",
      "Camera",
      "Crowd",
      "Players celebrate",
      "Replay",
      "Sound",
    ),
    shows: ["Score", "Timer", "Ball owner", "Radar"],
    heard: ["Ball", "Whistle", "Crowd", "Goal"],
    casts: [
      people(
        "Players",
        "Everyone on the field, and what each one needs.",
        [
          MODEL,
          part("Animations"),
          part("Ball skills"),
          extra("Falls"),
          extra("Celebration"),
          extra("Stats", "What each one is good at."),
          IN_GAME,
        ],
        [["First player"], ["Goalkeeper"]],
        [["Star player"], ["Rival team"]],
      ),
    ],
  }),
  rhythm: other({
    place: ["song", "Songs"],
    isStill: true,
    placeParts: [
      part("Track"),
      part("Note chart", "The beat to follow."),
      extra("Easy"),
      extra("Hard"),
      part("Visuals"),
      extra("License", "Proof that you may use the song."),
      IN_GAME,
    ],
    core: [
      code("Hit timing", "Exact, and it forgives a little.", "Press", "Perfect", "Late", "Miss"),
      audio("Audio sync", "A little late feels broken.", "Same on every computer", "Delay setting"),
    ],
    feel: art(
      "Music visuals",
      "Players see the music.",
      "On the beat",
      "Grows with the combo",
      "Celebration",
    ),
    shows: ["Score", "Combo", "Accuracy", "Song progress"],
    heard: ["Hit", "Miss", "Combo", "Song end"],
    casts: [
      people(
        "Characters",
        "Who dances along, and what each one needs.",
        [
          MODEL,
          part("Dance animations"),
          part("Hit reaction"),
          extra("Miss reaction"),
          extra("Celebration"),
          IN_GAME,
        ],
        [["Player character"]],
        [["Opponent"]],
      ),
    ],
  }),
  story: other({
    place: ["chapter", "Chapters"],
    isStill: true,
    hasStory: true,
    placeParts: [
      part("Outline", "What happens."),
      part("Script"),
      extra("Choices", "Each one changes something."),
      part("Backgrounds"),
      part("Music and ambience"),
      extra("Voice-over"),
      IN_GAME,
    ],
    core: [
      ui(
        "Dialogue system",
        "At the speed each player likes.",
        "Next",
        "Fast forward",
        "History",
        "Skip",
      ),
      design(
        "Meaningful choices",
        "Players think about them later.",
        "Clear options",
        "Something changes",
        "It comes back later",
      ),
    ],
    ending: design(
      "Endings",
      "They answer what the opening asked.",
      "First ending",
      "Second ending",
      "Restart",
    ),
    feel: art(
      "Living scenes",
      "Alive even when nothing happens.",
      "Expressions change",
      "Subtle motion",
      "Light",
      "Sound",
    ),
    shows: ["Speaker", "Dialogue", "Choices", "Menu"],
    heard: ["Next", "Choice", "Doors and steps", "Room tone"],
    growth: design(
      "Replay value",
      "Another ending, or a secret to find.",
      "What changes",
      "What you missed",
    ),
    casts: [
      people(
        "Characters",
        "Everyone in the story, and what each one needs.",
        [
          CONCEPT,
          MODEL,
          part("Expressions", "Happy, sad, angry and afraid."),
          part("Motivation", "What they want."),
          extra("Way of speaking", "Players know who it is without the name."),
          extra("Voice-over"),
          IN_GAME,
        ],
        [["Main character"], ["Companion"]],
        [["Antagonist"]],
      ),
    ],
  }),
};
