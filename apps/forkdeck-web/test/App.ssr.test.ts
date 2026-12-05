// @vitest-environment happy-dom
/**
 * Each page renders on the server and hydrates in a fresh document, under what `entry.server.ts` and `entry.client.ts`
 * provide: a Router, and the real VM (warmed with the calls the page makes, so the render needn't wait on real time).
 * The server's HTML already holds the VM's answer: the boss, the hand and the proved verdict.
 */
import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

import type { PuzzleId } from "#domain/Puzzles"
import type { SolveMode } from "#domain/Turn"

import { App } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { DeckVm } from "../src/services/DeckVm.ts"
import { appAt } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

/** The page's query, and the session hydration's `init` opens. */
const warmPage = (puzzleId: PuzzleId, mode: SolveMode) =>
  Effect.gen(function* () {
    const vm = yield* DeckVm
    yield* vm.initial(puzzleId, mode, "exact-lethal")
    yield* vm.openSession(puzzleId)
  })

const textOf = (container: Element, selector: string) => container.querySelector(selector)?.textContent ?? null

/** Words the page must never show a reader: engine internals and build jargon. */
const jargon =
  /\bVM\b|\bCoW\b|copy-on-write|continuation|transposition|Effect v4|@effect\/ui|\bSSR\b|Web Worker|k\.abort\(\)|FRKSEAL1|effscript/

/** Everything a reader can see or hear on the page: its text, and its titles and labels. */
const humanLayer = (container: Element) =>
  [
    container.textContent ?? "",
    ...[...container.querySelectorAll("*")].flatMap((element) =>
      ["title", "aria-label", "aria-valuetext", "placeholder"].map((name) => element.getAttribute(name) ?? "")
    ),
  ].join("\n")

it.layer(appAt("/", warmPage("brass-warden", "optimal")), { buildPerTest: true, timeout: 180_000 })("App SSR", (it) => {
  it.effect("renders the real table and proof on the server, and hydrates without asking the VM again", () =>
    Effect.gen(function* () {
      const result = yield* render
      const { container, html } = result
      assert.strictEqual(textOf(container, ".boss-name"), "The Brass Warden")
      assert.strictEqual(textOf(container, ".hp-text"), "36 / 36 HP")
      assert.strictEqual(textOf(container, ".verdict"), "Exact lethal in 4 plays")
      assert.strictEqual(container.querySelectorAll(".tarot-hand").length, 5)
      assert.strictEqual(container.querySelectorAll(".tarot-badge").length, 4)
      assert.include(html, 'data-card="cogwork-fury"')
      assert.include(html, "undoMove()")
      // The way back to the gallery is a real link to the site's root, beside the crest.
      assert.strictEqual(container.querySelector("#demos-link")?.getAttribute("href"), "/")
      assert.strictEqual(container.querySelector(".rules-btn"), null)
      assert.strictEqual(
        textOf(container, ".premise"),
        "ForkScript branches mutable playTurn() code in memory to search card orders and Expectimax draws, without undoMove()."
      )
      // The premise says no undo was needed; the telemetry doesn't repeat it.
      assert.match(textOf(container, ".telemetry") ?? "", /^\d+ timelines explored · \d+ cached · \d+\.\d ms$/)
      assert.strictEqual(textOf(container, ".proof-card .folio-h"), "Inside playTurn()")
      assert.notMatch(humanLayer(container), /\bplain\b/i)
      // The default table speaks plain English: none of the engine's internals in its text, titles or labels.
      assert.notMatch(humanLayer(container), jargon)
      // The proof card's code is highlighted on the server, its line numbers kept out of selection and speech.
      assert.isAbove(container.querySelectorAll(".proof-code .tk-kw").length, 0)
      assert.isAbove(container.querySelectorAll(".proof-code .tk-fn").length, 0)
      const numbers = [...container.querySelectorAll(".proof-code .code-no")]
      // Four lines: the pause, the splice, the energy spent and the hit, at their real line numbers.
      assert.deepStrictEqual(
        numbers.map((number) => number.textContent),
        ["231", "239", "240", "248"]
      )
      assert.isTrue(numbers.every((number) => number.getAttribute("aria-hidden") === "true"))
      assert.strictEqual(container.querySelector("[role=tab][aria-selected=true]")?.textContent, "Lines")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      // The client adopted the server's InitialPuzzleState instead of fetching it.
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
      assert.strictEqual(result.head.title, "I. Exact Lethal · Optimal Line · ForkDeck")
      assert.strictEqual(result.head.html.lang, "en")
    })
  )
})

it.layer(appAt("/?puzzle=mirror-oracle&mode=expectimax", warmPage("mirror-oracle", "expectimax")), {
  buildPerTest: true,
  timeout: 180_000,
})("App SSR, Expectimax on Puzzle V", (it) => {
  it.effect("renders the draw-priced openings and every draw world on the server", () =>
    Effect.gen(function* () {
      const result = yield* render
      const { container } = result
      assert.strictEqual(textOf(container, ".verdict"), "75% lethal probability · 4 draw worlds")
      assert.notMatch(humanLayer(container), jargon)
      assert.strictEqual(container.querySelectorAll(".opening").length, 3)
      assert.strictEqual(textOf(container, ".opening.best .opening-p"), "75% lethal")
      assert.strictEqual(container.querySelectorAll(".branch").length, 4)
      assert.strictEqual(result.head.title, "V. Blind Expectimax · Expectimax · ForkDeck")
      assert.deepStrictEqual(result.misses, [])
    })
  )
})

it.layer(appAt("/nowhere", Effect.void), { buildPerTest: true, timeout: 180_000 })(
  "App SSR, a page that isn't a table",
  (it) => {
    it.effect("renders the not-found page with its own title, and asks the VM nothing", () =>
      Effect.gen(function* () {
        const result = yield* render
        assert.strictEqual(result.head.title, "Not found · ForkDeck")
        assert.strictEqual(textOf(result.container, "h1"), "No table here")
        assert.isNull(result.container.querySelector(".arena"))
        assert.deepStrictEqual(result.misses, [])
        assert.deepStrictEqual(result.commands, [])
      })
    )
  }
)
