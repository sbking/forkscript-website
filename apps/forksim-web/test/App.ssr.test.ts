// @vitest-environment happy-dom
/**
 * Each page renders on the server and hydrates in a fresh document, under what `entry.server.ts` and
 * `entry.client.ts` provide: a Router, and an engine that answers the bundled policies with real runs. The first
 * response already holds the real 50-cell matrix, gate and telemetry, and the client adopts it without running the
 * simulation again.
 */
import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

import { App } from "../src/App.ts"
import { policyTemplates } from "../src/domain/Domains.ts"
import { AppRoute } from "../src/routes.ts"
import { appAt, BundledRuns } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

type Rendered = Effect.Success<typeof render>

/** Hydrated as served: nothing missed, the page adopted, and no run fetched again in the browser. */
const assertAdopted = (result: Rendered) => {
  assert.deepStrictEqual(result.misses, [])
  assert.include(result.adopted, "/App")
  assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
}

const text = (result: Rendered, selector: string) => result.container.querySelector(selector)?.textContent ?? ""

it.layer(appAt("/"), { buildPerTest: true, timeout: 120_000 })("App SSR, the pricing console", (it) => {
  it.effect(
    "renders the real blocked gate, matrix, probe and telemetry on the server, and hydrates them as they are",
    () =>
      Effect.gen(function* () {
        const { pricing } = yield* BundledRuns
        const result = yield* render
        assertAdopted(result)
        assert.strictEqual(result.head.title, "01 PRICING · forksim")
        assert.strictEqual(result.head.html.lang, "en")
        const report = pricing.report
        assert.strictEqual(report.mode, "stress")
        if (report.mode !== "stress") return
        assert.strictEqual(text(result, "#gate"), `COMMIT BLOCKED · ${report.violations}/50 VIOLATIONS`)
        assert.strictEqual(result.container.querySelectorAll("#matrix [data-cell]").length, 50)
        assert.strictEqual(result.container.querySelectorAll('#matrix [data-tone="fail"]').length, report.violations)
        // The probe opens on the worst violation, pre-selected in the matrix.
        const selected = result.container.querySelector("#matrix .is-selected")?.getAttribute("data-cell")
        assert.strictEqual(result.container.querySelector("#probe")?.getAttribute("data-cell"), selected)
        assert.strictEqual(result.container.querySelector("#probe")?.getAttribute("data-tone"), "fail")
        // One plain stat line under the matrix: a single setup, 50 isolated forks.
        assert.match(text(result, "#run-stats"), /^1 setup · 50 isolated forks · [\d.,]+ ms$/)
        assert.match(text(result, "#legend"), new RegExp(`${report.violations} violations`))
        // No Rust binary in the tests: the server's TS VM ran it. The engine details live behind Inspect Engine.
        assert.strictEqual(result.container.querySelector("#console")?.getAttribute("data-vm"), "rust")
        assert.strictEqual(result.container.querySelector("#console")?.getAttribute("data-ran-on"), "server-ts")
        assert.strictEqual(text(result, "#open-engine"), "Inspect Engine")
        assert.isNull(result.container.querySelector("#engine-switch"))
        assert.strictEqual(
          result.container.querySelector("[role=tab][aria-selected=true]")?.getAttribute("data-domain"),
          "pricing"
        )
        // The middle column opens on the 50 cases, with the seven parameter values one click away.
        assert.strictEqual(
          result.container.querySelector("[data-matrix-tab=scenarios]")?.getAttribute("aria-selected"),
          "true"
        )
        assert.strictEqual(result.container.querySelectorAll("#param-strip [data-candidate]").length, 7)
        assert.isNull(result.container.querySelector("#sweep"))
        assert.isNull(result.container.querySelector(".dialog-popup"))
      })
  )

  it.effect("hydrates the editor with the buggy template's TypeScript in its field", () =>
    Effect.gen(function* () {
      const result = yield* render
      assertAdopted(result)
      const field = result.container.querySelector("textarea#policy-source")
      assert.instanceOf(field, HTMLTextAreaElement)
      assert.strictEqual(field.value, policyTemplates.pricing.buggy)
      assert.strictEqual(text(result, "#dirty-badge"), "Buggy template")
      const lines = policyTemplates.pricing.buggy.split("\n").length
      assert.strictEqual(result.container.querySelectorAll(".editor-num").length, lines)
      // The highlighted copy under the field holds the same lines, colored.
      assert.strictEqual(result.container.querySelectorAll(".editor-hl > .code-row").length, lines)
      assert.isAbove(result.container.querySelectorAll(".editor-hl .t-k").length, 0)
      assert.notInclude(result.container.querySelector(".editor-hl")?.textContent ?? "", "effscript")
      assert.strictEqual(
        result.container.querySelector("#rule-switch [aria-pressed=true]")?.getAttribute("data-variant"),
        "buggy"
      )
    })
  )
})

it.layer(appAt("/?domain=cloud-sla&vm=ts"), { buildPerTest: true, timeout: 120_000 })(
  "App SSR, cloud SLA on the TS VM",
  (it) => {
    it.effect("renders the SLA domain's own matrix with the TS engine selected", () =>
      Effect.gen(function* () {
        const result = yield* render
        assertAdopted(result)
        assert.strictEqual(result.head.title, "04 CLOUD SLA · forksim")
        assert.match(text(result, "#gate"), /^COMMIT BLOCKED · \d\/50 VIOLATIONS$/)
        assert.strictEqual(result.container.querySelector("#console")?.getAttribute("data-vm"), "ts")
        const field = result.container.querySelector("textarea#policy-source")
        assert.instanceOf(field, HTMLTextAreaElement)
        assert.strictEqual(field.value, policyTemplates["cloud-sla"].buggy)
      })
    )
  }
)

it.layer(appAt("/?vm=ts"), { buildPerTest: true, timeout: 120_000 })("App SSR, a cold ?vm=ts visit", (it) => {
  it.effect("hydrates with no misses before it knows whether this browser has Worker, then learns it after", () =>
    Effect.gen(function* () {
      const result = yield* render
      // The server can't know about the visitor's workers: the Model it sends says so, and hydration adopts it whole.
      assertAdopted(result)
      assert.strictEqual(result.container.querySelector("#console")?.getAttribute("data-vm"), "ts")
      const served = JSON.stringify(
        result.log.find((entry) => entry._tag === "Mounted" && entry.component === App) ?? {}
      )
      assert.include(served, '"workerSupported":null')
      // Nothing about the browser's sandbox is printed before the page has looked: the dialog stays closed.
      assert.isNull(result.container.querySelector(".dialog-popup"))
    })
  )
})

it.layer(appAt("/nowhere"), { buildPerTest: true })("App SSR, a page that isn't the console", (it) => {
  it.effect("renders the not-found page with its own title, and runs nothing", () =>
    Effect.gen(function* () {
      const result = yield* render
      assert.strictEqual(result.head.title, "No signal · forksim")
      assert.strictEqual(result.container.querySelector("h1")?.textContent, "NO SIGNAL")
      assert.isNull(result.container.querySelector("#console"))
      assert.deepStrictEqual(result.misses, [])
      assert.deepStrictEqual(result.commands, [])
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
    })
  )
})
