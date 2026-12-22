/** Longest side of the small copy a look is read from. */
export const LOOK_SIZE = 96;

export interface SceneLook {
  /** From 0, which never stands behind a chat, to 1. */
  readonly score: number;
  /** The picture's own colors: its shadows, its lamp and the light it gives off. */
  readonly shade: string;
  readonly lamp: string;
  readonly glow: string;
  /** How far the whole picture is turned down, from 0 to 1. */
  readonly dim: number;
  /** For each part of a grid over the picture, whether it is in the brighter half. */
  readonly shape: string;
}

const GRID = 8;

/** Whether two looks are of one picture, as when a video was saved with and without its sound. */
export function isSamePicture(a: SceneLook, b: SceneLook) {
  const changed = Array.from(a.shape).filter((part, index) => part !== b.shape[index]);
  return changed.length <= 6;
}

/** Names of material for a picture, and of pictures made to check one. */
const NOT_A_SCENE =
  /(?:^|[^a-z])(?:icons?|logos?|favicon|sprites?|spritesheet|sheets?|atlas|masks?|normals?|n|roughness|metal(?:lic|ness)?|albedo|diffuse|height(?:map)?|displacement|ao|orm|specular|emissive|basecolor|uv|tiles?|tileset|textures?|lightmap|screenshots?|captur(?:a|e)s?|print|qr|charts?|graph|contact|grid|compare|comparison|diff|debug|wireframe|alpha|matte|thumb(?:nail)?s?|frames?|cache|te?mp|fonts?|glyphs?|ui|hud|buttons?|cursors?|before|after|antes|depois|previous|old|antig[oa]s?|backups?|bak|archived?|legacy|deprecated|review|storyboard|palette|references?|referencias?|refs?|dist|build|unpacked)(?:[^a-z]|$)/iu;
/** Names people give to the one picture that stands for the rest. */
const COVER =
  /(?:^|[^a-z])(?:covers?|capas?|key.?art|hero|posters?|store|loja|steam|wallpapers?|splash|promo)(?:[^a-z]|$)/iu;
/** Names people give to what they show others. */
const FINISHED =
  /(?:^|[^a-z])(?:showcase|out|opus.?final|finals?|export(?:s|ed)?|renders?|banners?|trailer|concepts?|conceitos?|artworks?|artes?|illustrations?|ilustrac(?:ao|oes)|gallery|galeria)(?:[^a-z]|$)/iu;

export const isSceneName = (path: string) => !NOT_A_SCENE.test(path);
export const isCoverName = (path: string) => COVER.test(path);
export const isShownName = (path: string) => isCoverName(path) || FINISHED.test(path);

const clamp = (value: number, from = 0, to = 1) => Math.min(to, Math.max(from, value));
/** 1 inside a range, falling to 0 over `soft` outside it. */
const within = (value: number, from: number, to: number, soft: number) =>
  clamp(1 - Math.max(from - value, value - to, 0) / soft);

interface Lab {
  readonly L: number;
  readonly a: number;
  readonly b: number;
}

const linear = Float64Array.from({ length: 256 }, (_, value) => {
  const part = value / 255;
  return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
});

function toLab(red: number, green: number, blue: number): Lab {
  const [r, g, b] = [linear[red]!, linear[green]!, linear[blue]!];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** The hex color of a lightness, a chroma and a hue, with less chroma where sRGB ends. */
function hexOf(L: number, chroma: number, hue: number): string {
  for (let C = chroma; ; C -= 0.005) {
    const [a, b] = [Math.max(0, C) * Math.cos(hue), Math.max(0, C) * Math.sin(hue)];
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const parts = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    if (C > 0 && parts.some((part) => part < -0.0005 || part > 1.0005)) continue;
    return `#${parts
      .map((part) => {
        const value = clamp(part);
        const encoded = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
        return Math.round(encoded * 255)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")}`;
  }
}

/** The hue most of the weight is on, with the chroma it has there. */
function strongestHue(pixels: ReadonlyArray<Lab>, weigh: (pixel: Lab, chroma: number) => number) {
  const bins = Array.from({ length: 24 }, () => ({ weight: 0, a: 0, b: 0 }));
  let total = 0;
  for (const pixel of pixels) {
    const chroma = Math.hypot(pixel.a, pixel.b);
    const weight = weigh(pixel, chroma);
    if (weight <= 0) continue;
    const turn = Math.atan2(pixel.b, pixel.a) / (2 * Math.PI) + 1;
    const bin = bins[Math.floor(turn * bins.length) % bins.length]!;
    bin.weight += weight;
    bin.a += pixel.a * weight;
    bin.b += pixel.b * weight;
    total += weight;
  }
  let best = { weight: 0, a: 0, b: 0 };
  for (const [index, middle] of bins.entries()) {
    const near = [bins.at(index - 1)!, middle, bins[(index + 1) % bins.length]!];
    const weight = near.reduce((sum, bin) => sum + bin.weight, 0);
    if (weight <= best.weight) continue;
    best = {
      weight,
      a: near.reduce((sum, bin) => sum + bin.a, 0),
      b: near.reduce((sum, bin) => sum + bin.b, 0),
    };
  }
  if (best.weight === 0) return { hue: 0, chroma: 0, total };
  return {
    hue: Math.atan2(best.b, best.a),
    chroma: Math.hypot(best.a, best.b) / best.weight,
    total: total / pixels.length,
  };
}

/** Straight lines from edge to edge, as between the pictures of a sheet. */
function countSeams(luma: Float64Array, width: number, height: number) {
  const along = (lines: number, length: number, at: (line: number, step: number) => number) => {
    const share = Array.from({ length: lines }, () => 0);
    for (let line = 1; line < lines - 1; line++) {
      let sharp = 0;
      for (let step = 0; step < length; step++) {
        if (Math.abs(luma[at(line + 1, step)]! - luma[at(line - 1, step)]!) > 16) sharp++;
      }
      share[line] = sharp / length;
    }
    let seams = 0;
    // Near the edge it is the frame around one picture.
    const edge = Math.max(2, Math.round(lines * 0.14));
    for (let line = edge; line < lines - edge; line++) {
      const here = share[line]!;
      const around = Math.max(share[line - 3] ?? 0, share[line + 3] ?? 0);
      const isPeak = here >= share[line - 1]! && here > share[line + 1]!;
      if (isPeak && here > 0.5 && here - around > 0.22) seams++;
    }
    return seams;
  };
  return {
    vertical: along(width, height, (line, step) => step * width + line),
    horizontal: along(height, width, (line, step) => line * width + step),
  };
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Hues of a glow in the dark, each with a lamp that looks good in it. */
const LIGHTS = [
  { glow: 205, lamp: 285 },
  { glow: 240, lamp: 75 },
  { glow: 262, lamp: 200 },
  { glow: 285, lamp: 335 },
  { glow: 315, lamp: 55 },
  { glow: 355, lamp: 75 },
  { glow: 28, lamp: 80 },
  { glow: 168, lamp: 205 },
];

/** The light of a project without a picture. Its name always gives the same one. */
export function lightOf(name: string) {
  let hash = 7;
  for (const letter of name.toLowerCase()) hash = (hash * 31 + letter.codePointAt(0)!) % 9_973;
  const light = LIGHTS[hash % LIGHTS.length]!;
  return {
    shade: hexOf(0.165, 0.022, radians(light.glow)),
    lamp: hexOf(0.8, 0.12, radians(light.lamp)),
    glow: hexOf(0.46, 0.17, radians(light.glow)),
  };
}

/** Dark yellow looks like mud, so a glow of it turns to the amber or the green beside it. */
function clearHue(hue: number) {
  if (hue <= radians(72) || hue >= radians(138)) return hue;
  return radians(hue < radians(105) ? 66 : 142);
}

export interface LookFacts {
  readonly clear: number;
  readonly flat: number;
  readonly bright: number;
  readonly luma: number;
  readonly contrast: number;
  readonly colorful: number;
  readonly busy: number;
  readonly seams: number;
}

/** What a small RGBA copy of a picture is like. */
export function measure(rgba: Uint8Array, width: number, height: number) {
  const count = width * height;
  const luma = new Float64Array(count);
  const pixels: Lab[] = [];
  let [clear, flat, bright, edges] = [0, 0, 0, 0];
  let [sum, squares] = [0, 0];
  let [redGreen, redGreen2, yellowBlue, yellowBlue2] = [0, 0, 0, 0];
  for (let index = 0; index < count; index++) {
    const at = index * 4;
    const [red, green, blue] = [rgba[at]!, rgba[at + 1]!, rgba[at + 2]!];
    if (rgba[at + 3]! < 200) clear++;
    const value = 0.299 * red + 0.587 * green + 0.114 * blue;
    luma[index] = value;
    sum += value;
    squares += value * value;
    if (value > 205) bright++;
    const [rg, yb] = [red - green, (red + green) / 2 - blue];
    redGreen += rg;
    redGreen2 += rg * rg;
    yellowBlue += yb;
    yellowBlue2 += yb * yb;
    pixels.push(toLab(red, green, blue));
    if (index % width === 0) continue;
    const step = at - 4;
    const change =
      Math.abs(red - rgba[step]!) +
      Math.abs(green - rgba[step + 1]!) +
      Math.abs(blue - rgba[step + 2]!);
    if (change < 3 && value > 60) flat++;
    edges += Math.min(80, Math.abs(value - luma[index - 1]!));
  }
  const spread = (total: number, total2: number) =>
    Math.sqrt(Math.max(0, total2 / count - (total / count) ** 2));
  const pairs = count - height;
  const { vertical, horizontal } = countSeams(luma, width, height);
  const facts: LookFacts = {
    clear: clear / count,
    flat: flat / pairs,
    bright: bright / count,
    luma: sum / count,
    contrast: spread(sum, squares),
    colorful:
      Math.hypot(spread(redGreen, redGreen2), spread(yellowBlue, yellowBlue2)) +
      0.3 * Math.hypot(redGreen / count, yellowBlue / count),
    busy: edges / pairs,
    seams: vertical + horizontal,
  };
  return { facts, pixels, luma };
}

function shapeOf(luma: Float64Array, width: number, height: number) {
  const light = new Float64Array(GRID * GRID);
  const count = new Float64Array(GRID * GRID);
  for (const [index, value] of luma.entries()) {
    const column = Math.floor(((index % width) * GRID) / width);
    const part = Math.floor((Math.floor(index / width) * GRID) / height) * GRID + column;
    light[part]! += value;
    count[part]! += 1;
  }
  const parts = light.map((sum, part) => sum / count[part]!);
  const middle = parts.toSorted()[parts.length / 2]!;
  return Array.from(parts, (value) => (value >= middle ? "1" : "0")).join("");
}

export function scoreOf(facts: LookFacts, size: { width: number; height: number }) {
  if (facts.clear > 0.04 || facts.seams > 1) return 0;
  const tone = within(facts.luma, 20, 80, 80) * within(facts.bright, 0, 0.05, 0.25);
  const life = clamp(facts.colorful / 38) * 0.6 + clamp(facts.contrast / 48) * 0.4;
  const plain = 1 - clamp(facts.flat * 2.2);
  const ratio = size.width / size.height;
  let shape = 0.66;
  if (ratio >= 1.3 && ratio <= 2.5) shape = 1;
  else if (ratio >= 0.45 && ratio <= 0.85) shape = 0.72;
  else if (ratio < 0.4 || ratio > 3.2) return 0;
  // Surfaces of a 3D model are this size, and so are the plainest pictures of an image model.
  else if (ratio === 1 && Number.isInteger(Math.log2(size.width))) shape = 0.4;
  return (
    tone *
    life *
    plain *
    within(facts.busy, 1.2, 13, 14) *
    within(facts.colorful, 0, 82, 26) *
    shape *
    clamp(Math.min(size.width, size.height) / 900) *
    (facts.seams === 1 ? 0.45 : 1)
  );
}

/** The parts of a wide picture between the sidebar and the text of a chat, and right of it. */
function besideText(rgba: Uint8Array, width: number, height: number) {
  const seen = Array.from({ length: width }, (_, x) => x).filter(
    (x) => (x >= width * 0.16 && x < width * 0.34) || x >= width * 0.76,
  );
  const out = new Uint8Array(seen.length * height * 4);
  for (let y = 0; y < height; y++) {
    for (const [index, x] of seen.entries()) {
      const at = (y * width + x) * 4;
      out.set(rgba.subarray(at, at + 4), (y * seen.length + index) * 4);
    }
  }
  return measure(out, seen.length, height).facts;
}

export function readLook(
  rgba: Uint8Array,
  small: { width: number; height: number },
  size: { width: number; height: number },
): SceneLook {
  const { facts, pixels, luma } = measure(rgba, small.width, small.height);
  const isWide = size.width > size.height * 1.25;
  const beside = isWide ? besideText(rgba, small.width, small.height) : facts;
  const lamp = strongestHue(pixels, ({ L }, C) => (L > 0.5 && C > 0.05 ? C * C * L : 0));
  const shade = strongestHue(pixels, ({ L }, C) => (L < 0.5 ? (0.55 - L) * C : 0));
  const glow = strongestHue(pixels, ({ L }, C) => (L > 0.2 ? C * (1 - Math.abs(L - 0.55)) : 0));
  return {
    score: scoreOf(
      {
        ...facts,
        colorful: (facts.colorful + beside.colorful) / 2,
        contrast: (facts.contrast + beside.contrast) / 2,
      },
      size,
    ),
    shade: hexOf(0.165, clamp(shade.chroma * 0.6, 0.006, 0.034), shade.hue),
    lamp:
      lamp.chroma < 0.05
        ? hexOf(0.86, 0.035, 1.4)
        : hexOf(0.8, clamp(lamp.chroma * 1.05, 0.08, 0.14), lamp.hue),
    // A pale picture still lights the dark next to it in a clear color.
    glow: hexOf(
      0.46,
      glow.chroma < 0.012 ? 0.02 : clamp(glow.chroma * 1.5, 0.13, 0.22),
      clearHue(glow.hue),
    ),
    dim: Number(clamp(0.12 + (facts.luma - 30) / 180 + facts.bright * 0.8, 0.1, 0.62).toFixed(2)),
    shape: shapeOf(luma, small.width, small.height),
  };
}
