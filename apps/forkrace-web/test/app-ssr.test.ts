import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, layer } from "@effect/vitest"
import { Effect, Predicate } from "effect"

import { bundledSource } from "#domain/bundled-source"

import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { appAt, BundledRaces } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

type Rendered = Effect.Success<typeof render>

const assertAdopted = (result: Rendered) => {
  assert.deepStrictEqual(result.misses, [])
  assert.include(result.adopted, "/App")
  assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
}

const text = (result: Rendered, selector: string) =>
  result.container.querySelector<HTMLElement>(selector)?.textContent ?? null

layer(appAt("/"), { buildPerTest: true })("App SSR, 01 Checkout", (it) => {
  it.effect("adopts the server-rendered collision, statement, and source at the first failing tick", () =>
    Effect.gen(function* renderCheckout() {
      const { checkoutBuggy } = yield* BundledRaces
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.head.title, "Checkout · ForkRace")
      assert.strictEqual(result.head.html.lang, "en")
      assert.strictEqual(text(result, "#schedule-tally"), "6 timings")
      assert.strictEqual(text(result, "#incident-badge"), "4 failed")
      assert.strictEqual(result.container.querySelectorAll(".monitor").length, checkoutBuggy.report.cameras.length)
      assert.strictEqual(
        result.container.querySelector<HTMLElement>(".monitor[aria-pressed=true]")?.dataset.camera,
        "CAM 02"
      )
      assert.strictEqual(text(result, ".selected .balance strong"), "$196.00")
      assert.strictEqual(text(result, ".selected .duplicate-flag"), "DUPLICATE")
      assert.strictEqual(text(result, ".selected .duplicate .amount"), "$98.00")
      assert.strictEqual(text(result, "#postmortem strong"), "t09 · DOUBLE CHARGE")
      assert.strictEqual(text(result, "#pr-code [aria-current=step] .t-await"), "await")
      assert.strictEqual(text(result, "#pr-code [aria-current=step] .t-call"), "chargeCard")
      assert.strictEqual(result.container.querySelector<SVGElement>(".collision-arc")?.dataset.faultTick, "9")
      assert.lengthOf(result.container.querySelectorAll(".schedule-pill[data-schedule-key]"), 4)
      assert.lengthOf(result.container.querySelectorAll(".guide-key"), 1)
      assert.strictEqual(text(result, "#timecode"), "t09 / 13")
      assert.strictEqual(
        result.container.querySelectorAll("#pr-code .code-line").length,
        bundledSource.checkout.buggy.trimEnd().split("\n").length
      )
      assert.strictEqual(result.container.querySelector<HTMLElement>("#pr-code [aria-current=step]")?.dataset.line, "9")
      assert.strictEqual(
        result.container.querySelector<HTMLElement>("[role=tab][aria-selected=true][data-tape]")?.dataset.tape,
        "checkout"
      )
      assert.strictEqual(result.container.querySelector<HTMLElement>("#pr-desk")?.dataset.variant, "buggy")
      assert.strictEqual(text(result, "#compare-fix"), "Compare Fix")
      assert.isNull(result.container.querySelector<HTMLElement>(".dialog-popup"))

      const link = result.container.querySelector<HTMLElement>("#demos-link")
      assert.strictEqual(link?.getAttribute("href"), "/")
      assert.strictEqual(link?.getAttribute("aria-label"), "All 10 Demos")
      assert.strictEqual(result.container.querySelector<HTMLElement>(".bar")?.firstElementChild, link)
      assert.strictEqual(
        text(result, "#forkscript-premise"),
        "ForkScript explores every legal async/await interleaving of two concurrent calls so race conditions surface before merge."
      )
      assert.strictEqual(text(result, ".brand-by"), "ForkScript")

      assert.isNull(result.container.querySelector<HTMLElement>("#fix-hint"))
      const shown = text(result, "#console") ?? ""
      assert.notMatch(shown, /\[\d+(?:, \d+)+\]/u)
      assert.notMatch(shown, /VM BRANCH|MCR-01|ON PGM|ASYNC RACE POSTMORTEM|explorePromisesReport/u)
    })
  )
})

layer(appAt("/?pr=fixed"), { buildPerTest: true })("App SSR, 01 Checkout with the fix", (it) => {
  it.effect("renders the single clean schedule and the fix's marked lines", () =>
    Effect.gen(function* renderLocked() {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(text(result, "#schedule-tally"), "1 timing")
      assert.strictEqual(text(result, "#incident-badge"), "0 failed")
      assert.strictEqual(result.container.querySelector<HTMLElement>("#fixed")?.getAttribute("aria-pressed"), "true")
      assert.strictEqual(text(result, ".proof h3"), "Invariant holds")
      assert.isNull(result.container.querySelector<SVGElement>(".collision-arc"))
      assert.isNull(result.container.querySelector<HTMLElement>(".is-removed[data-line]"))
      assert.strictEqual(text(result, ".is-removed .code-num"), "")
      assert.strictEqual(
        text(result, "#premise"),
        "An in-flight lock blocks the second click before the first await and clears in finally."
      )
      assert.isAbove(result.container.querySelectorAll("#pr-code .is-added").length, 0)

      assert.isAbove(result.container.querySelectorAll("#pr-code .is-removed").length, 0)
      assert.strictEqual(
        result.container.querySelectorAll("#pr-code [data-line]").length,
        bundledSource.checkout.fixed.trimEnd().split("\n").length
      )
      assert.strictEqual(text(result, "#broken"), "Broken")
      assert.strictEqual(result.container.querySelector<HTMLElement>(".monitor")?.dataset.verdict, "clean")
    })
  )
})

for (const [tape, title, tally, alert] of [
  ["search", "Search · ForkRace", "6 timings", /list is for “co”/u],
  ["cart", "Cart · ForkRace", "6 timings", /server holds 3/u],
  ["auth", "Auth · ForkRace", "20 timings", /Refresh token reused/u],
] as const) {
  layer(appAt(`/?tape=${tape}`), { buildPerTest: true })(`App SSR, ${title}`, (it) => {
    it.effect("renders the tape's incident on program, and hydrates it", () =>
      Effect.gen(function* renderIncident() {
        const result = yield* render
        assertAdopted(result)
        assert.strictEqual(result.head.title, title)
        assert.strictEqual(text(result, "#schedule-tally"), tally)
        assert.match(text(result, ".monitor[aria-pressed=true] .mini-alert") ?? "", alert)
        assert.strictEqual(
          result.container.querySelector<HTMLElement>("[role=tab][aria-selected=true][data-tape]")?.dataset.tape,
          tape
        )
      })
    )
  })
}

layer(appAt("/nowhere"), { buildPerTest: true })("App SSR, a page that isn't a tape", (it) => {
  it.effect("renders the not-found page with its own title, and explores nothing", () =>
    Effect.gen(function* renderUnknown() {
      const result = yield* render
      assert.strictEqual(result.head.title, "Not Found · ForkRace")
      assert.strictEqual(text(result, "h1"), "Nothing on this channel")
      assert.strictEqual(text(result, ".nf-code"), "404 · No Signal")
      assert.strictEqual(text(result, "#home-link"), "Return to ForkRace")
      assert.isNull(result.container.querySelector<HTMLElement>("#console"))
      assert.deepStrictEqual(result.misses, [])
      assert.deepStrictEqual(result.commands, [])
      assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
    })
  )
})
