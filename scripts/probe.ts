// @effect-diagnostics nodeBuiltinImport:off -- Smoke tests observe the raw HTTP wire body before content decoding.
import { request } from "node:http"
import type { Server } from "node:http"

import { Data, Effect, Predicate } from "effect"

class ProbeError extends Data.TaggedError("ProbeError")<{
  readonly path: string
  readonly cause: unknown
}> {}

interface ProbeOptions {
  readonly method?: string
  readonly headers?: Readonly<Record<string, string>>
}

export const loopback = (server: Server) => {
  const address = server.address()

  if (address === null || Predicate.isString(address)) {
    throw new Error("Expected a bound TCP server")
  }

  return `http://127.0.0.1:${address.port}`
}

export const probe = (origin: string, path: string, options: ProbeOptions = {}) =>
  Effect.callback<
    {
      readonly status: number
      readonly headers: Headers
      readonly body: Buffer
    },
    ProbeError
  >((resume, signal) => {
    const fail = (cause: Error) => {
      resume(Effect.fail(new ProbeError({ path, cause })))
    }

    const client = request(origin + path, { ...options, agent: false, signal }, (response) => {
      const parts: Buffer[] = []

      response.on("data", (chunk: Buffer) => {
        parts.push(chunk)
      })

      response.once("error", fail)

      response.once("end", () => {
        const headers = new Headers()

        for (const [key, value] of Object.entries(response.headers)) {
          if (value !== undefined) {
            headers.set(key, Array.isArray(value) ? value.join(", ") : value)
          }
        }

        resume(Effect.succeed({ status: response.statusCode ?? 0, headers, body: Buffer.concat(parts) }))
      })
    })

    client.once("error", fail)
    client.end()
  })
