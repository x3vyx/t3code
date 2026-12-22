import { useGT } from "gt-react";

import { SettingsRow } from "~/components/settings/settingsLayout";
import { Switch } from "~/components/ui/switch";
import { useSceneMotion, useSceneThemeActive } from "./useScene";

export function SceneMotionRow() {
  const gt = useGT();
  const active = useSceneThemeActive();
  const { wanted, setWanted } = useSceneMotion();
  if (!active) return null;
  return (
    <SettingsRow
      devicePreference
      title={gt`Moving scene`}
      description={gt`Play the project's video slowly behind the chats, or drift across its picture. It rests while you use another window.`}
      control={
        <Switch
          aria-label={gt`Moving scene`}
          checked={wanted}
          onCheckedChange={(checked) => setWanted(Boolean(checked))}
        />
      }
    />
  );
}
