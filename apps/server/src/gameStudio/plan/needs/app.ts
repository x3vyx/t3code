import type { StudioPlanAbout } from "@t3tools/contracts/studioPlan";

import {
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
  type NeedPhase,
  type Needs,
  type NeedTable,
} from "./need.ts";
import { launch, postLaunch, smallRelease } from "./release.ts";

const MVP = "MVP";
const ALPHA = "Alpha";

/** The whole way of an app or a site, from the problem it solves to what comes after the launch. */
export function appNeeds({ size, where, places: given, things }: StudioPlanAbout): Needs {
  const places = where?.length ? where : (["browser"] as const);
  const isSmall = size === "small";
  const screens = named(given, { first: [["Main screen"]], later: [] }, isSmall);
  const features = [...new Set((things ?? []).map((name) => name.trim()).filter(Boolean))];
  const stage = (name: string) => (isSmall ? {} : { stage: name });
  const start: ReadonlyArray<NeedPhase> = [
    {
      name: isSmall ? "Concept" : "Discovery",
      ...stage("Discovery"),
      about: "The problem, who has it, and what they use today.",
      goal: "One sentence is enough to make someone want to use it.",
      needs: [
        design("Pitch", "Who has what problem, and what changes for them, in one sentence."),
        ...(isSmall
          ? []
          : [design("Competitors", "What people use today, and what they do not like about it.")]),
        design("Core feature", "The one thing it does best. Everything else can wait."),
        ...(isSmall
          ? []
          : [design("Scope", "What the first version leaves out. Small things get finished.")]),
        ui(
          "Visual direction",
          "One style for everything.",
          ...(isSmall ? [] : ["References", "Color palette", "Typography"]),
        ),
      ],
    },
    {
      name: "Prototype",
      ...stage("Discovery"),
      about: "The main task works once, even if it looks rough.",
      goal: "It already saves someone time.",
      needs: [
        code("Working build", "It opens with one click, every time."),
        code("Main flow", "The most important task works, from start to end."),
        qa("Real data", "Long names, many entries, and none at all."),
        forUser(
          qa(
            "Value check",
            "Use it for a real task. If you go back to the old way, change it now, while it is cheap.",
          ),
        ),
      ],
    },
    {
      name: MVP,
      ...stage("Development"),
      about: "Minimum viable product: the smallest version someone can use without you.",
      goal: "One person uses it without your help.",
      needs: [
        ...screens.first.map(([title]) => row("Screens", title)),
        row("Screens", "Onboarding", "Someone new understands it without help."),
        ...(isSmall ? features.map((title) => code(title)) : []),
        code("Data storage", "Nothing is ever lost.", "Autosave", "Restore", "Undo"),
        ui(
          "Error handling",
          "It says what went wrong, and what to do.",
          "Offline",
          "Invalid input",
          "Crash",
        ),
        forUser(
          qa(
            "First user test",
            "Show it to one person and explain nothing. What they ask is what is missing.",
          ),
        ),
      ],
    },
  ];
  const table: NeedTable = {
    name: "Screens",
    does: "Everything people see, and what each screen needs.",
    discipline: "ui",
    phase: isSmall ? MVP : ALPHA,
    parts: [
      extra("Wireframe", "Where everything goes, in plain boxes first."),
      part("Visual design", "It looks like the rest of the app."),
      part("Functional", "Every button does something."),
      extra("Empty state", "What shows before there is anything to show."),
      extra("Loading state", "People see that something happens."),
      extra("Error state", "What happened, and what to do now."),
      part("Responsive", "It fits a small screen."),
      extra("Keyboard and screen reader"),
    ],
  };
  if (isSmall) {
    return { tables: [smallTable(table)], phases: [...start, smallRelease(places, "app")] };
  }
  const devices = places.flatMap((place) =>
    place === "browser"
      ? ["Chrome", "Firefox", "Safari", "Phone"]
      : place === "phone"
        ? ["Old Android phone", "iPhone", "Tablet"]
        : ["Windows", "Mac", "Old laptop"],
  );
  return {
    tables: [table],
    phases: [
      ...start,
      {
        name: ALPHA,
        stage: "Development",
        about: "Every feature is in, even if some are still rough.",
        goal: "Feature complete: nothing you promised is missing.",
        needs: [
          ...screens.later.map(([title]) => row("Screens", title)),
          row("Screens", "Settings"),
          ...(features.length > 0
            ? features.map((title) => code(title, "It works from start to end."))
            : [code("Remaining features", "Each one works from start to end.")]),
          ui("Search and filters", "People find things again, once there are many."),
          code(
            "Accounts",
            "Only when people need one.",
            "Sign up",
            "Reset password",
            "Sign out",
            "Delete account",
          ),
          code("Import and export", "People trust what lets them leave.", "Export", "Import"),
        ],
      },
      {
        name: "Beta",
        stage: "Development",
        about: "Real people use it. What gets in their way is fixed.",
        goal: "Strangers use it without help, and no known bug stops them.",
        needs: [
          design("User test fixes", "People are right, even when they use it wrong."),
          writing("Interface copy", "Short, and always the same word for the same thing."),
          code(
            "Performance",
            "It never makes people wait.",
            "Opens fast",
            "Never freezes",
            "Large data",
          ),
          code(
            "Security",
            "People trust it with their things.",
            "Keeps only what it needs",
            "Access control",
            "Passwords and keys",
            "Tested backup",
          ),
          ui("Design system", "The same colors, type and spacing everywhere."),
          ui("Light and dark theme"),
          ui(
            "Accessibility",
            "It works for everyone.",
            "Keyboard only",
            "Screen reader",
            "Large text",
            "Contrast",
          ),
          qa("End-to-end test", "Each feature, the way a person would use it."),
          qa("Bug fixing", "No crash, and no known bug that stops anyone."),
          qa("Compatibility", "It works on other devices, not only on yours.", ...new Set(devices)),
          forUser(
            qa(
              "User test with 5 people",
              "Say nothing, and see where they stop.",
              "They know what it is",
              "They finish the task",
              "They would use it again",
            ),
          ),
        ],
      },
      launch(places, "app", "Release"),
      postLaunch("app", "Release"),
    ],
  };
}
