import { fileURLToPath } from "node:url"

import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Config, Effect, Layer, Predicate, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"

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
  { message: Schema.String, cause: Schema.Unknown }
) {}

const clientDir = fileURLToPath(new URL("../dist/client", import.meta.url))

const serverEntry = new URL("../dist/server/index.js", import.meta.url).href

const isSsrHandler = (mod: unknown): mod is SsrHandler =>
  Predicate.hasProperty(mod, "handler") &&
  Predicate.isFunction(mod.handler) &&
  Predicate.hasProperty(mod, "dispose") &&
  Predicate.isFunction(mod.dispose)

const Ssr = Effect.acquireRelease(
  Effect.gen(function* runSsr() {
    const mod: unknown = yield* Effect.promise(() => import(serverEntry))

    if (!isSsrHandler(mod)) {
      return yield* Effect.die(new Error(`${serverEntry} exports no SSR handler and dispose function`))
    }

    return mod
  }),
  (ssr) => Effect.promise(() => ssr.dispose())
)

const assets = (prefix: string) =>
  HttpStaticServer.layer({
    root: `${clientDir}/assets`,
    prefix,
    cacheControl: "public, max-age=31536000, immutable",
  })

const Routes = Layer.unwrap(
  Effect.gen(function* runRoutes() {
    const base = basePath(yield* Config.String("BASE_PATH").pipe(Config.withDefault("/")))
    const ssr = yield* Ssr

    const withBase = (url: URL): URL => {
      if (base === "/" || `${url.pathname}/`.startsWith(base)) {
        return url
      }

      const prefixed = new URL(url)
      prefixed.pathname = `${base}${url.pathname.replace(/^\/+/u, "")}`

      return prefixed
    }

    const pages = HttpRouter.add("GET", "*", (request) =>
      Effect.gen(function* runPages() {
        const web = yield* HttpServerRequest.toWeb(request)

        const response = yield* Effect.tryPromise({
          try: (signal) =>
            ssr.handler(new Request(withBase(new URL(web.url)), { method: web.method, headers: web.headers, signal })),
          catch: (cause) => new SsrHandlerError({ message: String(cause), cause }),
        })

        return HttpServerResponse.fromWeb(response)
      }).pipe(
        Effect.catchTag("SsrHandlerError", (failure) =>
          Effect.as(
            Effect.logError("The SSR handler failed", failure.message),
            HttpServerResponse.text("The table couldn't render this page.", { status: 500 })
          )
        )
      )
    )

    return Layer.mergeAll(pages, assets(`${base}assets`), base === "/" ? Layer.empty : assets("/assets"))
  })
)

const Server = Layer.unwrap(
  Effect.gen(function* runServer() {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(4750))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))

    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      Layer.provide(NodeHttpServer.layer(process.getBuiltinModule("node:http").createServer, { port, host }))
    )
  })
)

NodeRuntime.runMain(Layer.launch(Server))
