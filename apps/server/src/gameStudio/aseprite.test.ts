import * as NodeZlib from "node:zlib";
import { expect, it } from "@effect/vitest";

import { drawSprite, readSprite } from "./aseprite.ts";
import { decodePng } from "./pngTools.ts";

const u16 = (...values: number[]) => values.flatMap((value) => [value & 255, (value >> 8) & 255]);
const u32 = (value: number) => u16(value & 0xffff, value >>> 16);
const chunk = (type: number, ...body: number[]) => [...u32(body.length + 6), ...u16(type), ...body];
const frame = (durationMs: number, ...chunks: number[][]) => {
  const body = chunks.flat();
  return [
    ...u32(body.length + 16),
    ...u16(0xf1fa, chunks.length, durationMs, 0),
    ...u32(chunks.length),
    ...body,
  ];
};
const layer = (flags: number, level: number, opacity: number, type = 0) =>
  chunk(0x2004, ...u16(flags, type, level, 0, 0, 0), opacity, 0, 0, 0, ...u16(1), 65);
const cel = (index: number, x: number, type: number, ...content: number[]) =>
  chunk(0x2005, ...u16(index, x, 0), 255, ...u16(type, 0), 0, 0, 0, 0, 0, ...content);
const pixels = (...indexes: number[]) => [
  ...u16(indexes.length, 1),
  ...NodeZlib.deflateSync(Buffer.from(indexes)),
];
const tag = (from: number, to: number, direction: number, name: string) => [
  ...u16(from, to),
  direction,
  ...Array<number>(12).fill(0),
  ...u16(name.length),
  ...Buffer.from(name),
];

/** Two pixels wide, with colors from a palette whose first one stands for no color. */
function sprite(...frames: number[][]) {
  const header = [...u16(0xa5e0, frames.length, 2, 1, 8), ...u32(1)];
  return Uint8Array.from([
    ...u32(0),
    ...header,
    ...Array<number>(124 - header.length).fill(0),
    ...frames.flat(),
  ]);
}

it("draws the layers that show, repeats linked frames, and plays tags in their own order", async () => {
  const file = sprite(
    frame(
      200,
      chunk(0x0004, ...u16(1), 0, 3, 9, 9, 9, 255, 0, 0, 0, 0, 255),
      layer(1, 0, 255),
      layer(0, 0, 255, 1),
      layer(1, 1, 255),
      layer(1, 0, 128),
      chunk(
        0x2018,
        ...u16(2),
        ...u32(0),
        ...u32(0),
        ...tag(0, 2, 2, "Walk"),
        ...tag(0, 1, 1, "Back"),
      ),
      cel(0, 0, 2, ...pixels(1, 1)),
      cel(2, 0, 2, ...pixels(2, 2)),
      cel(3, 0, 2, ...pixels(0, 2)),
    ),
    frame(80, cel(0, 0, 1, ...u16(0))),
    frame(80, cel(0, 1, 0, ...u16(2, 1), 2, 2)),
  );
  const { frames, tags } = readSprite(file);
  expect(frames.map(({ durationMs }) => durationMs)).toEqual([200, 80, 80]);
  expect(tags).toEqual([
    { name: "Walk", frames: [0, 1, 2, 1] },
    { name: "Back", frames: [1, 0] },
  ]);
  const drawn = async (wanted: number | "all") => [
    ...(await decodePng(await drawSprite(file, wanted))).rgba,
  ];
  expect(await drawn(0)).toEqual([255, 0, 0, 255, 127, 0, 128, 255]);
  expect(await drawn(1)).toEqual([255, 0, 0, 255, 255, 0, 0, 255]);
  expect(await drawn(2)).toEqual([0, 0, 0, 0, 0, 0, 255, 255]);
  expect(await drawn("all")).toEqual(await drawn(0));
  await expect(drawSprite(file, 3)).rejects.toThrow(/no such frame/i);
  await expect(drawSprite(file.subarray(0, 200), 0)).rejects.toThrow();
});
