// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createServer } from "node:http"
import { fileURLToPath } from "node:url"

/**
 * Serves the built site: the client's hashed assets (the page bundle, the VM worker, the stylesheet) from
 * `dist/client`, and every page rendered live by the SSR handler `vite build` wrote to `dist/server/index.js`, so each
 * response holds what the ForkScript VM reported for it.
 *
 *     BASE_PATH=/forkstory/ pnpm --filter @forkscript-website/forkstory-web build
 *     BASE_PATH=/forkstory/ PORT=4751 pnpm --filter @forkscript-website/forkstory-web start
 *
 * `BASE_PATH` must be the one the build used. A reverse proxy may forward requests with or without that prefix.
 */
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Config, Data, Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"

/** What `HtmlServerVite` builds into `dist/server/index.js`: a web handler and its disposal. */
interface SsrHandler {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
}

class SsrEntryError extends Data.TaggedError("SsrEntryError")<{ readonly message: string }> {}

const normalizeBase = (raw: string): string => {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, "")
  return trimmed === "" ? "/" : `/${trimmed}/`
}

const clientDir = fileURLToPath(new URL("../dist/client", import.meta.url))
const serverEntry = new URL("../dist/server/index.js", import.meta.url).href

const isSsrHandler = (module: unknown): module is SsrHandler =>
  typeof module === "object" &&
  module !== null &&
  "handler" in module &&
  typeof module.handler === "function" &&
  "dispose" in module &&
  typeof module.dispose === "function"

/** The built handler, checked for its shape, and disposed when the server stops. */
const SsrHandler = Effect.acquireRelease(
  Effect.tryPromise({
    try: (): Promise<unknown> => import(serverEntry),
    catch: () => new SsrEntryError({ message: "Couldn't load dist/server/index.js; run the build first" }),
  }).pipe(
    Effect.filterOrFail(
      isSsrHandler,
      () => new SsrEntryError({ message: "dist/server/index.js exported no SSR handler" })
    )
  ),
  (ssr) => Effect.promise(() => ssr.dispose())
)

const Routes = Layer.unwrap(
  Effect.gen(function* () {
    const base = normalizeBase(yield* Config.String("BASE_PATH").pipe(Config.withDefault("/")))
    const ssr = yield* SsrHandler
    // The handler's routes carry the base; a request a proxy stripped it from gets it back.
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
    const pages = HttpRouter.add("GET", "*", (request) =>
      Effect.gen(function* () {
        const web = yield* HttpServerRequest.toWeb(request)
        // The rewritten request carries this fiber's abort signal: a client that disconnects interrupts this fiber,
        // which aborts the signal, which interrupts the render (and any guest it started) inside the SSR handler.
        const response = yield* Effect.promise((signal) =>
          ssr.handler(new Request(new Request(withBase(new URL(web.url)), web), { signal }))
        )
        return HttpServerResponse.fromWeb(response)
      })
    )
    return Layer.mergeAll(pages, assets(`${base}assets`), base === "/" ? Layer.empty : assets("/assets"))
  })
)

const Server = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(4751))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))
    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      // A `?save=` bookmark travels in the URL and runs to tens of kilobytes; leave room for it.
      Layer.provide(NodeHttpServer.layer(() => createServer({ maxHeaderSize: 128 * 1024 }), { port, host }))
    )
  })
)

NodeRuntime.runMain(Layer.launch(Server))
