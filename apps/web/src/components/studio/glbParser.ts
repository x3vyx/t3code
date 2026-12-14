interface Accessor {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
}
interface Primitive {
  mode?: number;
  indices?: number;
  material?: number;
  attributes: { POSITION: number; NORMAL?: number };
}
interface Gltf {
  asset: { version: string };
  meshes?: { primitives: Primitive[] }[];
  nodes?: unknown[];
  animations?: { name?: string }[];
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteStride?: number; byteLength: number }[];
  accessors?: Accessor[];
}

export interface ModelStats {
  meshes: number;
  nodes: number;
  materials: number;
  animations: string[];
  triangles: number;
}

export interface ModelData {
  stats: ModelStats;
  vertices: Float32Array;
}

function triangleCount(doc: Gltf, primitive: Primitive) {
  const count = doc.accessors?.[primitive.indices ?? primitive.attributes.POSITION]?.count ?? 0;
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid glTF accessor count");
  switch (primitive.mode ?? 4) {
    case 4:
      return Math.floor(count / 3);
    case 5:
    case 6:
      return Math.max(0, count - 2);
    default:
      return 0;
  }
}

function inspect(doc: Gltf): ModelStats {
  if (doc.asset?.version !== "2.0") throw new Error("Expected glTF 2.0");
  return {
    meshes: doc.meshes?.length ?? 0,
    nodes: doc.nodes?.length ?? 0,
    materials: doc.materials?.length ?? 0,
    animations: doc.animations?.map((a, i) => a.name || "#" + (i + 1)) ?? [],
    triangles:
      doc.meshes?.reduce(
        (sum, m) => sum + m.primitives.reduce((n, p) => n + triangleCount(doc, p), 0),
        0,
      ) ?? 0,
  };
}

export function inspectTextModel(source: string, obj: boolean): ModelStats {
  if (!obj) return inspect(JSON.parse(source));
  let meshes = 0,
    triangles = 0;
  const materials = new Set<string>();
  for (const line of source.split(/\r?\n/)) {
    const [op, ...parts] = line.split("#")[0]!.trim().split(/\s+/);
    if (op === "o") meshes++;
    if (op === "f") triangles += Math.max(0, parts.length - 2);
    if (op === "usemtl") materials.add(parts.join(" "));
  }
  return {
    meshes: meshes || Number(triangles > 0),
    nodes: meshes,
    materials: materials.size,
    triangles,
    animations: [],
  };
}

function reader(doc: Gltf, bin: DataView, id: number, index = false) {
  const accessor = doc.accessors?.[id];
  const view = accessor && doc.bufferViews?.[accessor.bufferView];
  if (!accessor || !view || view.buffer !== 0 || accessor.type !== (index ? "SCALAR" : "VEC3"))
    throw new Error("Unsupported glTF accessor");
  const { componentType, count, byteOffset = 0 } = accessor;
  const bytes = index
    ? ({ 5121: 1, 5123: 2, 5125: 4 } as Record<number, number>)[componentType]
    : componentType === 5126
      ? 4
      : undefined;
  if (!bytes) throw new Error("Unsupported glTF component type");
  const width = index ? bytes : bytes * 3;
  const stride = view.byteStride ?? width;
  const start = view.byteOffset ?? 0;
  if (
    ![count, byteOffset, start, stride, view.byteLength].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    stride < width ||
    start + view.byteLength > bin.byteLength ||
    byteOffset + (count - 1) * stride + width > view.byteLength
  )
    throw new Error("Invalid glTF buffer range");
  return (i: number, axis = 0) => {
    if (i >= count) throw new Error("glTF index out of range");
    const offset = start + byteOffset + i * stride + axis * bytes;
    if (!index) return bin.getFloat32(offset, true);
    if (bytes === 1) return bin.getUint8(offset);
    return bytes === 2 ? bin.getUint16(offset, true) : bin.getUint32(offset, true);
  };
}

export const vertexStride = 10;
function geometry(doc: Gltf, bin: DataView, triangles: number) {
  // Cap expanded, non-indexed preview data at 120 MB.
  if (triangles > 1_000_000) return new Float32Array();
  const vertices = new Float32Array(triangles * 3 * vertexStride);
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  let cursor = 0;
  for (const mesh of doc.meshes ?? [])
    for (const p of mesh.primitives) {
      const count = triangleCount(doc, p);
      if (!count) continue;
      const position = reader(doc, bin, p.attributes.POSITION);
      const normal =
        p.attributes.NORMAL === undefined ? null : reader(doc, bin, p.attributes.NORMAL);
      const index = p.indices === undefined ? (i: number) => i : reader(doc, bin, p.indices, true);
      const color =
        p.material === undefined
          ? undefined
          : doc.materials?.[p.material]?.pbrMetallicRoughness?.baseColorFactor;
      for (let t = 0; t < count; t++) {
        const first = cursor;
        for (let j = 0; j < 3; j++) {
          const i = index(
            p.mode === 5
              ? t + (t % 2 && j < 2 ? 1 - j : j)
              : p.mode === 6
                ? j === 0
                  ? 0
                  : t + j
                : t * 3 + j,
          );
          for (let axis = 0; axis < 3; axis++) {
            const v = position(i, axis);
            if (!Number.isFinite(v)) throw new Error("Invalid vertex");
            min[axis] = Math.min(min[axis]!, v);
            max[axis] = Math.max(max[axis]!, v);
            vertices[cursor + axis] = v;
            vertices[cursor + 3 + axis] = normal?.(i, axis) ?? 0;
          }
          for (let c = 0; c < 4; c++) vertices[cursor + 6 + c] = color?.[c] ?? (c === 3 ? 1 : 0.68);
          cursor += vertexStride;
        }
        if (!normal) {
          const delta = (corner: number, axis: number) =>
            vertices[first + corner * vertexStride + axis]! - vertices[first + axis]!;
          const cross = (i: number, j: number) =>
            delta(1, i) * delta(2, j) - delta(1, j) * delta(2, i);
          const x = cross(1, 2),
            y = cross(2, 0),
            z = cross(0, 1);
          const length = Math.hypot(x, y, z) || 1;
          for (let v = first; v < cursor; v += vertexStride)
            vertices.set([x / length, y / length, z / length], v + 3);
        }
      }
    }
  const center = min.map((n, i) => (n + max[i]!) / 2);
  const radius = Math.hypot(...max.map((n, i) => n - center[i]!)) || 1;
  for (let v = 0; v < cursor; v += vertexStride)
    for (let axis = 0; axis < 3; axis++)
      vertices[v + axis] = (vertices[v + axis]! - center[axis]!) / radius;
  return vertices;
}

export function parseGlb(buffer: ArrayBuffer): ModelData {
  const view = new DataView(buffer);
  const word = (offset: number) => view.getUint32(offset, true);
  if (
    buffer.byteLength < 20 ||
    word(0) !== 0x46546c67 ||
    word(4) !== 2 ||
    word(8) !== buffer.byteLength ||
    word(16) !== 0x4e4f534a
  )
    throw new Error("Invalid GLB header");
  let doc: Gltf | undefined, bin: DataView | undefined;
  for (let offset = 12; offset < buffer.byteLength;) {
    if (offset + 8 > buffer.byteLength) throw new Error("Incomplete GLB chunk");
    const size = word(offset),
      type = word(offset + 4);
    if (size % 4 || offset + 8 + size > buffer.byteLength)
      throw new Error("Invalid GLB chunk size");
    if (offset === 12)
      doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, offset + 8, size)));
    else if (type === 0x004e4942) bin = new DataView(buffer, offset + 8, size);
    offset += 8 + size;
  }
  if (!doc) throw new Error("Missing glTF document");
  const stats = inspect(doc);
  const embedded = doc.meshes?.every((mesh) =>
    mesh.primitives.every((p) => {
      const position = doc.accessors?.[p.attributes.POSITION];
      return (
        !triangleCount(doc, p) ||
        (position?.componentType === 5126 && position.bufferView !== undefined)
      );
    }),
  );
  return {
    stats,
    vertices: bin && embedded ? geometry(doc, bin, stats.triangles) : new Float32Array(),
  };
}
