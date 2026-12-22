// @effect-diagnostics nodeBuiltinImport:off -- Loopback integration tests exercise real files, socket shutdown and compressed wire bytes.
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { brotliDecompressSync, gunzipSync } from "node:zlib"

import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, Exit, Fiber, Scope } from "effect"
import { TestClock } from "effect/testing"

import { readAsset } from "../gateway/assets.ts"
import { gatewayConfig } from "../gateway/config.ts"
import type { GatewayConfig } from "../gateway/config.ts"
import { createGateway } from "../gateway/gateway.ts"
import { acquireMounts } from "../gateway/mounts.ts"
import type { LoadApp } from "../gateway/mounts.ts"
import { apps, readyPath, routes } from "../gateway/routes.ts"
import { listen } from "../gateway/server.ts"
import { loopback, probe } from "../probe.ts"

const origin = "https://preview.example"

const settings = gatewayConfig.parse(
  ConfigProvider.fromUnknown({ HOST: "127.0.0.1", PORT: "0", PUBLIC_ORIGIN: origin })
)

const page = (text: string) =>
  `<html><head><title>SSR</title><link href="https://forkscript.com/"></head><body><h2 class="prompt-question">Question</h2><script id="state">${text}</script></body></html>`

const html = (text: string, headers: Record<string, string> = {}) =>
  new Response(text, { headers: { "content-type": "text/html; charset=utf-8", ...headers } })

const fixture =
  (handler: (request: Request) => Promise<Response>, closed: string[] = []): LoadApp =>
  ({ name }) =>
    Promise.resolve({
      handler,
      dispose: () => {
        closed.push(name)

        return Promise.resolve()
      },
    })

const boot = Effect.fnUntraced(function* boot(
  load: LoadApp,
  options: Partial<GatewayConfig> = {},
  read: typeof readAsset = readAsset
) {
  const config = { ...(yield* settings), ...options }
  const mounts = yield* acquireMounts(load)
  const server = yield* listen(config, createGateway(config, mounts, read))

  return { server, url: loopback(server) }
})

const testSite = Effect.fnUntraced(function* testSite(options: Partial<GatewayConfig> = {}) {
  const seen: string[] = []

  const load = fixture((request) => {
    seen.push(`${request.method} ${request.url}`)

    return Promise.resolve(html(request.method === "HEAD" ? "" : page(request.url)))
  })

  const { url } = yield* boot(load, options)

  return { url, seen }
})

describe("HTTP gateway", () => {
  it.effect("serves only the three agent documents from their canonical sources without invoking SSR", () =>
    Effect.gen(function* agentDocs() {
      const { url, seen } = yield* testSite()

      for (const [pathname, source, type] of [
        ["/llms.txt", "scripts/agent-docs/llms.txt", "text/plain"],
        ["/forkcheck/llms.txt", "scripts/agent-docs/forkcheck/llms.txt", "text/plain"],
        ["/forkcheck/SKILL.md", "scripts/agent-docs/forkcheck/SKILL.md", "text/markdown"],
      ] as const) {
        const expected = yield* Effect.promise(() => readFile(new URL(`../../${source}`, import.meta.url)))
        const head = yield* probe(url, pathname, { method: "HEAD" })
        const get = yield* probe(url, pathname)

        for (const reply of [head, get]) {
          assert.strictEqual(reply.status, 200, pathname)
          assert.strictEqual(reply.headers.get("content-type"), `${type}; charset=utf-8`, pathname)
          assert.strictEqual(reply.headers.get("content-length"), String(expected.length), pathname)
          assert.strictEqual(reply.headers.get("cache-control"), "public, max-age=86400", pathname)
          assert.strictEqual(reply.headers.get("x-content-type-options"), "nosniff", pathname)
          assert.strictEqual(reply.headers.get("referrer-policy"), "strict-origin-when-cross-origin", pathname)
        }

        assert.isEmpty(head.body)
        assert.deepStrictEqual(get.body, expected)
        assert.strictEqual(head.headers.get("etag"), get.headers.get("etag"))

        const queried = yield* probe(url, `${pathname}?v=1`)
        assert.strictEqual(queried.headers.get("cache-control"), "no-store")
        assert.deepStrictEqual(queried.body, expected)

        const denied = yield* probe(url, pathname, { method: "POST" })
        assert.strictEqual(denied.status, 405)
        assert.strictEqual(denied.headers.get("allow"), "GET, HEAD")
      }

      assert.isEmpty(seen)
    })
  )

  it.effect("points agents to the standalone ForkCheck repository and skill installer", () =>
    Effect.gen(function* forkCheckLinks() {
      const { url } = yield* testSite()
      const site = yield* probe(url, "/llms.txt")
      const guide = yield* probe(url, "/forkcheck/llms.txt")

      for (const { body } of [site, guide]) {
        assert.include(body.toString(), "(https://github.com/sbking/forkcheck)")
      }

      assert.include(guide.body.toString(), "npx skills add sbking/forkcheck --skill forkcheck")
    })
  )

  it.effect("cold HEAD then GET serves the complete representation on all twelve routes", () =>
    Effect.gen(function* coldHead() {
      const { url, seen } = yield* testSite()

      for (const { base } of routes) {
        const head = yield* probe(url, base, { method: "HEAD" })
        const get = yield* probe(url, base)
        assert.strictEqual(get.status, 200)
        assert.include(get.body.toString(), `id="state">${origin}${base}`, base)
        assert.strictEqual(head.status, 200)
        assert.strictEqual(head.body.length, 0)
        assert.strictEqual(head.headers.get("content-length"), String(get.body.length), base)
        assert.strictEqual(head.headers.get("etag"), get.headers.get("etag"))
        assert.isNotNull(head.headers.get("etag"))
      }

      assert.deepStrictEqual(
        seen,
        routes.map(({ base }) => `GET ${origin}${base}`)
      )
    })
  )

  it.effect("GET then HEAD retains the canonical head, length, validators and Accept-Encoding variation", () =>
    Effect.gen(function* warmHead() {
      const { url, seen } = yield* testSite()
      const get = yield* probe(url, "/", { headers: { host: "untrusted.example" } })
      const head = yield* probe(url, "/", { method: "HEAD" })

      assert.include(get.body.toString(), `href="${origin}/"`)
      assert.notInclude(get.body.toString(), "untrusted.example")
      assert.strictEqual(head.headers.get("content-length"), String(get.body.length))
      assert.strictEqual(head.body.length, 0)
      assert.strictEqual(head.headers.get("vary"), "Accept-Encoding")
      const tag = get.headers.get("etag")
      assert.isNotNull(tag)

      for (const value of [tag, `"other", W/${tag}`, "*"]) {
        const hit = yield* probe(url, "/", { headers: { "if-none-match": value } })
        assert.strictEqual(hit.status, 304)
        assert.strictEqual(hit.headers.get("etag"), tag)
        assert.strictEqual(hit.headers.get("vary"), "Accept-Encoding")
        assert.strictEqual(hit.body.length, 0)
      }

      const miss = yield* probe(url, "/", { headers: { "if-none-match": '"other"' } })
      assert.strictEqual(miss.status, 200)
      assert.lengthOf(seen, 1)
    })
  )

  it.effect("negotiates compressed variants by weight and validates the actual wire representation", () =>
    Effect.gen(function* variants() {
      const { url, seen } = yield* testSite()
      const weights = { "accept-encoding": "br;q=0.1, gzip;q=1.0" }
      const head = yield* probe(url, "/forkgen/", { headers: weights, method: "HEAD" })
      const gzip = yield* probe(url, "/forkgen/", { headers: weights })
      const br = yield* probe(url, "/forkgen/", { headers: { "accept-encoding": "br,gzip" } })
      const identity = yield* probe(url, "/forkgen/")

      assert.strictEqual(head.headers.get("content-encoding"), "gzip")
      assert.strictEqual(head.headers.get("content-length"), String(gzip.body.length))
      assert.strictEqual(gzip.headers.get("content-encoding"), "gzip")
      assert.strictEqual(br.headers.get("content-encoding"), "br")
      assert.deepStrictEqual(gunzipSync(gzip.body), identity.body)
      assert.deepStrictEqual(brotliDecompressSync(br.body), identity.body)
      const tag = gzip.headers.get("etag")
      assert.isNotNull(tag)
      assert.notStrictEqual(tag, br.headers.get("etag"))

      const hit = yield* probe(url, "/forkgen/", { headers: { ...weights, "if-none-match": tag } })
      assert.strictEqual(hit.status, 304)

      const unacceptable = yield* probe(url, "/forkgen/", { headers: { "accept-encoding": "*;q=0" } })
      assert.strictEqual(unacceptable.status, 406)
      assert.lengthOf(seen, 1)
    })
  )

  it.effect("never shares query strings, credentials or private responses with public roots", () =>
    Effect.gen(function* bypass() {
      const { url, seen } = yield* testSite()
      const gallery = yield* probe(url, "/")
      assert.include(gallery.headers.get("cache-control") ?? "", "public")

      for (const pathName of ["/?save=first", "/?save=second", "/?save=first"]) {
        const preview = yield* probe(url, pathName)
        assert.strictEqual(preview.headers.get("cache-control"), "no-store")
        assert.include(preview.body.toString(), pathName)
        assert.isNull(preview.headers.get("etag"))
      }

      yield* probe(url, "/", { headers: { cookie: "preferences=1" } })
      yield* probe(url, "/", { headers: { authorization: "guest" } })
      const root = yield* probe(url, "/")
      assert.deepStrictEqual(root.body, gallery.body)
      assert.lengthOf(seen, 6)

      for (const header of [{ "set-cookie": "id=1" }, { "cache-control": "private" }, { vary: "Accept-Language" }]) {
        let count = 0

        const privateSite = yield* boot(
          fixture(() => {
            count += 1

            return Promise.resolve(html(page(String(count)), header))
          })
        )

        const first = yield* probe(privateSite.url, "/")
        const second = yield* probe(privateSite.url, "/")
        assert.strictEqual(first.headers.get("cache-control"), "no-store")
        assert.notStrictEqual(first.body.toString(), second.body.toString())
      }
    })
  )

  it.effect("leaves a failed render and an empty 200 out of the cache, then recovers", () =>
    Effect.gen(function* retryRender() {
      let attempts = 0

      const { url } = yield* boot(
        fixture(() => {
          attempts += 1

          if (attempts === 1) {
            return Promise.reject(new Error("private renderer detail"))
          }

          return Promise.resolve(html(attempts === 2 ? "" : page("recovered")))
        })
      )

      const first = yield* probe(url, "/")
      assert.strictEqual(first.status, 500)
      assert.notInclude(first.body.toString(), "private renderer detail")
      const second = yield* probe(url, "/")
      assert.strictEqual(second.headers.get("cache-control"), "no-store")
      assert.isNull(second.headers.get("etag"))
      const third = yield* probe(url, "/")
      assert.include(third.body.toString(), "recovered")
      yield* probe(url, "/")
      assert.strictEqual(attempts, 3)
    })
  )

  it.effect("preserves ForkCheck redirect queries, long save links and ForkSim's explicit fallback", () =>
    Effect.gen(function* compatibility() {
      const { url, seen } = yield* testSite()

      for (const from of ["/forkcheck", "/forkcheck/", "/forkcheck/web"]) {
        const redirect = yield* probe(url, `${from}?case=one%2Ftwo&key=a+b`)
        assert.strictEqual(redirect.status, 302)
        assert.strictEqual(redirect.headers.get("location"), "/forkcheck/web/?case=one%2Ftwo&key=a+b")
      }

      const save = yield* probe(url, `/forkflow/?save=${"a".repeat(40_000)}`)
      assert.strictEqual(save.status, 200)
      assert.strictEqual(save.headers.get("cache-control"), "no-store")

      const health = yield* probe(url, "/forksim/api/health")
      assert.strictEqual(health.body.toString(), '{"ok":true,"rustAvailable":false}')
      const run = yield* probe(url, "/forksim/api/run", { method: "POST" })
      assert.strictEqual(run.status, 503)
      const wrong = yield* probe(url, "/forksim/api/run")
      assert.strictEqual(wrong.status, 405)
      assert.strictEqual(wrong.headers.get("allow"), "POST")
      assert.lengthOf(seen, 1)
    })
  )

  it.effect("evicts an older HTML page when compressed variants consume the byte budget", () =>
    Effect.gen(function* byteAccounting() {
      const length = Buffer.byteLength(page(`${origin}/forkgen/`).replace("https://forkscript.com", origin))
      const { url, seen } = yield* testSite({ htmlCacheBytes: 2 * length + 16 })
      yield* probe(url, "/forkgen/")
      yield* probe(url, "/forksim/")
      yield* probe(url, "/forksim/", { headers: { "accept-encoding": "gzip" } })
      yield* probe(url, "/forkgen/")
      assert.deepStrictEqual(seen, [`GET ${origin}/forkgen/`, `GET ${origin}/forksim/`, `GET ${origin}/forkgen/`])
    })
  )

  it.effect("returns a real asset, a 404 for ENOENT, and a 500 for an I/O error without falling through to SSR", () =>
    Effect.gen(function* assetFailures() {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(path.join(tmpdir(), "gateway-assets-"))),
        (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true }))
      )

      yield* Effect.promise(() => mkdir(path.join(root, "assets")))
      yield* Effect.promise(() => writeFile(path.join(root, "assets", "entry-ABcd1234.js"), "let n = 42"))
      yield* Effect.promise(() => symlink("loop.js", path.join(root, "assets", "loop.js")))

      const { url } = yield* boot(
        fixture(() => Promise.resolve(html(page("must not be served")))),
        {},
        (app, relative) => readAsset(app, relative, root)
      )

      const asset = yield* probe(url, "/assets/entry-ABcd1234.js")
      assert.strictEqual(asset.body.toString(), "let n = 42")
      assert.include(asset.headers.get("cache-control") ?? "", "immutable")
      assert.include(asset.headers.get("content-type") ?? "", "application/javascript")
      const etag = asset.headers.get("etag")
      assert.isNotNull(etag)
      const hit = yield* probe(url, "/assets/entry-ABcd1234.js", { headers: { "if-none-match": etag } })
      assert.strictEqual(hit.status, 304)
      yield* Effect.promise(() => writeFile(path.join(root, "assets", "entry-ABcd1234.js"), "changed"))
      const query = yield* probe(url, "/assets/entry-ABcd1234.js?v=2")
      assert.strictEqual(query.headers.get("cache-control"), "no-store")
      assert.isNull(query.headers.get("etag"))
      assert.strictEqual(query.body.toString(), "changed")
      assert.strictEqual((yield* probe(url, "/assets/entry-ABcd1234.js")).body.toString(), "let n = 42")

      const missing = yield* probe(url, "/forkgame/assets/missing.js")
      assert.strictEqual(missing.status, 404)
      const failed = yield* probe(url, "/assets/loop.js")
      assert.strictEqual(failed.status, 500)
      assert.notInclude(failed.body.toString(), root)
    })
  )

  it.effect("probes all handlers for hydration state and rejects blank 200s", () =>
    Effect.gen(function* readiness() {
      const { url, seen } = yield* testSite()
      const good = yield* probe(url, readyPath)
      assert.strictEqual(good.status, 200)
      assert.strictEqual(good.body.toString(), '{"ok":true,"mounts":12}')
      assert.lengthOf(seen, 12)

      const badSite = yield* boot(
        fixture((request) => Promise.resolve(html(request.url.endsWith("/forkgen/") ? "" : page("ready"))))
      )

      const bad = yield* probe(badSite.url, readyPath)
      assert.strictEqual(bad.status, 503)
      assert.strictEqual(bad.body.toString(), '{"ok":false,"mounts":11}')

      const brokenFlow = yield* boot(
        fixture(() => Promise.resolve(html(page("shell").replace("prompt-question", "failure"))))
      )

      const broken = yield* probe(brokenFlow.url, readyPath)
      assert.strictEqual(broken.status, 503)
    })
  )
})

describe("gateway lifetime", () => {
  it.effect("releases earlier imports, including a disposable module with malformed exports", () =>
    Effect.gen(function* partialStartup() {
      const closed: string[] = []

      const load = fixture(() => Promise.resolve(html(page("ok"))), closed)

      const failure = yield* acquireMounts((route) =>
        route.base === "/forkprob/"
          ? Promise.resolve({
              dispose: () => {
                closed.push(route.name)

                return Promise.resolve()
              },
            })
          : load(route)
      ).pipe(Effect.scoped, Effect.flip)

      assert.strictEqual(failure.app, "forkprob-web")
      assert.deepStrictEqual(closed, ["forkprob-web", "forkgame-web", "forkcheck-web"])
    })
  )

  it.effect("unwinds all mounts on bind failure and leaves the existing server running", () =>
    Effect.gen(function* bindFailure() {
      const closed: string[] = []
      const { url } = yield* testSite()
      const port = Number(new URL(url).port)

      const error = yield* boot(
        fixture(() => Promise.resolve(html("duplicate")), closed),
        { port }
      ).pipe(Effect.scoped, Effect.flip)

      assert.propertyVal(error, "port", port)
      assert.deepStrictEqual(closed, apps.map((route) => route.name).toReversed())
      assert.strictEqual((yield* probe(url, "/")).status, 200)
    })
  )

  it.effect("stops accepting, drains the active request, then disposes every mount", () =>
    Effect.gen(function* gracefulDrain() {
      const closed: string[] = []
      const entered = Promise.withResolvers<Request>()
      const release = Promise.withResolvers<Response>()
      const scope = yield* Scope.fork(yield* Effect.scope)

      const { url, server } = yield* boot(
        fixture((request) => {
          entered.resolve(request)

          return release.promise
        }, closed)
      ).pipe(Scope.provide(scope))

      const response = yield* Effect.forkChild(probe(url, "/"))
      const request = yield* Effect.promise(() => entered.promise)
      const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void), { startImmediately: true })
      assert.isFalse(server.listening)
      assert.isFalse(request.signal.aborted)
      assert.isEmpty(closed)
      release.resolve(html(page("finished")))
      const reply = yield* Fiber.join(response)
      yield* Fiber.join(closing)
      assert.include(reply.body.toString(), "finished")
      assert.lengthOf(closed, 11)
      assert.strictEqual(new Set(closed).size, 11)
    })
  )

  it.effect("force-closes only after the drain deadline and interrupts the render before disposal", () =>
    Effect.gen(function* forceDrain() {
      const entered = Promise.withResolvers<Request>()
      const scope = yield* Scope.fork(yield* Effect.scope)
      const closed: string[] = []

      const { url } = yield* boot(
        fixture((request) => {
          entered.resolve(request)

          return Promise.withResolvers<Response>().promise
        }, closed),
        { drainTimeoutMs: 500 }
      ).pipe(Scope.provide(scope))

      const response = yield* Effect.forkChild(Effect.flip(probe(url, "/")))
      const request = yield* Effect.promise(() => entered.promise)
      const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void), { startImmediately: true })
      yield* TestClock.adjust(499)
      assert.isFalse(request.signal.aborted)
      assert.isEmpty(closed)
      yield* TestClock.adjust(1)
      yield* Fiber.join(closing)
      assert.isTrue(request.signal.aborted)
      assert.lengthOf(closed, 11)
      yield* Fiber.join(response)
    })
  )

  it.effect("disconnect interrupts the handler and leaves the next GET unpoisoned", () =>
    Effect.gen(function* disconnect() {
      const entered = Promise.withResolvers<Request>()
      const aborted = Promise.withResolvers<boolean>()
      let calls = 0

      const { url } = yield* boot(
        fixture((request) => {
          calls += 1

          if (calls > 1) {
            return Promise.resolve(html(page("second")))
          }

          request.signal.addEventListener("abort", () => {
            aborted.resolve(true)
          })
          entered.resolve(request)

          return Promise.withResolvers<Response>().promise
        })
      )

      const response = yield* Effect.forkChild(probe(url, "/"))
      yield* Effect.promise(() => entered.promise)
      yield* Fiber.interrupt(response)
      yield* Effect.promise(() => aborted.promise)
      const next = yield* probe(url, "/")
      assert.include(next.body.toString(), "second")
    })
  )

  it.effect("cancels a response stream that stalls after the handler returns headers", () =>
    Effect.gen(function* bodyDeadline() {
      const started = Promise.withResolvers<boolean>()
      const cancelled = Promise.withResolvers<boolean>()

      const { url } = yield* boot(
        fixture(() =>
          Promise.resolve(
            new Response(
              new ReadableStream<Uint8Array>({
                pull() {
                  started.resolve(true)
                },
                cancel() {
                  cancelled.resolve(true)
                },
              })
            )
          )
        ),
        { requestTimeoutMs: 1000 }
      )

      const response = yield* Effect.forkChild(probe(url, "/"))
      yield* Effect.promise(() => started.promise)
      yield* TestClock.adjust(1000)
      const reply = yield* Fiber.join(response)
      assert.strictEqual(reply.status, 504)
      yield* Effect.promise(() => cancelled.promise)
    })
  )

  it.effect("aborts a stuck render at the configured request deadline", () =>
    Effect.gen(function* requestDeadline() {
      const entered = Promise.withResolvers<Request>()

      const { url } = yield* boot(
        fixture((request) => {
          entered.resolve(request)

          return Promise.withResolvers<Response>().promise
        }),
        { requestTimeoutMs: 1000 }
      )

      const response = yield* Effect.forkChild(probe(url, "/"))
      const request = yield* Effect.promise(() => entered.promise)
      yield* TestClock.adjust(1000)
      const reply = yield* Fiber.join(response)
      assert.strictEqual(reply.status, 504)
      assert.isTrue(request.signal.aborted)
    })
  )
})
