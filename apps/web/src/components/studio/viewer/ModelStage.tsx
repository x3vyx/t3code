import type { ModelViewer } from "@t3tools/client-runtime/studio/model-viewer";
import { T, useGT } from "gt-react";
import { Box, Grid2x2, Pause, Play, Rotate3d, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { formatFixed } from "~/lib/formatBytes";
import { modelSource } from "~/state/studioMedia";
import type { StageProps } from "./ImageStage";
import { OptionMenu } from "./OptionMenu";
import { StageControls, StageFrame } from "./StageFrame";

const REST = -1;

export function ModelStage({ asset, media }: Pick<StageProps, "asset" | "media">) {
  const gt = useGT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [viewer, setViewer] = useState<ModelViewer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [animation, setAnimation] = useState(0);
  const [paused, setPaused] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [grid, setGrid] = useState(true);
  const [turning, setTurning] = useState(false);
  const [source] = useState(() => modelSource(media, asset));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Owns the WebGL renderer for as long as the canvas is mounted.
  useEffect(() => {
    if (!canvas.current) return;
    const target = canvas.current;
    const abort = new AbortController();
    let created: ModelViewer | null = null;
    import("@t3tools/client-runtime/studio/model-viewer")
      .then(({ createModelViewer }) => createModelViewer(target, source, abort.signal))
      .then(
        (next) => {
          if (abort.signal.aborted) return next.dispose();
          created = next;
          setViewer(next);
        },
        (cause: unknown) => {
          if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "");
        },
      );
    return () => {
      abort.abort();
      created?.dispose();
    };
  }, [source]);

  const info = viewer?.info;
  const names = info?.animations ?? [];
  return (
    <StageFrame
      controls={
        viewer &&
        info && (
          <StageControls>
            {names.length > 0 && (
              <>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={paused ? gt`Play the animation` : gt`Pause the animation`}
                  onClick={() => {
                    viewer.setPaused(!paused);
                    setPaused(!paused);
                  }}
                >
                  {paused ? <Play className="fill-current" /> : <Pause className="fill-current" />}
                </Button>
                <OptionMenu
                  label={gt`Animation`}
                  value={animation}
                  options={[
                    ...names.map((name, index) => ({ value: index, label: name })),
                    { value: REST, label: gt`No animation` },
                  ]}
                  onChange={(next) => {
                    setAnimation(next);
                    setPaused(false);
                    viewer.playAnimation(next === REST ? null : next);
                  }}
                />
              </>
            )}
            {info.meshes > 0 && (
              <span dir="ltr" className="px-1 text-xs text-muted-foreground tabular-nums">
                {gt`${{ triangles: info.triangles.toLocaleString() }} triangles`}
                {" · "}
                {info.size.map((side) => formatFixed(side, 2)).join(" × ")}
              </span>
            )}
            <span className="flex-1" />
            <Button
              size="icon-sm"
              variant={turning ? "secondary" : "ghost-muted"}
              aria-label={gt`Turn around`}
              title={gt`Turn around`}
              aria-pressed={turning}
              onClick={() => {
                viewer.setTurning(!turning);
                setTurning(!turning);
              }}
            >
              <Rotate3d />
            </Button>
            <Button
              size="icon-sm"
              variant={wireframe ? "secondary" : "ghost-muted"}
              aria-label={gt`Wireframe`}
              title={gt`Wireframe`}
              aria-pressed={wireframe}
              onClick={() => {
                viewer.setWireframe(!wireframe);
                setWireframe(!wireframe);
              }}
            >
              <Box />
            </Button>
            <Button
              size="icon-sm"
              variant={grid ? "secondary" : "ghost-muted"}
              aria-label={gt`Floor grid`}
              title={gt`Floor grid`}
              aria-pressed={grid}
              onClick={() => {
                viewer.setGrid(!grid);
                setGrid(!grid);
              }}
            >
              <Grid2x2 />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Reset the view`}
              title={gt`Reset the view`}
              onClick={viewer.resetView}
            >
              <RotateCcw />
            </Button>
          </StageControls>
        )
      }
    >
      <canvas
        ref={canvas}
        aria-label={asset.name}
        className="absolute inset-0 size-full cursor-grab touch-none outline-none active:cursor-grabbing"
      />
      {!viewer && error === null && (
        <span className="absolute inset-0 grid place-items-center">
          <Spinner size="lg" tone="muted" />
        </span>
      )}
      {error !== null && (
        <p className="absolute inset-0 grid place-content-center gap-1 p-6 text-center text-muted-foreground">
          <T>This model could not be opened.</T>
          <span className="text-xs">{error}</span>
        </p>
      )}
    </StageFrame>
  );
}
