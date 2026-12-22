import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect } from "effect"

import { ByteLru } from "../gateway/cache.ts"
import { gatewayConfig } from "../gateway/config.ts"
import { assetCacheControl, negotiateEncoding, rewriteHead } from "../gateway/policy.ts"
import { alchemy, apps, assetBase, gallery, resolveRoute, routes } from "../gateway/routes.ts"

const read = (env: Readonly<Record<string, string>>) =>
  gatewayConfig.parse(ConfigProvider.fromUnknown(env, { preserveEmptyStrings: true }))

describe("gateway config", () => {
  it.effect("sets bounded defaults and accepts an ephemeral port and disabled caches", () =>
    Effect.gen(function* configDefaults() {
      const defaults = yield* read({})

      assert.deepStrictEqual(defaults, {
        host: "127.0.0.1",
        port: 4748,
        publicOrigin: "https://forkscript.com",
        htmlCacheBytes: 8_388_608,
        assetCacheBytes: 33_554_432,
        requestTimeoutMs: 15_000,
        drainTimeoutMs: 5000,
      })

      const custom = yield* read({
        HOST: "::1",
        PORT: "0",
        PUBLIC_ORIGIN: "https://Preview.example:443/",
        ASSET_CACHE_BYTES: "0",
        HTML_CACHE_BYTES: "32",
        REQUEST_TIMEOUT_MS: "500",
        DRAIN_TIMEOUT_MS: "90",
      })

      assert.deepStrictEqual(custom, {
        host: "::1",
        port: 0,
        publicOrigin: "https://preview.example",
        assetCacheBytes: 0,
        htmlCacheBytes: 32,
        requestTimeoutMs: 500,
        drainTimeoutMs: 90,
      })
    })
  )

  it.effect("rejects malformed bind addresses, unsafe origins, invalid byte budgets and timer overflows", () =>
    Effect.gen(function* rejectBadConfig() {
      for (const [name, raw] of [
        ["PORT", "-1"],
        ["PORT", "65536"],
        ["PORT", "1.2"],
        ["PORT", "NaN"],
        ["HOST", ""],
        ["HOST", "a:8080"],
        ["HOST", "http://host"],
        ["HOST", "two words"],
        ["HOST", "999.0.0.0"],
        ["HOST", "::1]/path#"],
        ["PUBLIC_ORIGIN", "file:///tmp"],
        ["PUBLIC_ORIGIN", "relative"],
        ["PUBLIC_ORIGIN", "https://user@site.dev"],
        ["PUBLIC_ORIGIN", "https://site.dev/path"],
        ["PUBLIC_ORIGIN", "https://site.dev/?search"],
        ["PUBLIC_ORIGIN", "https://site.dev/#fragment"],
        ["ASSET_CACHE_BYTES", "-1"],
        ["HTML_CACHE_BYTES", "99999999999"],
        ["REQUEST_TIMEOUT_MS", "0"],
        ["DRAIN_TIMEOUT_MS", "Infinity"],
      ] as const) {
        const failure = yield* Effect.flip(read({ [name]: raw }))
        assert.include(String(failure), name)
      }
    })
  )
})

describe("shared routes", () => {
  it("resolves all twelve distinct roots and preserves every redirect query", () => {
    assert.lengthOf(routes, 12)
    assert.lengthOf(apps, 11)
    assert.strictEqual(new Set(apps.map(({ name }) => name)).size, apps.length)
    assert.strictEqual(alchemy.name, gallery.name)
    assert.strictEqual(assetBase(alchemy), "/")
    assert.strictEqual(new Set(routes.map(({ base }) => base)).size, 12)

    for (const route of routes) {
      const url = new URL(route.base, "https://site.example")
      assert.strictEqual(resolveRoute(url).route, route)

      for (const from of route.redirects) {
        const query = "?case=a%2Fb&case=b+2"
        assert.strictEqual(resolveRoute(new URL(from + query, url)).redirect, route.base + query)
      }
    }
  })

  it("rewrites metadata and retires only the static fallback title", () => {
    const html =
      "<head><title>Fallback</title><title data-eui>Live</title>https://forkscript.com</head>https://forkscript.com"

    assert.strictEqual(
      rewriteHead(html, "https://preview.test"),
      "<head><title data-eui>Live</title>https://preview.test</head>https://forkscript.com"
    )
    assert.strictEqual(rewriteHead("No head", "https://preview.test"), "No head")
    assert.include(assetCacheControl("assets/main-Ej_5Ge8y.js"), "immutable")
    assert.notInclude(assetCacheControl("assets/main.js"), "immutable")
    assert.notInclude(assetCacheControl("og/card.png"), "immutable")
  })
})

describe("content coding", () => {
  it("compares quality before preference and honors exclusions, wildcards and identity", () => {
    assert.strictEqual(negotiateEncoding(null), "identity")
    assert.strictEqual(negotiateEncoding(""), "identity")
    assert.strictEqual(negotiateEncoding("br;q=0.1, gzip;q=1.0"), "gzip")
    assert.strictEqual(negotiateEncoding("GZIP;Q=1, BR"), "br")
    assert.strictEqual(negotiateEncoding("br;q=0,*;q=0.5"), "gzip")
    assert.strictEqual(negotiateEncoding("gzip;q=0.3,identity;q=1"), "identity")
    assert.strictEqual(negotiateEncoding("br;q=5,gzip;q=no"), "identity")
    assert.strictEqual(negotiateEncoding("br;q=0, gzip;q=0"), "identity")
    assert.isUndefined(negotiateEncoding("*;q=0"))
    assert.isUndefined(negotiateEncoding("gzip, identity;q=0", false))
    assert.strictEqual(negotiateEncoding("*;q=0, identity;q=1"), "identity")
  })
})

describe("byte-limited LRU", () => {
  it("touches hits, charges replacements, and evicts as many cold entries as necessary", () => {
    const cache = new ByteLru<string>(8)
    cache.set("hot", "a", 3)
    cache.set("cold", "b", 4)
    assert.strictEqual(cache.get("hot"), "a")
    cache.set("later", "c", 3)
    assert.isUndefined(cache.get("cold"))
    assert.strictEqual(cache.bytes, 6)
    cache.set("later", "d", 5)
    assert.strictEqual(cache.bytes, 8)
    cache.set("big", "e", 7)
    assert.isUndefined(cache.get("hot"))
    assert.isUndefined(cache.get("later"))
    cache.set("oversize", "f", 9)
    assert.strictEqual(cache.get("big"), "e")
    assert.isUndefined(cache.get("oversize"))
    assert.strictEqual(cache.bytes, 7)
    cache.set("big", "g", 10)
    assert.isUndefined(cache.get("big"))
    assert.strictEqual(cache.bytes, 0)
  })
})
