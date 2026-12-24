const WANTED_SIDE = 768;

/** A sprite or an icon is too small to draw on, so its pixels become larger squares first. */
export async function enlargeToDraw(picture: Blob): Promise<Blob> {
  const small = await createImageBitmap(picture);
  const factor = Math.floor(WANTED_SIDE / Math.max(small.width, small.height));
  if (factor < 2) return picture;
  const canvas = new OffscreenCanvas(small.width * factor, small.height * factor);
  const context = canvas.getContext("2d");
  if (!context) return picture;
  context.imageSmoothingEnabled = false;
  context.drawImage(small, 0, 0, canvas.width, canvas.height);
  return canvas.convertToBlob();
}
