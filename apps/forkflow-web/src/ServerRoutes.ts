import { createServer } from "node:http"

/**
 * The page route `src/server.ts` serves: every `GET` handed to the SSR web handler `vite build` writes to
 * `dist/server/index.js`, under the server's base path, with the request's abort signal carried into the render. Kept
 * apart from `server.ts`, which only loads the built handler and listens, so the tests serve their pages through this
 * very route on a real socket.
 */
import { Effect, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"

/** A fetch-style SSR handler: what `HtmlServerVite` builds, or `HttpRouter.toWebHandler` over the same pages. */
export type SsrWebHandler = (request: Request) => Promise<Response>

/**
 * The Node server the pages listen on: a `?save=` link carries a whole sealed continuation (about 45 KB) in its
 * request line, past Node's default 16 KB of headers.
 */
export const createPageServer = () => createServer({ maxHeaderSize: 64 * 1024 })

/** `raw` as a base path that starts and ends with `/`. */
export const basePath = (raw: string): string => {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, "")
  return trimmed === "" ? "/" : `/${trimmed}/`
}

/** The SSR handler rejected instead of answering: a bug in the built handler, served as a 500. */
export class SsrHandlerError extends Schema.TaggedError<SsrHandlerError, { readonly brand: unique symbol }>()(
  "SsrHandlerError",
  { message: Schema.String }
) {}

/**
 * Every `GET` the other routes don't take, rendered by `handler`. The handler's routes carry `base`, so a request a
 * reverse proxy stripped it from gets it back.
 *
 * The page request's fiber is interrupted when the client disconnects. `tryPromise` aborts the signal it passes then,
 * and the rewritten `Request` carries that signal into the SSR handler, which stops the render and the guest run it
 * is waiting on (for a `?save=` preview, its child process).
 */
export const pageRoute = (options: { readonly handler: SsrWebHandler; readonly base: string }) => {
  const { base, handler } = options
  const withBase = (url: URL): URL => {
    if (base === "/" || `${url.pathname}/`.startsWith(base)) return url
    const prefixed = new URL(url)
    prefixed.pathname = `${base}${url.pathname.replace(/^\/+/, "")}`
    return prefixed
  }
  return HttpRouter.add("GET", "*", (request) =>
    Effect.gen(function* () {
      const web = yield* HttpServerRequest.toWeb(request)
      const response = yield* Effect.tryPromise({
        try: (signal) =>
          handler(new Request(withBase(new URL(web.url)), { method: web.method, headers: web.headers, signal })),
        catch: (cause) => new SsrHandlerError({ message: String(cause) }),
      })
      return HttpServerResponse.fromWeb(response)
    }).pipe(
      Effect.catchTag("SsrHandlerError", (error) =>
        Effect.as(
          Effect.logError("The SSR handler failed", error.message),
          HttpServerResponse.text("ForkFlow couldn't render this page.", { status: 500 })
        )
      )
    )
  )
}
