import { describe, expect, it } from "vite-plus/test";
import { inspectTextModel, parseGlb } from "./glbParser";

function fixture(last = 2) {
  const doc = {
    asset: { version: "2.0" },
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    nodes: [{ mesh: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
    animations: [{ name: "Walk" }, {}],
    bufferViews: [
      { buffer: 0, byteLength: 48, byteStride: 16 },
      { buffer: 0, byteOffset: 48, byteLength: 6 },
    ],
    accessors: [
      { bufferView: 0, type: "VEC3", componentType: 5126, count: 3 },
      { bufferView: 1, type: "SCALAR", componentType: 5123, count: 3 },
    ],
  };
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const padded = Math.ceil(json.length / 4) * 4;
  const buffer = new ArrayBuffer(28 + padded + 56);
  new Uint32Array(buffer, 0, 5).set([0x46546c67, 2, buffer.byteLength, padded, 0x4e4f534a]);
  new Uint8Array(buffer, 20, padded).fill(32).set(json);
  new Uint32Array(buffer, 20 + padded, 2).set([56, 0x004e4942]);
  new Float32Array(buffer, 28 + padded, 12).set([10, 10, 1, 99, 12, 10, 1, 99, 10, 12, 1, 99]);
  new Uint16Array(buffer, 28 + padded + 48, 3).set([0, 1, last]);
  return buffer;
}
describe("GLB preview", () => {
  it("reads strided indexed geometry, normalizes positions and builds flat normals", () => {
    const { stats, vertices } = parseGlb(fixture());
    expect(stats).toEqual({
      meshes: 1,
      nodes: 1,
      materials: 1,
      triangles: 1,
      animations: ["Walk", "#2"],
    });
    expect(vertices.length).toBe(30);
    expect(vertices[0]).toBeCloseTo(-Math.SQRT1_2);
    expect(vertices[10]).toBeCloseTo(Math.SQRT1_2);
    expect(vertices.slice(3, 10)).toEqual(new Float32Array([0, 0, 1, 1, 0, 0, 1]));
  });
  it("rejects invalid indices, truncated headers and oversized chunks", () => {
    expect(() => parseGlb(fixture(3))).toThrow(/index/);
    expect(() => parseGlb(new ArrayBuffer(8))).toThrow(/header/);
    const buffer = fixture();
    new DataView(buffer).setUint32(12, buffer.byteLength, true);
    expect(() => parseGlb(buffer)).toThrow(/chunk/);
  });
  it("counts text model faces without loading external buffers", () => {
    expect(inspectTextModel("o Cube\nusemtl Red\nf 1 2 3 4 # quad", true).triangles).toBe(2);
    expect(
      inspectTextModel(
        JSON.stringify({
          asset: { version: "2.0" },
          meshes: [{ primitives: [{ mode: 5, attributes: { POSITION: 0 } }] }],
          accessors: [{ count: 6 }],
        }),
        false,
      ).triangles,
    ).toBe(4);
  });
});
