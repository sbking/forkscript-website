// @vitest-environment happy-dom
/**
 * The server render and hydration: the server opens the level in the ForkScript VM (the `InitialLevelSession`
 * query), so its HTML already holds the real board, HUD and timeline root; the client adopts that state without
 * fetching again, then opens its own session.
 */
import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"

import type { ProofReport, TimelineNode } from "#domain/GameState"
import { BuiltinLevels, type Level } from "#domain/Level"
import type { SealToken } from "#domain/SealToken"

import { App } from "../src/App.ts"
import { AppRoute, levelKeyOf } from "../src/routes.ts"
import { ForkGameVm } from "../src/services/ForkGameVm.ts"
import { Preferences } from "../src/services/Preferences.ts"
import { SaveLinks } from "../src/services/SaveLinks.ts"
import { SoundEngine } from "../src/services/SoundEngine.ts"
import { onOwnScheduler } from "./fixtures.ts"

type Peeks = ReadonlyMap<string, TimelineNode>
type Proofs = ReadonlyMap<string, ProofReport>

const keyOf = (level: Level, token: Option.Option<SealToken>) =>
  `${levelKeyOf(level)}|${Option.getOrElse(token, () => "")}`

/**
 * What the server's `InitialLevelSession` will peek at and prove, peeked and proved ahead of time with a VM of its own,
 * and a sealed turn for `?save=`. `ssr` ends its server phase once the tree is idle on the test clock, but the ForkScript VM yields
 * between slices on real `setImmediate` turns it doesn't wait for; the real server waits on its wall-clock budget.
 */
const prepare = Effect.gen(function* () {
  const vm = yield* ForkGameVm
  const peeks = new Map<string, TimelineNode>()
  const proofs = new Map<string, ProofReport>()
  for (const level of [BuiltinLevels[0]!, BuiltinLevels[3]!]) {
    peeks.set(keyOf(level, Option.none()), yield* vm.peekSession(level, Option.none()))
    proofs.set(levelKeyOf(level), yield* vm.proveLevel(level, Option.none()))
  }
  const live = yield* vm.openSession(BuiltinLevels[0]!, Option.none())
  const good = yield* vm.step(live.sessionId, live.root.id, "S")
  const token = yield* vm.sealSave(live.sessionId, good.id)
  yield* vm.closeSession(live.sessionId)
  peeks.set(keyOf(BuiltinLevels[0]!, Option.some(token)), yield* vm.peekSession(BuiltinLevels[0]!, Option.some(token)))
  return { peeks: peeks as Peeks, proofs: proofs as Proofs, token }
}).pipe(Effect.provide(ForkGameVm.layerInline), Effect.orDie)

/** The inline VM, answering `peekSession` and `proveLevel` with what `prepare` peeked and proved. */
const peekedVm = (peeks: Peeks, proofs: Proofs) =>
  Layer.effect(
    ForkGameVm,
    Effect.gen(function* () {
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

// What `entry.server.ts` and `entry.client.ts` provide, at a URL.
const pageAt = (url: (token: SealToken) => string) =>
  Layer.unwrap(
    Effect.map(prepare, ({ peeks, proofs, token }) =>
      Layer.mergeAll(
        Router.memory({ routes: AppRoute, url: url(token) }),
        peekedVm(peeks, proofs),
        SoundEngine.layerNoop,
        Preferences.layerMemory({ sound: false, progress: { "first-step": 6 } }),
        SaveLinks.layerMemory()
      ).pipe(Layer.provideMerge(TestHost.layer()))
    )
  )

it.layer(
  pageAt(() => "/"),
  { buildPerTest: true }
)("App SSR at /", (it) => {
  it.effect("renders the VM's first board, the HUD and the timeline root, and hydrates without fetching again", () =>
    Effect.gen(function* () {
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      const { html } = result
      // The whole shell is in the server's HTML.
      assert.include(html, "FORKGAME")
      assert.match(html, /class="lvl-name"[^>]*>First Step</)
      assert.match(html, /class="turn-now"[^>]*>0</)
      assert.match(html, /class="turn-max"[^>]*>\/ 12</)
      assert.strictEqual(html.match(/class="plate[ "]/g)?.length, 6)
      assert.include(html, "First Step: turn 0 of 12, playing")
      assert.match(html, /<svg[^>]*class="tree"/)
      assert.match(html, /data-id="0"/)
      assert.include(html, "1 turn")
      assert.include(html, "FORESIGHT")
      // Turn 0's verdict is in the first response: proven on the server, its path kept hidden.
      assert.match(html, /class="verdict"[^>]*>Winnable in 5 moves</)
      assert.match(html, /\d+ unique boards? · \d+ dead ends? · [\d.]+ ms/)
      assert.include(html, "Show Path")
      assert.include(html, "Ghost Swarm")
      assert.include(html, "Step Hint")
      assert.include(html, "Share URL")
      assert.include(html, "Links")
      assert.include(html, "All 10 Demos")
      assert.include(html, "without writing <code>undoMove()</code>.")
      assert.notInclude(html, "wild-showdown")
      assert.deepStrictEqual(result.misses, [])
      assert.strictEqual(result.head.title, "First Step · Forkgame")
      // The client adopted the server's state and query result instead of fetching it.
      assert.include(result.adopted, "/App")
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
      const container = result.container
      assert.strictEqual(container.querySelector(".lvl-name")?.textContent, "First Step")
      assert.strictEqual(container.querySelector(".turn-now")?.textContent, "0")
      assert.strictEqual(container.querySelector(".foresight .verdict")?.textContent, "Winnable in 5 moves")
      assert.strictEqual(container.querySelector(".foresight .tape")?.childElementCount, 0)
      // None of the runtime's vocabulary reaches the player.
      const text = container.textContent ?? ""
      for (const jargon of ["live k", "paused k", "FRKSEAL1", "continuation", "effscript", "fresh VM", "k.abort"]) {
        assert.notInclude(text, jargon)
      }
      assert.strictEqual(container.querySelector(".app")?.getAttribute("data-route"), "Play")
      assert.isNotNull(container.querySelector("canvas.board-canvas"))
    })
  )
})

it.layer(
  pageAt(() => "/?level=crossfire"),
  { buildPerTest: true }
)("App SSR at ?level=crossfire", (it) => {
  it.effect("renders the linked level", () =>
    Effect.gen(function* () {
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      assert.match(result.html, /class="lvl-name"[^>]*>Crossfire</)
      assert.match(result.html, /LEVEL 04/)
      assert.strictEqual(result.head.title, "Crossfire · Forkgame")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
    })
  )
})

it.layer(
  pageAt((token) => `/?save=${token}`),
  { buildPerTest: true }
)("App SSR with ?save=", (it) => {
  it.effect("wakes the sealed turn on the server", () =>
    Effect.gen(function* () {
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      assert.match(result.html, /class="turn-now"[^>]*>1</)
      // A woken turn has no server verdict: the panel says so honestly until the session's search answers.
      assert.match(result.html, /class="verdict"[^>]*>Not searched yet</)
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
    })
  )
})

it.layer(
  pageAt(() => "/nowhere"),
  { buildPerTest: true }
)("App SSR at an unknown path", (it) => {
  it.effect("renders the not-found page, titled as one", () =>
    Effect.gen(function* () {
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      assert.include(result.html, "No timeline here")
      assert.strictEqual(result.head.title, "Not found · Forkgame")
      assert.deepStrictEqual(result.misses, [])
      assert.strictEqual(result.container.querySelector(".app")?.getAttribute("data-route"), "NotFound")
    })
  )
})

it.layer(
  pageAt(() => "/editor?level=first-step"),
  { buildPerTest: true }
)("App SSR at /editor", (it) => {
  it.effect("renders the level editor with its palette and steppers, and hydrates it", () =>
    Effect.gen(function* () {
      const result = yield* ssr(App, Router.props(AppRoute), { budget: "20 seconds" })
      assert.strictEqual(result.head.title, "Level editor · Forkgame")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      assert.match(result.html, /role="toolbar"/)
      assert.match(result.html, /aria-label="Wall"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Wall"/)
      assert.include(result.html, "Prove Solvable")
      const container = result.container
      assert.strictEqual(container.querySelector(".app")?.getAttribute("data-route"), "Editor")
      assert.isNotNull(container.querySelector(".palette-group"))
    })
  )
})
