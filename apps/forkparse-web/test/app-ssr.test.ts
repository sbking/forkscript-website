import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, layer } from "@effect/vitest"
import { Effect, Predicate } from "effect"

import { telescopeLexicon } from "#domain/specimens"

import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { appAt, BundledRuns } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

type Rendered = Effect.Success<typeof render>

const assertAdopted = (result: Rendered) => {
  assert.deepStrictEqual(result.misses, [])
  assert.include(result.adopted, "/App")
  assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
}

const stat = (result: Rendered, id: string) =>
  result.container.querySelector(`[data-stat="${id}"] .stat-value`)?.textContent

const statusOfPage = (result: Rendered) => result.container.querySelector<HTMLElement>("#run-status")?.dataset.status

const assertNoPlumbing = (result: Rendered) => {
  const html = result.container.innerHTML
  assert.notMatch(html, /effscript/iu)
  assert.notMatch(
    result.container.textContent ?? "",
    /Web Worker|rendered on the server|\bSSR\b|algebraic effect handler/iu
  )
  assert.notMatch(result.container.textContent ?? "", /p\.choose\(\)|k\.abort\(\)/u)
}

const selectedSpecimen = (result: Rendered) =>
  result.container.querySelector<HTMLElement>("[role=tab][aria-selected=true][data-specimen]")?.dataset.specimen

layer(appAt("/"), { buildPerTest: true })("App SSR, 01 telescope", (it) => {
  it.effect("renders the real parses, tree and telemetry on the server, and hydrates them as they are", () =>
    Effect.gen(function* rendersRealParsesTreeTelemetryServer() {
      const { telescope } = yield* BundledRuns
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.head.title, "Telescope · ForkParse")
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
      assert.strictEqual(
        result.container.querySelector<HTMLInputElement>("#sentence-input")?.value,
        "I saw the man with the telescope"
      )
      assert.isNull(result.container.querySelector("#token-strip"))
      assert.strictEqual(result.container.querySelector("#inspect-engine")?.textContent, "Guide")
      assert.strictEqual(result.container.querySelector("a.back-demos")?.getAttribute("href"), "/")
      assert.isNull(result.container.querySelector("footer"))
      assert.strictEqual(result.container.querySelectorAll("[data-plate]").length, 2)
      assert.isAbove(result.container.querySelectorAll("#parser-code .tok-fork").length, 0)
      assert.isAbove(result.container.querySelectorAll("#parser-code .code-line.is-fork").length, 0)
      assertNoPlumbing(result)
    })
  )
})

layer(appAt("/?specimen=timeflies"), { buildPerTest: true })("App SSR, 02 time flies", (it) => {
  it.effect("renders all four readings side by side", () =>
    Effect.gen(function* rendersAllFourReadingsSideBy() {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.head.title, "Time Flies · ForkParse")
      assert.strictEqual(result.container.querySelector("#parse-count")?.textContent, "4 valid parses")
      assert.strictEqual(result.container.querySelectorAll("#token-strip .token").length, 5)
      assertNoPlumbing(result)
      assert.strictEqual(result.container.querySelectorAll("#pos-matrix tbody tr").length, 4)
    })
  )
})

layer(appAt("/?specimen=precedence"), { buildPerTest: true })("App SSR, 03 precedence", (it) => {
  it.effect("renders the five bracketings' values", () =>
    Effect.gen(function* rendersFiveBracketings() {
      const result = yield* render
      assertAdopted(result)
      const values = [...result.container.querySelectorAll(".value-chip")].map((chip) => Number(chip.textContent))
      assert.sameMembers(values, [13, 11, 21, 11, 15])
      assert.match(result.container.querySelector(".root-note")?.textContent ?? "", /^⇒ \d+$/u)
    })
  )
})

layer(appAt("/?specimen=redos"), { buildPerTest: true })("App SSR, 04 ReDoS", (it) => {
  it.effect("renders the capped search, the flame strip, the scaling chart and the scrubber", () =>
    Effect.gen(function* rendersCappedSearchFlameStripScaling() {
      const { redos } = yield* BundledRuns
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(statusOfPage(result), "capped")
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
      assert.strictEqual(
        result.container.querySelector(".plate-kicker")?.textContent,
        "Nested quantifiers fork exponentially on a mismatch; flatten the pattern to collapse thousands of paths to linear time."
      )
      assert.include(
        result.container.querySelector(".inspector h3")?.textContent ?? "",
        "STEP SCRUBBER · PATH INSPECTOR"
      )
      assert.isTrue(result.container.querySelector<HTMLButtonElement>("#subject-input-submit")?.disabled)
    })
  )
})

layer(appAt("/?plate=grammar"), { buildPerTest: true })("App SSR, the Live Grammar plate", (it) => {
  it.effect("hydrates the editor with the lexicon in its field", () =>
    Effect.gen(function* hydratesEditorLexiconField() {
      const result = yield* render
      assertAdopted(result)
      const field = result.container.querySelector("textarea#grammar-source")
      assert.instanceOf(field, HTMLTextAreaElement)
      assert.strictEqual(field.value, telescopeLexicon)
      assert.strictEqual(result.container.querySelector("#dirty-badge")?.textContent, "Default preset")
      assert.strictEqual(result.container.querySelectorAll(".editor-num").length, telescopeLexicon.split("\n").length)
      assert.strictEqual(result.container.querySelector(".editor-highlight")?.textContent, `${telescopeLexicon}\n `)
      assert.isAbove(result.container.querySelectorAll(".editor-highlight .tok-tag").length, 0)
    })
  )
})

layer(appAt("/?plate=engine"), { buildPerTest: true })("App SSR, an old ?plate=engine link", (it) => {
  it.effect("opens on the readings, with the parser beside them and the Guide dialog closed", () =>
    Effect.gen(function* opensReadingsParserBesideThemHow() {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(
        result.container.querySelector<HTMLElement>("[data-plate][aria-selected=true]")?.dataset.plate,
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
})

layer(appAt("/nowhere"), { buildPerTest: true })("App SSR, a page that isn't a plate", (it) => {
  it.effect("renders the not-found page with its own title, and runs nothing", () =>
    Effect.gen(function* rendersNotFoundPageOwnTitle() {
      const result = yield* render
      assert.strictEqual(result.head.title, "Not found · ForkParse")
      assert.strictEqual(result.container.querySelector("h1")?.textContent, "Nothing here")
      assert.isNull(result.container.querySelector("#atlas"))
      assert.deepStrictEqual(result.misses, [])
      assert.deepStrictEqual(result.commands, [])
      assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
    })
  )
})
