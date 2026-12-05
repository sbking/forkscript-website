import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

// @vitest-environment happy-dom
/**
 * Each page renders on the server and hydrates in a fresh document, under what `entry.server.ts` and
 * `entry.client.ts` provide: a Router, and an engine that answers the bundled specimens with real runs. The first
 * response already holds the real parses, and the client adopts them without parsing again.
 */
import { telescopeLexicon } from "#domain/Specimens"

import { App } from "../src/App.ts"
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

const stat = (result: Rendered, id: string) =>
  result.container.querySelector(`[data-stat="${id}"] .stat-value`)?.textContent

const statusOfPage = (result: Rendered) => result.container.querySelector("#run-status")?.getAttribute("data-status")

/** What the page must never say: the toolchain's name, or the platform plumbing behind the parse. */
const assertNoPlumbing = (result: Rendered) => {
  const html = result.container.innerHTML
  assert.notMatch(html, /effscript/i)
  assert.notMatch(
    result.container.textContent ?? "",
    /Web Worker|rendered on the server|\bSSR\b|algebraic effect handler/i
  )
  assert.notMatch(result.container.textContent ?? "", /p\.choose\(\)|k\.abort\(\)/)
}

const selectedSpecimen = (result: Rendered) =>
  result.container.querySelector("[role=tab][aria-selected=true][data-specimen]")?.getAttribute("data-specimen")

it.layer(appAt("/"), { buildPerTest: true, timeout: 120_000 })("App SSR, 01 telescope", (it) => {
  it.effect("renders the real parses, tree and telemetry on the server, and hydrates them as they are", () =>
    Effect.gen(function* () {
      const { telescope } = yield* BundledRuns
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.head.title, "Telescope · forkparse")
      assert.strictEqual(result.head.html.lang, "en")
      assert.strictEqual(selectedSpecimen(result), "telescope")
      assert.strictEqual(statusOfPage(result), "settled")
      assert.strictEqual(result.container.querySelector("#parse-count")?.textContent, "2 valid parses")
      assert.strictEqual(stat(result, "forks"), String(telescope.report.telemetry.forks))
      assert.strictEqual(telescope.report.telemetry.forks, 3)
      assert.strictEqual(result.container.querySelectorAll("#parser-code .code-line.is-active").length, 1)
      assert.strictEqual(
        stat(result, "dead-ends"),
        String(telescope.report.telemetry.branches - telescope.report.telemetry.parses)
      )
      assert.isNotNull(result.container.querySelector("#syntax-tree"))
      assert.strictEqual(result.container.querySelectorAll("#syntax-tree .leaf").length, 7)
      assert.strictEqual(
        result.container.querySelector("#gloss")?.textContent,
        "01 I used the telescope to see the man"
      )
      assert.strictEqual(result.container.querySelectorAll("#readings-ledger .ledger-row").length, 2)
      // The sentence once, editable, above the chips; the masthead's one way into the engine, and the way home.
      assert.strictEqual(
        result.container.querySelector<HTMLInputElement>("#sentence-input")?.value,
        "I saw the man with the telescope"
      )
      assert.isNull(result.container.querySelector("#token-strip"))
      assert.strictEqual(result.container.querySelector("#inspect-engine")?.textContent, "How it works")
      assert.strictEqual(result.container.querySelector("a.back-demos")?.getAttribute("href"), "/")
      assert.isNull(result.container.querySelector("footer"))
      assert.strictEqual(result.container.querySelectorAll("[data-plate]").length, 2)
      // The parser behind the readings, highlighted, from the first response.
      assert.isAbove(result.container.querySelectorAll("#parser-code .tok-fork").length, 0)
      assert.isAbove(result.container.querySelectorAll("#parser-code .code-line.is-fork").length, 0)
      assertNoPlumbing(result)
    })
  )
})

it.layer(appAt("/?specimen=timeflies"), { buildPerTest: true, timeout: 120_000 })("App SSR, 02 time flies", (it) => {
  it.effect("renders all four readings side by side", () =>
    Effect.gen(function* () {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.head.title, "Time Flies · forkparse")
      assert.strictEqual(result.container.querySelector("#parse-count")?.textContent, "4 valid parses")
      assert.strictEqual(result.container.querySelectorAll("#token-strip .token").length, 5)
      assertNoPlumbing(result)
      assert.strictEqual(result.container.querySelectorAll("#pos-matrix tbody tr").length, 4)
    })
  )
})

it.layer(appAt("/?specimen=precedence"), { buildPerTest: true, timeout: 120_000 })("App SSR, 03 precedence", (it) => {
  it.effect("renders the five bracketings' values", () =>
    Effect.gen(function* () {
      const result = yield* render
      assertAdopted(result)
      const values = [...result.container.querySelectorAll(".value-chip")].map((chip) => Number(chip.textContent))
      assert.sameMembers(values, [13, 11, 21, 11, 15])
      assert.match(result.container.querySelector(".root-note")?.textContent ?? "", /^⇒ \d+$/)
    })
  )
})

it.layer(appAt("/?specimen=redos"), { buildPerTest: true, timeout: 120_000 })("App SSR, 04 ReDoS", (it) => {
  it.effect("renders the capped search, the flame strip, the scaling chart and the scrubber", () =>
    Effect.gen(function* () {
      const { redos } = yield* BundledRuns
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(statusOfPage(result), "capped")
      // The verdict and the stat strip announce the cap; no second stamp repeats it over the flame strip.
      assert.isNull(result.container.querySelector("#cap-stamp"))
      assert.strictEqual(
        result.container.querySelector("[data-stat=verdict]")?.textContent,
        "No match before 2,048-path cap",
        "a capped search with no match never says a plain No match"
      )
      assertNoPlumbing(result)
      assert.strictEqual(
        result.container.querySelectorAll("#flame-strip [data-path]").length,
        redos.report.regex?.paths.length
      )
      assert.strictEqual(result.container.querySelectorAll("#scaling-chart .dot-active").length, 7)
      assert.isNotNull(result.container.querySelector("#step-scrubber"))
      assert.strictEqual(result.container.querySelector("#fix-regex")?.textContent, "Fix Evil Regex → a+$")
      // The kicker says what fixing the regex changes: the growth, not the number of passes.
      assert.strictEqual(
        result.container.querySelector(".plate-kicker")?.textContent,
        "Nested quantifiers fork exponentially on a mismatch; flatten the regex for linear backtracking."
      )
      assert.include(
        result.container.querySelector(".inspector h3")?.textContent ?? "",
        "STEP SCRUBBER · PATH INSPECTOR"
      )
      // Cold start: Match would rerun the subject already shown.
      assert.isTrue(result.container.querySelector<HTMLButtonElement>("#subject-input-submit")?.disabled)
    })
  )
})

it.layer(appAt("/?plate=grammar"), { buildPerTest: true, timeout: 120_000 })(
  "App SSR, the Live Grammar plate",
  (it) => {
    it.effect("hydrates the editor with the lexicon in its field", () =>
      Effect.gen(function* () {
        const result = yield* render
        assertAdopted(result)
        const field = result.container.querySelector("textarea#grammar-source")
        assert.instanceOf(field, HTMLTextAreaElement)
        assert.strictEqual(field.value, telescopeLexicon)
        assert.strictEqual(result.container.querySelector("#dirty-badge")?.textContent, "Default preset")
        assert.strictEqual(result.container.querySelectorAll(".editor-num").length, telescopeLexicon.split("\n").length)
        // The highlighted layer, served with the field: the same text, in colour.
        assert.strictEqual(result.container.querySelector(".editor-highlight")?.textContent, `${telescopeLexicon}\n `)
        assert.isAbove(result.container.querySelectorAll(".editor-highlight .tok-tag").length, 0)
      })
    )
  }
)

it.layer(appAt("/?plate=engine"), { buildPerTest: true, timeout: 120_000 })(
  "App SSR, an old ?plate=engine link",
  (it) => {
    it.effect("opens on the readings, with the parser beside them and the How it works dialog closed", () =>
      Effect.gen(function* () {
        const result = yield* render
        assertAdopted(result)
        assert.strictEqual(
          result.container.querySelector("[data-plate][aria-selected=true]")?.getAttribute("data-plate"),
          "readings"
        )
        assert.include(
          result.container.querySelector("#parser-code")?.textContent ?? "",
          'choose(2, "attach PP to VP", pos)'
        )
        assert.isNotNull(result.container.querySelector("#inspect-engine"))
        assert.isNull(result.container.querySelector(".dialog-popup"))
      })
    )
  }
)

it.layer(appAt("/nowhere"), { buildPerTest: true })("App SSR, a page that isn't a plate", (it) => {
  it.effect("renders the not-found page with its own title, and runs nothing", () =>
    Effect.gen(function* () {
      const result = yield* render
      assert.strictEqual(result.head.title, "Not found · forkparse")
      assert.strictEqual(result.container.querySelector("h1")?.textContent, "Nothing here")
      assert.isNull(result.container.querySelector("#atlas"))
      assert.deepStrictEqual(result.misses, [])
      assert.deepStrictEqual(result.commands, [])
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
    })
  )
})
