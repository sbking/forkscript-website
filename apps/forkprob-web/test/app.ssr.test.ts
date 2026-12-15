import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, it } from "@effect/vitest"
import { Predicate, Effect } from "effect"

import { bundledModelSource } from "#services/prob-engine"

import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { appAt, BundledRuns } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

type Rendered = Effect.Success<typeof render>

const jargon = [
  "effscript",
  "@forkscript-website",
  "Web Worker",
  "k.abort",
  "k.clone",
  "continuation",
  "copy-on-write",
  "SETTLED",
  "settled",
  "EFFECT OPS",
  "EFFECT HANDLER",
  "algebraic effect",
  "SMC",
  "CoW",
  "the VM",
]

const visibleText = (result: Rendered) => {
  const copy = result.container.cloneNode(true)

  if (!(copy instanceof Element)) {
    throw new TypeError("Expected an element")
  }

  for (const script of copy.querySelectorAll("script")) {
    script.remove()
  }

  return copy.textContent ?? ""
}

const assertAdopted = (result: Rendered) => {
  assert.deepStrictEqual(result.misses, [])
  assert.include(result.adopted, "/App")
  assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
}

const readout = (result: Rendered, id: string) =>
  result.container.querySelector<HTMLElement>(`[data-readout="${id}"] .readout-value`)?.textContent

it.layer(appAt("/"), { buildPerTest: true })("App SSR, the Wordle solver", (suite) => {
  suite.effect(
    "renders the real posterior, telemetry and survival tree on the server, and hydrates them as they are",
    () =>
      Effect.gen(function* rendersTheRealPosteriorTelemetryAnd() {
        const { wordleExact } = yield* BundledRuns
        const result = yield* render
        assertAdopted(result)
        assert.strictEqual(result.head.title, "Wordle · forkprob")
        assert.strictEqual(result.head.html.lang, "en")
        assert.strictEqual(result.container.querySelector<HTMLElement>("#run-status")?.textContent, "")
        assert.strictEqual(result.container.querySelector<HTMLElement>("#telemetry")?.dataset.status, "ready")
        assert.strictEqual(readout(result, "pruned"), String(wordleExact.report.prunedWorlds))
        assert.match(readout(result, "engine") ?? "", /^[\d.]+ ms$/u)
        assert.strictEqual(result.container.querySelectorAll("#wordle-posterior .post-row").length, 7)
        assert.strictEqual(
          result.container.querySelector<HTMLElement>("#wordle-posterior .post-row")?.dataset.word,
          "MOIST"
        )
        assert.strictEqual(result.container.querySelectorAll(".tile").length, 10)
        assert.isNotNull(result.container.querySelector<HTMLElement>("#survival-tree"))
        assert.isAbove(result.container.querySelectorAll('#survival-tree [data-kind="pruned"]').length, 0)
        assert.strictEqual(
          result.container.querySelector<HTMLElement>("[role=tab][aria-selected=true][data-demo]")?.dataset.demo,
          "wordle"
        )
        assert.strictEqual(
          result.container.querySelector<HTMLElement>("#engine [aria-pressed=true]")?.dataset.engine,
          "exact"
        )
      })
  )

  suite.effect("speaks to a reader: the premise, plain labels, the model's code, and none of the engine's jargon", () =>
    Effect.gen(function* speaksToAReaderThePremise() {
      const result = yield* render
      assertAdopted(result)
      const text = visibleText(result)
      assert.include(text, "Switch inference solvers without changing the model.")
      assert.include(text, "PROBABILISTIC MODELS")

      for (const label of [
        "SURVIVING PROBABILITY",
        "PRUNED PATHS",
        "UNCERTAINTY",
        "RUN TIME",
        "SOLVER",
        "Survival Tree",
        "Edit Model",
      ]) {
        assert.include(text, label)
      }

      assert.match(
        result.container.querySelector<HTMLElement>("#model-panel-title")?.textContent ?? "",
        /^wordle\.model\.ts · lines \d+–\d+ · UNCHANGED UNDER EXACT$/u
      )
      assert.isNull(result.container.querySelector<HTMLElement>("#model-pill"))
      assert.isAbove(result.container.querySelectorAll("#model-code .tk-prob").length, 0)
      assert.strictEqual(result.container.querySelector(".tree-row-label")?.textContent, 'prob.categorical("answer")')
      assert.match(result.html, /<a[^>]*href="\/"[^>]*id="demos-link"|<a[^>]*id="demos-link"[^>]*href="\/"/u)
      assert.deepStrictEqual(
        [...result.container.querySelectorAll("#engine [data-engine]")].map((button) => button.textContent),
        ["Exact", "Importance", "Particles"]
      )
      assert.isNull(result.container.querySelector<HTMLElement>(".braun-led"))

      for (const word of jargon) {
        assert.notInclude(text, word, word)
      }

      for (const word of ["effscript", "@forkscript-website", "Web Worker", "k.abort", "SETTLED", "EFFECT OPS"]) {
        assert.notInclude(result.html, word, word)
      }
    })
  )
})

it.layer(appAt("/?plate=model"), { buildPerTest: true })("App SSR, the Live Model plate", (suite) => {
  suite.effect("hydrates the editor with the bundled model's TypeScript in its field", () =>
    Effect.gen(function* hydratesTheEditorWithTheBundled() {
      const result = yield* render
      assertAdopted(result)
      assert.include(result.html, 'id="model-source"')
      const field = result.container.querySelector<HTMLElement>("textarea#model-source")
      assert.instanceOf(field, HTMLTextAreaElement)
      assert.strictEqual(field.value, bundledModelSource.wordle)
      assert.strictEqual(result.container.querySelector<HTMLElement>("#dirty-badge")?.textContent, "DEFAULT MODEL")
      assert.strictEqual(
        result.container.querySelectorAll(".editor-highlight .editor-line").length,
        bundledModelSource.wordle.split("\n").length
      )
      assert.strictEqual(
        result.container.querySelectorAll(".editor-num").length,
        bundledModelSource.wordle.split("\n").length
      )
    })
  )
})

it.layer(appAt("/?demo=sonar&engine=smc"), { buildPerTest: true })("App SSR, the sonar under SMC", (suite) => {
  suite.effect("renders the particles' resampling lineage on the server", () =>
    Effect.gen(function* rendersTheParticlesResamplingLineageOn() {
      const { sonarSmc } = yield* BundledRuns
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.head.title, "Sonar · forkprob")
      assert.isNotNull(result.container.querySelector<HTMLElement>("#sonar-grid"))
      assert.isNotNull(result.container.querySelector<HTMLElement>("#resampling"))
      assert.strictEqual(
        result.container.querySelector<HTMLElement>("#smc-resamples")?.textContent,
        String(sonarSmc.report.smc?.resamples)
      )
      assert.match(readout(result, "engine") ?? "", /^48 · [\d.]+ ms$/u)
      assert.strictEqual(
        result.container.querySelector<HTMLElement>('[data-readout="engine"] .readout-label')?.textContent,
        "PARTICLES"
      )
    })
  )
})

it.layer(appAt("/?demo=bayes&plate=peek"), { buildPerTest: true })(
  "App SSR, Bayes with an old ?plate=peek link",
  (suite) => {
    suite.effect(
      "renders the analytic check and the plain-words overview, with engine excerpts linked from the footer",
      () =>
        Effect.gen(function* rendersTheAnalyticCheckAndThe() {
          const result = yield* render
          assertAdopted(result)
          assert.strictEqual(result.head.title, "Bayes & Monty Hall · forkprob")
          assert.match(result.container.querySelector<HTMLElement>("#bayes-check")?.textContent ?? "", /15\.4%/u)
          const peek = result.container.querySelector<HTMLElement>(".peek")?.textContent ?? ""
          assert.include(peek, "How ForkScript runs this")
          assert.include(peek, "when effective sample size drops too low")

          for (const label of ["BRANCHES FOLLOWED", "PATHS STOPPED", "CLEANUPS RUN", "ERROR HANDLERS HIT"]) {
            assert.include(peek, label)
          }

          assert.isNull(result.container.querySelector<HTMLElement>("#handler-code"))
          assert.strictEqual(
            result.container.querySelector<HTMLElement>("#inspect-engine")?.textContent,
            "Inspect Engine Excerpts"
          )
          assert.isNull(result.container.querySelector<HTMLElement>("#how-it-works"))
          assert.isNotNull(result.container.querySelector<HTMLElement>("#colophon-how"))
          assert.isNull(result.container.querySelector<HTMLElement>(".dialog-popup"))

          for (const word of ["effscript", "@forkscript-website", "Web Worker", "k.abort", "SETTLED", "EFFECT OPS"]) {
            assert.notInclude(result.html, word, word)
          }
        })
    )
  }
)

it.layer(appAt("/?demo=trueskill"), { buildPerTest: true })("App SSR, TrueSkill", (suite) => {
  suite.effect("renders every player's skill curve and the ranking", () =>
    Effect.gen(function* rendersEveryPlayerSSkillCurve() {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.container.querySelectorAll("#ranking li").length, 4)
      assert.strictEqual(result.container.querySelectorAll("#ledger [data-flip]").length, 3)
    })
  )
})

it.layer(appAt("/nowhere"), { buildPerTest: true })("App SSR, a page that isn't the monograph", (suite) => {
  suite.effect("renders the not-found page with its own title, and runs nothing", () =>
    Effect.gen(function* rendersTheNotFoundPageWith() {
      const result = yield* render
      assert.strictEqual(result.head.title, "Not found · forkprob")
      assert.strictEqual(result.container.querySelector<HTMLElement>("h1")?.textContent, "Nothing here")
      assert.strictEqual(result.container.querySelector<HTMLElement>("#demos-link")?.getAttribute("href"), "/")
      assert.isNull(result.container.querySelector<HTMLElement>("#lab"))
      assert.deepStrictEqual(result.misses, [])
      assert.deepStrictEqual(result.commands, [])
      assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
    })
  )
})
