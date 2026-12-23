import { stripAppImageRuntimeEnv } from "@t3tools/shared/appImageRuntimeEnv";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

/**
 * What the server got for itself. A game built on Electron would quit at once with the first, and
 * T3 Code's own dev script would open the user's real data with the second.
 */
const SERVER_VARIABLE = /^(?:ELECTRON_RUN_AS_NODE$|T3CODE_|VITE_|PORT$)/iu;

/** For a program that runs for the user, such as their game. */
export const programEnvironment = Effect.map(HostProcess.Environment, (environment) =>
  Object.fromEntries(
    Object.entries(stripAppImageRuntimeEnv(environment)).filter(
      ([name, value]) => value !== undefined && !SERVER_VARIABLE.test(name),
    ),
  ),
);
