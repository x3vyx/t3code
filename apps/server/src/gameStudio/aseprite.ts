import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

import { checkPngSize, encodeMovingPng, encodePng } from "./pngTools.ts";

const inflate = NodeUtil.promisify(NodeZlib.inflate);

const CHUNK = {
  oldPalette: 0x0004,
  layer: 0x2004,
  cel: 0x2005,
  tags: 0x2018,
  palette: 0x2019,
} as const;
const CEL = { raw: 0, linked: 1, compressed: 2 } as const;
/** Past this a moving picture costs more than a look at it is worth, so it stands still. */
const MAX_MOVING_PIXELS = 32 * 1024 * 1024;

interface Layer {
  readonly drawn: boolean;
  readonly background: boolean;
  readonly opacity: number;
  readonly blend: number;
}

/** What one layer shows in one frame. */
interface Cel {
  readonly layer: number;
  readonly z: number;
  readonly x: number;
  readonly y: number;
  readonly opacity: number;
  readonly type: number;
  readonly body: Buffer;
}

interface Frame {
  readonly durationMs: number;
  readonly cels: ReadonlyArray<Cel>;
}

/** The order a tag plays its frames in: forward, backward, there and back, or that from the end. */
function playOrder(from: number, to: number, direction: number) {
  const forward = Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);
  const ordered = direction % 2 === 1 ? forward.toReversed() : forward;
  return direction >= 2 ? [...ordered, ...ordered.slice(1, -1).toReversed()] : ordered;
}

const text = (body: Buffer, offset: number) =>
  body.toString("utf8", offset + 2, offset + 2 + body.readUInt16LE(offset));

/**
 * The layers, frames and tags of an Aseprite file, as its docs/ase-file-specs.md describes them.
 * Throws when the file is not one, or is damaged.
 */
export function readSprite(file: Uint8Array) {
  const data = Buffer.from(file.buffer, file.byteOffset, file.length);
  if (data.length < 128 || data.readUInt16LE(4) !== 0xa5e0)
    throw new Error("Not an Aseprite file.");
  const layers: Layer[] = [];
  const frames: Frame[] = [];
  const tags: Array<{ readonly name: string; readonly frames: ReadonlyArray<number> }> = [];
  const palette = new Uint8Array(256 * 4);
  const layersHaveOpacity = (data.readUInt32LE(14) & 1) === 1;
  /** Whether the group at each depth shows, for the layers in it. */
  const shownAt: boolean[] = [];
  let hasPalette = false;

  const readLayer = (body: Buffer) => {
    const flags = body.readUInt16LE(0);
    const level = body.readUInt16LE(4);
    const shown = (flags & 1) === 1 && (level === 0 || shownAt[level - 1] === true);
    shownAt[level] = shown;
    layers.push({
      // The other bit marks a picture to draw from, which Aseprite does not export either.
      drawn: shown && (flags & 64) === 0,
      background: (flags & 8) !== 0,
      opacity: layersHaveOpacity ? body[12]! : 255,
      blend: body.readUInt16LE(10),
    });
  };
  const readPalette = (body: Buffer) => {
    hasPalette = true;
    let at = 20;
    for (let index = body.readUInt32LE(4); index <= body.readUInt32LE(8); index++) {
      if (index < 256) palette.set(body.subarray(at + 2, at + 6), index * 4);
      at += 6 + ((body.readUInt16LE(at) & 1) === 1 ? 2 + body.readUInt16LE(at + 6) : 0);
    }
  };
  const readOldPalette = (body: Buffer) => {
    if (hasPalette) return;
    let at = 2;
    let index = 0;
    for (let packet = 0; packet < body.readUInt16LE(0); packet++) {
      index += body[at]!;
      const count = body[at + 1]! || 256;
      at += 2;
      for (let color = 0; color < count && index < 256; color++, index++, at += 3) {
        palette.set([body[at]!, body[at + 1]!, body[at + 2]!, 255], index * 4);
      }
    }
  };
  const readTags = (body: Buffer) => {
    let at = 10;
    for (let index = 0; index < body.readUInt16LE(0); index++) {
      const order = playOrder(body.readUInt16LE(at), body.readUInt16LE(at + 2), body[at + 4]!);
      tags.push({ name: text(body, at + 17), frames: order });
      at += 19 + body.readUInt16LE(at + 17);
    }
  };

  let offset = 128;
  for (let index = 0; index < data.readUInt16LE(6); index++) {
    const end = offset + data.readUInt32LE(offset);
    const cels: Cel[] = [];
    for (let at = offset + 16; at + 6 <= end;) {
      const next = at + data.readUInt32LE(at);
      if (next < at + 6 || next > data.length) throw new Error("Damaged Aseprite file.");
      const body = data.subarray(at + 6, next);
      switch (data.readUInt16LE(at + 4)) {
        case CHUNK.layer:
          readLayer(body);
          break;
        case CHUNK.palette:
          readPalette(body);
          break;
        case CHUNK.oldPalette:
          readOldPalette(body);
          break;
        case CHUNK.tags:
          readTags(body);
          break;
        case CHUNK.cel:
          cels.push({
            layer: body.readUInt16LE(0),
            x: body.readInt16LE(2),
            y: body.readInt16LE(4),
            opacity: body[6]!,
            type: body.readUInt16LE(7),
            z: body.readInt16LE(9),
            body: body.subarray(16),
          });
          break;
      }
      at = next;
    }
    frames.push({ durationMs: data.readUInt16LE(offset + 8), cels });
    offset = end;
  }
  return {
    width: data.readUInt16LE(8),
    height: data.readUInt16LE(10),
    bytesPerPixel: data.readUInt16LE(12) / 8,
    transparentIndex: data[28]!,
    palette,
    layers,
    frames,
    tags: tags.filter((tag) => tag.frames.every((frame) => frame < frames.length)),
  };
}

type Sprite = ReturnType<typeof readSprite>;

const multiply = (below: number, above: number) => (below * above) / 255;
const screen = (below: number, above: number) => below + above - (below * above) / 255;
const hardLight = (below: number, above: number) =>
  above < 128 ? multiply(below, above * 2) : screen(below, above * 2 - 255);

/** How a layer mixes with what is below it. The rarer ways are drawn as a normal layer. */
const BLEND: Readonly<Record<number, (below: number, above: number) => number>> = {
  1: multiply,
  2: screen,
  3: (below, above) => hardLight(above, below),
  4: Math.min,
  5: Math.max,
  8: hardLight,
  10: (below, above) => Math.abs(below - above),
  16: (below, above) => Math.min(255, below + above),
  17: (below, above) => Math.max(0, below - above),
};

function toRgba(sprite: Sprite, layer: Layer, pixels: Uint8Array) {
  if (sprite.bytesPerPixel === 4) return pixels;
  const count = pixels.length / sprite.bytesPerPixel;
  const rgba = new Uint8Array(count * 4);
  for (let index = 0; index < count; index++) {
    if (sprite.bytesPerPixel === 2) {
      const value = pixels[index * 2]!;
      rgba.set([value, value, value, pixels[index * 2 + 1]!], index * 4);
    } else if (layer.background || pixels[index] !== sprite.transparentIndex) {
      rgba.set(sprite.palette.subarray(pixels[index]! * 4, pixels[index]! * 4 + 4), index * 4);
    }
  }
  return rgba;
}

async function drawFrame(sprite: Sprite, index: number): Promise<Uint8Array> {
  const canvas = new Uint8Array(sprite.width * sprite.height * 4);
  const shown = sprite.frames[index]!.cels.filter(({ layer }) => sprite.layers[layer]?.drawn);
  for (const cel of shown.toSorted((a, b) => a.layer + a.z - (b.layer + b.z) || a.z - b.z)) {
    const layer = sprite.layers[cel.layer]!;
    const source =
      cel.type === CEL.linked
        ? sprite.frames[cel.body.readUInt16LE(0)]?.cels.find((other) => other.layer === cel.layer)
        : cel;
    if (source?.type !== CEL.raw && source?.type !== CEL.compressed)
      throw new Error("Aseprite tilemaps are not supported.");
    const width = source.body.readUInt16LE(0);
    const height = source.body.readUInt16LE(2);
    const maxOutputLength = Math.max(1, width * height * sprite.bytesPerPixel);
    const packed = source.body.subarray(4);
    const rgba = toRgba(
      sprite,
      layer,
      source.type === CEL.raw ? packed : await inflate(packed, { maxOutputLength }),
    );
    const mix = BLEND[layer.blend];
    const opacity = (cel.opacity * layer.opacity) / 255;
    for (let y = Math.max(0, -cel.y); y < Math.min(height, sprite.height - cel.y); y++) {
      for (let x = Math.max(0, -cel.x); x < Math.min(width, sprite.width - cel.x); x++) {
        const from = (y * width + x) * 4;
        const alpha = (rgba[from + 3]! * opacity) / 255;
        if (alpha === 0) continue;
        const to = ((y + cel.y) * sprite.width + x + cel.x) * 4;
        const below = canvas[to + 3]!;
        const total = alpha + below - (alpha * below) / 255;
        for (let channel = 0; channel < 3; channel++) {
          const above = rgba[from + channel]!;
          const under = canvas[to + channel]!;
          const mixed = mix ? above + ((mix(under, above) - above) * below) / 255 : above;
          canvas[to + channel] = Math.round(
            (mixed * alpha + under * below * (1 - alpha / 255)) / total,
          );
        }
        canvas[to + 3] = Math.round(total);
      }
    }
  }
  return canvas;
}

/** One frame of a sprite as a PNG, or all of them as a PNG that moves. */
export async function drawSprite(file: Uint8Array, wanted: number | "all"): Promise<Uint8Array> {
  const sprite = readSprite(file);
  const { width, height, frames } = sprite;
  checkPngSize(width, height);
  if (wanted === "all" && width * height * frames.length <= MAX_MOVING_PIXELS) {
    const drawn = [];
    for (const [index, { durationMs }] of frames.entries())
      drawn.push({ durationMs, rgba: await drawFrame(sprite, index) });
    return encodeMovingPng(width, height, drawn);
  }
  const index = wanted === "all" ? 0 : wanted;
  if (!frames[index]) throw new Error("The sprite has no such frame.");
  return encodePng({ width, height, rgba: await drawFrame(sprite, index) });
}
