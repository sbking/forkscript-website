import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import nodePath from "node:path"
import { after, test } from "node:test"

import { Predicate } from "effect"
import { Miniflare } from "miniflare"

import { agentDocuments, routes } from "../../scripts/gateway/routes.ts"
import { workerProps } from "../alchemy.run.ts"
import { indexRequest } from "../src/routing.ts"
import { bundleWorker } from "./bundle.ts"

const origin = "https://forkscript.com"

const query = "?case=one%2Ftwo&case=a+b&empty="

const htmlCache = "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400"

const immutable = "public, max-age=31536000, immutable"

const aliases = ["forkscript.dev", "www.forkscript.com", "www.forkscript.dev"]

const { assets, bundle, compatibility } = await bundleWorker()

const script = bundle.files[0].content

assert.ok(Predicate.isString(script))

const config = workerProps("prod").assets

const runtime = new Miniflare({
  host: "127.0.0.1",
  port: 0,
  cf: false,
  workers: [
    {
      config: {
        name: "forkscript",
        compatibilityDate: compatibility.date,
        compatibilityFlags: compatibility.flags,
        manifest: { mainModule: "worker.js", modules: { "worker.js": { type: "esm", contents: script } } },
        env: { ASSETS: { type: "assets" } },
        assets: { ...config, directory: assets.directory, hasUserWorker: true },
      },
    },
  ],
})

after(() => runtime.dispose())

const send = async (path: string, method = "GET", headers: Record<string, string> = {}) => {
  const response = await runtime.dispatchFetch(new URL(path, origin).href, { method, headers, redirect: "manual" })
  assert.equal(response.headers.get("x-content-type-options"), "nosniff", path)
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin", path)

  return response
}

void test("only prod attaches custom domains and turns off workers.dev", () => {
  const prod = workerProps("prod")
  assert.deepEqual(prod.domain, { name: "forkscript.com", aliases })
  assert.equal(prod.workersDev, false)

  for (const stage of ["preview", "dev", "feature"]) {
    assert.equal(workerProps(stage).domain, null)
    assert.equal(workerProps(stage).workersDev, true)
  }
})

void test("Alchemy bundles an edge module and finds all route indexes in the static upload", () => {
  assert.ok(compatibility.flags.includes("no_nodejs_compat"))
  assert.doesNotMatch(script, /\b(?:from|import|require)\s*\(?\s*["'`]node:/u)
  assert.equal(config.runWorkerFirst, true)

  const indexes = Object.keys(assets.manifest).filter((file) => file.endsWith("/index.html"))
  assert.equal(indexes.length, 12)
  assert.ok(!Object.keys(assets.manifest).some((file) => file.startsWith("/alchemy/assets/")))
  assert.deepEqual(indexes.toSorted(), routes.map(({ base }) => `${base}index.html`).toSorted())
})

void test("index lookups drop private search data and retain the method, headers and browser URL", () => {
  for (const { base } of routes) {
    const original = origin + base + query
    const request = new Request(original, { method: "HEAD", headers: { "if-none-match": '"abc"' } })
    const lookup = indexRequest(request)
    assert.equal(request.url, original)
    assert.equal(lookup.url, `${origin}${base}index.html`)
    assert.equal(lookup.method, "HEAD")
    assert.equal(lookup.headers.get("if-none-match"), '"abc"')
  }
})

for (const host of aliases) {
  for (const path of ["/", `/forkflow/${query}`, `/og/rack-hero-v2.png${query}`, `//other.example/path${query}`]) {
    void test(`${host}${path} permanently redirects to the HTTPS apex`, async () => {
      const response = await send(`http://${host}${path}`)
      assert.equal(response.status, 301)
      assert.equal(response.headers.get("location"), origin + path)
    })
  }
}

for (const { base, redirects } of routes) {
  for (const from of redirects) {
    void test(`${from} redirects to ${base} with the original query`, async () => {
      const response = await send(from + query)
      assert.equal(response.status, 302)
      assert.equal(response.headers.get("location"), base + query)
    })
  }

  void test(`${base} serves the exact prerender, bypassing the public cache for queries`, async () => {
    const html = await readFile(nodePath.join(assets.directory, base, "index.html"), "utf-8")
    const head = await send(base, "HEAD")
    assert.equal(head.status, 200)
    assert.equal(head.headers.get("cache-control"), htmlCache)
    assert.equal(await head.text(), "")

    const page = await send(base)
    assert.equal(page.status, 200)
    assert.match(page.headers.get("content-type") ?? "", /^text\/html/u)
    assert.equal(page.headers.get("cache-control"), htmlCache)
    assert.equal(await page.text(), html)
    assert.ok(html.includes('id="state"'))
    assert.ok(html.includes(`href="${origin}${base}"`))

    const shared = await send(base + query)
    assert.equal(shared.status, 200)
    assert.equal(shared.headers.get("cache-control"), "no-store")
    assert.equal(await shared.text(), html)
  })
}

void test("Alchemy serves the opened gallery with shared client assets", async () => {
  const response = await send("/alchemy/")
  const html = await response.text()
  assert.match(html, /Pause a function and resume it later · ForkScript for Alchemy/u)
  assert.ok(html.includes('id="rack3d-canvas"'))
  assert.ok(html.includes('id="alchemy-drawer"'))
  assert.ok(html.includes("/assets/index-"))
  assert.ok(html.includes("/og/alchemy-v3.png"))
})

void test("ForkFlow save links return the cold question with no server-side save data", async () => {
  const response = await send("/forkflow/?save=private%2Bsave&wf=spend-approval")
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "no-store")

  const html = await response.text()
  assert.equal(html, await readFile(nodePath.join(assets.directory, "forkflow/index.html"), "utf-8"))
  assert.ok(html.includes('class="prompt-question"'))
  assert.ok(!html.includes("private%2Bsave"))
})

void test("a workers.dev preview serves pages without redirecting to prod", async () => {
  const response = await send("https://preview.example.workers.dev/forkgame/")
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("location"), null)
  assert.equal(await response.text(), await readFile(nodePath.join(assets.directory, "forkgame/index.html"), "utf-8"))
})

void test("conditional requests keep the asset validator and never send a body with 304", async () => {
  const head = await send("/forkdeck/", "HEAD")
  const validator = head.headers.get("etag")
  assert.ok(validator !== null)

  const response = await send("/forkdeck/", "GET", { "if-none-match": validator })
  assert.equal(response.status, 304)
  assert.equal(response.headers.get("cache-control"), htmlCache)
  assert.equal(await response.text(), "")
})

for (const header of ["authorization", "cookie"]) {
  void test(`page requests with ${header} bypass public caching`, async () => {
    const response = await send("/", "HEAD", { [header]: "test" })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("cache-control"), "no-store")
  })
}

void test("unversioned site metadata has a short cache lifetime", async () => {
  const response = await send("/site.webmanifest")
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "public, max-age=86400")
  assert.equal(await response.text(), await readFile(nodePath.join(assets.directory, "site.webmanifest"), "utf-8"))
})

for (const doc of agentDocuments) {
  void test(`${doc.path} serves the exact agent document with the correct media type on GET and HEAD`, async () => {
    const source = new Uint8Array(await readFile(nodePath.resolve(import.meta.dirname, "../..", doc.source)))
    const type = doc.path.endsWith(".md") ? "text/markdown" : "text/plain"
    assert.ok(Object.hasOwn(assets.manifest, doc.path))
    const head = await send(doc.path, "HEAD")
    const get = await send(doc.path)

    for (const response of [head, get]) {
      assert.equal(response.status, 200)
      assert.equal(response.headers.get("cache-control"), "public, max-age=86400")
      assert.equal(response.headers.get("content-type"), `${type}; charset=utf-8`)
    }

    assert.equal(await head.text(), "")
    assert.deepEqual(new Uint8Array(await get.arrayBuffer()), source)

    const queried = await send(doc.path + query)
    assert.equal(queried.headers.get("cache-control"), "no-store")
    assert.deepEqual(new Uint8Array(await queried.arrayBuffer()), source)

    const denied = await send(doc.path, "POST")
    assert.equal(denied.status, 405)
    assert.equal(denied.headers.get("allow"), "GET, HEAD")
  })
}

for (const [path, expected] of [
  ["/readyz", { ok: true, mounts: routes.length }],
  ["/forksim/api/health", { ok: true, rustAvailable: false }],
] as const) {
  void test(`${path} returns uncached JSON and supports HEAD`, async () => {
    const response = await send(path)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("cache-control"), "no-store")
    assert.deepEqual(await response.json(), expected)

    const head = await send(path, "HEAD")
    assert.equal(head.status, 200)
    assert.equal(head.headers.get("cache-control"), "no-store")
    assert.match(head.headers.get("content-type") ?? "", /^application\/json/u)
    assert.equal(await head.text(), "")
  })
}

void test("ForkSim cannot start the native runner", async () => {
  const response = await send("/forksim/api/run", "POST")
  assert.equal(response.status, 503)
  assert.equal(response.headers.get("cache-control"), "no-store")
  assert.deepEqual(await response.json(), { error: "rust runner unavailable on gateway" })
})

for (const [method, path, allow] of [
  ["POST", "/readyz", "GET, HEAD"],
  ["PUT", "/forksim/api/health", "GET, HEAD"],
  ["GET", "/forksim/api/run", "POST"],
  ["HEAD", "/forksim/api/run", "POST"],
  ["DELETE", "/forksim/api/run", "POST"],
  ["POST", "/forkflow/", "GET, HEAD"],
  ["PATCH", "/og/rack-hero-v2.png", "GET, HEAD"],
] as const) {
  void test(`${method} ${path} is rejected and advertises ${allow}`, async () => {
    const response = await send(path, method)
    assert.equal(response.status, 405)
    assert.equal(response.headers.get("cache-control"), "no-store")
    assert.equal(response.headers.get("allow"), allow)

    if (method === "HEAD") {
      assert.equal(await response.text(), "")
    } else {
      assert.deepEqual(await response.json(), { error: "method not allowed" })
    }
  })
}

for (const [directory, extension] of [
  ["/assets/", ".js"],
  ["/forkcheck/web/assets/", ".css"],
  ["/forkgame/audio/", ".ogg"],
  ["/fonts/", ".woff2"],
  ["/og/", ".png"],
] as const) {
  void test(`${directory} files are immutable unless queried`, async () => {
    const path = Object.keys(assets.manifest).find((file) => file.startsWith(directory) && file.endsWith(extension))
    assert.ok(path !== undefined, directory)

    const response = await send(path)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("cache-control"), immutable)
    assert.deepEqual(
      new Uint8Array(await response.arrayBuffer()),
      new Uint8Array(await readFile(nodePath.join(assets.directory, path)))
    )

    const head = await send(path + query, "HEAD")
    assert.equal(head.status, 200)
    assert.equal(head.headers.get("cache-control"), "no-store")
    assert.equal(await head.text(), "")
  })
}

for (const path of ["/forkgame/assets/missing.js", "/unknown/"]) {
  void test(`${path} returns an uncached 404`, async () => {
    const response = await send(path)
    assert.equal(response.status, 404)
    assert.equal(response.headers.get("cache-control"), "no-store")
  })
}
