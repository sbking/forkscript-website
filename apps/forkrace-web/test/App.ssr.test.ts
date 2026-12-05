// @vitest-environment happy-dom
/**
 * Each page renders on the server and hydrates in a fresh document, under what `entry.server.ts` and
 * `entry.client.ts` provide: a Router, and an engine that answers the bundled PRs with real explorations. The first
 * response already holds every interleaving and the incident on program, and the client adopts it without
 * exploring again.
 */
import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

import { App } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { bundledSource } from "../src/services/RaceEngine.ts"
import { appAt, BundledRaces } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

type Rendered = Effect.Success<typeof render>

/** Hydrated as served: nothing missed, the page adopted, and no race fetched again in the browser. */
const assertAdopted = (result: Rendered) => {
  assert.deepStrictEqual(result.misses, [])
  assert.include(result.adopted, "/App")
  assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
}

const text = (result: Rendered, selector: string) => result.container.querySelector(selector)?.textContent ?? null

it.layer(appAt("/"), { buildPerTest: true, timeout: 120_000 })("App SSR, 01 Checkout", (it) => {
  it.effect("renders every schedule, the double charge on program and the PR on the server, and hydrates them", () =>
    Effect.gen(function* () {
      const { checkoutBuggy } = yield* BundledRaces
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.head.title, "Checkout · forkrace")
      assert.strictEqual(result.head.html.lang, "en")
      assert.strictEqual(text(result, "#schedule-tally"), "ALL 6 TIMINGS")
      assert.strictEqual(text(result, "#incident-badge"), "4 INCIDENTS")
      assert.strictEqual(result.container.querySelectorAll(".monitor").length, checkoutBuggy.report.cameras.length)
      assert.strictEqual(
        result.container.querySelector(".monitor[aria-pressed=true]")?.getAttribute("data-camera"),
        "CAM 02"
      )
      assert.match(text(result, '[data-camera="CAM 02"] .mini-alert') ?? "", /DOUBLE CHARGE · \$196\.00/)
      assert.strictEqual(text(result, "#timecode"), "STEP13 / 13")
      assert.strictEqual(
        result.container.querySelectorAll("#pr-code .code-line").length,
        bundledSource.checkout.buggy.trimEnd().split("\n").length
      )
      assert.strictEqual(
        result.container.querySelector("#pr-code [aria-current=step]")?.getAttribute("data-line"),
        "10"
      )
      assert.strictEqual(
        result.container.querySelector("[role=tab][aria-selected=true][data-tape]")?.getAttribute("data-tape"),
        "checkout"
      )
      assert.strictEqual(result.container.querySelector("#pr-desk")?.getAttribute("data-variant"), "buggy")
      assert.isNull(result.container.querySelector("#pr-variant"))
      assert.isNull(result.container.querySelector(".dialog-popup"))
      // The way back to every demo is a real link before any script runs, at the bar's far left.
      const link = result.container.querySelector("#demos-link")
      assert.strictEqual(link?.getAttribute("href"), "/")
      assert.strictEqual(link?.getAttribute("aria-label"), "All 10 Demos")
      assert.strictEqual(result.container.querySelector(".bar")?.firstElementChild, link)
      assert.strictEqual(
        text(result, "#forkscript-premise"),
        "ForkScript runs ordinary async/await across competing promise timings, catching races automatically."
      )
      assert.strictEqual(text(result, ".brand-by"), "by ForkScript")
      // The fix hint is hidden until asked for, and the human layer carries no scheduler vectors or engine jargon.
      assert.isNull(result.container.querySelector("#fix-hint"))
      const shown = text(result, "#console") ?? ""
      assert.notMatch(shown, /\[\d+(, \d+)+\]/)
      assert.notMatch(shown, /VM BRANCH|MCR-01|ON PGM|ASYNC RACE POSTMORTEM|explorePromisesReport/)
    })
  )
})

it.layer(appAt("/?pr=fixed"), { buildPerTest: true, timeout: 120_000 })("App SSR, 01 Checkout with the fix", (it) => {
  it.effect("renders the single clean schedule and the fix's marked lines", () =>
    Effect.gen(function* () {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(text(result, "#schedule-tally"), "1 EXECUTION PATH")
      assert.strictEqual(text(result, "#incident-badge"), "0 INCIDENTS")
      assert.strictEqual(text(result, "#pr-state"), "FIX APPLIED")
      assert.strictEqual(
        text(result, "#premise"),
        "Fixed PR: an in-flight guard blocks the second click before the first await and clears in finally."
      )
      assert.isAbove(result.container.querySelectorAll("#pr-code .is-added").length, 0)
      // The removed lines show inline, unnumbered: the numbered lines are the fixed file's own.
      assert.isAbove(result.container.querySelectorAll("#pr-code .is-removed").length, 0)
      assert.strictEqual(
        result.container.querySelectorAll("#pr-code [data-line]").length,
        bundledSource.checkout.fixed.trimEnd().split("\n").length
      )
      assert.strictEqual(text(result, "#apply-fix"), "Back to Buggy PR")
      assert.strictEqual(result.container.querySelector(".monitor")?.getAttribute("data-verdict"), "clean")
    })
  )
})

for (const [tape, title, tally, alert] of [
  ["search", "Search · forkrace", "ALL 6 TIMINGS", /list is for “ef”/],
  ["cart", "Cart · forkrace", "ALL 6 TIMINGS", /server holds 3/],
  ["auth", "Auth · forkrace", "ALL 20 TIMINGS", /Refresh token reused/],
] as const) {
  it.layer(appAt(`/?tape=${tape}`), { buildPerTest: true, timeout: 120_000 })(`App SSR, ${title}`, (it) => {
    it.effect("renders the tape's incident on program, and hydrates it", () =>
      Effect.gen(function* () {
        const result = yield* render
        assertAdopted(result)
        assert.strictEqual(result.head.title, title)
        assert.strictEqual(text(result, "#schedule-tally"), tally)
        assert.match(text(result, ".monitor[aria-pressed=true] .mini-alert") ?? "", alert)
        assert.strictEqual(
          result.container.querySelector("[role=tab][aria-selected=true][data-tape]")?.getAttribute("data-tape"),
          tape
        )
      })
    )
  })
}

it.layer(appAt("/nowhere"), { buildPerTest: true })("App SSR, a page that isn't a tape", (it) => {
  it.effect("renders the not-found page with its own title, and explores nothing", () =>
    Effect.gen(function* () {
      const result = yield* render
      assert.strictEqual(result.head.title, "Not found · forkrace")
      assert.strictEqual(text(result, "h1"), "Nothing on this channel")
      assert.isNull(result.container.querySelector("#console"))
      assert.deepStrictEqual(result.misses, [])
      assert.deepStrictEqual(result.commands, [])
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
    })
  )
})
