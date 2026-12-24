export interface Size {
  readonly width: number;
  readonly height: number;
}

/** What is on screen: how far in, and which point of the picture is in the middle. */
export interface ZoomView {
  /** 1 shows the whole picture. */
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
}

export const FITTED: ZoomView = { zoom: 1, x: 0.5, y: 0.5 };

const MAX_PIXEL_SCALE = 32;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** How large one pixel of the picture is when the whole picture is shown. */
export const fitScale = (stage: Size, picture: Size) =>
  Math.min(stage.width / picture.width, stage.height / picture.height);

/** Keeps the picture's edges out of the middle: a side that fits stays centered. */
function centered(point: number, stageSide: number, shownSide: number) {
  if (shownSide <= stageSide) return 0.5;
  const half = stageSide / 2 / shownSide;
  return clamp(point, half, 1 - half);
}

export function shownSize(view: ZoomView, stage: Size, picture: Size): Size {
  const scale = fitScale(stage, picture) * view.zoom;
  return { width: picture.width * scale, height: picture.height * scale };
}

function settled(view: ZoomView, stage: Size, picture: Size): ZoomView {
  const shown = shownSize(view, stage, picture);
  return {
    zoom: view.zoom,
    x: centered(view.x, stage.width, shown.width),
    y: centered(view.y, stage.height, shown.height),
  };
}

/** Zooms while the point under the cursor, given from the stage's middle, stays where it is. */
export function zoomTo(
  view: ZoomView,
  zoom: number,
  at: { readonly x: number; readonly y: number },
  stage: Size,
  picture: Size,
): ZoomView {
  const next = clamp(zoom, 1, Math.max(1, MAX_PIXEL_SCALE / fitScale(stage, picture)));
  const before = shownSize(view, stage, picture);
  const after = shownSize({ ...view, zoom: next }, stage, picture);
  return settled(
    {
      zoom: next,
      x: view.x + at.x / before.width - at.x / after.width,
      y: view.y + at.y / before.height - at.y / after.height,
    },
    stage,
    picture,
  );
}

export function panBy(
  view: ZoomView,
  delta: { readonly x: number; readonly y: number },
  stage: Size,
  picture: Size,
): ZoomView {
  const shown = shownSize(view, stage, picture);
  return settled(
    { ...view, x: view.x - delta.x / shown.width, y: view.y - delta.y / shown.height },
    stage,
    picture,
  );
}

/** The step from the whole picture to its real pixels, or twice as large when it is already there. */
export function closerZoom(stage: Size, picture: Size) {
  const actual = 1 / fitScale(stage, picture);
  return actual > 1.2 ? actual : 2;
}
