import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { assert, it as test } from "@effect/vitest"
import { Predicate, Effect, Layer } from "effect"

import { geometryOf, x0, y0 } from "#components/plate-geometry"
import { defaultSeed } from "#domain/sheet"

import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { SolverClient } from "../src/services/solver-client.ts"
import { generatorCode } from "../src/services/solver-engine.ts"
import { defaultRequest, presolved, solveAll } from "./fixtures.ts"

const asked: string[] = []

const counted = <E, R>(inner: Layer.Layer<SolverClient, E, R>) =>
  Layer.effect(
    SolverClient,
    Effect.gen(function* runCounted() {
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

const pageAt = (url: string) =>
  Layer.unwrap(
    Effect.map(solveAll([defaultRequest("dungeon"), defaultRequest("wfc", 12), defaultRequest("roster")]), (reports) =>
      Layer.mergeAll(Router.memory({ routes: AppRoute, url }), counted(presolved(reports))).pipe(
        Layer.provideMerge(TestHost.layer())
      )
    )
  )

const percentage = (value: string) => Number(value.slice(0, -1)) / 100

const escapeHtml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

test.layer(pageAt("/"), { buildPerTest: true })("App SSR at /", (it) => {
  it.effect("keeps each conflict badge strictly inside its own dungeon cell, including C3 beside D2", () =>
    Effect.gen(function* checkBadgeBounds() {
      const { container } = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      const g = geometryOf("dungeon")
      const badges = container.querySelectorAll<HTMLButtonElement>(".conflict-hit.is-badge")
      assert.isNotNull(container.querySelector('[data-conflict="24"]'))
      assert.isNotNull(container.querySelector('[data-wall="14"]'))
      assert.lengthOf(container.querySelectorAll("[data-wall]"), 36)
      assert.strictEqual(
        container.querySelector("#plate-hint")?.textContent,
        "Click any open floor cell to place a bedrock wall and re-solve live."
      )
      assert.isAbove(badges.length, 0)

      for (const badge of badges) {
        const cell = Number(badge.dataset.conflict)
        const { height, right, top, width } = badge.style
        const x = g.width * (1 - percentage(right))
        const y = g.height * percentage(top)
        const w = g.width * percentage(width)
        const h = g.height * percentage(height)
        assert.isAbove(w, 0)
        assert.isAbove(h, 0)
        assert.isAbove(x - w, x0(g, cell))
        assert.isBelow(x, x0(g, cell) + g.cw)
        assert.isAbove(y, y0(g, cell))
        assert.isBelow(y + h, y0(g, cell) + g.ch)
      }
    })
  )

  it.effect("renders the solved dungeon plate as SVG and hydrates without solving again", () =>
    Effect.gen(function* checkRendersTheSolvedDungeonPlateAs() {
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      const { html } = result
      assert.include(html, "FORKGEN")
      assert.match(html, /<svg[^>]*class="plate-svg plate-dungeon"/u)
      assert.include(html, "golden-route")
      assert.match(html, /data-status="verified"/u)
      assert.include(html, "0 lines")
      assert.match(html, /id="step-pos"[^>]*>Step (?<total>\d+) \/ \k<total></u)
      assert.include(html, "SEARCH SUMMARY")
      assert.include(html, "DEAD-END CONFLICTS")
      assert.match(html, /\d+ of \d+ rewinds/u)
      assert.match(html, /id="legend-heat"[^>]*>.*conflicts \(×\d+\)/u)
      assert.include(html, "▶ Watch Replay")
      assert.include(html, "New Seed")
      assert.match(html, /<a[^>]*href="\/"[^>]*id="demos-link"|<a[^>]*id="demos-link"[^>]*href="\/"/u)

      for (const word of ["THESIS", "CoW", "UNSAT", "Prove Unsat", "title-block", "SOLVE<"]) {
        assert.notInclude(html, word)
      }

      assert.deepStrictEqual(result.misses, [])
      assert.strictEqual(result.head.title, `01 Lock-and-Key Dungeon · seed ${defaultSeed} · Forkgen`)

      assert.include(result.adopted, "/App")
      assert.isTrue(
        result.adopted.some((path) => path.endsWith(`SheetWorkspace[dungeon:${defaultSeed}]`)),
        result.adopted.join(", ")
      )
      assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
      const { container } = result
      assert.include(html, "When a constraint fails, ForkScript rewinds every mutation automatically.")
      assert.include(html, "LOCK-AND-KEY DUNGEON · 11 × 8")
      assert.strictEqual(container.querySelector<HTMLElement>(".app")?.dataset.route, "Studio")
      assert.strictEqual(container.querySelector("#status-badge")?.textContent, "VERIFIED")
      assert.isNotNull(container.querySelector("svg.plate-svg"))

      const ticks = [...container.querySelectorAll(".replay-ticks path")].flatMap(
        (path) => path.getAttribute("d")?.match(/M[\d.]+(?=,\d+V16)/gu) ?? []
      )

      assert.isAbove(ticks.length, 0)
      assert.isAtMost(ticks.length, 120)
      assert.strictEqual(new Set(ticks).size, ticks.length)
    })
  )
})

test.layer(pageAt("/?sheet=wfc&seed=12&tab=code"), { buildPerTest: true })("App SSR on a secondary sheet", (it) => {
  it.effect("renders the linked sheet and seed, with its generator's code intact in the textarea", () =>
    Effect.gen(function* checkRendersTheLinkedSheetAndSeed() {
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      const { html } = result
      assert.match(html, /<svg[^>]*class="plate-svg plate-wfc"/u)
      assert.match(html, /data-sheet="wfc"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-sheet="wfc"/u)
      assert.strictEqual(result.head.title, "02 Pipe Network Blueprint · seed 12 · Forkgen")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))

      const code = generatorCode("wfc")
      assert.include(html, escapeHtml(code))
      const textarea = result.container.querySelector("textarea#code-input")
      assert.isNotNull(textarea)
      assert.strictEqual(textarea?.textContent, code)
      assert.strictEqual(result.container.querySelector("#seed-input")?.getAttribute("value"), "12")
    })
  )
})

test.layer(pageAt("/nowhere"), { buildPerTest: true })("App SSR at an unknown path", (it) => {
  it.effect("renders the not-found sheet, titled as one, and solves nothing", () =>
    Effect.gen(function* checkRendersTheNotFoundSheetTitled() {
      asked.length = 0
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      assert.deepStrictEqual(asked, [], "a 404 asks the solver for nothing")
      assert.isFalse(
        result.log.some(
          (entry) => Predicate.isTagged(entry, "FetchStarted") || Predicate.isTagged(entry, "CommandStarted")
        )
      )
      assert.notInclude(result.html, "plate-svg")
      assert.include(result.html, "This drawing sheet is not")
      assert.strictEqual(result.head.title, "Not found · Forkgen")
      assert.deepStrictEqual(result.misses, [])
      assert.strictEqual(result.container.querySelector<HTMLElement>(".app")?.dataset.route, "NotFound")
    })
  )
})
