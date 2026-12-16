import assert from "node:assert/strict"

import { NodeServices } from "@effect/platform-node"
import { Effect, FileSystem, Option, Path, Schema } from "effect"
import { defaultTreeAdapter, parse, serialize } from "parse5"
import type { DefaultTreeAdapterTypes } from "parse5"

import { defaultOrigin } from "./gateway/config.ts"
import type { Route } from "./gateway/routes.ts"
import { routes } from "./gateway/routes.ts"

const decodeState = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ "~static": Schema.Literal(true) }))
)

const elements = function* elements(
  parent: DefaultTreeAdapterTypes.ParentNode
): Generator<DefaultTreeAdapterTypes.Element> {
  for (const child of parent.childNodes) {
    if (defaultTreeAdapter.isElementNode(child)) {
      yield child
      yield* elements(child)
    }
  }
}

const references = function* references(element: DefaultTreeAdapterTypes.Element) {
  for (const { name, value } of element.attrs) {
    if (name === "src" || name === "href" || name === "poster") {
      yield value
    }

    if (name === "srcset" || name === "imagesrcset") {
      for (const match of value.matchAll(/(?:^|,)\s*(?<url>\S+?)(?:\s+[^,]*)?(?=,|$)/gu)) {
        if (match.groups?.url !== undefined) {
          yield match.groups.url
        }
      }
    }
  }
}

const readHead = (nodes: readonly DefaultTreeAdapterTypes.Element[], base: string) => {
  const metadata = new Map<string, string>()
  const titles: string[] = []

  for (const element of nodes) {
    if (element.parentNode?.nodeName !== "head") {
      continue
    }

    const attrs = new Map(element.attrs.map(({ name, value }) => [name, value]))

    if (element.tagName === "title") {
      titles.push(serialize(element).trim())
    }

    if (element.tagName === "link" && attrs.get("rel") === "canonical") {
      assert.ok(!metadata.has("canonical"), `${base} duplicate canonical`)
      metadata.set("canonical", attrs.get("href") ?? "")
    }

    if (element.tagName === "meta") {
      const key = attrs.get("property") ?? attrs.get("name") ?? ""

      if (["og:url", "og:image", "twitter:image"].includes(key)) {
        assert.ok(!metadata.has(key), `${base} duplicate ${key}`)
        metadata.set(key, attrs.get("content") ?? "")
      }
    }
  }

  const [title = ""] = titles
  assert.ok(titles.length === 1 && title !== "", `${base} expected one nonempty title`)

  return { title, metadata }
}

const inspectPage = (html: string, { base, readyMarker }: Route) => {
  const page = defaultOrigin + base
  const paths = new Set<string>()
  const nodes = [...elements(parse(html))]
  const { title, metadata } = readHead(nodes, base)
  const states: string[] = []

  assert.ok(html.includes("</head>") && html.includes('id="state"'), `${base} missing head or hydration state`)
  assert.ok(readyMarker === undefined || html.includes(readyMarker), `${base} missing initial decision`)

  const reference = (value: string) => {
    const url = new URL(value, page)

    if (url.origin === defaultOrigin) {
      const file = decodeURIComponent(url.pathname)
      paths.add(file.endsWith("/") ? `${file}index.html` : file)
    }
  }

  for (const element of nodes) {
    for (const value of references(element)) {
      reference(value)
    }

    if (element.tagName === "script" && element.attrs.some(({ name, value }) => name === "id" && value === "state")) {
      states.push(serialize(element))
    }
  }

  assert.ok(states.length === 1 && Option.isSome(decodeState(states[0])), `${base} expected static hydration state`)
  assert.equal(metadata.get("canonical"), page, `${base} incorrect canonical`)
  assert.equal(metadata.get("og:url"), page, `${base} incorrect og:url`)

  for (const key of ["og:image", "twitter:image"]) {
    const image = metadata.get(key) ?? ""
    assert.ok(image.startsWith(`${defaultOrigin}/og/`), `${base} incorrect ${key}`)
    reference(image)
  }

  for (const extension of [".js", ".css"]) {
    assert.ok(
      [...paths].some((file) => file.startsWith(`${base}assets/index-`) && file.endsWith(extension)),
      `${base} missing ${extension} entry`
    )
  }

  return { title, paths }
}

export const checkStatic = Effect.fn("Static.check")(function* checkStatic(directory?: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const output = directory ?? path.resolve(import.meta.dirname, "../dist/cloudflare")
  const titles = new Set<string>()
  const files = new Set<string>()

  for (const route of routes) {
    const html = yield* fs.readFileString(path.join(output, route.base, "index.html"))
    const { title, paths } = inspectPage(html, route)
    assert.ok(!titles.has(title), `${route.base} duplicate title: ${title}`)
    titles.add(title)

    for (const file of paths) {
      const location = path.join(output, file)
      assert.ok(location.startsWith(output + path.sep), `${file} outside output directory`)

      const info = yield* fs.stat(location)
      assert.ok(info.type === "File" && info.size > 0n, `${route.base} missing or empty ${file}`)
      files.add(file)
    }
  }

  assert.equal(titles.size, 11)
  yield* Effect.logInfo(`Verified ${titles.size} pages and ${files.size} local files`)
})

if (import.meta.main) {
  await Effect.runPromise(checkStatic().pipe(Effect.provide(NodeServices.layer)))
}
