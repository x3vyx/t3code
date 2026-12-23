import type { StudioPlanPlace } from "@t3tools/contracts/studioPlan";

import {
  art,
  business,
  code,
  design,
  forUser,
  marketing,
  qa,
  ui,
  unique,
  writing,
  type Need,
  type NeedPhase,
} from "./need.ts";

type Thing = "game" | "app";
type Places = ReadonlyArray<StudioPlanPlace>;

const ICON = art("App icon", "People find it by its icon.", "Readable when small", "No small text");

/** Taken from what the stores wrote in December 2026. */
const STORES: Readonly<Record<StudioPlanPlace, ReadonlyArray<Need>>> = {
  computer: [
    marketing(
      "Demo",
      "Steam Next Fest shows demos to millions of players in February, June and October.",
      "The best 20 minutes",
      "Ends on a high point",
      "Entered in the festival",
    ),
    marketing("Store tags", "They tell Steam who to show it to. Start from games like yours."),
    forUser(
      marketing(
        "Coming-soon page",
        "Steam wants it up at least two weeks before launch. Months are better, since players add it to their wishlist.",
      ),
    ),
    forUser(
      business(
        "Steamworks account",
        "100 dollars per game, your papers and your bank. It takes a while, so start early.",
        "Identity",
        "Bank details",
        "App fee",
      ),
    ),
    business(
      "Content survey",
      "Steam's questions about the game. The answers have to be true, since players see them.",
      "Age rating",
      "AI disclosure",
      "Languages",
      "System requirements",
    ),
    forUser(business("Price", "Look at what games of the same size cost.")),
    business(
      "Store review",
      "Steam checks the page first, then the build. Each takes 3 to 5 working days, so leave a week.",
      "Page",
      "Build",
    ),
  ],
  browser: [
    ui(
      "Play page",
      "Players start at once, without a download or an account.",
      "Starts right there",
      "Full screen",
      "Says how to play",
    ),
    marketing("Link preview", "The picture people see when you send them the link."),
    forUser(
      business(
        "Hosting",
        "Your own address, itch.io, or a site full of games. More than one is fine.",
      ),
    ),
  ],
  phone: [
    ICON,
    forUser(
      business(
        "Developer accounts",
        "Google asks for 25 dollars once, and Apple for 99 every year.",
        "Google Play",
        "App Store",
      ),
    ),
    business(
      "Store requirements",
      "Without these the stores do not let it in.",
      "Privacy policy",
      "Data safety form",
      "Age rating",
      "Screenshots in every size",
    ),
    forUser(
      qa(
        "Closed test",
        "Google asks new personal accounts for 12 testers over 14 days before anything goes public.",
      ),
    ),
    business("Store review", "The stores try it themselves, and can say no the first time."),
  ],
};

/** What an app needs in place of a page to play on. */
const SITE: ReadonlyArray<Need> = [
  marketing(
    "Landing page",
    "It says in five seconds what the app does and for whom.",
    "Headline",
    "Pictures of the app",
    "One clear button",
  ),
  marketing("Link preview", "The picture people see when you send them the link."),
  forUser(business("Domain and hosting", "The address people type, and where the app runs.")),
  business("Privacy policy", "What the app keeps about people, and why."),
];

const storesFor = (places: Places, thing: Thing) =>
  thing === "game"
    ? places.flatMap((place) => STORES[place])
    : [
        ...(places.some((place) => place !== "phone") ? [ICON, ...SITE] : []),
        ...(places.includes("phone") ? STORES.phone : []),
      ];

const FINAL: Readonly<Record<StudioPlanPlace, ReadonlyArray<string>>> = {
  computer: ["Opens on a clean computer", "Name and icon"],
  browser: ["Opens for a stranger", "Loads in a few seconds", "Name and icon"],
  phone: ["Opens on a clean phone", "Name and icon"],
};

const releaseBuild = (places: Places, ...more: ReadonlyArray<string>) =>
  code(
    "Release build",
    "The exact version people get, tested once more from the start.",
    ...new Set(places.flatMap((place) => FINAL[place])),
    ...more,
  );

const description = (thing: Thing) =>
  marketing("Store description", `What people do in it, and why this ${thing} and not another.`);

/** What it takes to show something small to a friend. */
export const smallRelease = (places: Places, thing: Thing): NeedPhase => ({
  name: "Release",
  about: "A page or a build you can send to anyone.",
  goal: "A friend opens it, and it works.",
  needs: unique([
    releaseBuild(places),
    ...(thing === "game" && places.includes("browser") ? STORES.browser : []),
    { ...description(thing), title: "Short description" },
    forUser(
      marketing("Share it", "What people say tells you whether it should become something bigger."),
    ),
  ]),
});

/** What makes a stranger want it, and what has to be in order before they can have it. */
export const launch = (places: Places, thing: Thing, stage: string): NeedPhase => ({
  name: "Launch",
  stage,
  about: `The ${thing === "game" ? "store page, the trailer" : "page, the pictures"} and the build people get.`,
  goal: `A stranger can find it, get it and ${thing === "game" ? "play" : "use"} it.`,
  needs: unique([
    marketing(
      "Name",
      "One that nobody else has.",
      "Free in the store",
      "Easy to say",
      "Easy to find",
    ),
    ...(thing === "game"
      ? [
          marketing(
            "Key art",
            "The cover. People decide by it in a second, and see it small.",
            "Readable when small",
            "Logo on it",
            "Every store size",
          ),
        ]
      : []),
    marketing(
      "Screenshots",
      `Pictures of the ${thing} itself, and of nothing that is not in it.`,
      "Five or more",
      "The best one first",
    ),
    marketing(
      "Trailer",
      `It starts with the ${thing} itself, not with a logo.`,
      "Best moment first",
      "30 to 60 seconds",
      "Works without sound",
    ),
    description(thing),
    ...storesFor(places, thing),
    business(
      "Licenses",
      "Proof that you may use everything in it, since a store can ask for it.",
      "Art and models",
      "Music and sounds",
      "Fonts",
      "AI-made content",
      "Third-party code",
    ),
    writing("Credits", "Everyone who helped, and everything you used."),
    releaseBuild(places, "No debug tools left"),
    code(
      "Crash reports",
      "You hear of a problem, and can fix it the same day.",
      "Error log",
      "Support contact",
      "Rollback",
    ),
    forUser(
      marketing(
        "Launch campaign",
        "Start weeks before, since nobody finds it alone.",
        "Short videos",
        "Communities",
        "Creators and press",
        "Launch day post",
      ),
    ),
    forUser(
      business("Launch day", "In the morning, on a day when you have time to fix what breaks."),
    ),
  ]),
});

export const postLaunch = (thing: Thing, stage: string): NeedPhase => ({
  name: "Post-launch",
  stage,
  about: "Fixes, reviews and updates.",
  goal: `People keep coming back to ${thing === "game" ? "play" : "use"} it.`,
  needs: [
    code("Hotfixes", "The first days bring bugs nobody saw before."),
    design("User feedback", "When three people say the same thing, it is the next thing to do."),
    forUser(marketing("Answer reviews", "A short answer turns many bad reviews around.")),
    design("First update", "Something new, and a reason to come back."),
    business(
      "Post-mortem",
      "What went well and what did not, so the next one goes better.",
      thing === "game" ? "How many played" : "How many used it",
      "How long they stayed",
      "Where they stopped",
    ),
    forUser(design("What's next", "More of this one, or something new.")),
  ],
});
