import * as NodeZlib from "node:zlib";
import { expect, it } from "@effect/vitest";

import { cropPng, decodePng, encodePng, splitPngGrid } from "./pngTools.ts";

function chunk(type: string, data: number[] | Uint8Array) {
  const bytes = Buffer.concat([Buffer.from(type), Buffer.from(data)]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(NodeZlib.crc32(bytes));
  return Buffer.concat([length, bytes, crc]);
}

function fixture(type: number, rows: number[], chunks: Buffer[] = [], depth = 8, interlace = 0) {
  const compressed = NodeZlib.deflateSync(Buffer.from(rows));
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", [0, 0, 0, 2, 0, 0, 0, 2, depth, type, 0, 0, interlace]),
    ...chunks,
    chunk("IDAT", compressed.subarray(0, 3)),
    chunk("IDAT", compressed.subarray(3)),
    chunk("IEND", []),
  ]);
}

it("reverses every filter including Paeth's corner prediction and byte wraparound", async () => {
  for (const [filter, left, right] of [
    [0, 40, 2],
    [1, 40, 218],
    [2, 30, 233],
    [3, 35, 226],
    [4, 30, 218],
  ] as const) {
    const { rgba } = await decodePng(fixture(0, [0, 10, 25, filter, left, right]));
    expect([...rgba]).toEqual([10, 10, 10, 255, 25, 25, 25, 255, 40, 40, 40, 255, 2, 2, 2, 255]);
  }
  expect((await decodePng(fixture(0, [0, 20, 10, 4, 10, 240]))).rgba[12]).toBe(4);
});

it("decodes RGB, grayscale with alpha, and palette transparency with opaque defaults", async () => {
  const rgb = fixture(
    2,
    [1, 1, 2, 3, 4, 4, 4, 0, 10, 11, 12, 13, 14, 15],
    [chunk("tRNS", [0, 5, 0, 6, 0, 7])],
  );
  expect([...(await decodePng(rgb)).rgba]).toEqual([
    1, 2, 3, 255, 5, 6, 7, 0, 10, 11, 12, 255, 13, 14, 15, 255,
  ]);
  expect([...(await decodePng(fixture(4, [0, 7, 8, 9, 10, 2, 1, 2, 3, 4]))).rgba]).toEqual([
    7, 7, 7, 8, 9, 9, 9, 10, 8, 8, 8, 10, 12, 12, 12, 14,
  ]);
  const palette = chunk("PLTE", [4, 5, 6, 7, 8, 9]);
  for (const alpha of [undefined, 0, 130]) {
    const bytes = fixture(
      3,
      [0, 0, 1, 0, 1, 0],
      alpha === undefined ? [palette] : [palette, chunk("tRNS", [alpha])],
    );
    expect([...(await decodePng(bytes)).rgba.subarray(0, 8)]).toEqual([
      4,
      5,
      6,
      alpha ?? 255,
      7,
      8,
      9,
      255,
    ]);
  }
});

it("round trips RGBA and preserves every pixel when trimming and splitting uneven rows and columns", async () => {
  const rgba = Uint8Array.from({ length: 7 * 5 * 4 }, (_, i) => i);
  const png = await encodePng({ width: 7, height: 5, rgba });
  expect(await decodePng(png)).toEqual({ width: 7, height: 5, rgba });
  const cells = await splitPngGrid(png, 3, 2);
  expect(cells.map(({ width, height }) => [width, height])).toEqual([
    [2, 2],
    [2, 2],
    [3, 2],
    [2, 3],
    [2, 3],
    [3, 3],
  ]);
  const result = new Uint8Array(rgba.length);
  for (const { index, col, row, width, height, bytes } of cells) {
    expect(index).toBe(row * 3 + col);
    const pixels = (await decodePng(bytes)).rgba;
    for (let y = 0; y < height; y++) {
      result.set(
        pixels.slice(y * width * 4, (y + 1) * width * 4),
        ((row * 2 + y) * 7 + col * 2) * 4,
      );
    }
  }
  expect(result).toEqual(rgba);
  expect(await cropPng(png, { x: 4, y: 2, width: 3, height: 3 })).toEqual(cells[5]!.bytes);
});

it("rejects malformed PNGs, unsupported formats and out of range rectangles and grids", async () => {
  const png = fixture(0, [0, 1, 2, 0, 3, 4]);
  await expect(decodePng(png.subarray(0, -2))).rejects.toThrow(/incomplete/i);
  await expect(decodePng(fixture(0, [], [], 16))).rejects.toThrow(/bit depth/i);
  await expect(decodePng(fixture(0, [], [], 8, 1))).rejects.toThrow(/interlac/i);
  await expect(decodePng(fixture(0, [5, 1, 2, 0, 3, 4]))).rejects.toThrow(/filter/i);
  await expect(decodePng(fixture(3, [0, 1, 2, 0, 3, 4]))).rejects.toThrow(/palette/i);
  await expect(encodePng({ width: 2, height: 2, rgba: new Uint8Array(3) })).rejects.toThrow(
    /length/i,
  );
  for (const x of [-1, 0.5, 2])
    await expect(cropPng(png, { x, y: 0, width: 1, height: 2 })).rejects.toThrow(/bounds/i);
  for (const rows of [0, 1.5, 3])
    await expect(splitPngGrid(png, 1, rows)).rejects.toThrow(/bounds/i);
});
