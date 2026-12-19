import { readyPath, resolveRoute, routes } from "../../scripts/gateway/routes.ts"
import { domain, indexRequest } from "./routing.ts"

const htmlCache = "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400"

const assetCache = "public, max-age=31536000, immutable"

const respond = (request: Request, response: Response, cache = "no-store", contentType?: string) => {
  const headers = new Headers(response.headers)

  if (contentType !== undefined && (response.ok || response.status === 304)) {
    headers.set("content-type", contentType)
  }

  headers.set("cache-control", cache)
  headers.set("x-content-type-options", "nosniff")
  headers.set("referrer-policy", "strict-origin-when-cross-origin")

  return new Response(request.method === "HEAD" ? null : response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  })
}

const methodDenied = (allow: string) =>
  Response.json({ error: "method not allowed" }, { status: 405, headers: { allow } })

const redirect = (location: string, status: number) => new Response(null, { status, headers: { location } })

const cachePolicy = (request: Request, page: boolean, relative: string) => {
  if (page) {
    return request.headers.has("cookie") || request.headers.has("authorization") ? "no-store" : htmlCache
  }

  return /^(?:assets|audio|fonts|og)\//u.test(relative) ? assetCache : "public, max-age=86400"
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const { pathname, search } = url

    if (domain.aliases.includes(url.hostname)) {
      return respond(request, redirect(`https://${domain.name}${pathname}${search}`, 301))
    }

    if (pathname === "/forksim/api/run") {
      const reply =
        request.method === "POST"
          ? Response.json({ error: "rust runner unavailable on gateway" }, { status: 503 })
          : methodDenied("POST")

      return respond(request, reply)
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return respond(request, methodDenied("GET, HEAD"))
    }

    if (pathname === readyPath) {
      return respond(request, Response.json({ ok: true, mounts: routes.length }))
    }

    if (pathname === "/forksim/api/health") {
      return respond(request, Response.json({ ok: true, rustAvailable: false }))
    }

    const { route, relative, redirect: target, document } = resolveRoute(url)

    if (target !== undefined) {
      return respond(request, redirect(target, 302))
    }

    const page = pathname === route.base
    const response = await env.ASSETS.fetch(page ? indexRequest(request) : request)

    const cache =
      search === "" && (response.ok || response.status === 304) ? cachePolicy(request, page, relative) : "no-store"

    return respond(request, response, cache, document?.contentType)
  },
} satisfies ExportedHandler<{ readonly ASSETS: Fetcher }>
