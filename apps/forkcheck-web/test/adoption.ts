import { MessageLog, Router } from "@effect/ui"
import { HtmlServer, HtmlHydrate } from "@effect/ui/html"
import { assert } from "@effect/vitest"
import { Effect, Predicate } from "effect"

import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { present } from "./fixtures.ts"

export const adopted = Effect.gen(function* renderAndAdopt() {
  const server = MessageLog.makeMemory()
  const client = MessageLog.makeMemory()

  const result = yield* HtmlServer.renderToHtml(App, Router.props(AppRoute), { budget: "8 seconds" }).pipe(
    Effect.provideService(MessageLog.MessageLog, server)
  )

  assert.include(result.htmlAttributes, 'lang="en"')
  assert.notInclude(result.html, "@forkscript-website/")
  assert.lengthOf(
    server.entries().filter((entry) => Predicate.isTagged(entry, "FetchStarted")),
    1
  )

  const doc = new DOMParser().parseFromString(
    `<!doctype html><body><div id="app">${result.html}</div></body>`,
    "text/html"
  )

  const container = present(doc.querySelector("#app"), "server markup")
  const original = present(container.querySelector("h1"), "server verdict")

  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoute), container, result.state).pipe(
    Effect.provideService(MessageLog.MessageLog, client)
  )

  yield* root.adopted
  assert.strictEqual(root.path, "/App")
  assert.strictEqual(container.querySelector("h1"), original)
  assert.isFalse(client.entries().some((entry) => Predicate.isTagged(entry, "FetchStarted")))

  return container
})
