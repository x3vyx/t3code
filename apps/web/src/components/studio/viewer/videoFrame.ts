/** What a video shows, as a picture of its full size. */
export async function videoFrame(
  video: HTMLVideoElement,
  name: string,
  type: "image/png" | "image/jpeg",
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d")?.drawImage(video, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.95));
  if (!blob) throw new Error("The video frame could not be read.");
  return new File([blob], `${name}.${type === "image/png" ? "png" : "jpg"}`, { type });
}
