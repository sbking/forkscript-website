import { createServer } from "node:http"
import { fileURLToPath } from "node:url"

/**
 * Serves the built console: the client's hashed assets from `dist/client`, every page rendered by the SSR handler
 * `vite build` wrote to `dist/server/index.js`, and the simulation API the browser's Rust Native mode posts to.
 *
 *     BASE_PATH=/forksim/ pnpm build
 *     BASE_PATH=/forksim/ PORT=0 node src/server.ts
 *
 * `BASE_PATH` must be the one the build used. A reverse proxy may forward requests with or without that prefix.
 *
 * - `POST {base}api/run` decodes a `SimRequest`, runs it on the Rust VM (`forksim-rust-runner`, found through
 *   `FORKSIM_RUST_RUNNER`, `CARGO_TARGET_DIR` or the app's own release build), and answers the encoded run or failure.
 *   An edited policy runs only in that isolated child process: without the binary, or when it breaks, the reply is a
 *   typed `SimFailed`, never an in-process run. A bundled template falls back to the server's TypeScript VM. A client
 *   that disconnects interrupts the request's fiber, which kills the runner process.
 * - `GET {base}api/health` answers whether the Rust runner is available.
 */
import { NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node"
import { ByteSize, Config, Effect, Layer, Schema } from "effect"
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
  HttpStaticServer,
} from "effect/http"

import { ApiHealth, ApiReply, SimRequest } from "./domain/Sim.ts"
import { RustSimRunner } from "./services/RustSimRunner.ts"
import { SimEngine } from "./services/SimEngine.ts"
import * as SimEngineServer from "./services/SimEngineServer.ts"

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

/** The largest request body the API reads: a policy is a few kilobytes. */
const MAX_BODY_BYTES = 64 * 1024

/** The SSR handler, disposed of with the server. */
const Ssr = Effect.acquireRelease(
  Effect.promise((): Promise<SsrHandler> => import(serverEntry)),
  (ssr) => Effect.promise(() => ssr.dispose())
)

const encodeReply = Schema.encodeEffect(ApiReply)
const encodeHealth = Schema.encodeEffect(ApiHealth)

const jsonResponse = (body: unknown, status = 200) =>
  HttpServerResponse.text(JSON.stringify(body), { status, contentType: "application/json; charset=utf-8" })

/** A request body's text, parsed as JSON and decoded as a `SimRequest` in one step. */
const decodeRequestJson = Schema.decodeUnknownEffect(Schema.fromJsonString(SimRequest))

/**
 * `POST api/run`: one simulation. The body is read as bytes under the size cap first (a body over the cap is a 413,
 * and nothing else is), then parsed and Schema-decoded as one step (malformed JSON or a body that isn't a
 * `SimRequest` is a 400). The reply is Schema-encoded.
 */
const runRoute = (engine: SimEngine["Service"]) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    const declared = Number(request.headers["content-length"] ?? "NaN")
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return jsonResponse({ error: `request body over ${MAX_BODY_BYTES} bytes` }, 413)
    }
    const body = yield* request.text.pipe(
      // A body without a `content-length` (chunked) is cut off at the same size while it is read.
      // @effect-diagnostics-next-line unstableApiUsage:off
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
      Effect.result
    )
    if (body._tag === "Failure") {
      // With a declared length under the cap the read can't have overflowed: the body itself was unreadable.
      return Number.isFinite(declared)
        ? jsonResponse({ error: "unreadable request body" }, 400)
        : jsonResponse({ error: `request body over ${MAX_BODY_BYTES} bytes` }, 413)
    }
    const decoded = yield* decodeRequestJson(body.success).pipe(Effect.result)
    if (decoded._tag === "Failure") {
      return jsonResponse({ error: "not a simulation request: malformed JSON or the wrong shape" }, 400)
    }
    // Interrupting this fiber (the client went away) interrupts the run, which kills the runner process.
    const reply: ApiReply = yield* engine.run(decoded.success).pipe(
      Effect.match({
        onSuccess: (run): ApiReply => ({ _tag: "SimRan", run }),
        onFailure: (failure): ApiReply => failure,
      })
    )
    return jsonResponse(yield* encodeReply(reply))
  }).pipe(
    Effect.catchTag("SchemaError", (error) =>
      Effect.as(
        Effect.logError("A reply didn't encode", error.message),
        jsonResponse({ error: "reply encoding failed" }, 500)
      )
    )
  )

const healthRoute = (rustAvailable: boolean) =>
  encodeHealth({ ok: true, rustAvailable }).pipe(
    Effect.map((body) => jsonResponse(body)),
    Effect.orDie
  )

const Routes = Layer.unwrap(
  Effect.gen(function* () {
    const base = basePath(yield* Config.String("BASE_PATH").pipe(Config.withDefault("/")))
    const ssr = yield* Ssr
    const engine = yield* SimEngine
    const runner = yield* RustSimRunner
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
    // simulation it is waiting on.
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
            HttpServerResponse.text("forksim couldn't render this page.", { status: 500 })
          )
        )
      )
    )
    const route = (prefix: string, path: string): `/${string}` => `/${prefix.replace(/^\/+/, "")}${path}`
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
  Effect.gen(function* () {
    // `PORT=0` asks the OS for a free port; the server logs the address it bound.
    const port = yield* Config.Int("PORT").pipe(Config.withDefault(4761))
    const host = yield* Config.String("HOST").pipe(Config.withDefault("127.0.0.1"))
    // The SSR handler logs page requests itself.
    return HttpRouter.serve(Routes, { disableLogger: true }).pipe(
      HttpServer.withLogAddress,
      Layer.provide(NodeHttpServer.layer(createServer, { port, host }))
    )
  })
)

/** The engine every API run and the health check share: one Rust runner, resolved once at start-up. */
const Engine = SimEngineServer.layerServer.pipe(
  Layer.provideMerge(RustSimRunner.layer),
  Layer.provide(NodeServices.layer)
)

NodeRuntime.runMain(Layer.launch(Server.pipe(Layer.provide(Engine))))
