import { Router } from "@effect/ui"
import { HtmlPlay, ssr } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Predicate } from "effect"

import { works } from "#domain/catalog"

import { App } from "../src/app.ts"
import { CargoInstallCommand, NpmInstallCommand } from "../src/components/spec-plate.ts"
import { browserAudioPlatform } from "../src/render/audio-synth.ts"
import { AppRouteSchema } from "../src/routes.ts"
import { appAt } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRouteSchema), { budget: "20 seconds" })

const byId = (id: string) => Locator.attr("id", id)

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
  testIt.effect("opens and closes each hardware insert without changing the patch", () =>
    Effect.gen(function* inspectComponents() {
      const play = yield* HtmlPlay.make(App, Router.props(AppRouteSchema))

      for (const [id, title] of [
        ["effect", "Effect v4"],
        ["effect-ui", "Effect UI"],
        ["psychoscript", "PsychoScript"],
        ["alchemy", "Alchemy v2"],
      ] as const) {
        yield* play.expect(byId(`badge-${id}`)).toHaveAttribute("aria-haspopup", "dialog")
        yield* play.click(byId(`badge-${id}`))
        assert.strictEqual(play.root.model()?.activeBadge, id)
        yield* play.expect(byId("badge-card")).toHaveAttribute("aria-modal", "true")
        yield* play.expect(byId("insert-title")).toHaveText(title)

        if (id === "effect-ui") {
          yield* play.expect(byId("insert-subtitle")).toHaveText("effect/ui · All 11 apps")
          yield* play.expect(Locator.attr("href", "https://ui.effect.website")).toHaveText("ui.effect.website ↗")
          yield* play
            .expect(byId("badge-card"))
            .toHaveText(/Effect UI renders this 3D Eurorack gallery and all 10 live cartridge apps/u)
        }

        yield* play.click(byId("close-badge"))
        assert.isNull(play.root.model()?.activeBadge)
        assert.strictEqual(play.root.model()?.codeTab, "code")
      }
    }).pipe(Effect.scoped)
  )

  testIt.effect("opens the Effect host from its insert and keeps the host controls live", () =>
    Effect.gen(function* inspectHost() {
      const play = yield* HtmlPlay.make(App, Router.props(AppRouteSchema))
      yield* play.expect(Locator.className("code-tab-btn")).toHaveCount(6)
      yield* play.click(byId("badge-effect"))
      yield* play.click(byId("inspect-effect"))
      assert.isNull(play.root.model()?.activeBadge)
      yield* play.expect(byId("code-tab-host")).toHaveAttribute("aria-selected", "true")
      yield* play.expect(byId("host-effect")).toHaveAttribute("aria-pressed", "true")
      yield* play
        .expect(byId("code-view"))
        .toHaveText(
          /forkscript\/effect.*Context\.Service.*Host\.fn.*readEnergy\(\).*Fx\.use\(branchAll\).*\.run\(findExit\)/su
        )
      yield* play.click(byId("host-plain"))
      yield* play.expect(byId("code-view")).toHaveText(/await runtime\.run/u)
      yield* play.click(byId("branch-astar"))
      yield* play.expect(byId("code-view")).toHaveText(/aStar/u)
      yield* play.click(byId("code-tab-code"))
      yield* play.click(byId("code-tab-host"))
      yield* play.expect(byId("host-plain")).toHaveAttribute("aria-pressed", "true")
      yield* play.click(byId("badge-effect"))
      yield* play.click(byId("inspect-effect"))
      assert.isNull(play.root.model()?.activeBadge)
      assert.strictEqual(play.root.model()?.hostStyle, "effect")
      yield* play.click(byId("host-plain"))
      yield* play.click(byId("host-effect"))
      yield* play.expect(byId("host-effect")).toHaveAttribute("aria-pressed", "true")
    }).pipe(Effect.scoped)
  )

  testIt.effect("patches the selected branch mode from SINGLE RUN and restores ALL on reset", () =>
    Effect.gen(function* playBranchButtons() {
      const play = yield* HtmlPlay.make(App, Router.props(AppRouteSchema))
      yield* play.expect(byId("branch-all")).toHaveAttribute("aria-pressed", "true")
      yield* play.expect(Locator.className("code-setup-pip")).toHaveText("ALL · 28 EXPANSIONS")
      yield* play.click(byId("bias-low"))
      yield* play.expect(byId("rack-3d-stage")).toHaveAttribute("data-mode", "singleRun")
      yield* play.click(byId("branch-astar"))
      yield* play.expect(byId("branch-astar")).toHaveAttribute("aria-pressed", "true")
      yield* play.expect(byId("branch-all")).toHaveAttribute("aria-pressed", "false")
      yield* play.expect(byId("handler-expr")).toHaveText("Fx.use(aStar).use(budgetCap(40)).use(trace()).run(findExit)")
      yield* play.click(byId("code-tab-branch"))
      yield* play.expect(byId("code-tab-branch")).toHaveText("A*")
      yield* play.expect(byId("code-view")).toHaveText(/Fx\.handler\(Nav,.*popMin\(\).*k\.resume\(choice\)/su)
      yield* play.click(byId("branch-all"))
      yield* play.expect(byId("code-view")).toHaveText(/Fx\.collector\(Nav,/u)
      yield* play.click(byId("branch-astar"))
      yield* play.click(byId("reset-patch"))
      yield* play.expect(byId("branch-all")).toHaveAttribute("aria-pressed", "true")
      assert.strictEqual(play.root.model()?.branchMode, "all")
    }).pipe(Effect.scoped)
  )

  testIt.effect("keeps a direct patch and disabled scope when a mode button replaces another handler", () =>
    Effect.gen(function* playDirectPatch() {
      const play = yield* HtmlPlay.make(App, Router.props(AppRouteSchema))
      yield* play.keydown(byId("jack-code-out"), "Enter")
      yield* play.keydown(byId("jack-mc-in"), "Enter")
      yield* play.click(byId("trace-scope-toggle"))
      yield* play.expect(byId("handler-expr")).toHaveText("Fx.use(monteCarlo(24)).run(findExit)")
      yield* play.click(byId("branch-astar"))
      yield* play.expect(byId("handler-expr")).toHaveText("Fx.use(aStar).run(findExit)")
      yield* play.expect(byId("rack-3d-stage")).toHaveAttribute("data-middleware", "none")
      yield* play.click(byId("bias-high"))
      yield* play.click(byId("branch-all"))
      yield* play.expect(byId("handler-expr")).toHaveText("Fx.use(branchAll).run(findExit)")
    }).pipe(Effect.scoped)
  )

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
      const effectLink = result.container.querySelector('.spec-links a[href="https://effect.website"]')
      assert.strictEqual(effectLink?.textContent, "Effect ↗")
      assert.strictEqual(effectLink?.getAttribute("rel"), "noopener noreferrer")
      assert.include(
        result.container.querySelector(".spec-copy")?.textContent ?? "",
        "Built with Effect v4, Effect UI, forkscript/effect, and Alchemy."
      )
      const author = result.container.querySelector('.spec-links a.spec-link[href="https://x.com/sbkingio"]')
      assert.strictEqual(author?.textContent, "@sbkingio ↗")
      assert.strictEqual(author?.getAttribute("target"), "_blank")
      assert.strictEqual(author?.getAttribute("rel"), "noopener noreferrer")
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

it.layer(appAt("/?branchMode=astar"), { buildPerTest: true })("App SSR, A* deep link", (testIt) => {
  testIt.effect("adopts an A* search with its real fork and expansion counts", () =>
    Effect.gen(function* verifySearchSsr() {
      const result = yield* render
      assertAdopted(result)
      assert.strictEqual(result.container.querySelector("#branch-astar")?.getAttribute("aria-pressed"), "true")
      assert.strictEqual(
        result.container.querySelector("#handler-expr")?.textContent,
        "Fx.use(aStar).use(budgetCap(40)).use(trace()).run(findExit)"
      )
      assert.include(result.container.querySelector("#crt-telemetry")?.textContent ?? "", "4 FORKS · 6 EXPANSIONS")
      assert.strictEqual(result.container.querySelector(".code-setup-pip")?.textContent, "A* · 6 EXPANSIONS")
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
