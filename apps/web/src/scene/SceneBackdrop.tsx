import { type CSSProperties, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useWindowEnd } from "~/components/chat/windowPlace";
import { syncBrowserChromeTheme } from "~/hooks/useTheme";
import { getDocumentActivity, subscribeDocumentActivity } from "~/lib/documentActivity";
import { applyThemePalette } from "~/themePalette";
import { readSceneLook, saveSceneLook, SCENE_THEME_ID } from "./sceneTheme";
import {
  type ScenePicture,
  useScene,
  useSceneMotion,
  useSceneThemeActive,
  useSceneWorkspace,
} from "./useScene";
import "./scene.css";

const FADE_MS = 900;

interface Layer {
  readonly id: number;
  readonly picture: ScenePicture;
  readonly state: "loading" | "shown" | "failed" | "leaving";
}

/** The pictures to draw, bottom first: what is shown, and what comes in over it. */
function withPicture(
  layers: ReadonlyArray<Layer>,
  picture: ScenePicture | null,
): ReadonlyArray<Layer> {
  const top = layers.at(-1);
  const shown = layers.filter(({ state }) => state === "shown").slice(-1);
  if (!picture) {
    if (!top || top.state === "leaving") return layers;
    return shown.map((layer) => ({ ...layer, state: "leaving" }));
  }
  const { key, moves, still } = picture;
  const wasTried = top?.state !== "failed" || top.picture.still === still;
  if (top?.picture.key !== key || top.state === "leaving" || !wasTried) {
    return [...shown, { id: (top?.id ?? 0) + 1, picture, state: "loading" }];
  }
  if (top.picture.moves === moves) return layers;
  // It keeps its first address: a renewed one would load the same file again.
  return [...layers.slice(0, -1), { ...top, picture: { ...top.picture, moves } }];
}

/** What the project looks like, behind the whole window. */
export function SceneBackdrop() {
  return useSceneThemeActive() ? <Stage /> : null;
}

function Stage() {
  const here = useSceneWorkspace();
  const [lastPlace, setLastPlace] = useState(here);
  // A page of the app itself keeps the scene of the last chat.
  if (here && (here.cwd !== lastPlace?.cwd || here.environmentId !== lastPlace.environmentId)) {
    setLastPlace(here);
  }
  const scene = useScene(here ?? lastPlace);

  const [layers, setLayers] = useState<ReadonlyArray<Layer>>([]);
  const nextLayers = scene ? withPicture(layers, scene.picture) : layers;
  if (nextLayers !== layers) setLayers(nextLayers);
  const front = nextLayers.findLast(({ state }) => state === "shown")?.picture;

  const [look, setLook] = useState(readSceneLook);
  // The colors change with the picture they are from, not while it still loads.
  const settled = scene !== null && nextLayers.at(-1)?.state !== "loading";
  if (settled && JSON.stringify(scene.look) !== JSON.stringify(look)) setLook(scene.look);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The palette is on the document, where every window of the app reads it.
  useEffect(() => {
    if (!saveSceneLook(look)) return;
    if (document.documentElement.dataset.themeId !== SCENE_THEME_ID) return;
    applyThemePalette(SCENE_THEME_ID, "dark");
    syncBrowserChromeTheme();
  }, [look]);

  const end = useWindowEnd();
  const { allowed } = useSceneMotion();
  const { visible, focused } = useSyncExternalStore(subscribeDocumentActivity, getDocumentActivity);
  const moving = allowed && visible && focused;

  const settle = (id: number, state: "shown" | "failed") => {
    setLayers((all) => all.map((layer) => (layer.id === id ? { ...layer, state } : layer)));
    if (state === "failed") return;
    setTimeout(() => setLayers((all) => all.filter((layer) => layer.id >= id)), FADE_MS);
  };

  return (
    <div
      aria-hidden
      data-scene="backdrop"
      data-drifting={(moving && !front?.moves) || undefined}
      data-picture={!front ? "none" : front.narrow === null ? "wide" : "tall"}
      style={
        {
          "--scene-end": `${end}px`,
          "--scene-glow": look.glow,
          "--scene-fade": `${FADE_MS}ms`,
        } as CSSProperties
      }
    >
      {nextLayers.map((layer) => (
        <Picture
          key={layer.id}
          layer={layer}
          loops={allowed}
          moving={moving}
          onSettled={(state) => settle(layer.id, state)}
          onGone={() => setLayers((all) => all.filter(({ id }) => id !== layer.id))}
        />
      ))}
      <div data-scene="light" />
      <div data-scene="veil" />
    </div>
  );
}

function Picture({
  layer: { picture, state },
  loops,
  moving,
  onSettled,
  onGone,
}: {
  layer: Layer;
  loops: boolean;
  moving: boolean;
  onSettled: (state: "shown" | "failed") => void;
  onGone: () => void;
}) {
  return (
    <div
      data-scene="picture"
      data-narrow={picture.narrow !== null || undefined}
      data-state={state}
      onTransitionEnd={(event) => {
        if (state === "leaving" && event.target === event.currentTarget) onGone();
      }}
      style={
        {
          "--scene-dim": picture.dim,
          ...(picture.narrow === null ? {} : { "--scene-ratio": picture.narrow }),
        } as CSSProperties
      }
    >
      <img
        alt=""
        decoding="async"
        src={picture.still}
        onError={() => onSettled("failed")}
        onLoad={(event) =>
          void event.currentTarget
            .decode()
            .catch(() => undefined)
            .then(() => onSettled("shown"))
        }
      />
      {loops && picture.moves && state === "shown" ? (
        <Loop moving={moving} src={picture.loop} />
      ) : null}
    </div>
  );
}

function Loop({ moving, src }: { moving: boolean; src: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Playback follows the window: it rests while nobody looks at it.
  useEffect(() => {
    if (moving) void video.current?.play().catch(() => undefined);
    else video.current?.pause();
  }, [moving]);
  return (
    <video
      ref={video}
      data-started={started || undefined}
      loop
      muted
      playsInline
      preload="auto"
      src={src}
      onPlaying={() => setStarted(true)}
    />
  );
}
