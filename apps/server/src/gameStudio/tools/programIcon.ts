// oxlint-disable effecttsgo/node-builtin-import -- Reads a few kilobytes out of the middle of programs that can weigh hundreds of megabytes.
import type { NativeAppIconReference } from "@t3tools/contracts/assets";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeFSP from "node:fs/promises";

import { encodePng } from "../pngTools.ts";

const ICON = 3;
const ICON_GROUP = 14;
/** Sharp in a list on any screen, and a tenth of what the largest one weighs. */
const WANTED_SIZE = 64;
const MAX_ICON_BYTES = 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

/** An icon that is not a PNG is a bitmap from the bottom up, with a one-bit mask after it. */
async function bitmapToPng(data: Buffer) {
  const headerLength = data.readUInt32LE(0);
  const width = data.readInt32LE(4);
  // The height counts the mask too.
  const height = data.readInt32LE(8) / 2;
  const bits = data.readUInt16LE(14);
  if (![4, 8, 24, 32].includes(bits) || width < 1 || width > 256 || height < 1 || height > 256) {
    return null;
  }
  const colors = bits > 8 ? 0 : data.readUInt32LE(32) || 1 << bits;
  const pixels = headerLength + colors * 4;
  const rowLength = Math.ceil((width * bits) / 32) * 4;
  const maskRowLength = Math.ceil(width / 32) * 4;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = height - 1 - y;
    for (let x = 0; x < width; x++) {
      const at = pixels + row * rowLength + Math.floor((x * bits) / 8);
      const index = bits === 8 ? data[at]! : (data[at]! >> (x % 2 === 0 ? 4 : 0)) & 15;
      const color = bits > 8 ? at : headerLength + index * 4;
      const masked =
        bits < 32 &&
        (data[pixels + height * rowLength + row * maskRowLength + (x >> 3)]! >> (7 - (x % 8))) & 1;
      rgba.set(
        [
          data[color + 2]!,
          data[color + 1]!,
          data[color]!,
          bits === 32 ? data[at + 3]! : masked ? 0 : 255,
        ],
        (y * width + x) * 4,
      );
    }
  }
  return encodePng({ width, height, rgba });
}

/** The icon Windows shows for a program, as a PNG. Null when it has none this can read. */
async function readProgramIcon(file: string): Promise<Uint8Array | null> {
  const handle = await NodeFSP.open(file, "r");
  const read = async (position: number, length: number) => {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, position);
    if (bytesRead < length) throw new RangeError("The program ends early.");
    return buffer;
  };
  try {
    const start = await read(0, 64);
    if (start.toString("latin1", 0, 2) !== "MZ") return null;
    const header = await read(start.readUInt32LE(60), 1024);
    if (header.toString("latin1", 0, 4) !== "PE\0\0") return null;
    const sectionTable = 24 + header.readUInt16LE(20);
    const sections = Array.from({ length: header.readUInt16LE(6) }, (_, index) => {
      const at = sectionTable + index * 40;
      return {
        address: header.readUInt32LE(at + 12),
        size: header.readUInt32LE(at + 16),
        position: header.readUInt32LE(at + 20),
      };
    });
    const positionOf = (address: number) => {
      const section = sections.find(
        (candidate) => address >= candidate.address && address < candidate.address + candidate.size,
      );
      if (!section) throw new RangeError("The address is in no section.");
      return address - section.address + section.position;
    };
    const is64Bit = header.readUInt16LE(24) === 0x20b;
    const resourceAddress = header.readUInt32LE(24 + (is64Bit ? 112 : 96) + 16);
    if (resourceAddress === 0) return null;
    const resources = positionOf(resourceAddress);

    /** What a folder of the resources holds, by id. A folder inside it has the top bit set. */
    const list = async (offset: number) => {
      const folder = resources + (offset & 0x7fffffff);
      const counts = await read(folder, 16);
      const count = counts.readUInt16LE(12) + counts.readUInt16LE(14);
      const entries = await read(folder + 16, count * 8);
      return Array.from({ length: count }, (_, index) => ({
        id: entries.readUInt32LE(index * 8),
        offset: entries.readUInt32LE(index * 8 + 4),
      }));
    };
    const dataOf = async (offset: number) => {
      const [language] = await list(offset);
      if (!language) return null;
      const place = await read(resources + language.offset, 8);
      const length = place.readUInt32LE(4);
      return length > MAX_ICON_BYTES ? null : read(positionOf(place.readUInt32LE(0)), length);
    };

    const types = await list(0);
    const groups = types.find(({ id }) => id === ICON_GROUP);
    const icons = types.find(({ id }) => id === ICON);
    const [group] = groups ? await list(groups.offset) : [];
    const groupData = group && (await dataOf(group.offset));
    if (!groupData || !icons) return null;
    const sizes = Array.from({ length: groupData.readUInt16LE(4) }, (_, index) => {
      const at = 6 + index * 14;
      return { id: groupData.readUInt16LE(at + 12), size: groupData[at] || 256 };
    });
    // The smallest that is large enough comes first, then the ones to enlarge.
    const wanted = sizes.toSorted((a, b) =>
      a.size >= WANTED_SIZE && b.size >= WANTED_SIZE ? a.size - b.size : b.size - a.size,
    );
    const files = await list(icons.offset);
    for (const { id } of wanted) {
      const icon = files.find((file) => file.id === id);
      const data = icon && (await dataOf(icon.offset));
      if (!data) continue;
      const png = data.subarray(0, 4).equals(PNG) ? data : await bitmapToPng(data);
      if (png) return png;
    }
    return null;
  } finally {
    await handle.close();
  }
}

/** A file with the icon of a program on Windows, kept until the program changes. */
export const windowsProgramIcon = Effect.fn("programIcon.windows")(function* (
  app: NativeAppIconReference,
  cacheFolder: string,
) {
  if (app._tag !== "app-path" || !/\.exe$/iu.test(app.path)) return null;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  if (!path.isAbsolute(app.path)) return null;
  const { size, mtime } = yield* fs.stat(app.path);
  const changed = mtime._tag === "Some" ? mtime.value.getTime() : 0;
  const name = yield* digest
    .digest(Digest.sha256, new TextEncoder().encode(`${app.path}\0${size}\0${changed}`))
    .pipe(Effect.map(Hex.encode), Effect.orDie);
  const folder = path.join(cacheFolder, "native-app-icons");
  const file = path.join(folder, `${name}.png`);
  if (yield* fs.exists(file)) return file;
  const png = yield* Effect.promise(() => readProgramIcon(app.path).catch(() => null));
  if (!png) return null;
  yield* fs.makeDirectory(folder, { recursive: true });
  yield* fs.writeFile(file, png);
  return file;
});
