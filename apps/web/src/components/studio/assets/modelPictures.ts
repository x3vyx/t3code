import type { GameAssetEntry } from "@t3tools/contracts/gameStudio";
import { useEffect, useState } from "react";

import { isThisComputer } from "~/state/studioMedia";
import type { PictureRequest } from "./modelPicture.worker";
import { useStudio } from "./studioContext";

const CACHE_NAME = "t3-studio-model-pictures-v1";
const MAX_CACHED = 1_000;
const MAX_BYTES = 96 * 1024 * 1024;
const MAX_REMOTE_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
/** An idle worker still holds a graphics context. */
const IDLE_MS = 20_000;

interface Job {
  readonly key: string;
  readonly request: PictureRequest;
  readonly listeners: Set<(url: string) => void>;
}

/** Addresses of finished pictures. Null when a model could not be drawn. */
const finished = new Map<string, string | null>();
const jobs = new Map<string, Job>();
let active: Job | null = null;
let worker: Worker | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;

const openCache = () =>
  typeof caches === "undefined" ? Promise.resolve(null) : caches.open(CACHE_NAME).catch(() => null);

async function readCached(key: string) {
  const response = await (await openCache())?.match(key).catch(() => undefined);
  return response ? response.blob() : null;
}

async function writeCached(key: string, picture: Blob) {
  const cache = await openCache();
  if (!cache) return;
  await cache.put(key, new Response(picture));
  const keys = await cache.keys();
  await Promise.all(
    keys.slice(0, Math.max(0, keys.length - MAX_CACHED)).map((old) => cache.delete(old)),
  );
}

function draw(request: PictureRequest) {
  clearTimeout(idle);
  worker ??= new Worker(new URL("./modelPicture.worker.ts", import.meta.url), { type: "module" });
  const painter = worker;
  return new Promise<Blob | null>((resolve) => {
    const finish = (picture: Blob | null, usable: boolean) => {
      clearTimeout(timeout);
      if (usable) idle = setTimeout(stopWorker, IDLE_MS);
      else stopWorker();
      resolve(picture);
    };
    const timeout = setTimeout(() => finish(null, false), TIMEOUT_MS);
    painter.onmessage = ({ data }: MessageEvent<Blob | null>) => finish(data, true);
    painter.onerror = () => finish(null, false);
    painter.postMessage(request, []);
  });
}

function stopWorker() {
  worker?.terminate();
  worker = null;
}

function finishJob(job: Job, picture: Blob | null) {
  const url = picture && URL.createObjectURL(picture);
  finished.set(job.key, url);
  jobs.delete(job.key);
  if (url) for (const listener of job.listeners) listener(url);
}

/** The newest request is for what the user is looking at now, so it goes first. */
function drawNext() {
  const job = active ? undefined : [...jobs.values()].at(-1);
  if (!job) return;
  active = job;
  void draw(job.request).then((picture) => {
    active = null;
    finishJob(job, picture);
    if (picture) writeCached(job.key, picture).catch(() => {});
    drawNext();
  });
}

function requestPicture(key: string, request: PictureRequest, listener: (url: string) => void) {
  const abort = new AbortController();
  const add = () => {
    const job = jobs.get(key) ?? { key, request, listeners: new Set() };
    job.listeners.add(listener);
    jobs.set(key, job);
    return job;
  };
  if (jobs.has(key)) add();
  else
    void readCached(key)
      .catch(() => null)
      .then((picture) => {
        if (abort.signal.aborted) return;
        const job = add();
        if (picture) finishJob(job, picture);
        else drawNext();
      });
  return () => {
    abort.abort();
    const job = jobs.get(key);
    job?.listeners.delete(listener);
    if (job && job !== active && job.listeners.size === 0) jobs.delete(key);
  };
}

/** A small picture of a 3D model, or null until it is drawn. */
export function useModelPicture(asset: GameAssetEntry): string | null {
  const { cwd, environmentId, media } = useStudio();
  const { directory, extension, modifiedAt, relativePath, sizeBytes } = asset;
  const path = [environmentId, cwd, relativePath].map(encodeURIComponent).join("/");
  const key = `https://studio.invalid/${path}?v=${encodeURIComponent(modifiedAt)}`;
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  const known = finished.get(key);
  const picture = known ?? (loaded?.key === key ? loaded.url : null);
  const base = media?.base;
  const wanted =
    known === undefined &&
    picture === null &&
    base !== undefined &&
    sizeBytes <= (isThisComputer({ base }) ? MAX_BYTES : MAX_REMOTE_BYTES);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Asks a worker for the picture, and takes the request back when the tile scrolls away.
  useEffect(() => {
    if (!wanted) return;
    const request = { base, asset: { directory, extension, modifiedAt, relativePath } };
    return requestPicture(key, request, (url) => setLoaded({ key, url }));
  }, [base, directory, extension, key, modifiedAt, relativePath, wanted]);
  return picture;
}
