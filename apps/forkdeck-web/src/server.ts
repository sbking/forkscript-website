import { createServer } from "node:http"
import { fileURLToPath } from "node:url"

/**
 * Serves the built table: the client's hashed assets (the page bundle, the VM worker, the stylesheet) from
 * `dist/client`, and every page rendered live by the SSR handler `vite build` wrote to `dist/server/index.js`, so each
 * response holds the puzzle's real first decision and its proof from the ForkScript VM.
 *
 *     BASE_PATH=/forkdeck/ pnpm --filter @forkscript-website/forkdeck-web build
 *     BASE_PATH=/forkdeck/ PORT=4750 pnpm --filter @forkscript-website/forkdeck-web start
 *
 * `BASE_PATH` must be the one the build used. A reverse proxy may forward requests with or without that prefix.
 */
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Config, Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"

/** What `HtmlServerVite` builds into `dist/server/index.js`: a web handler and its disposal. */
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
  { message: Schema.String }
) {}

const clientDir = fileURLToPath(new URL("../dist/client", import.meta.url))
const serverEntry = new URL("../dist/server/index.js", import.meta.url).href

/** Whether the built module exports what `HtmlServerVite` promises: checked at run time, not asserted. */
const isSsrHandler = (mod: unknown): mod is SsrHandler =>
  typeof mod === "object" &&
  mod !== null &&
  "handler" in mod &&
  typeof mod.handler === "function" &&
  "dispose" in mod &&
  typeof mod.dispose === "function"

/** The SSR handler, disposed of with the server. A build that doesn't export one stops the server at startup. */
const Ssr = Effect.acquireRelease(
  Effect.gen(function* () {
    const mod: unknown = yield* Effect.promise(() => import(serverEntry))
    if (!isSsrHandler(mod)) {
      return yield* Effect.die(new Error(`${serverEntry} exports no SSR handler and dispose function`))
    }
    return mod
  }),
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
    // guest run it is waiting on.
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
            HttpServerResponse.text("The table couldn't render this page.", { status: 500 })
          )
        )
      )
    )
    return Layer.mergeAll(pages, assets(`${base}assets`), base === "/" ? Layer.empty : assets("/assets"))
  })
)

const Server = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(4750))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))
    // The SSR handler logs page requests itself.
    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      Layer.provide(NodeHttpServer.layer(createServer, { port, host }))
    )
  })
)

NodeRuntime.runMain(Layer.launch(Server))
