/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";

/** T3 Code's trademark policy asks a fork to say that it is not T3 Code. */
export function AboutForkRow() {
  return (
    <SettingsRow
      title="X3 Studio"
      description="An unofficial fork based on the T3 Code source code. T3 Tools, Inc. does not make, endorse, or support it."
      control={
        <Button
          size="sm"
          variant="outline"
          render={
            <a href="https://github.com/x3vyx/x3studio" target="_blank" rel="noreferrer noopener" />
          }
        >
          View source
        </Button>
      }
    />
  );
}
