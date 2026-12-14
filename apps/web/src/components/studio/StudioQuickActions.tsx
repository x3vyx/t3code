import { useGT } from "gt-react";
import { Gamepad2, Images, LayoutGrid } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import type { RightPanelKind } from "~/rightPanelStore";

export interface StudioQuickActionsProps {
  available: boolean;
  activeKind: RightPanelKind | null;
  onOpenAssets?: (() => void) | undefined;
  onOpenCanvas?: (() => void) | undefined;
  onOpenGameServer?: (() => void) | undefined;
}

export function StudioQuickActions(props: StudioQuickActionsProps) {
  const gt = useGT();
  const [menuOpen, setMenuOpen] = useState(false);

  if (!props.available) return null;

  const actions = [
    ...(props.onOpenAssets
      ? [{ kind: "assets" as const, label: gt`Assets`, icon: Images, onClick: props.onOpenAssets }]
      : []),
    ...(props.onOpenCanvas
      ? [
          {
            kind: "canvas" as const,
            label: gt`Canvas`,
            icon: LayoutGrid,
            onClick: props.onOpenCanvas,
          },
        ]
      : []),
    ...(props.onOpenGameServer
      ? [
          {
            kind: "game-server" as const,
            label: gt`Game server`,
            icon: Gamepad2,
            onClick: props.onOpenGameServer,
          },
        ]
      : []),
  ];

  if (actions.length === 0) return null;

  const anyActive = actions.some((action) => action.kind === props.activeKind);

  return (
    <div
      className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]"
      role="group"
      aria-label={gt`Game Studio`}
      data-studio-quick-actions
    >
      <div className="hidden items-center gap-0.5 @[26rem]/right-panel-tabbar:flex">
        {actions.map((action) => {
          const Icon = action.icon;
          const active = action.kind === props.activeKind;
          return (
            <SharedTooltipTrigger
              key={action.kind}
              render={
                <Button
                  aria-label={action.label}
                  aria-pressed={active}
                  onClick={action.onClick}
                  size="icon-xs"
                  variant={active ? "secondary" : "ghost-muted"}
                >
                  <Icon className="size-3.5" />
                </Button>
              }
              label={action.label}
              side="bottom"
            />
          );
        })}
      </div>
      <div className="inline-flex @[26rem]/right-panel-tabbar:hidden">
        <Menu open={menuOpen} onOpenChange={setMenuOpen}>
          <SharedTooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    aria-label={gt`Game Studio`}
                    size="icon-xs"
                    variant={anyActive ? "secondary" : "ghost-muted"}
                  />
                }
              />
            }
            label={gt`Game Studio`}
            side="bottom"
            disabled={menuOpen}
          >
            <Gamepad2 className="size-3.5" />
          </SharedTooltipTrigger>
          <MenuPopup align="end" side="bottom" sideOffset={6}>
            {actions.map((action) => {
              const Icon = action.icon;
              return (
                <MenuItem key={action.kind} onClick={action.onClick}>
                  <Icon />
                  {action.label}
                </MenuItem>
              );
            })}
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );
}
