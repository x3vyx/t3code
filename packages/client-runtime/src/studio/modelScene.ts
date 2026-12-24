// oxlint-disable effecttsgo/global-fetch -- This browser-only renderer owns abortable model requests without an Effect runtime, like the device viewer.
import {
  AnimationMixer,
  Box3,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  Group,
  ImageBitmapLoader,
  LineBasicMaterial,
  LineSegments,
  Loader,
  LoadingManager,
  Material,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
  type AnimationClip,
  type Object3D,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { TGALoader } from "three/addons/loaders/TGALoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

export interface ModelInfo {
  readonly triangles: number;
  readonly vertices: number;
  readonly meshes: number;
  readonly materials: number;
  readonly textures: number;
  /** Width, height and depth in the file's own units. */
  readonly size: readonly [number, number, number];
  readonly animations: ReadonlyArray<string>;
}

export interface ModelSource {
  readonly url: string;
  /** With or without its dot. */
  readonly extension: string;
  /** The address of a file the model names, given relative to the model. */
  readonly resolve: (relativePath: string) => string;
}

export interface LoadedModel {
  readonly root: Object3D;
  readonly animations: ReadonlyArray<AnimationClip>;
  readonly info: ModelInfo;
  readonly materials: ReadonlySet<Material>;
  readonly center: Vector3;
  readonly radius: number;
  /** The height of the model's lowest point. */
  readonly floor: number;
  /** Moves the drawn joints after the model was posed. */
  readonly updateJoints: () => void;
  readonly dispose: () => void;
}

const FIELD_OF_VIEW = 40;
const CLIP_SAMPLES = 16;
const VIEW_DIRECTION = new Vector3(0.65, 0.42, 1).normalize();

/** `TextureLoader` needs a document, which a worker does not have. */
class BitmapTextureLoader extends Loader<Texture> {
  override load(
    url: string,
    onLoad?: (texture: Texture) => void,
    onProgress?: (event: ProgressEvent) => void,
    onError?: (error: unknown) => void,
  ) {
    const texture = new Texture();
    new ImageBitmapLoader(this.manager)
      .setPath(this.path)
      .setOptions({ imageOrientation: "flipY" })
      .load(
        url,
        (image) => {
          texture.image = image;
          texture.needsUpdate = true;
          onLoad?.(texture);
        },
        onProgress,
        onError,
      );
    return texture;
  }
}

/** Models name their textures and buffers relative to themselves, and sometimes by a path elsewhere. */
function assetManager(source: ModelSource) {
  const manager = new LoadingManager();
  let loading = false;
  let finish: (() => void) | undefined;
  manager.onStart = () => {
    loading = true;
  };
  manager.onLoad = () => {
    loading = false;
    finish?.();
  };
  manager.addHandler(/\.tga(?:\?|$)/iu, new TGALoader(manager));
  if (typeof document === "undefined") {
    manager.addHandler(/\.(?:png|jpe?g|webp|bmp|gif)(?:\?|$)/iu, new BitmapTextureLoader(manager));
  }
  const base = new URL(".", new URL(source.url, globalThis.location.href)).href;
  manager.setURLModifier((url) => {
    if (/^(?:blob|data):/iu.test(url)) return url;
    const relative = url.startsWith(base) ? decodeURIComponent(url.slice(base.length)) : url;
    if (/^https?:/iu.test(relative)) return relative;
    // Exporters write the path of the machine they ran on; the file is usually beside the model.
    const local = /^(?:[a-z]:|\/|\\)/iu.test(relative)
      ? (relative.split(/[\\/]/u).at(-1) ?? relative)
      : relative.replaceAll("\\", "/").replace(/^\.\//u, "");
    return source.resolve(local);
  });
  return {
    base,
    manager,
    /** Some loaders hand over a model whose pictures are still on their way. */
    loaded: () =>
      new Promise<void>((resolve) => {
        if (loading) finish = resolve;
        else resolve();
      }),
  };
}

async function fetchData(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`The model request failed (${response.status}).`);
  return response.arrayBuffer();
}

async function parseModel(source: ModelSource, signal: AbortSignal) {
  const { base, loaded, manager } = assetManager(source);
  const data = await fetchData(source.url, signal);
  const extension = source.extension.replace(/^\./u, "").toLowerCase();
  switch (extension) {
    case "glb":
    case "gltf":
    case "vrm": {
      const gltf = await new GLTFLoader(manager)
        .setMeshoptDecoder(MeshoptDecoder)
        .parseAsync(data, base);
      return { root: gltf.scene, animations: gltf.animations };
    }
    case "fbx": {
      const root = new FBXLoader(manager).parse(data, base);
      await loaded();
      root.traverse((object) => {
        // Without normals no light reaches the surface, and the model is a black shape.
        if (object instanceof Mesh && !object.geometry.hasAttribute("normal"))
          object.geometry.computeVertexNormals();
      });
      return { root, animations: root.animations };
    }
    case "obj": {
      const text = new TextDecoder().decode(data);
      const loader = new OBJLoader(manager);
      const library = /^mtllib\s+(.+?)\s*$/mu.exec(text)?.[1];
      if (library) {
        // A model without its material file still has a shape worth showing.
        const materials = await fetchData(source.resolve(library), signal)
          .then((bytes) => new MTLLoader(manager).parse(new TextDecoder().decode(bytes), base))
          .catch(() => null);
        signal.throwIfAborted();
        if (materials) loader.setMaterials(materials);
      }
      const root = loader.parse(text);
      await loaded();
      return { root, animations: [] };
    }
    case "stl": {
      const geometry = new STLLoader(manager).parse(data);
      const mesh = new Mesh(
        geometry,
        new MeshStandardMaterial({ color: 0xb8bec8, roughness: 0.7 }),
      );
      // Files for printing point up along Z.
      mesh.rotation.x = -Math.PI / 2;
      return { root: new Group().add(mesh), animations: [] };
    }
    default:
      throw new Error(`Models in ${extension} files cannot be shown.`);
  }
}

function inspect(root: Object3D, animations: ReadonlyArray<AnimationClip>) {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  let triangles = 0;
  let vertices = 0;
  let meshes = 0;
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geometry: unknown = object.geometry;
    if (!(geometry instanceof BufferGeometry)) return;
    meshes++;
    geometries.add(geometry);
    const points = geometry.getAttribute("position")?.count ?? 0;
    vertices += points;
    triangles += Math.floor((geometry.index?.count ?? points) / 3);
    const list: unknown[] = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of list) {
      if (!(material instanceof Material)) continue;
      materials.add(material);
      for (const value of Object.values(material))
        if (value instanceof Texture) textures.add(value);
    }
  });
  const box = new Box3().setFromObject(root);
  const size = box.isEmpty() ? new Vector3() : box.getSize(new Vector3());
  const info: ModelInfo = {
    triangles,
    vertices,
    meshes,
    materials: materials.size,
    textures: textures.size,
    size: [size.x, size.y, size.z],
    animations: animations.map((clip, index) => clip.name || `${index + 1}`),
  };
  return { box, geometries, info, materials, textures };
}

/** Lines between the joints of a file that only holds an animation, which has no surface to draw. */
function jointLines(root: Object3D) {
  const joints: Array<{ readonly from: Object3D; readonly to: Object3D }> = [];
  // The nodes a skeleton hangs from stay at the origin, and would draw it a third leg.
  let top = root;
  while (top.children.length === 1) top = top.children[0]!;
  if (top.children.length === 0) top = root;
  top.traverse((object) => {
    if (object.parent && object !== top && object.parent !== root)
      joints.push({ from: object.parent, to: object });
  });
  const positions = new BufferAttribute(new Float32Array(joints.length * 6), 3);
  const geometry = new BufferGeometry().setAttribute("position", positions);
  const material = new LineBasicMaterial({ color: 0x4f8cff });
  const lines = new LineSegments(geometry, material);
  lines.frustumCulled = false;
  const point = new Vector3();
  const update = () => {
    root.updateWorldMatrix(false, true);
    for (const [index, { from, to }] of joints.entries()) {
      point.setFromMatrixPosition(from.matrixWorld).toArray(positions.array, index * 6);
      point.setFromMatrixPosition(to.matrixWorld).toArray(positions.array, index * 6 + 3);
    }
    positions.needsUpdate = true;
  };
  update();
  const box = () => new Box3().setFromBufferAttribute(positions);
  return { box, geometry, lines, material, update };
}

/** Where the joints are at one part of a clip, from 0 to 1, or everywhere they go in all of it. */
function movedJoints(
  root: Object3D,
  joints: ReturnType<typeof jointLines>,
  clip: AnimationClip,
  still: number | undefined,
) {
  const mixer = new AnimationMixer(root);
  mixer.clipAction(clip).play();
  const boxAt = (part: number) => {
    mixer.setTime(clip.duration * part);
    joints.update();
    return joints.box();
  };
  if (still !== undefined) return boxAt(still);
  const box = new Box3();
  for (let sample = 0; sample < CLIP_SAMPLES; sample++) box.union(boxAt(sample / CLIP_SAMPLES));
  mixer.stopAllAction();
  return box;
}

/**
 * Files that only move a skeleton all rest alike. `still` poses such a file as it is at that part
 * of its movement; without it, there is room for all of the movement.
 */
export async function loadModel(
  source: ModelSource,
  signal: AbortSignal,
  still?: number,
): Promise<LoadedModel> {
  const { root: model, animations } = await parseModel(source, signal);
  const { box: surface, geometries, info, materials, textures } = inspect(model, animations);
  const joints = info.meshes === 0 ? jointLines(model) : null;
  const root = new Group().add(model);
  if (joints) root.add(joints.lines);
  const [clip] = animations;
  const box = joints ? (clip ? movedJoints(root, joints, clip, still) : joints.box()) : surface;
  const empty = box.isEmpty();
  const loaded: LoadedModel = {
    root,
    animations,
    info,
    materials,
    center: empty ? new Vector3() : box.getCenter(new Vector3()),
    radius: Math.max(1e-4, empty ? 1 : box.getSize(new Vector3()).length() / 2),
    floor: empty ? 0 : box.min.y,
    updateJoints: () => joints?.update(),
    dispose: () => {
      joints?.geometry.dispose();
      joints?.material.dispose();
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      for (const texture of textures) {
        texture.dispose();
        const image: unknown = texture.image;
        if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) image.close();
      }
    },
  };
  if (signal.aborted) {
    loaded.dispose();
    signal.throwIfAborted();
  }
  return loaded;
}

/** A renderer and a lit, empty room for models. */
export function createModelRoom(canvas: HTMLCanvasElement | OffscreenCanvas) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.toneMapping = NeutralToneMapping;
  const scene = new Scene();
  const environments = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = environments.fromScene(room, 0.04);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.75;
  const sun = new DirectionalLight(0xffffff, 1.4);
  sun.position.set(3, 6, 4);
  scene.add(sun);
  return {
    renderer,
    scene,
    dispose: () => {
      environment.dispose();
      room.dispose();
      environments.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

export const modelCamera = ({ radius }: LoadedModel) =>
  new PerspectiveCamera(FIELD_OF_VIEW, 1, radius / 100, radius * 100);

/** Looks at the whole model from the front, a little from above. */
export function frameModel(camera: PerspectiveCamera, { center, radius }: LoadedModel) {
  const distance = (radius / Math.sin((FIELD_OF_VIEW * Math.PI) / 360)) * 1.05;
  const fitted = camera.aspect < 1 ? distance / camera.aspect : distance;
  camera.position.copy(center).addScaledVector(VIEW_DIRECTION, fitted);
  camera.lookAt(center);
}

/** Draws one still picture per model, with one renderer for all of them. */
export function createModelPainter(size: number) {
  const canvas = new OffscreenCanvas(size, size);
  const { renderer, scene } = createModelRoom(canvas);
  return async (source: ModelSource, signal: AbortSignal) => {
    const model = await loadModel(source, signal, 0.25);
    const camera = modelCamera(model);
    frameModel(camera, model);
    scene.add(model.root);
    renderer.render(scene, camera);
    const picture = canvas.convertToBlob({ type: "image/webp", quality: 0.85 });
    scene.remove(model.root);
    model.dispose();
    return picture;
  };
}
