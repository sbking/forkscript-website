// @effect-diagnostics nodeBuiltinImport:off -- This is the Node HTTP adapter and owns sockets and request streams.
import { createServer } from "node:http"
import type { IncomingMessage, Server, ServerResponse } from "node:http"
import { Readable } from "node:stream"

import { Cause, ConfigProvider, Data, Effect, FiberSet } from "effect"

import { gatewayConfig } from "./config.ts"
import type { GatewayConfig } from "./config.ts"
import { createGateway } from "./gateway.ts"
import { acquireMounts } from "./mounts.ts"
import { plain } from "./representations.ts"
import type { Reply } from "./representations.ts"

const saveLinkHeaderBudget = 64 * 1024

class ListenError extends Data.TaggedError("ListenError")<{
  readonly host: string
  readonly port: number
  readonly cause: unknown
}> {}

const toWeb = (req: IncomingMessage, origin: string): Request | undefined => {
  const target = req.url ?? "/"

  if (!target.startsWith("/") || target.startsWith("//")) {
    return undefined
  }

  const headers = new Headers()

  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) {
      headers.set(name, Array.isArray(value) ? value.join(", ") : value)
    }
  }

  headers.set("host", new URL(origin).host)

  const method = req.method ?? "GET"
  const url = origin + target

  if (method === "GET" || method === "HEAD") {
    return new Request(url, { method, headers })
  }

  return new Request(url, { method, headers, body: Readable.toWeb(req), duplex: "half" })
}

const send = (req: IncomingMessage, res: ServerResponse, reply: Reply) => {
  if (res.writableEnded || res.destroyed) {
    return
  }

  if (res.headersSent) {
    res.destroy()

    return
  }

  const { status, headers, body } = reply

  for (const [name, value] of headers) {
    if (name !== "set-cookie") {
      res.setHeader(name, value)
    }
  }

  if (headers.has("set-cookie")) {
    res.setHeader("set-cookie", headers.getSetCookie())
  }

  res.writeHead(status)
  res.end(req.method === "HEAD" ? undefined : body)
}

const handle = (
  config: GatewayConfig,
  dispatch: ReturnType<typeof createGateway>,
  req: IncomingMessage,
  res: ServerResponse
) =>
  Effect.gen(function* handleRequest() {
    const input = toWeb(req, config.publicOrigin)

    const reply = input
      ? yield* dispatch(input).pipe(
          Effect.timeoutOrElse({
            duration: config.requestTimeoutMs,
            orElse: () => Effect.succeed(plain(504, "Gateway timeout")),
          })
        )
      : plain(400, "Invalid request target")

    send(req, res, reply)
  }).pipe(
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : Effect.andThen(
            Effect.logError("Gateway request failed", cause),
            Effect.sync(() => {
              send(req, res, plain(500, "Gateway request failed"))
            })
          )
    ),
    Effect.ensuring(
      Effect.sync(() => {
        req.resume()
      })
    )
  )

const drain = (server: Server, timeout: number) =>
  Effect.callback<"drained">((resume) => {
    server.close(() => {
      resume(Effect.succeed("drained"))
    })
  }).pipe(
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () =>
        Effect.sync(() => {
          server.closeAllConnections()
        }),
    })
  )

export const listen = Effect.fn("Gateway.listen")(function* listen(
  config: GatewayConfig,
  dispatch: ReturnType<typeof createGateway>
) {
  const { port, host } = config
  const run = yield* FiberSet.makeRuntime()

  const open = Effect.callback<Server, ListenError>((resume) => {
    const server = createServer(
      { maxHeaderSize: saveLinkHeaderBudget, requestTimeout: config.requestTimeoutMs },
      (req, res) => {
        const controller = new AbortController()

        res.once("close", () => {
          if (!res.writableFinished) {
            controller.abort()
          }
        })

        run(handle(config, dispatch, req, res), { signal: controller.signal })
      }
    )

    const failed = (cause: Error) => {
      resume(Effect.fail(new ListenError({ host, port, cause })))
    }

    server.once("error", failed)

    server.listen(port, host, () => {
      server.off("error", failed)
      resume(Effect.succeed(server))
    })
  })

  return yield* Effect.acquireRelease(open, (server) => drain(server, config.drainTimeoutMs))
})

const termination = Effect.callback<NodeJS.Signals>((resume) => {
  const stop = (signal: NodeJS.Signals) => {
    process.off("SIGINT", stop)
    process.off("SIGTERM", stop)
    resume(Effect.succeed(signal))
  }

  process.once("SIGINT", stop)
  process.once("SIGTERM", stop)

  return Effect.sync(() => {
    process.off("SIGINT", stop)
    process.off("SIGTERM", stop)
  })
})

export const main = Effect.gen(function* serve() {
  const config = yield* gatewayConfig.parse(ConfigProvider.fromEnv({ preserveEmptyStrings: true }))
  const mounts = yield* acquireMounts()
  const server = yield* listen(config, createGateway(config, mounts))
  const address = server.address()

  yield* Effect.logInfo("SSR gateway listening", { address, origin: config.publicOrigin, mounts: mounts.size })
  yield* termination
}).pipe(Effect.scoped)
