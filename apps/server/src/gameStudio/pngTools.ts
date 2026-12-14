import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

const inflateAsync = NodeUtil.promisify(NodeZlib.inflate);
const deflateAsync = NodeUtil.promisify(NodeZlib.deflate);
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const channels = [1, 0, 3, 1, 2, 0, 4];

interface Image {
  width: number;
  height: number;
  rgba: Uint8Array;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function checkSize(width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error("PNG dimensions must be positive integers.");
  }
  // Bound both inflation and RGBA allocation before trusting dimensions from IHDR.
  if (width * height > 16 * 1024 * 1024) throw new Error("PNG exceeds the 16 megapixel limit.");
}

function paeth(left: number, above: number, corner: number) {
  const p = left + above - corner;
  const a = Math.abs(p - left);
  const b = Math.abs(p - above);
  const c = Math.abs(p - corner);
  return a <= b && a <= c ? left : b <= c ? above : corner;
}

export function decodePng(bytes: Uint8Array): Image {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  if (!data.subarray(0, 8).equals(signature)) throw new Error("Invalid PNG signature.");
  if (
    data.length < 33 ||
    data.toString("latin1", 12, 16) !== "IHDR" ||
    data.readUInt32BE(8) !== 13
  ) {
    throw new Error("Invalid PNG header.");
  }
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  checkSize(width, height);
  if (data[24] !== 8) throw new Error("Unsupported PNG bit depth. Only 8-bit PNGs are supported.");
  const type = data[25]!;
  const bpp = channels[type];
  if (!bpp) throw new Error("Unsupported PNG color type.");
  if (data[26] || data[27]) throw new Error("Unsupported PNG compression or filter method.");
  if (data[28]) throw new Error("Interlaced PNGs are unsupported.");

  let palette: Buffer | undefined;
  let alpha: Buffer | undefined;
  const compressed: Buffer[] = [];
  let ended = false;
  for (let offset = 8; offset + 12 <= data.length;) {
    const length = data.readUInt32BE(offset);
    const end = offset + 8 + length;
    if (end + 4 > data.length) throw new Error("Truncated PNG chunk.");
    const name = data.toString("latin1", offset + 4, offset + 8);
    if (NodeZlib.crc32(data.subarray(offset + 4, end)) !== data.readUInt32BE(end)) {
      throw new Error("Invalid PNG chunk checksum.");
    }
    const body = data.subarray(offset + 8, end);
    if (name === "PLTE") palette = body;
    if (name === "tRNS") alpha = body;
    if (name === "IDAT") compressed.push(body);
    if (name === "IEND") {
      ended = true;
      break;
    }
    offset = end + 4;
  }
  if (!ended || compressed.length === 0) throw new Error("Incomplete PNG data.");
  if (type === 3 && (!palette || palette.length % 3 !== 0 || palette.length > 768)) {
    throw new Error("Invalid PNG palette.");
  }
  const stride = width * bpp + 1;
  const raw = NodeZlib.inflateSync(Buffer.concat(compressed), { maxOutputLength: stride * height });
  if (raw.length !== stride * height) throw new Error("Incorrect PNG scanline length.");
  const rgba = new Uint8Array(width * height * 4);
  let dest = 0;
  for (let y = 0; y < height; y++) {
    const start = y * stride + 1;
    const filter = raw[start - 1]!;
    if (filter > 4) throw new Error("Invalid PNG scanline filter.");
    if (filter !== 0) {
      for (let i = start; i < start + stride - 1; i++) {
        const left = i >= start + bpp ? raw[i - bpp]! : 0;
        const above = y ? raw[i - stride]! : 0;
        const corner = y && i >= start + bpp ? raw[i - stride - bpp]! : 0;
        const predictor =
          filter === 1
            ? left
            : filter === 2
              ? above
              : filter === 3
                ? (left + above) >> 1
                : paeth(left, above, corner);
        raw[i] = raw[i]! + predictor;
      }
    }
    for (let i = start; i < start + stride - 1; i += bpp) {
      const first = raw[i]!;
      if (type === 3) {
        const index = first * 3;
        if (!palette || index + 2 >= palette.length)
          throw new Error("PNG palette index out of bounds.");
        rgba[dest++] = palette[index]!;
        rgba[dest++] = palette[index + 1]!;
        rgba[dest++] = palette[index + 2]!;
        rgba[dest++] = alpha?.[first] ?? 255;
      } else if (type === 0 || type === 4) {
        rgba[dest++] = first;
        rgba[dest++] = first;
        rgba[dest++] = first;
        rgba[dest++] = type === 4 ? raw[i + 1]! : alpha?.readUInt16BE(0) === first ? 0 : 255;
      } else {
        const green = raw[i + 1]!;
        const blue = raw[i + 2]!;
        rgba[dest++] = first;
        rgba[dest++] = green;
        rgba[dest++] = blue;
        rgba[dest++] =
          type === 6
            ? raw[i + 3]!
            : alpha?.readUInt16BE(0) === first &&
                alpha.readUInt16BE(2) === green &&
                alpha.readUInt16BE(4) === blue
              ? 0
              : 255;
      }
    }
  }
  return { width, height, rgba };
}

function chunk(name: string, body: Uint8Array) {
  const result = Buffer.alloc(body.length + 12);
  result.writeUInt32BE(body.length);
  result.write(name, 4);
  result.set(body, 8);
  result.writeUInt32BE(NodeZlib.crc32(result.subarray(4, -4)), body.length + 8);
  return result;
}

export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  checkSize(width, height);
  const stride = width * 4;
  if (rgba.length !== stride * height)
    throw new Error("RGBA length does not match PNG dimensions.");
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", NodeZlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function crop(image: Image, { x, y, width, height }: Rect) {
  if (
    ![x, y, width, height].every(Number.isInteger) ||
    x < 0 ||
    y < 0 ||
    width < 1 ||
    height < 1 ||
    x + width > image.width ||
    y + height > image.height
  ) {
    throw new Error(
      "PNG crop rectangle must have positive size and integer coordinates within image bounds.",
    );
  }
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const offset = ((row + y) * image.width + x) * 4;
    pixels.set(image.rgba.subarray(offset, offset + width * 4), row * width * 4);
  }
  return encodePng(width, height, pixels);
}

export async function cropPngAsync(bytes: Uint8Array, rect: Rect): Promise<Uint8Array> {
  const image = await decodePngAsync(bytes);
  return encodePngAsync(rect.width, rect.height, extractCropPixels(image, rect));
}

export async function splitPngGridAsync(
  bytes: Uint8Array,
  cols: number,
  rows: number,
): Promise<
  ReadonlyArray<{
    col: number;
    row: number;
    index: number;
    width: number;
    height: number;
    bytes: Uint8Array;
  }>
> {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
    throw new Error("Grid split requires positive integer columns and rows.");
  }
  const image = await decodePngAsync(bytes);
  if (cols > image.width || rows > image.height) {
    throw new Error("Grid split columns and rows cannot exceed image dimensions.");
  }
  const cellWidth = Math.floor(image.width / cols);
  const cellHeight = Math.floor(image.height / rows);
  const results = [];
  for (let row = 0; row < rows; row++) {
    const y = row * cellHeight;
    const height = row === rows - 1 ? image.height - y : cellHeight;
    for (let col = 0; col < cols; col++) {
      const x = col * cellWidth;
      const width = col === cols - 1 ? image.width - x : cellWidth;
      results.push({
        col,
        row,
        index: row * cols + col,
        width,
        height,
        bytes: await encodePngAsync(
          width,
          height,
          extractCropPixels(image, { x, y, width, height }),
        ),
      });
    }
  }
  return results;
}

function extractCropPixels(image: Image, { x, y, width, height }: Rect): Uint8Array {
  if (
    ![x, y, width, height].every(Number.isInteger) ||
    x < 0 ||
    y < 0 ||
    width < 1 ||
    height < 1 ||
    x + width > image.width ||
    y + height > image.height
  ) {
    throw new Error(
      "PNG crop rectangle must have positive size and integer coordinates within image bounds.",
    );
  }
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const offset = ((row + y) * image.width + x) * 4;
    pixels.set(image.rgba.subarray(offset, offset + width * 4), row * width * 4);
  }
  return pixels;
}

async function decodePngAsync(bytes: Uint8Array): Promise<Image> {
  const parsed = parsePngChunks(bytes);
  const raw = Buffer.from(
    await inflateAsync(Buffer.concat(parsed.compressed), {
      maxOutputLength: parsed.stride * parsed.height,
    }),
  );
  return reconstructRgba(parsed, raw);
}

async function encodePngAsync(
  width: number,
  height: number,
  rgba: Uint8Array,
): Promise<Uint8Array> {
  checkSize(width, height);
  const stride = width * 4;
  if (rgba.length !== stride * height)
    throw new Error("RGBA length does not match PNG dimensions.");
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const deflated = await deflateAsync(raw);
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", deflated),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function parsePngChunks(bytes: Uint8Array) {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  if (!data.subarray(0, 8).equals(signature)) throw new Error("Invalid PNG signature.");
  if (
    data.length < 33 ||
    data.toString("latin1", 12, 16) !== "IHDR" ||
    data.readUInt32BE(8) !== 13
  ) {
    throw new Error("Invalid PNG header.");
  }
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  checkSize(width, height);
  if (data[24] !== 8) throw new Error("Unsupported PNG bit depth. Only 8-bit PNGs are supported.");
  const type = data[25]!;
  const bpp = channels[type];
  if (!bpp) throw new Error("Unsupported PNG color type.");
  if (data[26] || data[27]) throw new Error("Unsupported PNG compression or filter method.");
  if (data[28]) throw new Error("Interlaced PNGs are unsupported.");

  let palette: Buffer | undefined;
  let alpha: Buffer | undefined;
  const compressed: Buffer[] = [];
  let ended = false;
  for (let offset = 8; offset + 12 <= data.length;) {
    const length = data.readUInt32BE(offset);
    const end = offset + 8 + length;
    if (end + 4 > data.length) throw new Error("Truncated PNG chunk.");
    const name = data.toString("latin1", offset + 4, offset + 8);
    if (NodeZlib.crc32(data.subarray(offset + 4, end)) !== data.readUInt32BE(end)) {
      throw new Error("Invalid PNG chunk checksum.");
    }
    const body = data.subarray(offset + 8, end);
    if (name === "PLTE") palette = body;
    if (name === "tRNS") alpha = body;
    if (name === "IDAT") compressed.push(body);
    if (name === "IEND") {
      ended = true;
      break;
    }
    offset = end + 4;
  }
  if (!ended || compressed.length === 0) throw new Error("Incomplete PNG data.");
  if (type === 3 && (!palette || palette.length % 3 !== 0 || palette.length > 768)) {
    throw new Error("Invalid PNG palette.");
  }
  return { width, height, type, bpp, stride: width * bpp + 1, palette, alpha, compressed };
}

function reconstructRgba(parsed: ReturnType<typeof parsePngChunks>, raw: Buffer): Image {
  const { width, height, type, bpp, stride, palette, alpha } = parsed;
  if (raw.length !== stride * height) throw new Error("Incorrect PNG scanline length.");
  const rgba = new Uint8Array(width * height * 4);
  let dest = 0;
  for (let y = 0; y < height; y++) {
    const start = y * stride + 1;
    const filter = raw[start - 1]!;
    if (filter > 4) throw new Error("Invalid PNG scanline filter.");
    if (filter !== 0) {
      for (let i = start; i < start + stride - 1; i++) {
        const left = i >= start + bpp ? raw[i - bpp]! : 0;
        const above = y ? raw[i - stride]! : 0;
        const corner = y && i >= start + bpp ? raw[i - stride - bpp]! : 0;
        const predictor =
          filter === 1
            ? left
            : filter === 2
              ? above
              : filter === 3
                ? (left + above) >> 1
                : paeth(left, above, corner);
        raw[i] = raw[i]! + predictor;
      }
    }
    for (let i = start; i < start + stride - 1; i += bpp) {
      const first = raw[i]!;
      if (type === 3) {
        const index = first * 3;
        if (!palette || index + 2 >= palette.length)
          throw new Error("PNG palette index out of bounds.");
        rgba[dest++] = palette[index]!;
        rgba[dest++] = palette[index + 1]!;
        rgba[dest++] = palette[index + 2]!;
        rgba[dest++] = alpha?.[first] ?? 255;
      } else if (type === 0 || type === 4) {
        rgba[dest++] = first;
        rgba[dest++] = first;
        rgba[dest++] = first;
        rgba[dest++] = type === 4 ? raw[i + 1]! : alpha?.readUInt16BE(0) === first ? 0 : 255;
      } else {
        const green = raw[i + 1]!;
        const blue = raw[i + 2]!;
        rgba[dest++] = first;
        rgba[dest++] = green;
        rgba[dest++] = blue;
        rgba[dest++] =
          type === 6
            ? raw[i + 3]!
            : alpha?.readUInt16BE(0) === first &&
                alpha.readUInt16BE(2) === green &&
                alpha.readUInt16BE(4) === blue
              ? 0
              : 255;
      }
    }
  }
  return { width, height, rgba };
}

export function cropPng(bytes: Uint8Array, rect: Rect): Uint8Array {
  return crop(decodePng(bytes), rect);
}

export function splitPngGrid(
  bytes: Uint8Array,
  cols: number,
  rows: number,
): ReadonlyArray<{
  col: number;
  row: number;
  index: number;
  width: number;
  height: number;
  bytes: Uint8Array;
}> {
  const image = decodePng(bytes);
  if (
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < 1 ||
    rows < 1 ||
    cols > image.width ||
    rows > image.height
  ) {
    throw new Error("PNG grid must use positive integer counts within image bounds.");
  }
  const cellWidth = Math.floor(image.width / cols);
  const cellHeight = Math.floor(image.height / rows);
  return Array.from({ length: cols * rows }, (_, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = col * cellWidth;
    const y = row * cellHeight;
    const width = col === cols - 1 ? image.width - x : cellWidth;
    const height = row === rows - 1 ? image.height - y : cellHeight;
    return { col, row, index, width, height, bytes: crop(image, { x, y, width, height }) };
  });
}
