// @effect-diagnostics nodeBuiltinImport:off -- Only the filesystem adapter resolves paths and reads built client files.
import { readFile, stat } from "node:fs/promises"
import nodePath from "node:path"
import { fileURLToPath } from "node:url"

import { Data, Effect, Predicate } from "effect"

import { assetCacheControl } from "./policy.ts"
import type { AgentDocument } from "./routes.ts"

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

const readBytes = Effect.fn("Gateway.readBytes")(function* readBytes(root: string, relative: string) {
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

  return yield* Effect.tryPromise({ try: (signal) => readFile(path, { signal }), catch: failure })
})

export const readAsset = Effect.fn("Gateway.readAsset")(function* readAsset(
  app: string,
  relative: string,
  root: string = fileURLToPath(new URL(`../../apps/${app}/dist/client`, import.meta.url))
) {
  const body = yield* readBytes(root, relative)

  const headers = new Headers({
    "content-type": contentTypes.get(nodePath.extname(relative).toLowerCase()) ?? "application/octet-stream",
    "cache-control": assetCacheControl(relative),
  })

  return { status: 200, headers, body }
})

export const readAgentDocument = Effect.fn("Gateway.readAgentDocument")(function* readAgentDocument(
  doc: AgentDocument
) {
  const body = yield* readBytes(nodePath.resolve(import.meta.dirname, "../.."), doc.source)

  const headers = new Headers({
    "content-type": doc.contentType,
    "cache-control": assetCacheControl(doc.path),
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
  })

  return { status: 200, headers, body }
})
