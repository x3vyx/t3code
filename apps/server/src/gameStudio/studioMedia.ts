import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import * as AssetSigner from "../assets/AssetSigner.ts";
import { makeIsServerInternalPath } from "../auth/serverInternalPaths.ts";
import { assetFileResponse } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import { drawSprite } from "./aseprite.ts";
import { extensionOf, isSpriteFile, mediaTypeOf, servedTypeOf } from "./mediaKinds.ts";
import * as MediaPreviews from "./MediaPreviews.ts";
import { probeFile } from "./mediaProbe.ts";
import { isCoverName } from "./sceneLook.ts";
import * as SceneMedia from "./SceneMedia.ts";
import { studioFailure, studioPaths } from "./studioPaths.ts";

const ROUTE = "/api/studio-media";
/** A URL lasts between one and two of these, and stays the same for all of the first. */
const LIFETIME_MS = 60 * 60 * 1000;
const MAX_SPRITE_BYTES = 64 * 1024 * 1024;
/** Pictures a browser draws that are light enough to be their own preview. */
const OWN_PREVIEW = new Map<string, number>(
  Object.entries({
    ".svg": Number.POSITIVE_INFINITY,
    ".ico": Number.POSITIVE_INFINITY,
    ".gif": 3_000_000,
    ".png": 160_000,
    ".jpg": 160_000,
    ".jpeg": 160_000,
    ".webp": 160_000,
    ".avif": 160_000,
    ".bmp": 160_000,
  }),
);

/** The address carries the file's time, so a new version has a new address. */
const MADE_HEADERS = {
  "Cache-Control": "private, max-age=604800, immutable",
  "X-Content-Type-Options": "nosniff",
};

const Claims = Schema.fromJsonString(
  Schema.Struct({
    studioRoot: Schema.String,
    /** The one file in `studioRoot` this serves, for a folder that is not in a workspace. */
    only: Schema.optionalKey(Schema.String),
    expiresAt: Schema.Finite,
  }),
);
const encodeClaims = Schema.encodeEffect(Claims);
const decodeClaims = Schema.decodeEffect(Claims);

/** Signs one prefix for all media of a workspace, so a grid of files needs no request per URL. */
export class StudioMediaUrls extends Context.Service<
  StudioMediaUrls,
  {
    /** `only` narrows it to one file of a folder, which can then be outside every workspace. */
    readonly issue: (
      root: string,
      only?: string,
    ) => Effect.Effect<{
      readonly relativeUrl: string;
      readonly expiresAt: number;
      /** When `issue` starts to answer with a new address. */
      readonly renewAt: number;
    }>;
    readonly claimsOf: (token: string) => Effect.Effect<typeof Claims.Type | null>;
  }
>()("t3/gameStudio/studioMedia/StudioMediaUrls") {}

const makeUrls = Effect.gen(function* () {
  const signer = yield* AssetSigner.AssetSigner;
  return StudioMediaUrls.of({
    issue: Effect.fn("StudioMediaUrls.issue")(function* (root, only) {
      const now = yield* Clock.currentTimeMillis;
      const renewAt = (Math.floor(now / LIFETIME_MS) + 1) * LIFETIME_MS;
      const expiresAt = renewAt + LIFETIME_MS;
      const payload = yield* encodeClaims({
        studioRoot: root,
        ...(only === undefined ? {} : { only }),
        expiresAt,
      }).pipe(Effect.orDie);
      const signature = yield* signer.sign(payload).pipe(Effect.orDie);
      return {
        relativeUrl: `${ROUTE}/${Base64Url.encode(payload)}.${signature}`,
        expiresAt,
        renewAt,
      };
    }),
    claimsOf: Effect.fn("StudioMediaUrls.claimsOf")(function* (token) {
      const [encoded = "", signature = ""] = token.split(".");
      const payload = Base64Url.decodeString(encoded);
      if (Result.isFailure(payload)) return null;
      const valid = yield* signer.verify(payload.success, signature).pipe(Effect.orDie);
      if (!valid) return null;
      const claims = yield* decodeClaims(payload.success).pipe(Effect.option);
      if (Option.isNone(claims)) return null;
      return claims.value.expiresAt > (yield* Clock.currentTimeMillis) ? claims.value : null;
    }),
  });
});

export const layerUrls = Layer.effect(StudioMediaUrls, makeUrls);

const notFound = HttpServerResponse.text("Not Found", { status: 404 });

function decodePath(encoded: string) {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

/**
 * `/<token>/<file|preview|peaks|scene|loop>/<path>`: the file itself, a small picture, its
 * loudness, a picture as large as a window, or one calm shot of a video that never ends.
 * The picture of a sprite file is its first frame, and `?frame=<index|all>` asks for another.
 */
export const layerRoute = HttpRouter.add(
  "GET",
  `${ROUTE}/*`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = Option.getOrUndefined(requestUrl(request));
    const [, token, variant, encoded] =
      /^([^/]+)\/(file|preview|peaks|scene|loop)\/(.+)$/u.exec(
        url?.pathname.slice(ROUTE.length + 1) ?? "",
      ) ?? [];
    const relativePath = decodePath(encoded ?? "");
    if (!url || !token || !relativePath) return notFound;
    const claims = yield* (yield* StudioMediaUrls).claimsOf(token);
    const mimeType = servedTypeOf(relativePath);
    if (claims === null || mimeType === null) return notFound;

    const fs = yield* FileSystem.FileSystem;
    let absolutePath: string;
    if (claims.only === undefined) {
      const paths = yield* studioPaths;
      const root = yield* paths.root(claims.studioRoot);
      ({ absolutePath } = yield* paths.resolve(root, relativePath));
    } else {
      absolutePath = (yield* Path.Path).join(claims.studioRoot, claims.only);
      // The address was signed for this file, and not for what a link put in its place leads to.
      if (relativePath !== claims.only || (yield* fs.realPath(absolutePath)) !== absolutePath) {
        return notFound;
      }
    }
    const info = yield* fs.stat(absolutePath);
    const isServerInternalPath = yield* makeIsServerInternalPath;
    if (info.type !== "File" || (yield* isServerInternalPath(absolutePath))) return notFound;

    const kind = mediaTypeOf(relativePath)?.kind;
    const extension = extensionOf(relativePath);
    const size = Number(info.size);
    if (variant === "preview" && isSpriteFile(extension)) {
      if (size > MAX_SPRITE_BYTES) return notFound;
      const wanted = url.searchParams.get("frame");
      const sprite = yield* fs.readFile(absolutePath);
      const picture = yield* Effect.tryPromise({
        try: () => drawSprite(sprite, wanted === "all" ? wanted : Number(wanted)),
        catch: (cause) => studioFailure("drawSprite", cause),
      });
      return HttpServerResponse.uint8Array(picture, {
        contentType: "image/png",
        headers: MADE_HEADERS,
      });
    }
    const source = {
      absolutePath,
      size,
      modifiedMs: Math.floor(Option.getOrUndefined(info.mtime)?.getTime() ?? 0),
    };
    const isLoop = variant === "loop";
    if (isLoop || variant === "scene") {
      const {
        width,
        height,
        durationSeconds = 0,
      } = yield* Effect.promise(() => probeFile(absolutePath, extension, size));
      if ((kind !== "image" && kind !== "video") || !width || !height) return notFound;
      const scenes = yield* SceneMedia.SceneMedia;
      const isDesigned = isCoverName(relativePath);
      const scene = { ...source, kind, width, height, durationSeconds, isDesigned };
      const made = yield* isLoop ? scenes.loop(scene) : scenes.still(scene);
      if (made === null) return notFound;
      const response = yield* assetFileResponse(
        { path: made, mimeType: isLoop ? "video/mp4" : "image/webp" },
        request.method === "GET" ? request.headers.range : undefined,
        request.headers["if-range"],
        request.method === "HEAD" ? "HEAD" : "GET",
        false,
      );
      return HttpServerResponse.setHeaders(response, MADE_HEADERS);
    }
    if (variant !== "file" && !(size <= (OWN_PREVIEW.get(extension) ?? 0))) {
      const previews = yield* MediaPreviews.MediaPreviews;
      const made =
        variant === "peaks"
          ? kind === "audio" || kind === "video"
            ? yield* previews.peaks(source)
            : null
          : kind === "image" || kind === "video"
            ? yield* previews.picture(
                source,
                kind,
                yield* Effect.promise(() => probeFile(absolutePath, extension, size)),
              )
            : null;
      if (made === null) {
        // A picture the browser can draw is still worth showing when no smaller one could be made.
        if (variant === "peaks" || !OWN_PREVIEW.has(extension)) return notFound;
      } else {
        const type = variant === "peaks" ? "application/json" : "image/webp";
        return yield* HttpServerResponse.file(made, {
          headers: { ...MADE_HEADERS, "Content-Type": type },
        });
      }
    }
    const { headers } = request;
    return yield* assetFileResponse(
      {
        path: absolutePath,
        mimeType,
        ...(url.searchParams.has("download")
          ? { download: true, fileName: relativePath.slice(relativePath.lastIndexOf("/") + 1) }
          : {}),
      },
      request.method === "GET" ? headers.range : undefined,
      headers["if-range"],
      request.method === "HEAD" ? "HEAD" : "GET",
      false,
      {
        ifNoneMatch: headers["if-none-match"],
        ifModifiedSince: headers["if-modified-since"],
      },
    );
  }).pipe(Effect.orElseSucceed(() => notFound)),
  { redactedParams: ["*"] },
);
