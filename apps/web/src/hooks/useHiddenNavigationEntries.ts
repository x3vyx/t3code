import { OPTIONAL_NAVIGATION_ENTRIES } from "@t3tools/client-runtime/navigation-entries";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "./useLocalStorage";

const HiddenNavigationEntries = Schema.Array(Schema.Literals(OPTIONAL_NAVIGATION_ENTRIES));
/** X3 Studio is for making things; whoever also works on GitHub turns these on in Settings. */
export const DEFAULT_HIDDEN_ENTRIES: typeof HiddenNavigationEntries.Type = [
  "pullRequests",
  "issues",
];

export function hidesDefaultEntries(hidden: typeof HiddenNavigationEntries.Type) {
  return OPTIONAL_NAVIGATION_ENTRIES.every(
    (entry) => hidden.includes(entry) === DEFAULT_HIDDEN_ENTRIES.includes(entry),
  );
}

export function useHiddenNavigationEntries() {
  return useLocalStorage(
    "t3code.hiddenNavigationEntries",
    DEFAULT_HIDDEN_ENTRIES,
    HiddenNavigationEntries,
  );
}
