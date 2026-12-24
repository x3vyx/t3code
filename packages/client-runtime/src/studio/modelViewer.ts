import { AnimationMixer, Clock, Color, GridHelper, type AnimationAction } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import {
  createModelRoom,
  frameModel,
  loadModel,
  modelCamera,
  type ModelInfo,
  type ModelSource,
} from "./modelScene.ts";

export interface ModelViewer {
  readonly info: ModelInfo;
  /** Plays one of the file's animations, or shows the model at rest. */
  readonly playAnimation: (index: number | null) => void;
  readonly setPaused: (paused: boolean) => void;
  readonly setWireframe: (wireframe: boolean) => void;
  readonly setGrid: (grid: boolean) => void;
  readonly setTurning: (turning: boolean) => void;
  readonly resetView: () => void;
  readonly dispose: () => void;
}

/** Draws a model that can be turned, zoomed and animated. Nothing is drawn while nothing moves. */
export async function createModelViewer(
  canvas: HTMLCanvasElement,
  source: ModelSource,
  signal: AbortSignal,
): Promise<ModelViewer> {
  const model = await loadModel(source, signal);
  const { animations, center, floor, info, materials, radius, root } = model;
  const room = createModelRoom(canvas);
  const { renderer, scene } = room;
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  scene.add(root);

  // A round step near the model's size, so the lines also say how large it is.
  const step = 10 ** Math.floor(Math.log10(radius * 2));
  const cells = Math.min(100, Math.max(4, Math.ceil((radius * 4) / step)));
  const grid = new GridHelper(cells * step, cells, new Color(0x888888), new Color(0x888888));
  grid.position.set(center.x, floor, center.z);
  for (const material of Array.isArray(grid.material) ? grid.material : [grid.material]) {
    material.transparent = true;
    material.opacity = 0.25;
  }
  scene.add(grid);

  const camera = modelCamera(model);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.minDistance = radius / 20;
  controls.maxDistance = radius * 20;

  const mixer = new AnimationMixer(root);
  const clock = new Clock();
  let action: AnimationAction | null = null;
  let paused = false;
  let turning = false;
  let request = 0;
  let disposed = false;

  const draw = () => {
    request = 0;
    if (disposed) return;
    const passed = Math.min(0.1, clock.getDelta());
    const animated = action !== null && !paused;
    if (animated) mixer.update(passed);
    model.updateJoints();
    controls.autoRotate = turning;
    const settling = controls.update(passed);
    renderer.render(scene, camera);
    if (animated || turning || settling) schedule();
  };
  const schedule = () => {
    if (request === 0 && !disposed) request = requestAnimationFrame(draw);
  };
  const wake = () => {
    // The clock kept counting while nothing was drawn.
    if (request === 0) clock.getDelta();
    schedule();
  };
  controls.addEventListener("change", schedule);
  controls.addEventListener("start", wake);

  const resetView = () => {
    frameModel(camera, model);
    controls.target.copy(center);
    controls.update();
    wake();
  };
  const resize = () => {
    const { clientWidth, clientHeight } = canvas;
    if (clientWidth === 0 || clientHeight === 0) return;
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(clientWidth, clientHeight, false);
    wake();
  };
  const sizes = new ResizeObserver(resize);
  sizes.observe(canvas);
  resize();
  resetView();

  const playAnimation = (index: number | null) => {
    action?.stop();
    const clip = index === null ? undefined : animations[index];
    action = clip ? mixer.clipAction(clip) : null;
    action?.reset().play();
    paused = false;
    wake();
  };
  if (animations.length > 0) playAnimation(0);

  return {
    info,
    playAnimation,
    setPaused: (next) => {
      paused = next;
      wake();
    },
    setWireframe: (wireframe) => {
      for (const material of materials) if ("wireframe" in material) material.wireframe = wireframe;
      wake();
    },
    setGrid: (visible) => {
      grid.visible = visible;
      wake();
    },
    setTurning: (next) => {
      turning = next;
      wake();
    },
    resetView,
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(request);
      sizes.disconnect();
      controls.dispose();
      mixer.stopAllAction();
      grid.dispose();
      model.dispose();
      room.dispose();
    },
  };
}
