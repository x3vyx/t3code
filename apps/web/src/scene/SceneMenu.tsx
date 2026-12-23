import { useGT } from "gt-react";
import { ImageIcon, PinIcon, PinOffIcon, ShuffleIcon, WallpaperIcon } from "lucide-react";

import { openInStudio } from "~/components/studio/openInStudio";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "~/components/ui/sidebar";
import {
  type SceneWorkspace,
  useChooseScene,
  useScene,
  useSceneMotion,
  useSceneThemeActive,
  useSceneWorkspace,
} from "./useScene";

/** What to do about the picture behind the chats, beside the sidebar's other buttons. */
export function SceneMenu() {
  const active = useSceneThemeActive();
  const workspace = useSceneWorkspace();
  return active && workspace ? <WorkspaceSceneMenu {...workspace} /> : null;
}

function WorkspaceSceneMenu({ threadRef, ...workspace }: SceneWorkspace) {
  const gt = useGT();
  const { environmentId, cwd } = workspace;
  const scene = useScene(workspace);
  const { canChoose, chooseScene } = useChooseScene(environmentId, cwd);
  const motion = useSceneMotion();
  const path = scene?.picture?.path;
  return (
    <SidebarMenuItem className="min-w-0 *:max-w-full">
      <Menu>
        <SharedTooltipTrigger
          render={<MenuTrigger render={<SidebarMenuButton aria-label={gt`Scene`} size="icon" />} />}
          label={gt`Scene`}
        >
          <WallpaperIcon />
        </SharedTooltipTrigger>
        <MenuPopup align="start" className="w-60" side="top">
          <MenuGroup>
            <MenuGroupLabel>
              <span className="block truncate" dir={path ? "ltr" : undefined}>
                {path?.split("/").at(-1) ?? gt`No picture in this project yet`}
              </span>
            </MenuGroupLabel>
            {path && canChoose ? (
              <>
                {/* It stays open: the next one may not be the one either. */}
                <MenuItem closeOnClick={false} onClick={() => void chooseScene({ skip: path })}>
                  <ShuffleIcon />
                  <MenuItemLabel>{gt`Another picture`}</MenuItemLabel>
                </MenuItem>
                <MenuItem
                  closeOnClick={false}
                  onClick={() => void chooseScene({ pin: scene.pinned ? null : path })}
                >
                  {scene.pinned ? <PinOffIcon /> : <PinIcon />}
                  <MenuItemLabel>
                    {scene.pinned ? gt`Let the app choose` : gt`Keep this picture`}
                  </MenuItemLabel>
                </MenuItem>
              </>
            ) : null}
            {path ? (
              <MenuItem onClick={() => openInStudio(threadRef, path)}>
                <ImageIcon />
                <MenuItemLabel>{gt`Show in Assets`}</MenuItemLabel>
              </MenuItem>
            ) : null}
          </MenuGroup>
          <MenuSeparator />
          <MenuCheckboxItem
            checked={motion.wanted}
            onCheckedChange={(checked) => motion.setWanted(checked)}
            variant="switch"
          >
            {gt({ context: "whether the scene behind the chats moves" })`Motion`}
          </MenuCheckboxItem>
        </MenuPopup>
      </Menu>
    </SidebarMenuItem>
  );
}
