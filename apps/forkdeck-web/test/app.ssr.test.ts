import { Router } from "@effect/ui"
import { HtmlServer, HtmlHydrate } from "@effect/ui/html"
import { assert, it } from "@effect/vitest"
import { Effect, Layer } from "effect"

import { DeckVm } from "#services/deck-vm"
import { SoundEngine } from "#services/sound-engine"

import { App } from "../src/app.ts"
import { AppRoutes } from "../src/routes.ts"

const appAt = (url: string) =>
  Layer.mergeAll(Router.memory({ routes: AppRoutes, url }), DeckVm.layerInline, SoundEngine.layerNoop)

const adoptedTable = Effect.gen(function* inspectAdoption() {
  const result = yield* HtmlServer.renderToHtml(App, Router.props(AppRoutes), { budget: "8 seconds" })

  const doc = new DOMParser().parseFromString(
    `<!doctype html><body><div id="app">${result.html}</div></body>`,
    "text/html"
  )

  const container = doc.querySelector("#app")

  if (container === null) {
    throw new Error("SSR container missing")
  }

  const original = container.querySelector(".boss-name")
  assert.isNotNull(original)
  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoutes), container, result.state)
  yield* root.adopted
  assert.strictEqual(root.path, "/App")
  assert.strictEqual(container.querySelector(".boss-name"), original)
  assert.include(result.htmlAttributes, 'lang="en"')
  assert.notMatch(container.textContent ?? "", /\bVM\b|copy-on-write|@effect|\bSSR\b|effscript|Save-scum|Rat Stack/iu)

  return container
})

it.layer(appAt("/"), { buildPerTest: true, excludeTestServices: true })("Table SSR", (test) => {
  test.effect("adopts the real hand and solved root without another initial fetch", () =>
    Effect.gen(function* dealtRoot() {
      const table = yield* adoptedTable
      assert.strictEqual(table.querySelector(".boss-name")?.textContent, "The Brass Warden")
      assert.strictEqual(table.querySelector(".hp-text")?.textContent, "36 / 36 HP")
      assert.strictEqual(table.querySelector<HTMLElement>(".gauge")?.dataset.lethal, "100%")
      assert.strictEqual(table.querySelectorAll(".tarot-hand").length, 5)
      assert.strictEqual(table.querySelectorAll(".tarot-badge").length, 4)
      assert.strictEqual(table.querySelectorAll(".relic").length, 2)
      assert.strictEqual(table.querySelector("#demos-link")?.getAttribute("href"), "/")
      assert.include(
        table.querySelector(".premise")?.textContent ?? "",
        "click any timeline bead to branch without undo code."
      )
      assert.strictEqual(table.querySelector("[role=tab][aria-selected=true]")?.textContent, "Odds & Lines")
      assert.isNull(table.querySelector(".rules-popup"))
    })
  )
})

it.layer(appAt("/?puzzle=mirror-oracle&mode=expectimax"), { excludeTestServices: true })("Blind draw SSR", (test) => {
  test.effect("ships the four weighted draw worlds with the first render", () =>
    Effect.gen(function* serverDrawTree() {
      const table = yield* adoptedTable
      assert.strictEqual(table.querySelector<HTMLElement>(".gauge")?.dataset.lethal, "75%")
      const rows = [...table.querySelectorAll(".draw-branch")]
      assert.deepStrictEqual(
        rows.map((el) => el.querySelector(".world-draw")?.textContent),
        ["Heavy Blade", "Hex", "Arc Coil", "Aegis"]
      )
      assert.isTrue(rows.every((row) => row.querySelector(".world-weight")?.textContent === "25%"))
      assert.lengthOf(table.querySelectorAll(".draw-branch.lethal"), 3)
    })
  )
})

it.layer(appAt("/nowhere"), { excludeTestServices: true })("Missing route SSR", (test) => {
  test.effect("deals the default table and marks the route for recovery", () =>
    Effect.gen(function* serverFallback() {
      const table = yield* adoptedTable
      assert.include(
        table.querySelector(".missing")?.textContent ?? "",
        "That route isn't on the table — Exact Lethal is dealt below."
      )
      assert.strictEqual(table.querySelector(".boss-name")?.textContent, "The Brass Warden")
      assert.lengthOf(table.querySelectorAll(".tarot-hand"), 5)
    })
  )
})
