import type { StudioPlanAbout } from "@t3tools/contracts/studioPlan";

import { appNeeds } from "./app.ts";
import { gameNeeds } from "./game.ts";
import type { Needs } from "./need.ts";
import { pieceNeeds } from "./pieces.ts";

/** Everything such a project usually takes, from the concept to what comes after the launch. */
export const needsOf = (about: StudioPlanAbout): Needs =>
  about.kind === "game"
    ? gameNeeds(about)
    : about.kind === "app"
      ? appNeeds(about)
      : pieceNeeds(about);
