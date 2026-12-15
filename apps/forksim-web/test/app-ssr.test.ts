import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, it as test } from "@effect/vitest"
import { Effect, Predicate } from "effect"

import { policyTemplates } from "#domain/domains"

import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { appAt, BundledRuns } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

type Rendered = Effect.Success<typeof render>

const assertAdopted = (result: Rendered) => {
  assert.deepStrictEqual(result.misses, [])
  assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "Failed")))
  assert.include(result.adopted, "/App")
  assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
}

const text = (result: Rendered, selector: string) =>
  result.container.querySelector<HTMLElement>(selector)?.textContent ?? ""

test.layer(appAt("/"), { buildPerTest: true })("App SSR, the pricing console", (it) => {
  it.effect(
    "renders the real blocked gate, matrix, probe and telemetry on the server, and hydrates them as they are",
    () =>
      Effect.gen(function* verify() {
        const { pricing } = yield* BundledRuns
        const result = yield* render
        assertAdopted(result)
        assert.strictEqual(result.head.title, "01 PRICING · forksim")
        assert.strictEqual(result.head.html.lang, "en")
        const { report } = pricing
        assert.strictEqual(report.mode, "stress")

        if (report.mode !== "stress") {
          return
        }

        assert.strictEqual(text(result, "#gate"), `COMMIT BLOCKED · ${report.violations}/50 VIOLATIONS`)
        assert.strictEqual(result.container.querySelectorAll("#matrix [data-cell]").length, 50)
        assert.strictEqual(result.container.querySelectorAll('#matrix [data-tone="fail"]').length, report.violations)
        const selected = result.container.querySelector<HTMLElement>("#matrix .is-selected")?.dataset.cell
        assert.strictEqual(result.container.querySelector<HTMLElement>("#probe")?.dataset.cell, selected)
        assert.strictEqual(result.container.querySelector<HTMLElement>("#probe")?.dataset.tone, "fail")
        assert.match(text(result, "#run-stats"), /^1 setup · 50 isolated forks · [\d.,]+ ms · TS VM$/u)
        assert.match(text(result, "#legend"), new RegExp(`${report.violations} violations`, "u"))
        assert.strictEqual(result.container.querySelector<HTMLElement>("#console")?.dataset.vm, "rust")
        assert.strictEqual(result.container.querySelector<HTMLElement>("#console")?.dataset.ranOn, "server-ts")
        assert.strictEqual(text(result, "#open-engine"), "Inspect Engine")
        assert.isNull(result.container.querySelector<HTMLElement>("#engine-switch"))
        assert.include(text(result, ".runtime-badge"), "Server TS VM")
        assert.isNull(result.container.querySelector<HTMLElement>("#verify-parity"))
        assert.strictEqual(
          result.container.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.dataset.domain,
          "pricing"
        )
        assert.strictEqual(
          result.container.querySelector<HTMLElement>("[data-matrix-tab=scenarios]")?.getAttribute("aria-selected"),
          "true"
        )
        assert.strictEqual(result.container.querySelectorAll("#param-strip [data-candidate]").length, 7)
        assert.isNull(result.container.querySelector<HTMLElement>("#sweep"))
        assert.isNull(result.container.querySelector<HTMLElement>(".dialog-popup"))
      })
  )

  it.effect("hydrates the editor with the buggy template's TypeScript in its field", () =>
    Effect.gen(function* verify() {
      const result = yield* render
      assertAdopted(result)
      const field = result.container.querySelector<HTMLElement>("textarea#policy-source")
      assert.instanceOf(field, HTMLTextAreaElement)
      assert.strictEqual(field.value, policyTemplates.pricing.buggy)
      assert.strictEqual(text(result, "#dirty-badge"), "Buggy template")
      const lines = policyTemplates.pricing.buggy.split("\n").length
      assert.strictEqual(result.container.querySelectorAll(".editor-num").length, lines)
      assert.strictEqual(result.container.querySelectorAll(".editor-hl > .code-row").length, lines)
      assert.isAbove(result.container.querySelectorAll(".editor-hl .t-k").length, 0)
      assert.notInclude(result.container.querySelector<HTMLElement>(".editor-hl")?.textContent ?? "", "effscript")
      assert.strictEqual(
        result.container.querySelector<HTMLElement>("#rule-switch [aria-pressed=true]")?.dataset.variant,
        "buggy"
      )
    })
  )
})

test.layer(appAt("/?domain=cloud-sla&vm=ts"), { buildPerTest: true })("App SSR, cloud SLA on the TS VM", (it) => {
  it.effect("renders the SLA domain's own matrix with the TS engine selected", () =>
    Effect.gen(function* verify() {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.head.title, "04 CLOUD SLA · forksim")
      assert.match(text(result, "#gate"), /^COMMIT BLOCKED · \d\/50 VIOLATIONS$/u)
      assert.strictEqual(result.container.querySelector<HTMLElement>("#console")?.dataset.vm, "ts")
      const field = result.container.querySelector<HTMLElement>("textarea#policy-source")
      assert.instanceOf(field, HTMLTextAreaElement)
      assert.strictEqual(field.value, policyTemplates["cloud-sla"].buggy)
    })
  )
})

test.layer(appAt("/?vm=ts"), { buildPerTest: true })("App SSR, a cold ?vm=ts visit", (it) => {
  it.effect("hydrates with no misses before it knows whether this browser has Worker, then learns it after", () =>
    Effect.gen(function* verify() {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.container.querySelector<HTMLElement>("#console")?.dataset.vm, "ts")
      assert.strictEqual(text(result, ".runtime-badge"), "Server TS VM")
      assert.isNull(result.container.querySelector<HTMLElement>("#engine-switch"))
      assert.isNull(result.container.querySelector<HTMLElement>("#verify-parity"))

      const served = JSON.stringify(
        result.log.find((entry) => Predicate.isTagged(entry, "Mounted") && entry.component === App) ?? {}
      )

      assert.include(served, '"workerSupported":null')
      assert.isNull(result.container.querySelector<HTMLElement>(".dialog-popup"))
    })
  )
})

test.layer(appAt("/nowhere"), { buildPerTest: true })("App SSR, a page that isn't the console", (it) => {
  it.effect("renders the not-found page with its own title, and runs nothing", () =>
    Effect.gen(function* verify() {
      const result = yield* render
      assert.strictEqual(result.head.title, "No signal · forksim")
      assert.strictEqual(result.container.querySelector<HTMLElement>("h1")?.textContent, "NO SIGNAL")
      assert.isNull(result.container.querySelector<HTMLElement>("#console"))
      assert.deepStrictEqual(result.misses, [])
      assert.deepStrictEqual(result.commands, [])
      assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
    })
  )
})
