// @effect-diagnostics nodeBuiltinImport:off -- Only the filesystem adapter resolves paths and reads built client files.
import { readFile, stat } from "node:fs/promises"
import nodePath from "node:path"
import { fileURLToPath } from "node:url"

import { Data, Effect, Predicate } from "effect"

import { assetCacheControl } from "./policy.ts"

const contentTypes = new Map([
  [".js", "application/javascript; charset=utf-8"],
  [".mjs", "application/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".webp", "image/webp"],
  [".woff2", "font/woff2"],
  [".wasm", "application/wasm"],
  [".ico", "image/x-icon"],
  [".ogg", "audio/ogg"],
  [".m4a", "audio/mp4"],
  [".wav", "audio/wav"],
  [".map", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
])

class AssetReadError extends Data.TaggedError("AssetReadError")<{
  readonly reason: "Missing" | "Read"
  readonly path: string
  readonly cause: unknown
}> {}

export const readAsset = Effect.fn("Gateway.readAsset")(function* readAsset(
  app: string,
  relative: string,
  root: string = fileURLToPath(new URL(`../../apps/${app}/dist/client`, import.meta.url))
) {
  const path = nodePath.resolve(root, relative)
  const missing = new AssetReadError({ reason: "Missing", path, cause: undefined })

  if (!path.startsWith(root + nodePath.sep)) {
    return yield* missing
  }

  const failure = (cause: unknown) =>
    Predicate.hasProperty(cause, "code") && (cause.code === "ENOENT" || cause.code === "ENOTDIR")
      ? missing
      : new AssetReadError({ reason: "Read", path, cause })

  const info = yield* Effect.tryPromise({ try: () => stat(path), catch: failure })

  if (!info.isFile()) {
    return yield* missing
  }

  const body = yield* Effect.tryPromise({ try: (signal) => readFile(path, { signal }), catch: failure })

  const headers = new Headers({
    "content-type": contentTypes.get(nodePath.extname(path).toLowerCase()) ?? "application/octet-stream",
    "cache-control": assetCacheControl(relative),
  })

  return { status: 200, headers, body }
})
