import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Predicate } from "effect"

import { works } from "#domain/catalog"

import { App } from "../src/app.ts"
import { CargoInstallCommand, NpmInstallCommand } from "../src/components/spec-plate.ts"
import { browserAudioPlatform } from "../src/render/audio-synth.ts"
import { AppRouteSchema } from "../src/routes.ts"
import { appAt } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRouteSchema), { budget: "20 seconds" })

type Rendered = Effect.Success<typeof render>

const isFetchStarted = Predicate.isTagged("FetchStarted")

const assertAdopted = (result: Rendered) => {
  assert.deepStrictEqual(result.misses, [])
  assert.include(result.adopted, "/App")
  assert.isFalse(result.log.some(isFetchStarted))
}

const bannedVisitorTerms: readonly RegExp[] = [
  /FRKSEAL1/u,
  /k\.abort\(\)/u,
  /effscript/iu,
  /Effect v4/u,
  /@effect\/ui/u,
  /Rat Stack/u,
  /effect-tsgo/u,
  /Save-scum/iu,
  /Fork\.choose/u,
  /Exhibition Catalogue/iu,
]

it("does not fetch the audio bank on a DOM without Web Audio", () => {
  const platform = browserAudioPlatform()
  assert.isNull(platform.createContext)
  assert.isNull(platform.http)
})

it.layer(appAt("/"), { buildPerTest: true })("App SSR, the Eurorack patchbay", (testIt) => {
  testIt.effect("renders live VM telemetry, 10 ROM cartridges, and spec plate cleanly and adopts without refetch", () =>
    Effect.gen(function* verifyRackSsr() {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.head.title, "ForkScript — Fork running code mid-loop")
      assert.strictEqual(result.head.html.lang, "en")
      assert.include(result.html, "Fork running code mid-loop.")
      assert.strictEqual(
        result.container.querySelector("#handler-expr")?.textContent,
        "Fx.use(branchAll).use(budgetCap(40)).use(trace()).run(findExit)"
      )
      assert.strictEqual(result.container.querySelector('[data-crt-stat="setup"]')?.textContent, "LIVE · 10 FORKS")
      assert.strictEqual(result.container.querySelector('[data-crt-stat="peak"]')?.textContent, "BEST 70⚡")
      assert.strictEqual(result.container.querySelector("#audio-toggle")?.getAttribute("aria-checked"), "true")

      const links = Array.from(result.container.querySelectorAll("a[data-cartridge]"), (el) => el.getAttribute("href"))
      assert.deepStrictEqual(
        links,
        works.map((work) => work.path)
      )

      assert.include(result.html, "https://github.com/anomalyco/psychoscript")
      assert.notInclude(result.html, "anoma.ly")
      assert.notInclude(result.html, "Anomaly's")
      assert.notInclude(result.html, "Anomaly")
      assert.strictEqual(result.container.querySelector("#install-npm-code")?.textContent, NpmInstallCommand)
      assert.strictEqual(result.container.querySelector("#install-cargo-code")?.textContent, CargoInstallCommand)
      assert.isNotNull(result.container.querySelector('#postit-controls[data-note-index="0"][data-note-page="1/4"]'))
      assert.isNotNull(result.container.querySelector('#postit-controls [data-note-action="copy-npm"]'))
      assert.isNotNull(result.container.querySelector('#postit-controls [data-note-action="copy-cargo"]'))
      assert.isNotNull(result.container.querySelector('#postit-peel[data-note-action="peel"]'))
      assert.isNull(result.container.querySelector("#rack-apps-cue"))
      assert.isNull(result.container.querySelector("#postit-open-hand"))
      assert.isNull(result.container.querySelector("#postit-hand-overlay"))
      assert.isNull(result.container.querySelector("#mobile-postit-trigger"))

      const visible = `${result.head.title} ${result.container.textContent ?? ""}`

      for (const term of bannedVisitorTerms) {
        assert.notMatch(visible, term, String(term))
      }
    })
  )
})

it.layer(appAt("/missing-module"), { buildPerTest: true })("App SSR, not found route", (testIt) => {
  testIt.effect("renders the 404 screen cleanly without invoking the VM", () =>
    Effect.gen(function* verifyNotFoundSsr() {
      const result = yield* render
      assert.strictEqual(result.head.title, "Signal Lost · ForkScript")
      assert.isNotNull(result.container.querySelector("#not-found"))
      assert.isNull(result.container.querySelector("#rack-main"))
      assert.deepStrictEqual(result.misses, [])
      assert.isFalse(result.log.some(isFetchStarted))
    })
  )
})
