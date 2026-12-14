import assert from "node:assert/strict"

import { Effect } from "effect"

import { gatewayConfig } from "./gateway/config.ts"
import { createGateway } from "./gateway/gateway.ts"
import { acquireMounts } from "./gateway/mounts.ts"
import { readyPath, routes } from "./gateway/routes.ts"
import { listen } from "./gateway/server.ts"
import { loopback, probe } from "./probe.ts"

const smoke = Effect.gen(function* smoke() {
  const config = yield* gatewayConfig
  const target = process.argv.at(2)

  const url =
    target ??
    loopback(yield* listen({ ...config, host: "127.0.0.1", port: 0 }, createGateway(config, yield* acquireMounts())))

  const titles = new Set<string>()

  for (const { base, readyMarker } of routes) {
    const head = yield* probe(url, base, { method: "HEAD" })
    const get = yield* probe(url, base)
    const html = get.body.toString()
    const tag = get.headers.get("etag")
    const title = /<title[^>]*>(?<title>[^<]+)<\/title>/u.exec(html)?.groups?.title
    assert.equal(head.status, 200, base)
    assert.equal(head.body.length, 0, base)
    assert.equal(get.status, 200, base)
    assert.match(get.headers.get("content-type") ?? "", /^text\/html/iu)
    assert.ok(html.includes('id="state"'), `${base} missing hydration state`)
    assert.ok(readyMarker === undefined || html.includes(readyMarker), `${base} missing initial decision`)
    assert.ok(html.slice(0, html.indexOf("</head>")).includes(config.publicOrigin), `${base} incorrect public origin`)
    assert.ok(title !== undefined && title !== "" && !titles.has(title), `${base} missing or duplicate title`)
    titles.add(title)
    assert.equal(head.headers.get("content-length"), String(get.body.length), base)
    assert.ok(tag !== null && tag !== "", `${base} missing ETag`)
    assert.equal(head.headers.get("etag"), tag, base)

    const revalidated = yield* probe(url, base, { headers: { "if-none-match": tag } })
    assert.equal(revalidated.status, 304, base)
    assert.equal(revalidated.body.length, 0, base)

    const paths = [...html.matchAll(/(?:src|href)="(?<asset>[^"]*\/assets\/index-[\w-]+\.(?:js|css))"/gu)]
    assert.ok(paths.length >= 2, `${base} missing entry assets`)

    for (const match of paths) {
      const asset = match.groups?.asset
      assert.ok(asset !== undefined && asset.startsWith(`${base}assets/`), `${base} incorrect asset base`)

      const res = yield* probe(url, asset, { method: "HEAD" })
      assert.equal(res.status, 200, asset)
      assert.ok(Number(res.headers.get("content-length")) > 0, asset)
      assert.match(res.headers.get("content-type") ?? "", asset.endsWith(".js") ? /javascript/u : /css/u)
    }

    yield* Effect.logInfo(`HEAD → GET → 304 ${base} ${get.body.length} bytes · ${title}`)
  }

  const query = "?case=one%2Ftwo&key=a+b"
  const check = yield* probe(url, `/forkcheck${query}`)
  assert.equal(check.status, 302)
  assert.equal(check.headers.get("location"), `/forkcheck/web/${query}`)
  const bypass = yield* probe(url, `/${query}`)
  assert.equal(bypass.headers.get("cache-control"), "no-store")
  assert.ok(bypass.body.includes('id="state"'))

  const gzip = yield* probe(url, "/", { headers: { "accept-encoding": "br;q=0.1, gzip;q=1.0" } })
  assert.equal(gzip.headers.get("content-encoding"), "gzip")
  const ready = yield* probe(url, readyPath)
  assert.equal(ready.status, 200)
  assert.equal(ready.body.toString(), JSON.stringify({ ok: true, mounts: routes.length }))
  assert.equal(titles.size, 11)

  yield* Effect.logInfo(`Gateway ready · ${titles.size}/11 routes and entry assets passed`)
})

await Effect.runPromise(smoke.pipe(Effect.timeout("60 seconds"), Effect.scoped))
