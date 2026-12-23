import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { StudioTool, StudioToolGroup } from "@t3tools/contracts/studioTools";
import {
  AudioLines,
  AudioWaveform,
  Blocks,
  Box,
  Brush,
  Captions,
  Clapperboard,
  Cloud,
  Download,
  Film,
  Gamepad2,
  Gauge,
  Globe,
  Image,
  ImagePlus,
  Layers,
  type LucideIcon,
  Maximize2,
  Mic,
  MicVocal,
  Music,
  Package,
  Plug,
  ScanEye,
  ScanFace,
  Scissors,
  Smile,
  Volume2,
  Workflow,
} from "lucide-react";
import { useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";

const TOOL_ICONS: Readonly<Record<string, LucideIcon>> = {
  godot: Gamepad2,
  aseprite: Brush,
  krita: Brush,
  ffmpeg: Film,
  "yt-dlp": Download,
  comfyui: Workflow,
  "stable-diffusion-webui": ImagePlus,
  invokeai: ImagePlus,
  "real-esrgan": Maximize2,
  seedvr: Maximize2,
  "background-remover": Scissors,
  "face-repair": Smile,
  "smooth-motion": Gauge,
  "people-finder": ScanFace,
  depth: Layers,
  "video-maker": Clapperboard,
  "image-maker": ImagePlus,
  "picture-reader": ScanEye,
  whisper: Captions,
  parakeet: Captions,
  "vocal-remover": MicVocal,
  "voice-cleaner": AudioLines,
  kokoro: Mic,
  "voice-maker": Mic,
  "voice-changer": MicVocal,
  "song-maker": Music,
  "sound-maker": Volume2,
  "sound-search": AudioWaveform,
  colab: Cloud,
  modal: Cloud,
  runpod: Cloud,
  replicate: Cloud,
  "other-models": Blocks,
};

const GROUP_ICONS: Readonly<Record<StudioToolGroup, LucideIcon>> = {
  "3d": Box,
  visual: Image,
  audio: AudioLines,
  web: Globe,
  other: Package,
};

/** The icon a program has on this computer, or a drawing of what the tool does. */
export function ToolIcon({
  tool,
  environmentId,
}: {
  tool: StudioTool;
  environmentId: EnvironmentId;
}) {
  const Icon = tool.server ? Plug : (TOOL_ICONS[tool.id] ?? GROUP_ICONS[tool.group]);
  const program =
    tool.kind === "program"
      ? tool.places.find(({ path }) => /\.(?:exe|app)$/iu.test(path))?.path
      : undefined;
  return (
    <>
      <Icon />
      {program && <ProgramIcon environmentId={environmentId} path={program} />}
    </>
  );
}

function ProgramIcon({ environmentId, path }: { environmentId: EnvironmentId; path: string }) {
  const asset = useAssetUrlState(environmentId, {
    _tag: "native-app-icon",
    app: { _tag: "app-path", path },
  });
  const [shown, setShown] = useState(false);
  if (asset._tag !== "Success") return null;
  return (
    <span
      className={cn("absolute inset-0 grid place-items-center rounded-lg", shown && "bg-muted")}
    >
      <img
        src={asset.url}
        alt=""
        className={cn("size-7 object-contain", !shown && "invisible")}
        onLoad={() => setShown(true)}
        onError={() => setShown(false)}
      />
    </span>
  );
}
