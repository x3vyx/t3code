/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { StudioFolderHolds } from "@t3tools/contracts/gameStudio";

import { MenuGroupLabel, MenuRadioGroup, MenuRadioItem } from "~/components/ui/menu";
import { usePieces } from "./piecesContext";
import { HOLDS, holdsOf } from "./piecesModel";

/** Says what a folder holds, in its menu. */
export function FolderHoldsItems({ path }: { path: string }) {
  const { home, onSetHolds } = usePieces();
  if (!home || !onSetHolds) return null;
  return (
    <MenuRadioGroup
      value={holdsOf(home.folders, path)}
      onValueChange={(holds: StudioFolderHolds) => onSetHolds(path, holds)}
    >
      <MenuGroupLabel>What it holds</MenuGroupLabel>
      {HOLDS.map(([holds, label]) => (
        <MenuRadioItem key={holds} value={holds}>
          {label}
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );
}
