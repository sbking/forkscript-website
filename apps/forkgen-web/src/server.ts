import { fileURLToPath } from "node:url"

import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Config, Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"

interface SsrHandler {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
}

const { createServer } = process.getBuiltinModule("node:http")

const normalizeBase = (raw: string): string => {
  const trimmed = raw.trim().replaceAll(/^\/+|\/+$/gu, "")

  return trimmed === "" ? "/" : `/${trimmed}/`
}

const clientDir = fileURLToPath(new URL("../dist/client", import.meta.url))

const serverEntry = new URL("../dist/server/index.js", import.meta.url).href

const acquireServer = Effect.acquireRelease(
  Effect.promise((): Promise<SsrHandler> => import(serverEntry)),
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
    const base = normalizeBase(yield* Config.String("BASE_PATH").pipe(Config.withDefault("/")))
    const ssr = yield* acquireServer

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
  Effect.gen(function* runServer() {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(4751))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))

    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      Layer.provide(NodeHttpServer.layer(createServer, { port, host }))
    )
  })
)

NodeRuntime.runMain(Layer.launch(Server))
