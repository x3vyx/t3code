// oxlint-disable-next-line effecttsgo/node-builtin-import -- One plain handle reads the few header parts a file needs.
import * as NodeFSP from "node:fs/promises";

import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
} from "@t3tools/shared/imageDimensions";

/** Reads part of a file. The result is shorter where the file ends first. */
type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

export interface MediaFacts {
  readonly width?: number;
  readonly height?: number;
  readonly durationSeconds?: number;
  /** A video file without a picture, which is how music is often downloaded. */
  readonly soundOnly?: boolean;
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const ascii = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));

const seconds = (value: number): MediaFacts =>
  Number.isFinite(value) && value > 0 ? { durationSeconds: value } : {};
const size = (width: number, height: number): MediaFacts =>
  width >= 1 && height >= 1 ? { width: Math.round(width), height: Math.round(height) } : {};

/** The boxes between two offsets, read one header at a time so a huge `mdat` is skipped over. */
async function* boxes(read: ReadAt, start: number, end: number) {
  let offset = start;
  for (let guard = 0; guard < 4_096 && offset + 8 <= end; guard++) {
    const header = await read(offset, 16);
    if (header.length < 8) return;
    let length = view(header).getUint32(0);
    let headerLength = 8;
    if (length === 1 && header.length === 16) {
      length = Number(view(header).getBigUint64(8));
      headerLength = 16;
    } else if (length === 0) {
      length = end - offset;
    }
    if (length < headerLength) return;
    const boxEnd = Math.min(end, offset + length);
    yield { type: ascii(header, 4, 8), start: offset + headerLength, end: boxEnd };
    offset = boxEnd;
  }
}

async function mp4(read: ReadAt, fileSize: number): Promise<MediaFacts> {
  let length: MediaFacts = {};
  let shape: MediaFacts | null = null;
  let tracks = 0;
  for await (const box of boxes(read, 0, fileSize)) {
    if (box.type !== "moov") continue;
    for await (const child of boxes(read, box.start, box.end)) {
      if (child.type === "mvhd") {
        const body = await read(child.start, 32);
        const data = view(body);
        const wide = body[0] === 1;
        const scale = data.getUint32(wide ? 20 : 12);
        const duration = wide ? Number(data.getBigUint64(24)) : data.getUint32(16);
        length = seconds(duration / scale);
      }
      if (child.type === "trak") tracks++;
      if (child.type !== "trak" || shape?.width !== undefined) continue;
      for await (const inner of boxes(read, child.start, child.end)) {
        if (inner.type !== "tkhd") continue;
        const body = await read(inner.start, 104);
        const data = view(body);
        const matrix = body[0] === 1 ? 52 : 40;
        const width = data.getUint32(matrix + 36) / 65_536;
        const height = data.getUint32(matrix + 40) / 65_536;
        // A phone stores portrait video sideways with a quarter turn in the matrix.
        const turned = data.getInt32(matrix) === 0 && data.getInt32(matrix + 4) !== 0;
        shape = turned ? size(height, width) : size(width, height);
        break;
      }
    }
    break;
  }
  return {
    ...length,
    ...shape,
    ...(tracks > 0 && shape?.width === undefined && { soundOnly: true }),
  };
}

const EBML = {
  segment: 0x18538067,
  info: 0x1549a966,
  timecodeScale: 0x2ad7b1,
  duration: 0x4489,
  tracks: 0x1654ae6b,
  track: 0xae,
  trackType: 0x83,
  video: 0xe0,
  width: 0xb0,
  height: 0xba,
  cluster: 0x1f43b675,
} as const;

function matroska(bytes: Uint8Array): MediaFacts {
  const data = view(bytes);
  let scale = 1_000_000;
  let duration: number | undefined;
  let width = 0;
  let height = 0;
  const tracks = { sounds: 0, pictures: 0, complete: false };
  const vint = (offset: number, keepMarker: boolean) => {
    const first = bytes[offset]!;
    const length = Math.clz32(first) - 23;
    let value = keepMarker ? first : first & (0xff >> length);
    for (let index = 1; index < length; index++) value = value * 256 + bytes[offset + index]!;
    // All ones means "length unknown", which live recordings use for the segment.
    const unknown = !keepMarker && value === 2 ** (7 * length) - 1;
    return { value: unknown ? Infinity : value, length };
  };
  const unsigned = (start: number, end: number) => {
    let value = 0;
    for (let index = start; index < end; index++) value = value * 256 + bytes[index]!;
    return value;
  };
  const walk = (start: number, end: number) => {
    let offset = start;
    while (offset + 2 <= end && bytes[offset] !== 0) {
      const id = vint(offset, true);
      const length = vint(offset + id.length, false);
      const body = offset + id.length + length.length;
      const bodyEnd = Math.min(end, body + length.value);
      switch (id.value) {
        case EBML.cluster:
          return;
        case EBML.tracks:
          walk(body, bodyEnd);
          tracks.complete = body + length.value <= end;
          break;
        case EBML.segment:
        case EBML.info:
        case EBML.track:
        case EBML.video:
          walk(body, bodyEnd);
          break;
        case EBML.trackType:
          if (bytes[body] === 1) tracks.pictures++;
          if (bytes[body] === 2) tracks.sounds++;
          break;
        case EBML.timecodeScale:
          scale = unsigned(body, bodyEnd);
          break;
        case EBML.duration:
          duration = bodyEnd - body === 8 ? data.getFloat64(body) : data.getFloat32(body);
          break;
        case EBML.width:
          width ||= unsigned(body, bodyEnd);
          break;
        case EBML.height:
          height ||= unsigned(body, bodyEnd);
          break;
      }
      offset = bodyEnd;
    }
  };
  try {
    walk(0, bytes.length);
  } catch {
    // The header was cut short; keep what came before the cut.
  }
  return {
    ...size(width, height),
    ...(duration === undefined ? {} : seconds((duration * scale) / 1e9)),
    ...(tracks.complete && tracks.sounds > 0 && tracks.pictures === 0 && { soundOnly: true }),
  };
}

async function wav(read: ReadAt, fileSize: number): Promise<MediaFacts> {
  let offset = 12;
  let byteRate = 0;
  for (let guard = 0; guard < 64 && offset + 8 <= fileSize; guard++) {
    const chunk = await read(offset, 24);
    const id = ascii(chunk, 0, 4);
    const length = view(chunk).getUint32(4, true);
    if (id === "fmt ") byteRate = view(chunk).getUint32(16, true);
    // A streamed WAV leaves the length at its maximum.
    if (id === "data") return seconds(Math.min(length, fileSize - offset - 8) / byteRate);
    offset += 8 + length + (length % 2);
  }
  return {};
}

function flac(bytes: Uint8Array): MediaFacts {
  if (ascii(bytes, 0, 4) !== "fLaC") return {};
  const data = view(bytes);
  const rate = data.getUint32(18) >>> 12;
  const samples = (bytes[21]! & 0x0f) * 2 ** 32 + data.getUint32(22);
  return seconds(samples / rate);
}

async function ogg(read: ReadAt, fileSize: number): Promise<MediaFacts> {
  const head = await read(0, 64);
  const body = 27 + head[26]!;
  const opus = ascii(head, body, body + 8) === "OpusHead";
  const vorbis = ascii(head, body + 1, body + 7) === "vorbis";
  if (!opus && !vorbis) return {};
  const rate = opus ? 48_000 : view(head).getUint32(body + 12, true);
  const skipped = opus ? view(head).getUint16(body + 10, true) : 0;
  const tail = await read(Math.max(0, fileSize - 65_536), 65_536);
  for (let index = tail.length - 14; index >= 0; index--) {
    if (tail[index] !== 0x4f || ascii(tail, index, index + 4) !== "OggS") continue;
    const granule = view(tail).getBigInt64(index + 6, true);
    if (granule > 0n) return seconds((Number(granule) - skipped) / rate);
  }
  return {};
}

const MP3_RATES = [44_100, 48_000, 32_000] as const;
const MP3_BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
} as const;

async function mp3(read: ReadAt, fileSize: number): Promise<MediaFacts> {
  const tag = await read(0, 10);
  const start =
    ascii(tag, 0, 3) === "ID3"
      ? 10 + ((tag[6]! << 21) | (tag[7]! << 14) | (tag[8]! << 7) | tag[9]!)
      : 0;
  const bytes = await read(start, 8_192);
  const data = view(bytes);
  for (let offset = 0; offset + 200 < bytes.length; offset++) {
    if (bytes[offset] !== 0xff || (bytes[offset + 1]! & 0xe6) !== 0xe2) continue;
    const versionBits = (bytes[offset + 1]! >> 3) & 3;
    const rateIndex = (bytes[offset + 2]! >> 2) & 3;
    const bitrateIndex = bytes[offset + 2]! >> 4;
    if (versionBits === 1 || rateIndex === 3 || bitrateIndex === 0 || bitrateIndex === 15) continue;
    const first = versionBits === 3;
    const rate = MP3_RATES[rateIndex as 0 | 1 | 2] / (first ? 1 : versionBits === 2 ? 2 : 4);
    const perFrame = first ? 1_152 : 576;
    const mono = bytes[offset + 3]! >> 6 === 3;
    const xing = offset + 4 + (first ? (mono ? 17 : 32) : mono ? 9 : 17);
    if (/^(?:Xing|Info)$/u.test(ascii(bytes, xing, xing + 4)) && bytes[xing + 7]! & 1) {
      return seconds((data.getUint32(xing + 8) * perFrame) / rate);
    }
    if (ascii(bytes, offset + 36, offset + 40) === "VBRI") {
      return seconds((data.getUint32(offset + 50) * perFrame) / rate);
    }
    return seconds(((fileSize - start) * 8) / (MP3_BITRATES[first ? 1 : 2][bitrateIndex]! * 1_000));
  }
  return {};
}

function avi(bytes: Uint8Array): MediaFacts {
  if (ascii(bytes, 8, 12) !== "AVI " || ascii(bytes, 24, 28) !== "avih") return {};
  const data = view(bytes);
  return {
    ...size(data.getUint32(64, true), data.getUint32(68, true)),
    ...seconds((data.getUint32(32, true) * data.getUint32(48, true)) / 1e6),
  };
}

/** Formats of games and editors, which keep the size at a fixed place. */
function editorPicture(extension: string, bytes: Uint8Array): MediaFacts {
  const data = view(bytes);
  switch (extension) {
    case ".bmp":
      return size(data.getInt32(18, true), Math.abs(data.getInt32(22, true)));
    case ".dds":
      return size(data.getUint32(16, true), data.getUint32(12, true));
    case ".psd":
      return size(data.getUint32(18), data.getUint32(14));
    case ".tga":
      return size(data.getUint16(12, true), data.getUint16(14, true));
    default: {
      const [, height, width] = /[-+]Y (\d+) [-+]X (\d+)/u.exec(ascii(bytes, 0, 512)) ?? [];
      return size(Number(width), Number(height));
    }
  }
}

/** Each frame says how long it is shown, and how far the next one is. */
async function aseprite(read: ReadAt): Promise<MediaFacts> {
  const header = view(await read(0, 128));
  if (header.getUint16(4, true) !== 0xa5e0) return {};
  const frames = header.getUint16(6, true);
  let milliseconds = 0;
  for (let index = 0, offset = 128; frames > 1 && index < frames; index++) {
    const frame = view(await read(offset, 16));
    milliseconds += frame.getUint16(8, true);
    offset += frame.getUint32(0, true);
  }
  return {
    ...size(header.getUint16(8, true), header.getUint16(10, true)),
    ...seconds(milliseconds / 1_000),
  };
}

async function facts(extension: string, fileSize: number, read: ReadAt): Promise<MediaFacts> {
  switch (extension) {
    case ".aseprite":
    case ".ase":
      return aseprite(read);
    case ".mp4":
    case ".m4v":
    case ".mov":
    case ".m4a":
      return mp4(read, fileSize);
    case ".mkv":
    case ".webm": {
      const near = matroska(await read(0, 16 * 1_024));
      // Cover art and fonts can come before the tracks.
      return near.width || near.soundOnly ? near : matroska(await read(0, 512 * 1_024));
    }
    case ".avi":
      return avi(await read(0, 128));
    case ".wav":
      return wav(read, fileSize);
    case ".flac":
      return flac(await read(0, 42));
    case ".ogg":
    case ".oga":
    case ".opus":
      return ogg(read, fileSize);
    case ".mp3":
      return mp3(read, fileSize);
    case ".bmp":
    case ".dds":
    case ".psd":
    case ".tga":
    case ".hdr":
      return editorPicture(extension, await read(0, 512));
    default:
      return readImageDimensions(await read(0, IMAGE_DIMENSIONS_HEADER_BYTES)) ?? {};
  }
}

/**
 * Picture size and length from a file's header, without starting a decoder: a page of the library
 * needs them for a hundred files at once. A file it cannot read has no facts, which is not an error.
 */
export async function probeFile(
  absolutePath: string,
  extension: string,
  fileSize: number,
): Promise<MediaFacts> {
  const file = await NodeFSP.open(absolutePath, "r").catch(() => null);
  if (!file) return {};
  try {
    return await facts(extension, fileSize, async (offset, length) => {
      const buffer = new Uint8Array(Math.max(0, Math.min(length, fileSize - offset)));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
      return buffer.subarray(0, bytesRead);
    });
  } catch {
    return {};
  } finally {
    await file.close();
  }
}
