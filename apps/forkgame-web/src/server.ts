import { fileURLToPath } from "node:url"

import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Config, Effect, Layer, Predicate, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"

interface SsrHandler {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
}

const normalizeBase = (raw: string): string => {
  const trimmed = raw.trim().replaceAll(/^\/+|\/+$/gu, "")

  return trimmed === "" ? "/" : `/${trimmed}/`
}

const clientDir = fileURLToPath(new URL("../dist/client", import.meta.url))

const serverEntry = new URL("../dist/server/index.js", import.meta.url).href

const hasSsrHandler = (entry: typeof Schema.Unknown.Type): entry is SsrHandler =>
  Predicate.hasProperty(entry, "handler") &&
  Predicate.isFunction(entry.handler) &&
  Predicate.hasProperty(entry, "dispose") &&
  Predicate.isFunction(entry.dispose)

const gameServer = Effect.acquireRelease(
  Effect.gen(function* loadServer() {
    const entry = yield* Effect.promise<unknown>(() => import(serverEntry))

    if (!hasSsrHandler(entry)) {
      return yield* Effect.die(new Error("Invalid server entry"))
    }

    return entry
  }),
  (ssr) => Effect.promise(() => ssr.dispose())
)

class RenderError extends Schema.TaggedError<RenderError, { readonly brand: unique symbol }>()("RenderError", {
  cause: Schema.Unknown,
}) {}

const staticFiles = (prefix: string, directory: "assets" | "audio") =>
  HttpStaticServer.layer({
    root: `${clientDir}/${directory}`,
    prefix: `${prefix}${directory}`,
    cacheControl: "public, max-age=31536000, immutable",
  })

const clientFiles = (prefix: string) => Layer.mergeAll(staticFiles(prefix, "assets"), staticFiles(prefix, "audio"))

const Routes = Layer.unwrap(
  Effect.gen(function* runRoutes() {
    const base = normalizeBase(yield* Config.String("BASE_PATH").pipe(Config.withDefault("/")))
    const ssr = yield* gameServer

    const withBase = (url: URL): URL => {
      if (base === "/" || `${url.pathname}/`.startsWith(base)) {
        return url
      }

      const prefixed = new URL(url)
      prefixed.pathname = `${base}${url.pathname.replace(/^\/+/u, "")}`

      return prefixed
    }

    const pages = HttpRouter.add("GET", "*", (request) =>
      Effect.gen(function* runGET() {
        const web = yield* HttpServerRequest.toWeb(request)

        const response = yield* Effect.tryPromise({
          try: (signal) =>
            ssr.handler(new Request(withBase(new URL(web.url)), { signal, method: web.method, headers: web.headers })),
          catch: (cause) => new RenderError({ cause }),
        })

        return HttpServerResponse.fromWeb(response)
      }).pipe(
        Effect.catchTag("RenderError", (failure) =>
          Effect.as(
            Effect.logError("ForkGame render failed", failure.cause),
            HttpServerResponse.text("Unable to render ForkGame.", { status: 500 })
          )
        )
      )
    )

    return Layer.mergeAll(pages, clientFiles(base), base === "/" ? Layer.empty : clientFiles("/"))
  })
)

const Server = Layer.unwrap(
  Effect.gen(function* runServer() {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(4749))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))

    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      Layer.provide(
        NodeHttpServer.layer(() => process.getBuiltinModule("node:http").createServer({ maxHeaderSize: 64 * 1024 }), {
          port,
          host,
        })
      )
    )
  })
)

NodeRuntime.runMain(Layer.launch(Server))
