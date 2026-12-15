import { Effect, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"

const { createServer } = process.getBuiltinModule("node:http")

export type SsrWebHandler = (request: Request) => Promise<Response>

export const createPageServer = () => createServer({ maxHeaderSize: 64 * 1024 })

export const basePath = (raw: string): string => {
  const trimmed = raw.trim().replaceAll(/^\/+|\/+$/gu, "")

  return trimmed === "" ? "/" : `/${trimmed}/`
}

export class SsrHandlerError extends Schema.TaggedError<SsrHandlerError, { readonly brand: unique symbol }>()(
  "SsrHandlerError",
  { message: Schema.String }
) {}

export const pageRoute = (options: { readonly handler: SsrWebHandler; readonly base: string }) => {
  const { base, handler } = options

  const withBase = (url: URL): URL => {
    if (base === "/" || `${url.pathname}/`.startsWith(base)) {
      return url
    }

    const prefixed = new URL(url)
    prefixed.pathname = `${base}${url.pathname.replace(/^\/+/u, "")}`

    return prefixed
  }

  return HttpRouter.add("GET", "*", (request) =>
    Effect.gen(function* runPageRoute() {
      const web = yield* HttpServerRequest.toWeb(request)

      const response = yield* Effect.tryPromise({
        try: (signal) =>
          handler(new Request(withBase(new URL(web.url)), { method: web.method, headers: web.headers, signal })),
        catch: (cause) => new SsrHandlerError({ message: String(cause) }),
      })

      return HttpServerResponse.fromWeb(response)
    }).pipe(
      Effect.catchTag("SsrHandlerError", (failure) =>
        Effect.as(
          Effect.logError("The SSR handler failed", failure.message),
          HttpServerResponse.text("ForkFlow couldn't render this page.", { status: 500 })
        )
      )
    )
  )
}
