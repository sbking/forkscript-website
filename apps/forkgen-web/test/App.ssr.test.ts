// @vitest-environment happy-dom
/**
 * The server render and hydration: the server solves the URL's sheet in the ForkScript VM (the `InitialSolve`
 * query), so its HTML already holds the whole blueprint plate as SVG, the search summary, the rewind reasons, the
 * replay and the generator's code; the client adopts that state without solving again.
 */
import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Layer } from "effect"

import { defaultSeed } from "#domain/Sheet"

import { App } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { SolverClient } from "../src/services/SolverClient.ts"
import { generatorCode } from "../src/services/SolverEngine.ts"
import { defaultRequest, presolved, solveAll } from "./fixtures.ts"

/** Every solve the page asked for, in this test file's run. */
const asked: Array<string> = []

/** The solver, recording each request it's asked for. */
const counted = <E, R>(inner: Layer.Layer<SolverClient, E, R>) =>
  Layer.effect(
    SolverClient,
    Effect.gen(function* () {
      const solver = yield* SolverClient
      return SolverClient.of({
        kind: solver.kind,
        solve: (request) =>
          Effect.suspend(() => {
            asked.push(`${request.sheet}:${request.seed}`)
            return solver.solve(request)
          }),
      })
    })
  ).pipe(Layer.provide(inner))

/** What `entry.server.ts` and `entry.client.ts` provide at `url`, with the plates the page opens on solved ahead. */
const pageAt = (url: string) =>
  Layer.unwrap(
    Effect.map(solveAll([defaultRequest("dungeon"), defaultRequest("wfc", 12), defaultRequest("roster")]), (reports) =>
      Layer.mergeAll(Router.memory({ routes: AppRoute, url }), counted(presolved(reports))).pipe(
        Layer.provideMerge(TestHost.layer())
      )
    )
  )

const escapeHtml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

it.layer(pageAt("/"), { buildPerTest: true })("App SSR at /", (it) => {
  it.effect("renders the solved dungeon plate as SVG and hydrates without solving again", () =>
    Effect.gen(function* () {
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      const { html } = result
      assert.include(html, "FORKGEN")
      assert.match(html, /<svg[^>]*class="plate-svg plate-dungeon"/)
      assert.include(html, "golden-route")
      assert.match(html, /data-status="verified"/)
      assert.include(html, "0 lines")
      assert.match(html, /id="step-pos"[^>]*>Step (\d+) \/ \1</)
      assert.include(html, "SEARCH SUMMARY")
      assert.include(html, "DEAD-END CONFLICTS")
      assert.match(html, /\d+ of \d+ rewinds/)
      assert.match(html, /id="legend-heat"[^>]*>.*conflicts \(×\d+\)/)
      assert.include(html, "▶ Watch Replay")
      assert.include(html, "New Seed")
      assert.match(html, /<a[^>]*href="\/"[^>]*id="demos-link"|<a[^>]*id="demos-link"[^>]*href="\/"/)
      // None of the old jargon reaches the page.
      for (const word of ["THESIS", "CoW", "UNSAT", "Prove Unsat", "title-block", "SOLVE<"])
        assert.notInclude(html, word)
      assert.deepStrictEqual(result.misses, [])
      assert.strictEqual(result.head.title, `01 Lock-and-Key Dungeon · seed ${defaultSeed} · Forkgen`)
      // The client adopted the server's state and query result instead of solving again.
      assert.include(result.adopted, "/App")
      assert.isTrue(
        result.adopted.some((path) => path.endsWith(`SheetWorkspace[dungeon:${defaultSeed}]`)),
        result.adopted.join(", ")
      )
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
      const container = result.container
      assert.include(html, "When a constraint fails, ForkScript rewinds state automatically.")
      assert.include(html, "LOCK-AND-KEY DUNGEON · 11 × 8")
      assert.strictEqual(container.querySelector(".app")?.getAttribute("data-route"), "Studio")
      assert.strictEqual(container.querySelector("#status-badge")?.textContent, "VERIFIED")
      assert.isNotNull(container.querySelector("svg.plate-svg"))
    })
  )
})

it.layer(pageAt("/?sheet=wfc&seed=12&tab=code"), { buildPerTest: true })("App SSR on a secondary sheet", (it) => {
  it.effect("renders the linked sheet and seed, with its generator's code intact in the textarea", () =>
    Effect.gen(function* () {
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      const { html } = result
      assert.match(html, /<svg[^>]*class="plate-svg plate-wfc"/)
      assert.match(html, /data-sheet="wfc"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-sheet="wfc"/)
      assert.strictEqual(result.head.title, "02 Pipe Network Blueprint · seed 12 · Forkgen")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
      // The code tab is open, and the server shipped the generator in the textarea, byte for byte.
      const code = generatorCode("wfc")
      assert.include(html, escapeHtml(code))
      const textarea = result.container.querySelector("textarea#code-input")
      assert.isNotNull(textarea)
      assert.strictEqual(textarea?.textContent, code)
      assert.strictEqual(result.container.querySelector("#seed-input")?.getAttribute("value"), "12")
    })
  )
})

it.layer(pageAt("/nowhere"), { buildPerTest: true })("App SSR at an unknown path", (it) => {
  it.effect("renders the not-found sheet, titled as one, and solves nothing", () =>
    Effect.gen(function* () {
      asked.length = 0
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      assert.deepStrictEqual(asked, [], "a 404 asks the solver for nothing")
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted" || entry._tag === "CommandStarted"))
      assert.notInclude(result.html, "plate-svg")
      assert.include(result.html, "This sheet isn")
      assert.strictEqual(result.head.title, "Not found · Forkgen")
      assert.deepStrictEqual(result.misses, [])
      assert.strictEqual(result.container.querySelector(".app")?.getAttribute("data-route"), "NotFound")
    })
  )
})
