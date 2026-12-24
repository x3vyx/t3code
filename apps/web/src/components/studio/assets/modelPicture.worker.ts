import { createModelPainter } from "@t3tools/client-runtime/studio/model-scene";

import { modelSource, type ModelAsset } from "../../../state/studioMedia";

export interface PictureRequest {
  readonly base: string;
  readonly asset: ModelAsset;
}

const PICTURE_SIZE = 360;
const paint = createModelPainter(PICTURE_SIZE);

self.addEventListener("message", ({ data }: MessageEvent<PictureRequest>) => {
  void paint(modelSource(data, data.asset), new AbortController().signal).then(
    (picture) => self.postMessage(picture, { transfer: [] }),
    () => self.postMessage(null, { transfer: [] }),
  );
});
