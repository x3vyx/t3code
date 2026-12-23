import type { StudioPlanDiscipline, StudioPlanKind } from "@t3tools/contracts/studioPlan";
import {
  AppWindow,
  AudioLines,
  Bug,
  BriefcaseBusiness,
  Clapperboard,
  CodeXml,
  Compass,
  Feather,
  Gamepad2,
  ListTodo,
  type LucideIcon,
  Megaphone,
  Music,
  Palette,
} from "lucide-react";

const DISCIPLINE_LOOKS: Readonly<
  Record<StudioPlanDiscipline, { readonly name: string; readonly icon: LucideIcon }>
> = {
  design: { name: "Design", icon: Compass },
  writing: { name: "Writing", icon: Feather },
  code: { name: "Code", icon: CodeXml },
  art: { name: "Art", icon: Palette },
  audio: { name: "Audio", icon: AudioLines },
  ui: { name: "UI", icon: AppWindow },
  qa: { name: "QA", icon: Bug },
  marketing: { name: "Marketing", icon: Megaphone },
  business: { name: "Business", icon: BriefcaseBusiness },
};

export const disciplineLook = (discipline: StudioPlanDiscipline | null | undefined) =>
  discipline ? DISCIPLINE_LOOKS[discipline] : { name: "Other", icon: ListTodo };

export const KIND_ICONS: Readonly<Record<StudioPlanKind, LucideIcon>> = {
  game: Gamepad2,
  video: Clapperboard,
  music: Music,
  art: Palette,
  app: AppWindow,
};
