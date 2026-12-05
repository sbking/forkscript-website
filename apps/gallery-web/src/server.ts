// @effect-diagnostics nodeBuiltinImport:off -- Node HTTP server entrypoint uses node:http and node:url to host the built SSR bundle.
import { createServer } from "node:http"
import { fileURLToPath } from "node:url"

import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Config, Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"

interface SsrHandler {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
}

const basePath = (raw: string): string => {
  const trimmed = raw.trim().replaceAll(/^\/+|\/+$/gu, "")

  return trimmed === "" ? "/" : `/${trimmed}/`
}

class SsrHandlerError extends Schema.TaggedError<SsrHandlerError, { readonly brand: unique symbol }>()(
  "SsrHandlerError",
  {
    message: Schema.String,
  }
) {}

const clientDir = fileURLToPath(new URL("../dist/client", import.meta.url))

const serverEntry = new URL("../dist/server/index.js", import.meta.url).href

const Ssr = Effect.acquireRelease(
  Effect.promise((): Promise<SsrHandler> => import(serverEntry)),
  (ssr) => Effect.promise(() => ssr.dispose())
)

const staticAssets = (prefix: string) =>
  HttpStaticServer.layer({
    root: `${clientDir}/assets`,
    prefix,
    cacheControl: "public, max-age=31536000, immutable",
  })

const staticAudio = (base: string) =>
  HttpStaticServer.layer({
    root: `${clientDir}/audio`,
    prefix: `${base}audio`,
    cacheControl: "public, max-age=31536000, immutable",
  })

const staticFonts = (base: string) =>
  HttpStaticServer.layer({
    root: `${clientDir}/fonts`,
    prefix: `${base}fonts`,
    cacheControl: "public, max-age=31536000, immutable",
  })

const Routes = Layer.unwrap(
  Effect.gen(function* buildRoutes() {
    const base = basePath(yield* Config.String("BASE_PATH").pipe(Config.withDefault("/")))
    const ssr = yield* Ssr

    const withBase = (url: URL): URL => {
      if (base === "/" || `${url.pathname}/`.startsWith(base)) {
        return url
      }

      const prefixed = new URL(url)
      prefixed.pathname = `${base}${url.pathname.replaceAll(/^\/+/gu, "")}`

      return prefixed
    }

    const pages = HttpRouter.add("GET", "*", (request) =>
      Effect.gen(function* renderPage() {
        const web = yield* HttpServerRequest.toWeb(request)

        const response = yield* Effect.tryPromise({
          try: (signal) =>
            ssr.handler(new Request(withBase(new URL(web.url)), { method: web.method, headers: web.headers, signal })),
          catch: (cause) => new SsrHandlerError({ message: String(cause) }),
        })

        return HttpServerResponse.fromWeb(response)
      }).pipe(
        Effect.catchTag("SsrHandlerError", (failure) =>
          Effect.as(
            Effect.logError("The SSR handler failed", failure.message),
            HttpServerResponse.text("The patchbay could not render this page.", { status: 500 })
          )
        )
      )
    )

    return Layer.mergeAll(
      pages,
      staticAssets(`${base}assets`),
      staticAudio(base),
      staticFonts(base),
      base === "/" ? Layer.empty : staticAssets("/assets"),
      base === "/" ? Layer.empty : staticAudio("/"),
      base === "/" ? Layer.empty : staticFonts("/")
    )
  })
)

const Server = Layer.unwrap(
  Effect.gen(function* buildServer() {
    const port = yield* Config.Int("PORT").pipe(Config.withDefault(4760))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))

    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      HttpServer.withLogAddress,
      Layer.provide(NodeHttpServer.layer(createServer, { port, host }))
    )
  })
)

NodeRuntime.runMain(Layer.launch(Server))
