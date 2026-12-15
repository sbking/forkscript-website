// @effect-diagnostics-next-line nodeBuiltinImport:off -- NodeHttpServer.layer requires Node's HTTP server factory.
import { createServer } from "node:http"
import { fileURLToPath } from "node:url"

import { NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node"
import { ByteSize, Config, Effect, Layer, Result, Schema } from "effect"
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
  HttpStaticServer,
} from "effect/http"

import { ApiHealthSchema, ApiReplySchema, SimRan, SimRequestSchema } from "./domain/sim.ts"
import type { ApiReply } from "./domain/sim.ts"
import { RustSimRunner } from "./services/rust-sim-runner.ts"
import * as SimEngineServer from "./services/sim-engine-server.ts"
import { SimEngine } from "./services/sim-engine.ts"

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

const MAX_BODY_BYTES = 64 * 1024

const Ssr = Effect.acquireRelease(
  Effect.promise((): Promise<SsrHandler> => import(serverEntry)),
  (ssr) => Effect.promise(() => ssr.dispose())
)

const encodeReply = Schema.encodeEffect(ApiReplySchema)

const encodeHealth = Schema.encodeEffect(ApiHealthSchema)

const jsonResponse = (
  body: typeof ApiReplySchema.Encoded | typeof ApiHealthSchema.Encoded | { readonly error: string },
  status = 200
) => HttpServerResponse.text(JSON.stringify(body), { status, contentType: "application/json; charset=utf-8" })

const decodeRequestJson = Schema.decodeUnknownEffect(Schema.fromJsonString(SimRequestSchema))

const runRoute = (engine: SimEngine["Service"]) =>
  Effect.gen(function* runPolicy() {
    const request = yield* HttpServerRequest.HttpServerRequest
    const declared = Number(request.headers["content-length"] ?? "NaN")

    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return jsonResponse({ error: `request body over ${MAX_BODY_BYTES} bytes` }, 413)
    }

    const body = yield* request.text.pipe(
      // @effect-diagnostics-next-line unstableApiUsage:off -- This request must cap streamed bodies without a content-length header.
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
      Effect.result
    )

    if (Result.isFailure(body)) {
      return Number.isFinite(declared)
        ? jsonResponse({ error: "unreadable request body" }, 400)
        : jsonResponse({ error: `request body over ${MAX_BODY_BYTES} bytes` }, 413)
    }

    const decoded = yield* decodeRequestJson(body.success).pipe(Effect.result)

    if (Result.isFailure(decoded)) {
      return jsonResponse({ error: "not a simulation request: malformed JSON or the wrong shape" }, 400)
    }

    const reply: ApiReply = yield* engine.run(decoded.success).pipe(
      Effect.match({
        onSuccess: (run): ApiReply => SimRan.make({ run }),
        onFailure: (failure): ApiReply => failure,
      })
    )

    return jsonResponse(yield* encodeReply(reply))
  }).pipe(
    Effect.catchTag("SchemaError", (failure) =>
      Effect.as(
        Effect.logError("A reply didn't encode", failure.message),
        jsonResponse({ error: "reply encoding failed" }, 500)
      )
    )
  )

const healthRoute = (rustAvailable: boolean) =>
  encodeHealth({ ok: true, rustAvailable }).pipe(
    Effect.map((body) => jsonResponse(body)),
    Effect.orDie
  )

const assets = (prefix: string) =>
  HttpStaticServer.layer({
    root: `${clientDir}/assets`,
    prefix,
    cacheControl: "public, max-age=31536000, immutable",
  })

const route = (prefix: string, path: string): `/${string}` => `/${prefix.replace(/^\/+/u, "")}${path}`

const Routes = Layer.unwrap(
  Effect.gen(function* Routes() {
    const base = basePath(yield* Config.String("BASE_PATH").pipe(Config.withDefault("/")))
    const ssr = yield* Ssr
    const engine = yield* SimEngine
    const runner = yield* RustSimRunner

    const withBase = (url: URL): URL => {
      if (base === "/" || `${url.pathname}/`.startsWith(base)) {
        return url
      }

      const prefixed = new URL(url)
      prefixed.pathname = `${base}${url.pathname.replace(/^\/+/u, "")}`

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
            HttpServerResponse.text("forksim couldn't render this page.", { status: 500 })
          )
        )
      )
    )

    const api = (prefix: string) =>
      Layer.mergeAll(
        HttpRouter.add("POST", route(prefix, "api/run"), runRoute(engine)),
        HttpRouter.add("GET", route(prefix, "api/health"), healthRoute(runner.available))
      )

    return Layer.mergeAll(
      pages,
      api(base),
      base === "/" ? Layer.empty : api("/"),
      assets(`${base}assets`),
      base === "/" ? Layer.empty : assets("/assets")
    )
  })
)

const Server = Layer.unwrap(
  Effect.gen(function* Server() {
    const port = yield* Config.Int("PORT").pipe(Config.withDefault(4761))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))

    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      HttpServer.withLogAddress,
      Layer.provide(NodeHttpServer.layer(createServer, { port, host }))
    )
  })
)

const Engine = SimEngineServer.layerServer.pipe(
  Layer.provideMerge(RustSimRunner.layer),
  Layer.provide(NodeServices.layer)
)

NodeRuntime.runMain(Layer.launch(Server.pipe(Layer.provide(Engine))))
