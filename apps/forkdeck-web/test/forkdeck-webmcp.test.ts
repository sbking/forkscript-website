import { Router } from "@effect/ui"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { assert, describe, it, layer } from "@effect/vitest"
import { registerWebMcpTools, webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpToolResult } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect } from "effect"

import { cardName } from "#domain/Cards"

import { App, AppNoDeps, tableSnapshot } from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { AppRoute } from "../src/routes.ts"
import { DeckVm } from "../src/services/DeckVm.ts"
import type { DeckSnapshot } from "../src/webmcp/forkdeck-snapshot.ts"
import { forkDeckTools, ForkDeckWebMcp } from "../src/webmcp/forkdeck-webmcp.ts"
import type { ForkDeckBridge } from "../src/webmcp/forkdeck-webmcp.ts"
import { appAt, dealtModel, initialOf, routeAt, TestServices, uidOf } from "./fixtures.ts"

const client = { requestUserInteraction: <A>(interaction: () => Promise<A>) => interaction() }

const textOf = (result: WebMcpToolResult) => result.content.map((part) => part.text).join("")

const present = <A>(value: A | undefined, what: string): A => {
  if (value === undefined) {
    throw new Error(`expected ${what}`)
  }

  return value
}

const call = (bridge: ForkDeckBridge, name: string, input: Record<string, string | number | boolean> = {}) => {
  const tool = present(
    forkDeckTools(bridge).find((entry) => entry.name === name),
    `a tool named ${name}`
  )

  return Effect.promise(() => Promise.resolve(tool.execute(input, client)))
}

const dealt = (url: string) =>
  Effect.gen(function* dealtTable() {
    const initial = yield* initialOf("brass-warden")
    const model = yield* dealtModel(routeAt(url), initial)

    return tableSnapshot(model, initial, false)
  })

const recording = (state: DeckSnapshot) => {
  const sent: AppMessage[] = []

  const bridge: ForkDeckBridge = {
    read: Effect.succeed(state),
    send: (message) =>
      Effect.sync(() => {
        sent.push(message)

        return state
      }),
  }

  return { bridge, sent }
}

const tags = (sent: readonly AppMessage[]) => sent.map((message) => message._tag)

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })("ForkDeck WebMCP", (test) => {
  describe("the snapshot", () => {
    test.effect("reads the dealt table, the hand by index, and the optimal proof", () =>
      Effect.gen(function* readsTable() {
        const state = yield* dealt("/")
        const solver = present(state.solver ?? undefined, "an optimal proof")

        assert.strictEqual(state.page, "table")
        assert.strictEqual(state.puzzle.numeral, "I")
        assert.strictEqual(state.mode, "optimal")
        assert.isTrue(state.ready)
        assert.strictEqual(state.phase, "choose")
        assert.strictEqual(state.enemy.hp, 36)
        assert.strictEqual(state.verdict, "Exact lethal in 4 plays")
        assert.deepStrictEqual(
          state.hand.map((card) => card.index),
          state.hand.map((_card, index) => index)
        )
        assert.deepStrictEqual(
          state.hand.map((card) => card.name),
          state.hand.map((card) => cardName(card.card))
        )
        assert.strictEqual(solver.mode, "optimal")
        assert.match(solver.lines[0]?.result ?? "", /^lethal/u)
        assert.strictEqual(solver.lines[0]?.moves[0], solver.nextMove)
      })
    )

    test.effect("keeps Play by Hand free of the proof until it is asked for", () =>
      Effect.gen(function* handTable() {
        const state = yield* dealt("/?mode=hand")

        assert.strictEqual(state.mode, "play")
        assert.strictEqual(state.modeLabel, "Play by Hand")
        assert.isNull(state.solver)
        assert.strictEqual(state.verdict, "Your turn · play a card")
        assert.isFalse(state.canUndo)
      })
    )

    test.effect("says the turn is being dealt before a session opens", () =>
      Effect.sync(() => {
        const s = Story.start(AppNoDeps, { route: routeAt("/") })
        const state = tableSnapshot(s.model, undefined, false)

        assert.isFalse(state.ready)
        assert.isTrue(state.busy)
        assert.strictEqual(state.phase, "dealing")
        assert.strictEqual(state.verdict, "Dealing the turn…")
        assert.lengthOf(state.hand, 0)
      })
    )
  })

  describe("the tools", () => {
    test.effect("play a card by name or index, end the turn, and rewind with real messages", () =>
      Effect.gen(function* playsCards() {
        const state = yield* dealt("/?mode=hand")
        const { bridge, sent } = recording(state)

        const arc = present(
          state.hand.find((card) => card.card === "arc-coil"),
          "Arc Coil in hand"
        )

        const byName = yield* call(bridge, "forkdeck_play_card", { card: "arc coil" })
        const byIndex = yield* call(bridge, "forkdeck_play_card", { index: arc.index })

        yield* call(bridge, "forkdeck_play_card", { action: "end_turn" })
        assert.isUndefined(byName.isError)
        assert.isUndefined(byIndex.isError)
        assert.deepStrictEqual(sent, [
          AppMessage.RequestedPlayCard({ uid: arc.uid }),
          AppMessage.RequestedPlayCard({ uid: arc.uid }),
          AppMessage.RequestedEndTurn(),
        ])

        const rewind = yield* call(bridge, "forkdeck_play_card", { action: "undo" })

        assert.isTrue(rewind.isError)
        assert.match(textOf(rewind), /already at the start/u)
      })
    )

    test.effect("refuse unknown cards, unaffordable cards and malformed input without dispatching", () =>
      Effect.gen(function* refusesPlays() {
        const state = yield* dealt("/?mode=hand")
        const hand = state.hand.map((card) => ({ ...card, playable: card.cost === 0 }))
        const { bridge, sent } = recording({ ...state, hero: { ...state.hero, energy: 0 }, hand })

        const costly = present(
          hand.find((card) => card.cost > 0),
          "a card that costs energy"
        )

        const unknown = yield* call(bridge, "forkdeck_play_card", { card: "Fireball" })
        const unaffordable = yield* call(bridge, "forkdeck_play_card", { index: costly.index })
        const malformed = yield* call(bridge, "forkdeck_play_card", { index: "two" })

        assert.isTrue(unknown.isError)
        assert.match(textOf(unknown), /No card in hand matches "Fireball"/u)
        assert.isTrue(unaffordable.isError)
        assert.match(textOf(unaffordable), /can't be played now/u)
        assert.isTrue(malformed.isError)
        assert.match(textOf(malformed), /^Invalid input/u)
        assert.lengthOf(sent, 0)
      })
    )

    test.effect("switch puzzles by numeral before boss name, and reset the puzzle already on the table", () =>
      Effect.gen(function* switchesPuzzles() {
        const { bridge, sent } = recording(yield* dealt("/"))

        yield* call(bridge, "forkdeck_select_puzzle", { puzzle: "IV" })
        yield* call(bridge, "forkdeck_select_puzzle", { puzzle: "V" })
        yield* call(bridge, "forkdeck_select_puzzle", { puzzle: "sovereign" })
        yield* call(bridge, "forkdeck_select_puzzle", { puzzle: "1" })

        const missing = yield* call(bridge, "forkdeck_select_puzzle", { puzzle: "VI" })

        assert.isTrue(missing.isError)
        assert.deepStrictEqual(sent, [
          AppMessage.RequestedPuzzle({ puzzleId: "thorned-automaton" }),
          AppMessage.RequestedPuzzle({ puzzleId: "mirror-oracle" }),
          AppMessage.RequestedPuzzle({ puzzleId: "clockwork-sovereign" }),
          AppMessage.RequestedResetTurn(),
        ])
      })
    )

    test.effect("switch modes and objectives through the mode and objective groups", () =>
      Effect.gen(function* switchesModes() {
        const { bridge, sent } = recording(yield* dealt("/"))

        yield* call(bridge, "forkdeck_set_mode", { mode: "expectimax", objective: "max-damage" })
        yield* call(bridge, "forkdeck_set_mode", { mode: "play" })

        const bad = yield* call(bridge, "forkdeck_set_mode", { mode: "chaos" })

        assert.isTrue(bad.isError)
        assert.deepStrictEqual(sent, [
          AppMessage.ToggledModeGroup({ value: ["expectimax"] }),
          AppMessage.ToggledObjectiveGroup({ value: ["max-damage"] }),
          AppMessage.ToggledModeGroup({ value: ["hand"] }),
        ])
      })
    )

    test.effect("step the solver, toggle Auto-Play, and prove lethal only where each applies", () =>
      Effect.gen(function* drivesSolver() {
        const solver = recording(yield* dealt("/"))

        yield* call(solver.bridge, "forkdeck_step_solver", { line: 1 })
        yield* call(solver.bridge, "forkdeck_step_solver", { action: "auto_play", enabled: true })

        const proof = yield* call(solver.bridge, "forkdeck_step_solver", { action: "prove_lethal" })

        assert.isTrue(proof.isError)
        assert.deepStrictEqual(tags(solver.sent), [
          "PickedLine",
          "RequestedStepNext",
          "RequestedStepNext",
          "ToggledAutoPlay",
        ])

        const byHand = recording(yield* dealt("/?mode=hand"))
        const step = yield* call(byHand.bridge, "forkdeck_step_solver")

        yield* call(byHand.bridge, "forkdeck_step_solver", { action: "prove_lethal" })
        assert.isTrue(step.isError)
        assert.match(textOf(step), /forkdeck_set_mode/u)
        assert.deepStrictEqual(tags(byHand.sent), ["RequestedProveLethal"])
      })
    )

    test.effect("open the guide or one explainer and hand back its words to teach from", () =>
      Effect.gen(function* opensExplainers() {
        const { bridge, sent } = recording(yield* dealt("/"))

        yield* call(bridge, "forkdeck_toggle_explain")

        const modes = yield* call(bridge, "forkdeck_toggle_explain", { topic: "modes" })

        yield* call(bridge, "forkdeck_toggle_explain", { topic: "guide", open: false })
        assert.match(textOf(modes), /Play Modes & Hand Controls/u)
        assert.deepStrictEqual(sent, [
          AppMessage.ToggledExplainAll(),
          AppMessage.ToggledExplainTopic({ topic: "modes" }),
        ])
      })
    )

    test.effect("register six tools behind the inspector, with the reader marked read-only", () =>
      Effect.gen(function* registersTools() {
        const { bridge } = recording(yield* dealt("/"))
        const realm = { document: {} }
        const handle = registerWebMcpTools(forkDeckTools(bridge), realm)
        const inspector = present(webMcpInspector(realm), "the WebMCP inspector")
        const read = yield* Effect.promise(() => inspector.callTool("forkdeck_get_state"))

        assert.deepStrictEqual(
          inspector.listTools().map((tool) => tool.name),
          [
            "forkdeck_get_state",
            "forkdeck_select_puzzle",
            "forkdeck_set_mode",
            "forkdeck_play_card",
            "forkdeck_step_solver",
            "forkdeck_toggle_explain",
          ]
        )
        assert.isTrue(inspector.listTools()[0]?.annotations?.readOnlyHint)
        assert.isUndefined(read.isError)
        assert.match(textOf(read), /"handSummary"/u)
        handle.dispose()
        assert.lengthOf(inspector.listTools(), 0)
      })
    )
  })
})

const warmed = Effect.gen(function* warmedVm() {
  const vm = yield* DeckVm

  yield* vm.initial("brass-warden", "optimal", "exact-lethal")

  const { root, sessionId } = yield* vm.openSession("brass-warden")
  const arc = yield* vm.step(sessionId, root.id, uidOf(root.view, "arc-coil"))

  yield* vm.solve(sessionId, arc.id, "optimal", "exact-lethal")
})

const play = HtmlPlay.make(App, Router.props(AppRoute))

const byClass = Locator.className

it.layer(appAt("/", warmed), { buildPerTest: true, timeout: 180_000 })("ForkDeck WebMCP, mounted", (test) => {
  test.effect("drives the live table through the mount: a real card flight, the guide, undo and a mode switch", () =>
    Effect.gen(function* drivesLiveTable() {
      const p = yield* play
      const vm = yield* DeckVm
      const initial = yield* vm.initial("brass-warden", "optimal", "exact-lethal")
      const read = Effect.sync(() => tableSnapshot(present(p.root.model(), "the App model"), initial, false))

      const bridge: ForkDeckBridge = {
        read,
        send: (message) => Effect.andThen(Effect.orDie(p.mounted(ForkDeckWebMcp, message)), read),
      }

      yield* p.expectMount(ForkDeckWebMcp({ snapshot: yield* read }))

      const start = yield* call(bridge, "forkdeck_get_state")

      assert.match(textOf(start), /"verdict":"Exact lethal in 4 plays"/u)

      const played = yield* call(bridge, "forkdeck_play_card", { card: "Arc Coil" })

      assert.isUndefined(played.isError)
      assert.match(textOf(played), /"played":"Arc Coil"/u)
      yield* p.expect(byClass("tarot-hand")).toHaveCount(4)
      yield* p.expect(byClass("hp-text")).toHaveText("28 / 36 HP")
      yield* p.expect(byClass("flight-stage")).toExist()

      yield* call(bridge, "forkdeck_toggle_explain")
      yield* p.expect(byClass("explain-banner")).toExist()
      yield* call(bridge, "forkdeck_toggle_explain", { open: false })
      yield* p.expect(byClass("explain-banner")).toBeAbsent()

      const undone = yield* call(bridge, "forkdeck_play_card", { action: "undo" })

      assert.isUndefined(undone.isError)
      yield* p.expect(byClass("hp-text")).toHaveText("36 / 36 HP")
      yield* p.expect(byClass("tarot-hand")).toHaveCount(5)

      const moved = yield* call(bridge, "forkdeck_set_mode", { mode: "play" })
      const refused = yield* call(bridge, "forkdeck_step_solver")

      assert.match(textOf(moved), /"mode":"Play by Hand"/u)
      yield* p.expect(Locator.attr("data-mode", "hand")).toExist()
      assert.isTrue(refused.isError)
    })
  )
})
