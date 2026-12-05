import { fileURLToPath } from "node:url"

/**
 * Serves the built table: the client's hashed assets (the page bundle, the VM worker, the stylesheet) from
 * `dist/client`, and every page rendered live by the SSR handler `vite build` wrote to `dist/server/index.js`, so each
 * response holds the workflow's real first paused decision, its ledger and its source line from the ForkScript VM.
 *
 *     BASE_PATH=/forkflow/ pnpm --filter @forkscript-website/forkflow-web build
 *     BASE_PATH=/forkflow/ PORT=4751 pnpm --filter @forkscript-website/forkflow-web start
 *
 * `BASE_PATH` must be the one the build used. A reverse proxy may forward requests with or without that prefix.
 */
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Config, Effect, Layer } from "effect"
import { HttpRouter, HttpStaticServer } from "effect/http"

import { basePath, createPageServer, pageRoute, type SsrWebHandler } from "./ServerRoutes.ts"

/** What `HtmlServerVite` builds into `dist/server/index.js`: a web handler and its disposal. */
interface SsrHandler {
  readonly handler: SsrWebHandler
  readonly dispose: () => Promise<void>
}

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
    const assets = (prefix: string) =>
      HttpStaticServer.layer({
        root: `${clientDir}/assets`,
        prefix,
        cacheControl: "public, max-age=31536000, immutable",
      })
    // Every page, with the request's abort signal carried into the render (see `ServerRoutes.ts`).
    const pages = pageRoute({ handler: ssr.handler, base })
    return Layer.mergeAll(pages, assets(`${base}assets`), base === "/" ? Layer.empty : assets("/assets"))
  })
)

const Server = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(4751))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))
    // The SSR handler logs page requests itself.
    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      Layer.provide(NodeHttpServer.layer(createPageServer, { port, host }))
    )
  })
)

NodeRuntime.runMain(Layer.launch(Server))
