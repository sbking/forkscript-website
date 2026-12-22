import { readyPath, resolveRoute, routes } from "../../scripts/gateway/routes.ts"
import { listInvoices } from "./invoices.ts"
import { domain, indexRequest, visitorKey } from "./routing.ts"

export { Workbench } from "./alchemy-workbench.ts"

interface Bindings {
  readonly ASSETS: Fetcher
  readonly INVOICES: R2Bucket
  readonly WORKBENCH_DO: DurableObjectNamespace
  readonly WORKBENCH_KEY: string
  readonly WORKBENCH_LIMIT: RateLimit
}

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

const alchemyApi = async (request: Request, env: Bindings, path: string) => {
  if (path === "health" || path === "invoices") {
    if (request.method !== "GET") {
      return methodDenied("GET")
    }

    if (path === "invoices") {
      return await listInvoices(env.INVOICES)
    }

    return Response.json({
      ok: true,
      backend: "cloudflare-do-r2",
      package: "@forkscript/alchemy@0.2.0",
      capabilities: [
        "R2.ReadBucket(Invoices)",
        "DO.SQLite(CheckpointStore)",
        "DO.Alarm(WakeScheduler)",
        "HMAC.Webhook",
      ],
    })
  }

  const hook = /^webhooks\/(?<session>[^/]+)\/(?:webhooks\/)?[^/]+$/u.exec(path)
  const tree = /^roots\/[^/]+\/tree$/u.test(path)
  const checkpoint = /^checkpoints\/[^/]+\/(?:resume|fork|fail|abort)$/u.test(path)

  if (!hook && !tree && !checkpoint && path !== "run") {
    return Response.json({ error: "not found" }, { status: 404 })
  }

  const method = tree ? "GET" : "POST"

  if (request.method !== method) {
    return methodDenied(method)
  }

  const session = hook ? hook.groups?.session : request.headers.get("x-alchemy-session")

  if (session === null || session === undefined || !/^[a-zA-Z0-9_-]{8,64}$/u.test(session)) {
    return Response.json({ error: "invalid session" }, { status: 400 })
  }

  const runsGuestCode = !tree

  if (runsGuestCode) {
    const { success } = await env.WORKBENCH_LIMIT.limit({ key: visitorKey(request) })

    if (!success) {
      return Response.json(
        { error: "Too many runs. Try again in a minute." },
        { status: 429, headers: { "retry-after": "60" } }
      )
    }
  }

  const namespace = env.WORKBENCH_DO

  return await namespace.get(namespace.idFromName(session)).fetch(request)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const { pathname, search } = url

    if (domain.aliases.includes(url.hostname)) {
      return respond(request, redirect(`https://${domain.name}${pathname}${search}`, 301))
    }

    if (pathname.startsWith("/alchemy/api/")) {
      try {
        return respond(request, await alchemyApi(request, env, pathname.slice("/alchemy/api/".length)))
      } catch {
        return respond(request, Response.json({ error: "workbench unavailable" }, { status: 500 }))
      }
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
} satisfies ExportedHandler<Bindings>
