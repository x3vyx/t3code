import { T } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { inspectTextModel, parseGlb, type ModelData } from "./glbParser";
import { attachModelViewport } from "./modelViewport";

async function loadModel(url: string, path: string, signal: AbortSignal): Promise<ModelData> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(response.statusText);
  if (/\.glb$/i.test(path)) return parseGlb(await response.arrayBuffer());
  return {
    stats: inspectTextModel(await response.text(), /\.obj$/i.test(path)),
    vertices: new Float32Array(),
  };
}

function OrbitView({ vertices }: { vertices: Float32Array }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<ReturnType<typeof attachModelViewport>>(null);
  const [wire, setWire] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the WebGL context and pointer listeners for this mounted canvas.
  useEffect(() => {
    if (!canvas.current) return;
    const viewport = attachModelViewport(canvas.current, vertices);
    view.current = viewport;
    if (!viewport) setUnsupported(true);
    return () => viewport?.dispose();
  }, [vertices]);
  if (unsupported)
    return (
      <p>
        <T>WebGL 2 is unavailable on this device.</T>
      </p>
    );
  return (
    <>
      <canvas
        ref={canvas}
        className="h-52 w-full cursor-grab touch-none rounded-lg bg-muted/50 active:cursor-grabbing"
      />
      <div className="flex flex-wrap items-center gap-1">
        <Button
          size="xs"
          variant={wire ? "secondary" : "ghost"}
          aria-pressed={wire}
          onClick={() => {
            view.current?.wireframe(!wire);
            setWire(!wire);
          }}
        >
          <T>Wireframe</T>
        </Button>
        <Button size="xs" variant="ghost" onClick={() => view.current?.reset()}>
          <T>Reset View</T>
        </Button>
        <span className="text-muted-foreground">
          <T>Drag to orbit · Scroll to zoom</T>
        </span>
      </div>
    </>
  );
}

export function Model3dPreview({ url, relativePath }: { url: string; relativePath: string }) {
  const [loaded, setLoaded] = useState<{ url: string; model: ModelData | null }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Abort the signed model request when its file or environment changes.
  useEffect(() => {
    const controller = new AbortController();
    void loadModel(url, relativePath, controller.signal).then(
      (model) => {
        if (!controller.signal.aborted) setLoaded({ url, model });
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ url, model: null });
      },
    );
    return () => controller.abort();
  }, [url, relativePath]);
  if (loaded?.url !== url)
    return (
      <p>
        <T>Reading model…</T>
      </p>
    );
  if (!loaded.model)
    return (
      <p role="alert">
        <T>Could not read this model. Check its format and file access.</T>
      </p>
    );
  const { stats, vertices } = loaded.model;
  return (
    <section className="grid gap-2 rounded-lg border p-2 text-xs">
      {vertices.length ? (
        <OrbitView key={url} vertices={vertices} />
      ) : (
        <span className="text-muted-foreground">
          <T>Inspector only. Interactive previews require a supported binary GLB.</T>
        </span>
      )}
      <dl className="grid grid-cols-2 gap-1 tabular-nums">
        <div>
          <dt>
            <T>Meshes</T>
          </dt>
          <dd>{stats.meshes}</dd>
        </div>
        <div>
          <dt>
            <T>Nodes</T>
          </dt>
          <dd>{stats.nodes}</dd>
        </div>
        <div>
          <dt>
            <T>Materials</T>
          </dt>
          <dd>{stats.materials}</dd>
        </div>
        <div>
          <dt>
            <T>Triangles</T>
          </dt>
          <dd>{stats.triangles.toLocaleString()}</dd>
        </div>
        <div className="col-span-2">
          <dt>
            <T>Animations</T>
          </dt>
          <dd className="break-words">{stats.animations.join(", ") || "–"}</dd>
        </div>
      </dl>
    </section>
  );
}
