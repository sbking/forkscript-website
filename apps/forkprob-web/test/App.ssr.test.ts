// @vitest-environment happy-dom
/**
 * Each page renders on the server and hydrates in a fresh document, under what `entry.server.ts` and
 * `entry.client.ts` provide: a Router, and an engine that answers the bundled models with real runs. The first
 * response already holds the real posterior, and the client adopts it without running the model again.
 */
import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

import { App } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { bundledModelSource } from "../src/services/ProbEngine.ts"
import { appAt, BundledRuns } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

type Rendered = Effect.Success<typeof render>

/** What a reader never sees in the served page: the workspace's package names, or the engine's machinery. */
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

/** The page's visible text: the container's text, with the hydration state's script left out. */
const visibleText = (result: Rendered) => {
  const copy = result.container.cloneNode(true) as HTMLElement
  for (const script of Array.from(copy.querySelectorAll("script"))) script.remove()
  return copy.textContent ?? ""
}

/** Hydrated as served: nothing missed, the page adopted, and no run fetched again in the browser. */
const assertAdopted = (result: Rendered) => {
  assert.deepStrictEqual(result.misses, [])
  assert.include(result.adopted, "/App")
  assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
}

const readout = (result: Rendered, id: string) =>
  result.container.querySelector(`[data-readout="${id}"] .readout-value`)?.textContent

it.layer(appAt("/"), { buildPerTest: true, timeout: 120_000 })("App SSR, the Wordle solver", (it) => {
  it.effect(
    "renders the real posterior, telemetry and survival tree on the server, and hydrates them as they are",
    () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const result = yield* render
        assertAdopted(result)
        assert.strictEqual(result.head.title, "Wordle · forkprob")
        assert.strictEqual(result.head.html.lang, "en")
        // A current run prints no status word; the telemetry still says which it is, for tests and styles.
        assert.strictEqual(result.container.querySelector("#run-status")?.textContent, "")
        assert.strictEqual(result.container.querySelector("#telemetry")?.getAttribute("data-status"), "ready")
        assert.strictEqual(readout(result, "pruned"), String(wordleExact.report.prunedWorlds))
        assert.match(readout(result, "engine") ?? "", /^[\d.]+ ms$/)
        assert.strictEqual(result.container.querySelectorAll("#wordle-posterior .post-row").length, 7)
        assert.strictEqual(
          result.container.querySelector("#wordle-posterior .post-row")?.getAttribute("data-word"),
          "MOIST"
        )
        assert.strictEqual(result.container.querySelectorAll(".tile").length, 10)
        assert.isNotNull(result.container.querySelector("#survival-tree"))
        assert.isAbove(result.container.querySelectorAll('#survival-tree [data-kind="pruned"]').length, 0)
        assert.strictEqual(
          result.container.querySelector("[role=tab][aria-selected=true][data-demo]")?.getAttribute("data-demo"),
          "wordle"
        )
        assert.strictEqual(
          result.container.querySelector("#engine [aria-pressed=true]")?.getAttribute("data-engine"),
          "exact"
        )
      })
  )

  it.effect("speaks to a reader: the premise, plain labels, the model's code, and none of the engine's jargon", () =>
    Effect.gen(function* () {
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
        "Decision Tree",
        "Edit Model",
      ]) {
        assert.include(text, label)
      }
      // The solver is named once, in the model's eyebrow: no pill repeats it.
      assert.match(
        result.container.querySelector("#model-panel-title")?.textContent ?? "",
        /^wordle\.model\.ts · lines \d+–\d+ · UNCHANGED UNDER EXACT$/
      )
      assert.isNull(result.container.querySelector("#model-pill"))
      assert.isAbove(result.container.querySelectorAll("#model-code .tk-prob").length, 0)
      assert.match(result.html, /<a[^>]*href="\/"[^>]*id="demos-link"|<a[^>]*id="demos-link"[^>]*href="\/"/)
      assert.deepStrictEqual(
        Array.from(result.container.querySelectorAll("#engine [data-engine]")).map((button) => button.textContent),
        ["Exact", "Importance", "Particles"]
      )
      assert.isNull(result.container.querySelector(".braun-led"))
      for (const word of jargon) assert.notInclude(text, word, word)
      // Nor anywhere in the served markup, hidden labels and hydration state included.
      for (const word of ["effscript", "@forkscript-website", "Web Worker", "k.abort", "SETTLED", "EFFECT OPS"]) {
        assert.notInclude(result.html, word, word)
      }
    })
  )
})

it.layer(appAt("/?plate=model"), { buildPerTest: true, timeout: 120_000 })("App SSR, the Live Model plate", (it) => {
  it.effect("hydrates the editor with the bundled model's TypeScript in its field", () =>
    Effect.gen(function* () {
      const result = yield* render
      assertAdopted(result)
      assert.include(result.html, 'id="model-source"')
      const field = result.container.querySelector("textarea#model-source")
      assert.instanceOf(field, HTMLTextAreaElement)
      assert.strictEqual(field.value, bundledModelSource.wordle)
      assert.strictEqual(result.container.querySelector("#dirty-badge")?.textContent, "DEFAULT MODEL")
      // The highlighted copy behind the field has a line for every line of the model.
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

it.layer(appAt("/?demo=sonar&engine=smc"), { buildPerTest: true, timeout: 120_000 })(
  "App SSR, the sonar under SMC",
  (it) => {
    it.effect("renders the particles' resampling lineage on the server", () =>
      Effect.gen(function* () {
        const { sonarSmc } = yield* BundledRuns
        const result = yield* render
        assertAdopted(result)
        assert.strictEqual(result.head.title, "Sonar · forkprob")
        assert.isNotNull(result.container.querySelector("#sonar-grid"))
        assert.isNotNull(result.container.querySelector("#resampling"))
        assert.strictEqual(
          result.container.querySelector("#smc-resamples")?.textContent,
          String(sonarSmc.report.smc?.resamples)
        )
        assert.match(readout(result, "engine") ?? "", /^48 · [\d.]+ ms$/)
        assert.strictEqual(
          result.container.querySelector('[data-readout="engine"] .readout-label')?.textContent,
          "PARTICLES"
        )
      })
    )
  }
)

it.layer(appAt("/?demo=bayes&plate=peek"), { buildPerTest: true, timeout: 120_000 })(
  "App SSR, Bayes with an old ?plate=peek link",
  (it) => {
    it.effect(
      "renders the analytic check and the plain-words overview, with the engine's code behind How it works",
      () =>
        Effect.gen(function* () {
          const result = yield* render
          assertAdopted(result)
          assert.strictEqual(result.head.title, "Bayes & Monty Hall · forkprob")
          assert.match(result.container.querySelector("#bayes-check")?.textContent ?? "", /15\.4%/)
          const peek = result.container.querySelector(".peek")?.textContent ?? ""
          assert.include(peek, "How ForkScript runs this")
          assert.include(peek, "when effective sample size drops too low")
          for (const label of ["BRANCHES FOLLOWED", "PATHS STOPPED", "CLEANUPS RUN", "ERROR HANDLERS HIT"]) {
            assert.include(peek, label)
          }
          assert.isNull(result.container.querySelector("#handler-code"))
          assert.strictEqual(result.container.querySelector("#inspect-engine")?.textContent, "Inspect Engine Excerpts")
          assert.isNotNull(result.container.querySelector("#how-it-works"))
          assert.isNull(result.container.querySelector(".dialog-popup"))
          // The old link serves no engine machinery either: the code waits in the dialog.
          for (const word of ["effscript", "@forkscript-website", "Web Worker", "k.abort", "SETTLED", "EFFECT OPS"]) {
            assert.notInclude(result.html, word, word)
          }
        })
    )
  }
)

it.layer(appAt("/?demo=trueskill"), { buildPerTest: true, timeout: 120_000 })("App SSR, TrueSkill", (it) => {
  it.effect("renders every player's skill curve and the ranking", () =>
    Effect.gen(function* () {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.container.querySelectorAll("#ranking li").length, 4)
      assert.strictEqual(result.container.querySelectorAll("#ledger [data-flip]").length, 3)
    })
  )
})

it.layer(appAt("/nowhere"), { buildPerTest: true })("App SSR, a page that isn't the monograph", (it) => {
  it.effect("renders the not-found page with its own title, and runs nothing", () =>
    Effect.gen(function* () {
      const result = yield* render
      assert.strictEqual(result.head.title, "Not found · forkprob")
      assert.strictEqual(result.container.querySelector("h1")?.textContent, "Nothing here")
      assert.strictEqual(result.container.querySelector("#demos-link")?.getAttribute("href"), "/")
      assert.isNull(result.container.querySelector("#lab"))
      assert.deepStrictEqual(result.misses, [])
      assert.deepStrictEqual(result.commands, [])
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
    })
  )
})
