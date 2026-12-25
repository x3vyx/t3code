/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";

import { isElectron } from "../../env";
import { isWindowsPlatform } from "../../lib/utils";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function StartInTraySettingsRow() {
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();

  if (!isElectron || !isWindowsPlatform(navigator.platform)) return null;

  return (
    <SettingsRow
      {...setting("start-in-tray")}
      description="T3 Code starts in the system tray when you sign in to Windows, so your other devices can connect."
      resetAction={
        settings.startInTray !== DEFAULT_UNIFIED_SETTINGS.startInTray ? (
          <SettingResetButton
            ariaLabel="Reset start with Windows to default"
            onClick={() => updateSettings({ startInTray: DEFAULT_UNIFIED_SETTINGS.startInTray })}
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.startInTray}
          onCheckedChange={(checked) => updateSettings({ startInTray: Boolean(checked) })}
          aria-label="Start with Windows"
        />
      }
    />
  );
}
