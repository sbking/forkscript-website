import { createServer } from "node:http"
import { fileURLToPath } from "node:url"

/**
 * Serves the built studio: the client's hashed assets (the page bundle, the solver worker, the stylesheet) from
 * `dist/client`, and every page rendered live by the SSR handler `vite build` wrote to `dist/server/index.js`, so each
 * response holds the sheet's solved blueprint from the ForkScript VM.
 *
 *     BASE_PATH=/forkgen/ pnpm --filter @forkscript-website/forkgen-web build
 *     BASE_PATH=/forkgen/ PORT=4751 pnpm --filter @forkscript-website/forkgen-web start
 *
 * `BASE_PATH` must be the one the build used. A reverse proxy may forward requests with or without that prefix.
 */
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Config, Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"

/** What `HtmlServerVite` builds into `dist/server/index.js`: a web handler and its disposal. */
interface SsrHandler {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
}

const isSsrHandler = (module: unknown): module is SsrHandler =>
  typeof module === "object" &&
  module !== null &&
  "handler" in module &&
  typeof module.handler === "function" &&
  "dispose" in module &&
  typeof module.dispose === "function"

const normalizeBase = (raw: string): string => {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, "")
  return trimmed === "" ? "/" : `/${trimmed}/`
}

const clientDir = fileURLToPath(new URL("../dist/client", import.meta.url))
const serverEntry = new URL("../dist/server/index.js", import.meta.url).href

const SsrHandler = Effect.acquireRelease(
  Effect.flatMap(
    Effect.promise((): Promise<unknown> => import(serverEntry)),
    (module) =>
      isSsrHandler(module)
        ? Effect.succeed(module)
        : Effect.die(new Error(`${serverEntry} is not an SSR handler; run the build first`))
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
        // which aborts the signal, which interrupts the render (and the solve it started) inside the SSR handler.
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
      Layer.provide(NodeHttpServer.layer(() => createServer(), { port, host }))
    )
  })
)

NodeRuntime.runMain(Layer.launch(Server))
