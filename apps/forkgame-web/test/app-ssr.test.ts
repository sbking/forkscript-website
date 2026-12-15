import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Predicate, Effect, Layer, Option } from "effect"

import type { ProofReport, TimelineNode } from "#domain/game-state"
import { BuiltinLevels } from "#domain/level"
import type { Level } from "#domain/level"
import type { SealToken } from "#domain/seal-token"

import { App } from "../src/app.ts"
import { AppRoutes, levelKeyOf } from "../src/routes.ts"
import { ForkGameVm } from "../src/services/fork-game-vm.ts"
import { Preferences } from "../src/services/preferences.ts"
import { SaveLinks } from "../src/services/save-links.ts"
import { SoundEngine } from "../src/services/sound-engine.ts"
import { onOwnScheduler } from "./fixtures.ts"

type Peeks = ReadonlyMap<string, TimelineNode>

type Proofs = ReadonlyMap<string, ProofReport>

const keyOf = (level: Level, token: Option.Option<SealToken>) =>
  `${levelKeyOf(level)}|${Option.getOrElse(token, () => "")}`

const prepare = Effect.gen(function* verifyPrepare() {
  const vm = yield* ForkGameVm
  const peeks = new Map<string, TimelineNode>()
  const proofs = new Map<string, ProofReport>()

  for (const level of [BuiltinLevels[0], BuiltinLevels[3]]) {
    peeks.set(keyOf(level, Option.none()), yield* vm.peekSession(level, Option.none()))
    proofs.set(levelKeyOf(level), yield* vm.proveLevel(level, Option.none()))
  }

  const live = yield* vm.openSession(BuiltinLevels[0], Option.none())
  const good = yield* vm.step(live.sessionId, live.root.id, "S")
  const token = yield* vm.sealSave(live.sessionId, good.id)
  yield* vm.closeSession(live.sessionId)
  peeks.set(keyOf(BuiltinLevels[0], Option.some(token)), yield* vm.peekSession(BuiltinLevels[0], Option.some(token)))

  return { peeks, proofs, token }
}).pipe(Effect.provide(ForkGameVm.layerInline), Effect.orDie)

const peekedVm = (peeks: Peeks, proofs: Proofs) =>
  Layer.effect(
    ForkGameVm,
    Effect.gen(function* verifyPeekedVm() {
      const inline = yield* ForkGameVm

      return ForkGameVm.of({
        ...inline,
        peekSession: (level, token) => {
          const root = peeks.get(keyOf(level, token))

          return root === undefined ? inline.peekSession(level, token) : Effect.succeed(root)
        },
        proveLevel: (level, bounds) => {
          const proof = proofs.get(levelKeyOf(level))

          return proof === undefined ? inline.proveLevel(level, bounds) : Effect.succeed(proof)
        },
      })
    })
  ).pipe(Layer.provide(onOwnScheduler(ForkGameVm.layerInline)))

const pageAt = (url: (token: SealToken) => string) =>
  Layer.unwrap(
    prepare.pipe(
      Effect.map(({ peeks, proofs, token }) =>
        Layer.mergeAll(
          Router.memory({ routes: AppRoutes, url: url(token) }),
          peekedVm(peeks, proofs),
          SoundEngine.layerNoop,
          Preferences.layerMemory({ sound: false, progress: { "first-step": 6 } }),
          SaveLinks.layerMemory()
        ).pipe(Layer.provideMerge(TestHost.layer()))
      )
    )
  )

layer(
  pageAt(() => "/"),
  { buildPerTest: true }
)("App SSR at /", (it) => {
  it.effect("renders the VM's first board, the HUD and the timeline root, and hydrates without fetching again", () =>
    Effect.gen(function* verifyRendersTheVMSFirstBoardTheHUDAndTheTimelineR() {
      const result = yield* ssr(App, Router.props(AppRoutes), { budget: "20 seconds" })
      const { html } = result

      assert.include(html, "FORKGAME")
      assert.match(html, /class="lvl-name"[^>]*>First Step</u)
      assert.match(html, /class="turn-now"[^>]*>0</u)
      assert.match(html, /class="turn-max"[^>]*>\/ 12</u)
      assert.strictEqual(html.match(/class="plate[ "]/gu)?.length, 6)
      assert.include(html, "First Step: turn 0 of 12, playing")
      assert.match(html, /<svg[^>]*class="tree"/u)
      assert.match(html, /data-id="0"/u)
      assert.include(html, "1 turn")
      assert.include(html, "FORESIGHT")

      assert.match(html, /class="verdict"[^>]*>Solvable in 5 moves</u)
      assert.match(html, /\d+ unique boards? · \d+ dead ends? · [\d.]+ ms/u)
      assert.include(html, "Show Path")
      assert.include(html, "Ghost Trails")
      assert.include(html, "Step Hint")
      assert.include(html, "Seal Turn")
      assert.include(html, "Guide")
      assert.include(html, "All 10 Demos")
      assert.include(html, "without writing <code>undoMove()</code>.")
      assert.notInclude(html, "wild-showdown")
      assert.deepStrictEqual(result.misses, [])
      assert.strictEqual(result.head.title, "ForkGame — Branching Timeline Vault · ForkScript")

      assert.include(result.adopted, "/App")
      assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
      const { container } = result
      assert.strictEqual(container.querySelector(".lvl-name")?.textContent, "First Step")
      assert.strictEqual(container.querySelector(".turn-now")?.textContent, "0")
      assert.strictEqual(container.querySelector(".foresight .verdict")?.textContent, "Solvable in 5 moves")
      assert.strictEqual(container.querySelector(".foresight .tape")?.childElementCount, 0)

      const text = container.textContent ?? ""

      for (const jargon of ["live k", "paused k", "FRKSEAL1", "continuation", "effscript", "fresh VM", "k.abort"]) {
        assert.notInclude(text, jargon)
      }

      assert.strictEqual(container.querySelector<HTMLElement>(".app")?.dataset.route, "Play")
      assert.isNotNull(container.querySelector("canvas.board-canvas"))
    })
  )
})

layer(
  pageAt(() => "/?level=crossfire"),
  { buildPerTest: true }
)("App SSR at ?level=crossfire", (it) => {
  it.effect("renders the linked level", () =>
    Effect.gen(function* verifyRendersTheLinkedLevel() {
      const result = yield* ssr(App, Router.props(AppRoutes), { budget: "20 seconds" })
      assert.match(result.html, /class="lvl-name"[^>]*>Crossfire</u)
      assert.match(result.html, /LEVEL 04/u)
      assert.strictEqual(result.head.title, "Crossfire · ForkGame")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
    })
  )
})

layer(
  pageAt((token) => `/?save=${token}`),
  { buildPerTest: true }
)("App SSR with ?save=", (it) => {
  it.effect("wakes the sealed turn on the server", () =>
    Effect.gen(function* verifyWakesTheSealedTurnOnTheServer() {
      const result = yield* ssr(App, Router.props(AppRoutes), { budget: "20 seconds" })
      assert.match(result.html, /class="turn-now"[^>]*>1</u)

      assert.match(result.html, /class="verdict"[^>]*>Ready to search</u)
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
    })
  )
})

layer(
  pageAt(() => "/nowhere"),
  { buildPerTest: true }
)("App SSR at an unknown path", (it) => {
  it.effect("renders the not-found page, titled as one", () =>
    Effect.gen(function* verifyRendersTheNotFoundPageTitledAsOne() {
      const result = yield* ssr(App, Router.props(AppRoutes), { budget: "20 seconds" })
      assert.include(result.html, "No timeline here")
      assert.strictEqual(result.head.title, "Not Found · ForkGame")
      assert.deepStrictEqual(result.misses, [])
      assert.strictEqual(result.container.querySelector<HTMLElement>(".app")?.dataset.route, "NotFound")
    })
  )
})

layer(
  pageAt(() => "/editor?level=first-step"),
  { buildPerTest: true }
)("App SSR at /editor", (it) => {
  it.effect("renders the level editor with its palette and steppers, and hydrates it", () =>
    Effect.gen(function* verifyRendersTheLevelEditorWithItsPaletteAndSteppe() {
      const result = yield* ssr(App, Router.props(AppRoutes), { budget: "20 seconds" })
      assert.strictEqual(result.head.title, "Level Editor · ForkGame")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      assert.match(result.html, /role="toolbar"/u)
      assert.match(result.html, /aria-label="Wall"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Wall"/u)
      assert.include(result.html, "Prove Solvable")
      const { container } = result
      assert.strictEqual(container.querySelector<HTMLElement>(".app")?.dataset.route, "Editor")
      assert.isNotNull(container.querySelector(".palette-group"))
    })
  )
})
