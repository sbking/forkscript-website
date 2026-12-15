import { fileURLToPath } from "node:url"

import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Config, Effect, Layer, Predicate } from "effect"
import { HttpRouter, HttpStaticServer } from "effect/http"

import { basePath, createPageServer, pageRoute } from "./server-routes.ts"
import type { SsrWebHandler } from "./server-routes.ts"

interface SsrHandler {
  readonly handler: SsrWebHandler
  readonly dispose: () => Promise<void>
}

const clientDir = fileURLToPath(new URL("../dist/client", import.meta.url))

const serverEntry = new URL("../dist/server/index.js", import.meta.url).href

const isSsrHandler = (mod: unknown): mod is SsrHandler =>
  Predicate.isObjectKeyword(mod) &&
  "handler" in mod &&
  Predicate.isFunction(mod.handler) &&
  "dispose" in mod &&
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

    const pages = pageRoute({ handler: ssr.handler, base })

    return Layer.mergeAll(pages, assets(`${base}assets`), base === "/" ? Layer.empty : assets("/assets"))
  })
)

const Server = Layer.unwrap(
  Effect.gen(function* runServer() {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(4751))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))

    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      Layer.provide(NodeHttpServer.layer(createPageServer, { port, host }))
    )
  })
)

NodeRuntime.runMain(Layer.launch(Server))
