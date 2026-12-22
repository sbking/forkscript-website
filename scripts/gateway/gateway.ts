import { Data, Effect, Semaphore, Stream } from "effect"

import { readAgentDocument, readAsset } from "./assets.ts"
import type { GatewayConfig } from "./config.ts"
import type { Mounts } from "./mounts.ts"
import { isAsset, isHtml, isPublicResponse, isPublicRoot, publicHtml, rewriteHead } from "./policy.ts"
import { plain, representations } from "./representations.ts"
import type { Reply } from "./representations.ts"
import { readyPath, resolveRoute, routes } from "./routes.ts"
import type { Route } from "./routes.ts"

class RenderError extends Data.TaggedError("RenderError")<{
  readonly app: string
  readonly cause: unknown
}> {}

const json = (status: number, value: Readonly<Record<string, boolean | number | string>>): Reply => ({
  status,
  headers: new Headers({ "cache-control": "no-store", "content-type": "application/json; charset=utf-8" }),
  body: Buffer.from(JSON.stringify(value)),
})

const methodDenied = (allow: string) => {
  const reply = json(405, { error: "method not allowed" })
  reply.headers.set("allow", allow)

  return reply
}

const getOrHead = (method: string) => method === "GET" || method === "HEAD"

export const createGateway = (config: GatewayConfig, mounts: Mounts, read = readAsset) => {
  const probes = Semaphore.makeUnsafe(1)
  const html = representations(config.htmlCacheBytes)
  const assets = representations(config.assetCacheBytes)

  const render = Effect.fn("Gateway.render")(function* render(route: Route, request: Request) {
    const handler = mounts.get(route.name)
    const failure = (cause: unknown) => new RenderError({ app: route.name, cause })

    if (!handler) {
      return yield* failure("Missing SSR handler")
    }

    const method = request.method === "HEAD" ? "GET" : request.method

    const response = yield* Effect.tryPromise({
      try: (signal) => handler(new Request(request, { method, signal })),
      catch: failure,
    })

    const source = response.body

    const bytes =
      source === null
        ? []
        : yield* Stream.fromReadableStream({
            evaluate: () => source,
            onError: failure,
          }).pipe(Stream.runCollect)

    const headers = new Headers(response.headers)
    headers.delete("content-length")

    let body = Buffer.concat(bytes)

    if (isHtml(headers) && !headers.has("content-encoding")) {
      body = Buffer.from(rewriteHead(body.toString("utf-8"), config.publicOrigin))
      headers.delete("etag")
    }

    return {
      reply: { status: response.status, headers, body },
      shareable: isPublicResponse(response) && body.length > 0,
    }
  })

  const ready = Effect.fn("Gateway.readiness")(function* ready() {
    const results = yield* Effect.forEach(
      routes,
      (route) =>
        Effect.gen(function* checkPage() {
          const request = new Request(new URL(route.base, config.publicOrigin))
          const { reply } = yield* render(route, request)

          return (
            reply.status === 200 &&
            isHtml(reply.headers) &&
            reply.body.includes('id="state"') &&
            reply.body.includes("</head>") &&
            (route.readyMarker === undefined || reply.body.includes(route.readyMarker))
          )
        }),
      { concurrency: 2 }
    )

    const ok = results.every(Boolean)

    return json(ok ? 200 : 503, { ok, mounts: results.filter(Boolean).length })
  })

  const serveAsset = Effect.fn("Gateway.asset")(function* serveAsset(
    request: Request,
    url: URL,
    load: ReturnType<typeof readAsset>
  ) {
    if (!getOrHead(request.method)) {
      return methodDenied("GET, HEAD")
    }

    if (url.search !== "") {
      const reply = yield* load
      reply.headers.set("cache-control", "no-store")

      return yield* assets.serve(request, reply)
    }

    const key = url.pathname
    const cached = assets.get(key)

    if (cached) {
      return yield* assets.serve(request, cached, key)
    }

    const reply = yield* load
    assets.store(key, reply)

    return yield* assets.serve(request, reply, key)
  })

  const servePage = Effect.fn("Gateway.page")(function* servePage(request: Request, url: URL, route: Route) {
    const root = isPublicRoot(request, url, route.base)
    const cached = root ? html.get(route.base) : undefined

    if (cached) {
      return yield* html.serve(request, cached, route.base)
    }

    const { reply, shareable } = yield* render(route, request)

    if (root && shareable) {
      reply.headers.set("cache-control", publicHtml)
      html.store(route.base, reply)

      return yield* html.serve(request, reply, route.base)
    }

    reply.headers.set("cache-control", "no-store")

    return yield* html.serve(request, reply)
  })

  return Effect.fn("Gateway.request")(function* request(input: Request) {
    const url = new URL(input.url)
    const { method } = input

    if (url.pathname === readyPath) {
      if (!getOrHead(method)) {
        return methodDenied("GET, HEAD")
      }

      return yield* ready().pipe(
        probes.withPermits(1),
        Effect.catchTag("RenderError", (error) =>
          Effect.as(Effect.logError("Readiness failed", error), json(503, { ok: false }))
        )
      )
    }

    if (url.pathname === "/forksim/api/health") {
      return getOrHead(method) ? json(200, { ok: true, rustAvailable: false }) : methodDenied("GET, HEAD")
    }

    if (url.pathname === "/forksim/api/run") {
      return method === "POST" ? json(503, { error: "rust runner unavailable on gateway" }) : methodDenied("POST")
    }

    const { route, relative, redirect, document } = resolveRoute(url)

    if (redirect !== undefined) {
      const reply = plain(302, "")
      reply.headers.set("location", redirect)

      return reply
    }

    if (document || isAsset(relative)) {
      const load = document ? readAgentDocument(document) : read(route.name, relative)

      return yield* serveAsset(input, url, load).pipe(
        Effect.catchTag("AssetReadError", (error) =>
          error.reason === "Missing" ? Effect.succeed(plain(404, "Asset not found")) : Effect.fail(error)
        )
      )
    }

    return yield* servePage(input, url, route)
  })
}
