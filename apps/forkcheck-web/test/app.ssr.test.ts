import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

import { adopted } from "./adoption.ts"
import { appAt, buggyLock, message } from "./fixtures.ts"

it.layer(appAt("/"), { buildPerTest: true, excludeTestServices: true })("Server-rendered desktop", (test) => {
  test.effect("adopts the initial verdict, both instruments and the watched diff without a second check", () =>
    Effect.gen(function* coldLoad() {
      const container = yield* adopted
      assert.strictEqual(container.querySelector("h1")?.textContent, message)
      assert.strictEqual(container.querySelector(".demos")?.getAttribute("href"), "/")
      assert.strictEqual(container.querySelectorAll("#model option").length, 8)
      assert.strictEqual(container.querySelectorAll(".swim-row").length, 12)
      assert.strictEqual(container.querySelector<HTMLElement>('.swim-row[aria-current="step"]')?.dataset.line, "23")
      assert.strictEqual(container.querySelector<HTMLElement>('.node[aria-current="step"]')?.dataset.node, "0,1,0,1,1")
      assert.strictEqual(container.querySelector<HTMLElement>(".dock")?.dataset.event, "12")
      assert.strictEqual(container.querySelector('[data-field="storageFence"] .before')?.textContent, "2")
      assert.strictEqual(container.querySelector('[data-field="storageFence"] strong')?.textContent, "1")
      assert.strictEqual(container.querySelectorAll(".jump").length, 2)
      assert.strictEqual(container.querySelector('[aria-label="How ForkCheck works"]')?.textContent, "?")
      assert.strictEqual(
        [...container.querySelectorAll("button")].filter((node) => node.textContent?.trim() === "?").length,
        1
      )
      assert.deepStrictEqual(
        Array.from(container.querySelectorAll('[role="tab"]'), (tab) => tab.textContent),
        ["Swimlane", "Tree", "Code"]
      )
    })
  )
})

it.layer(appAt("/?code=true&tab=tree"), { buildPerTest: true, excludeTestServices: true })("Source SSR", (test) => {
  test.effect("adopts unwrapped editable source, diff markers, pins and the failing line", () =>
    Effect.gen(function* sourceView() {
      const container = yield* adopted
      const field = container.querySelector("textarea")
      assert.strictEqual(field?.getAttribute("wrap"), "off")
      assert.strictEqual(field?.value, buggyLock)
      assert.match(field?.value ?? "", /^export default function/u)
      assert.strictEqual(container.querySelector<HTMLElement>(".source-line.active")?.dataset.sourceLine, "23")
      assert.include(container.querySelector(".source-line.active")?.textContent ?? "", "check.assert")
      assert.isNotNull(container.querySelector(".ln.diff"))
      assert.strictEqual(container.querySelectorAll(".pin").length, 2)
      assert.strictEqual(container.querySelectorAll(".swim-row.selected").length, 1)
    })
  )
})

it.layer(appAt("/?model=token-refresh&variant=fixed&tab=tree&treeMode=timeline&findAll=true"), {
  buildPerTest: true,
  excludeTestServices: true,
})("Deep links", (test) => {
  test.effect("hydrates the selected model, variant, timeline and complete search tally", () =>
    Effect.gen(function* routedTimeline() {
      const container = yield* adopted
      assert.strictEqual(container.querySelector<HTMLElement>(".studio")?.dataset.model, "token-refresh")
      assert.strictEqual(container.querySelector<HTMLElement>(".studio")?.dataset.variant, "fixed")
      assert.strictEqual(container.querySelector<HTMLElement>(".studio")?.dataset.tab, "tree")
      assert.strictEqual(container.querySelector<HTMLElement>(".tree")?.dataset.mode, "timeline")
      assert.strictEqual(container.querySelector(".tally")?.textContent, "0 failing · 4 passed")
      assert.strictEqual(container.querySelector(".verdict-badge .wide")?.textContent, "VERIFIED · 0 VIOLATIONS")
      assert.strictEqual(container.querySelector("h1")?.textContent, "All 4 explored paths satisfied every assertion.")
    })
  )
})
