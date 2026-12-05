// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createServer } from "node:http"
import { fileURLToPath } from "node:url"

/**
 * Serves the built monograph: the client's hashed assets from `dist/client`, and every page rendered by the SSR handler
 * `vite build` wrote to `dist/server/index.js`, so each response holds the real posterior for its URL.
 *
 *     BASE_PATH=/forkprob/ pnpm build
 *     BASE_PATH=/forkprob/ PORT=0 node src/server.ts
 *
 * `BASE_PATH` must be the one the build used. A reverse proxy may forward requests with or without that prefix.
 */
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Config, Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"

interface SsrHandler {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
}

const basePath = (raw: string): string => {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, "")
  return trimmed === "" ? "/" : `/${trimmed}/`
}

/** The SSR handler rejected instead of answering: a bug in the built handler, served as a 500. */
class SsrHandlerError extends Schema.TaggedError<SsrHandlerError, { readonly brand: unique symbol }>()(
  "SsrHandlerError",
  {
    message: Schema.String,
  }
) {}

const clientDir = fileURLToPath(new URL("../dist/client", import.meta.url))
const serverEntry = new URL("../dist/server/index.js", import.meta.url).href

/** The SSR handler, disposed of with the server. */
const Ssr = Effect.acquireRelease(
  Effect.promise((): Promise<SsrHandler> => import(serverEntry)),
  (ssr) => Effect.promise(() => ssr.dispose())
)

const Routes = Layer.unwrap(
  Effect.gen(function* () {
    const base = basePath(yield* Config.String("BASE_PATH").pipe(Config.withDefault("/")))
    const ssr = yield* Ssr
    // The handler's routes carry the base, so a request the proxy stripped it from gets it back.
    const withBase = (url: URL): URL => {
      if (base === "/" || `${url.pathname}/`.startsWith(base)) return url
      const prefixed = new URL(url)
      prefixed.pathname = `${base}${url.pathname.replace(/^\/+/, "")}`
      return prefixed
    }
    const assets = (prefix: string) =>
      HttpStaticServer.layer({
        root: `${clientDir}/assets`,
        prefix,
        cacheControl: "public, max-age=31536000, immutable",
      })
    // The page request's fiber is interrupted when the client disconnects. `tryPromise` aborts the signal it passes
    // then, and the rewritten `Request` carries that signal into the SSR handler, which stops the render and the
    // inference runs it is waiting on.
    const pages = HttpRouter.add("GET", "*", (request) =>
      Effect.gen(function* () {
        const web = yield* HttpServerRequest.toWeb(request)
        const response = yield* Effect.tryPromise({
          try: (signal) =>
            ssr.handler(new Request(withBase(new URL(web.url)), { method: web.method, headers: web.headers, signal })),
          catch: (cause) => new SsrHandlerError({ message: String(cause) }),
        })
        return HttpServerResponse.fromWeb(response)
      }).pipe(
        Effect.catchTag("SsrHandlerError", (error) =>
          Effect.as(
            Effect.logError("The SSR handler failed", error.message),
            HttpServerResponse.text("forkprob couldn't render this page.", { status: 500 })
          )
        )
      )
    )
    return Layer.mergeAll(pages, assets(`${base}assets`), base === "/" ? Layer.empty : assets("/assets"))
  })
)

const Server = Layer.unwrap(
  Effect.gen(function* () {
    // `PORT=0` asks the OS for a free port; the server logs the address it bound.
    const port = yield* Config.Int("PORT").pipe(Config.withDefault(4757))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))
    // The SSR handler logs page requests itself.
    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      HttpServer.withLogAddress,
      Layer.provide(NodeHttpServer.layer(createServer, { port, host }))
    )
  })
)

NodeRuntime.runMain(Layer.launch(Server))
