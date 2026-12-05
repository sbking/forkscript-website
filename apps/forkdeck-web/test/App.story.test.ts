/**
 * ForkDeck's update logic as Stories: every Command the table issues, answered with its real work against the inline
 * ForkScript VM (`settle`), so each assertion is about what the VM really computed.
 */
import { Command } from "@effect/ui"
import { HtmlCommand } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { Effect } from "effect"

import { RulesDialog, RulesDialogMessage } from "#components/RulesDialog"
import { solveModeOf } from "#domain/Table"
import { solveKey } from "#domain/Timeline"
import { NodeId, type OptimalReport, SessionId, type SolveReport } from "#domain/Turn"

import {
  AppNoDeps,
  CloseSession,
  type KeyFacts,
  keyMessage,
  OpenSession,
  SolveNode,
  StepCard,
  WaitBeforeAutoStep,
} from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { searchOfRoute } from "../src/routes.ts"
import { initialOf, recommendedUid, restoredModel, routeAt, settle, TestServices, uidOf } from "./fixtures.ts"

const optimal = (report: SolveReport | undefined): OptimalReport => {
  assert.strictEqual(report?.mode, "optimal")
  return report as OptimalReport
}

/** The Commands `drain` answers with their real work. */
const workCommands = [OpenSession, StepCard, SolveNode, CloseSession] as const

/** A story at `url`, with its query loaded and its first session dealt by the real VM. */
const start = (url: string) =>
  Effect.gen(function* () {
    const route = routeAt(url)
    const search = searchOfRoute(route)
    const s = yield* Story.make(AppNoDeps, { route })
    const initial = yield* initialOf(
      search.puzzle,
      solveModeOf(search.mode),
      search.mode === "hand" ? "exact-lethal" : search.objective
    )
    s.loaded("initial", initial).expectExact(OpenSession.make({ puzzleId: search.puzzle, request: 0 }))
    yield* settle(s, OpenSession)
    const timeline = s.model.timeline
    assert.isNotNull(timeline)
    return { s, initial, sessionId: timeline!.sessionId, root: timeline!.nodes[0]! }
  })

type AppStory = Effect.Success<ReturnType<typeof start>>["s"]

/** Answers every running Command with its real work until nothing is pending, as the browser's runtime would. */
const drain = (s: AppStory) =>
  Effect.gen(function* () {
    for (let guard = 0; guard < 40; guard++) {
      const running = s.pending.find((entry) => entry.status === "running")
      if (running === undefined) return
      const definition = workCommands.find((command) => Command.nameOf(command) === running.command.name)
      if (definition === undefined) return
      yield* settle(s, definition)
    }
  })

const active = (s: AppStory) => {
  const timeline = s.model.timeline!
  return timeline.nodes[timeline.activeId]!
}

const keys = (key: string, facts: Partial<KeyFacts> = {}): KeyFacts => ({
  key,
  shift: false,
  ctrl: false,
  alt: false,
  meta: false,
  repeat: false,
  editable: false,
  composing: false,
  defaultPrevented: false,
  modal: false,
  ...facts,
})

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })("App story", (it) => {
  describe("dealing", () => {
    it.effect("deals the URL's puzzle and shows the server's proof for the root without solving again", () =>
      Effect.gen(function* () {
        const { initial, root, s } = yield* start("/")
        assert.strictEqual(s.model.puzzleId, "brass-warden")
        assert.strictEqual(s.model.opening, null)
        assert.strictEqual(root.view.enemy.hp, 36)
        assert.strictEqual(optimal(initial.report).lines[0]!.outcome.enemyHp, 0)
        // The root's proof came with the query: no SolveNode for it.
        s.expectNone()
      })
    )

    it.effect("a 404 deals nothing and keeps the default puzzle under its message", () =>
      Effect.gen(function* () {
        const s = yield* Story.make(AppNoDeps, { route: routeAt("/nowhere") })
        assert.strictEqual(s.model.route._tag, "NotFound")
        assert.strictEqual(s.model.opening, null)
        s.expectNone()
        // Leaving the 404 for the table deals the puzzle.
        s.send(AppMessage.ChangedRoute({ route: routeAt("/") }))
          .expectExact(OpenSession.make({ puzzleId: "brass-warden", request: 1 }))
          .loaded("initial", yield* initialOf("brass-warden"))
        yield* settle(s, OpenSession)
        assert.strictEqual(s.model.timeline?.puzzleId, "brass-warden")
      })
    )

    it.effect("a new puzzle closes the old session and deals its own; a stale open is closed on arrival", () =>
      Effect.gen(function* () {
        const { root, s, sessionId } = yield* start("/")
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?puzzle=gilded-sentinel") }))
          .expectExact(CloseSession.make({ sessionId }), OpenSession.make({ puzzleId: "gilded-sentinel", request: 1 }))
          .loaded("initial", yield* initialOf("gilded-sentinel"))
        assert.isTrue(s.model.timeline === null, "the old session leaves the table at once")
        yield* drain(s)
        assert.strictEqual(s.model.timeline?.puzzleId, "gilded-sentinel")
        assert.strictEqual(active(s).view.enemy.name, "The Gilded Sentinel")
        const stale = SessionId.make("deck-stale")
        s.send(AppMessage.SucceededOpenSession({ request: 0, session: { sessionId: stale, root } })).expectExact(
          CloseSession.make({ sessionId: stale })
        )
        yield* drain(s)
        assert.strictEqual(s.model.timeline?.puzzleId, "gilded-sentinel")
      })
    )

    it.effect("switching puzzles after finishing a turn resets turn, animation, and explain state cleanly", () =>
      Effect.gen(function* () {
        const { s } = yield* start("/?mode=hand")
        for (const card of ["hex", "cogwork-fury", "arc-coil", "quick-dagger"] as const) {
          s.send(AppMessage.RequestedPlayCard({ uid: uidOf(active(s).view, card) }))
          yield* settle(s, StepCard)
        }
        s.send(AppMessage.RequestedEndTurn())
        yield* settle(s, StepCard)
        assert.strictEqual(active(s).view.outcome?.result, "lethal")
        assert.isTrue(s.model.solved["brass-warden"])
        assert.isNotNull(s.model.playFx)
        s.send(AppMessage.ToggledExplainTopic({ topic: "arena" }))
        assert.strictEqual(s.model.explainTopic, "arena")

        // Switch to Puzzle IV: solved state from Puzzle I must not bleed into the fresh turn.
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?puzzle=thorned-automaton&mode=hand") })).loaded(
          "initial",
          yield* initialOf("thorned-automaton", "optimal", "exact-lethal")
        )
        assert.isTrue(s.model.timeline === null, "the old session leaves the table immediately")
        assert.isNull(s.model.playFx)
        assert.isNull(s.model.explainTopic)
        assert.strictEqual(s.model.trailEnd, 0)
        yield* drain(s)
        assert.strictEqual(s.model.timeline?.puzzleId, "thorned-automaton")
        assert.strictEqual(s.model.timeline?.activeId, 0)
        assert.isNull(active(s).view.outcome)
        assert.strictEqual(active(s).view.enemy.hp, 20)
        assert.lengthOf(active(s).view.played, 0)
        assert.isUndefined(s.model.solved["thorned-automaton"])
      })
    )
  })

  describe("Play by Hand", () => {
    it.effect("plays through the VM, jumps back along the timeline without replaying, and branches", () =>
      Effect.gen(function* () {
        const { root, s, sessionId } = yield* start("/?mode=hand")
        const hex = uidOf(root.view, "hex")
        s.send(AppMessage.RequestedPlayCard({ uid: hex })).expectExact(
          StepCard.make({ sessionId, from: root.id, choice: hex })
        )
        assert.isTrue(s.model.stepping)
        yield* settle(s, StepCard)
        // Play by Hand never solves on its own.
        s.expectNone()
        const afterHex = active(s)
        assert.strictEqual(afterHex.view.enemy.vulnerable, 2)
        // Clicking/tapping a status pill or intent toggles its tooltip open, keeps hover/pointer-opened tips open on click, and closes on a second click.
        s.send(AppMessage.ToggledTip({ tip: "enemy-vulnerable" })).expectNone()
        assert.strictEqual(s.model.tip, "enemy-vulnerable")
        assert.isTrue(s.model.tipPinned)
        // Warm TooltipProvider opens the next tooltip on pointer arrival right before click; click pins it instead of closing it.
        s.send(AppMessage.RequestedOpenTip({ tip: "intent" })).expectNone()
        assert.strictEqual(s.model.tip, "intent")
        assert.isFalse(s.model.tipPinned)
        s.send(AppMessage.ToggledTip({ tip: "intent" })).expectNone()
        assert.strictEqual(s.model.tip, "intent")
        assert.isTrue(s.model.tipPinned)
        s.send(AppMessage.ToggledTip({ tip: "intent" })).expectNone()
        assert.isNull(s.model.tip)
        assert.isFalse(s.model.tipPinned)
        s.send(AppMessage.RequestedPlayCard({ uid: uidOf(afterHex.view, "cogwork-fury") }))
        yield* settle(s, StepCard)
        assert.strictEqual(active(s).view.hero.strength, 2)
        assert.strictEqual(s.model.trailEnd, 2)

        // A bead is a jump: no Command, and the trail past it stays.
        s.send(AppMessage.PickedBead({ id: NodeId.make(0) })).expectNone()
        assert.strictEqual(s.model.timeline?.activeId, 0)
        assert.strictEqual(s.model.trailEnd, 2)
        // The same card again is the node it made before.
        s.send(AppMessage.RequestedPlayCard({ uid: hex })).expectNone()
        assert.strictEqual(s.model.timeline?.activeId, afterHex.id)
        s.send(AppMessage.RequestedUndo()).expectNone()
        assert.strictEqual(s.model.timeline?.activeId, 0)

        // A different card from the root is a new branch, from the root's untouched world.
        s.send(AppMessage.RequestedPlayCard({ uid: uidOf(root.view, "arc-coil") }))
        yield* settle(s, StepCard)
        const coil = active(s)
        assert.strictEqual(coil.parentId, 0)
        assert.strictEqual(coil.view.enemy.hp, 28)
        assert.strictEqual(coil.view.hero.strength, 0)
        assert.strictEqual(s.model.trailEnd, coil.id)
        assert.lengthOf(s.model.timeline!.nodes, 4)
      })
    )

    it.effect("ignores a card that can't be played and a second play while one is in flight", () =>
      Effect.gen(function* () {
        const { root, s, sessionId } = yield* start("/?mode=hand&puzzle=gilded-sentinel")
        const bash = uidOf(root.view, "bash")
        s.send(AppMessage.RequestedPlayCard({ uid: bash }))
          .send(AppMessage.RequestedPlayCard({ uid: uidOf(root.view, "strike") }))
          .expectExact(StepCard.make({ sessionId, from: root.id, choice: bash }))
        yield* settle(s, StepCard)
        s.send(AppMessage.RequestedPlayCard({ uid: uidOf(active(s).view, "strike") }))
        yield* settle(s, StepCard)
        // Out of energy: Twin Slash is in hand but can't be played, and nothing is sent for it or for a card not held.
        const view = active(s).view
        const twin = view.hand.find((card) => card.card === "twin-slash")!
        assert.isFalse(twin.playable)
        s.send(AppMessage.RequestedPlayCard({ uid: twin.uid }))
          .send(AppMessage.RequestedPlayCard({ uid: "no-such-card" }))
          .expectNone()
        assert.strictEqual(s.model.timeline?.activeId, 2)
      })
    )

    it.effect("Prove Lethal from Here solves the node on the table, and only that proof shows", () =>
      Effect.gen(function* () {
        const { root, s, sessionId } = yield* start("/?mode=hand")
        s.send(AppMessage.RequestedPlayCard({ uid: uidOf(root.view, "hex") }))
        yield* settle(s, StepCard)
        const node = active(s)
        s.send(AppMessage.RequestedProveLethal()).expectExact(
          SolveNode.make({ sessionId, nodeId: node.id, mode: "optimal", objective: "exact-lethal" })
        )
        assert.strictEqual(s.model.proving, node.id)
        assert.strictEqual(s.model.tab, "lines")
        yield* settle(s, SolveNode)
        const proof = optimal(s.model.solves[solveKey(node.id, "optimal", "exact-lethal")])
        assert.strictEqual(proof.lines[0]!.outcome.enemyHp, 0)
        assert.isNull(s.model.solving)
      })
    )

    it.effect("finishing a puzzle at exactly 0 HP by hand seals it", () =>
      Effect.gen(function* () {
        const { s } = yield* start("/?mode=hand")
        for (const card of ["hex", "cogwork-fury", "arc-coil", "quick-dagger"] as const) {
          s.send(AppMessage.RequestedPlayCard({ uid: uidOf(active(s).view, card) }))
          yield* settle(s, StepCard)
        }
        s.send(AppMessage.RequestedEndTurn())
        yield* settle(s, StepCard)
        assert.strictEqual(active(s).view.outcome?.result, "lethal")
        assert.strictEqual(active(s).view.outcome?.enemyHp, 0)
        assert.isTrue(s.model.solved["brass-warden"])
      })
    )

    it.effect(
      "stepping cards with the solver and only clicking End Turn in Hand mode does not earn solved by hand",
      () =>
        Effect.gen(function* () {
          const { s } = yield* start("/")
          for (let step = 0; step < 4; step++) {
            s.send(AppMessage.RequestedStepNext())
            yield* drain(s)
          }
          s.send(AppMessage.ChangedRoute({ route: routeAt("/?mode=hand") }))
          s.send(AppMessage.RequestedEndTurn())
          yield* settle(s, StepCard)
          assert.strictEqual(active(s).view.outcome?.result, "lethal")
          assert.isUndefined(s.model.solved["brass-warden"])
          // Resetting and replaying the exact same cached cards purely by hand DOES earn solved by hand.
          s.send(AppMessage.RequestedResetTurn()).expectNone()
          for (const card of ["hex", "cogwork-fury", "arc-coil", "quick-dagger"] as const) {
            s.send(AppMessage.RequestedPlayCard({ uid: uidOf(active(s).view, card) })).expectNone()
          }
          s.send(AppMessage.RequestedEndTurn()).expectNone()
          assert.strictEqual(active(s).view.outcome?.result, "lethal")
          assert.isTrue(s.model.solved["brass-warden"])
        })
    )

    it.effect(
      "playing cards by hand, rewinding, and replaying them via Optimal Step Next does not earn solved by hand",
      () =>
        Effect.gen(function* () {
          const { s } = yield* start("/?mode=hand")
          for (const card of ["hex", "cogwork-fury", "arc-coil", "quick-dagger"] as const) {
            s.send(AppMessage.RequestedPlayCard({ uid: uidOf(active(s).view, card) }))
            yield* settle(s, StepCard)
          }
          s.send(AppMessage.RequestedResetTurn()).expectNone()
          s.send(AppMessage.ChangedRoute({ route: routeAt("/") }))
          s.loaded("initial", yield* initialOf("brass-warden"))
          for (let step = 0; step < 4; step++) {
            s.send(AppMessage.RequestedStepNext())
            yield* drain(s)
          }
          s.send(AppMessage.ChangedRoute({ route: routeAt("/?mode=hand") }))
          s.send(AppMessage.RequestedEndTurn())
          yield* settle(s, StepCard)
          assert.strictEqual(active(s).view.outcome?.result, "lethal")
          assert.isUndefined(s.model.solved["brass-warden"])
        })
    )

    it.effect("tapping an arena pile counter opens Log & Piles on that pile and scrolls the folio into view", () =>
      Effect.gen(function* () {
        const { s } = yield* start("/")
        s.send(AppMessage.InspectedPile({ pile: "exhaust" }))
        assert.strictEqual(s.model.tab, "log")
        assert.strictEqual(s.model.pile, "exhaust")
        assert.lengthOf(s.pending, 1)
        assert.strictEqual(s.pending[0]!.command.name, Command.nameOf(HtmlCommand.ScrollIntoView))
        s.resolve(HtmlCommand.ScrollIntoView, { found: true }).expectNone()
      })
    )
  })

  describe("the solvers", () => {
    it.effect("Step Next plays the proved line's first card and keeps a live solve for the next node", () =>
      Effect.gen(function* () {
        const { initial, root, s, sessionId } = yield* start("/")
        s.send(AppMessage.RequestedStepNext()).expectExact(
          StepCard.make({ sessionId, from: root.id, choice: recommendedUid(root.view, initial.report) })
        )
        yield* settle(s, StepCard)
        const node = active(s)
        s.expectExact(SolveNode.make({ sessionId, nodeId: node.id, mode: "optimal", objective: "exact-lethal" }))
        yield* settle(s, SolveNode)
        const line = optimal(s.model.solves[solveKey(node.id, "optimal", "exact-lethal")]).lines[0]!
        assert.strictEqual(line.outcome.enemyHp, 0)
        assert.strictEqual(line.steps.filter((step) => step.kind === "play").length, 3)
      })
    )

    it.effect(
      "Step Next and Auto-Play follow a picked runner-up line to its end instead of snapping back to line 1",
      () =>
        Effect.gen(function* () {
          const { initial, root, s, sessionId } = yield* start("/")
          const second = optimal(initial.report).lines[1]!
          assert.deepStrictEqual(
            second.steps.map((step) => step.card ?? step.kind),
            ["hex", "quick-dagger", "cogwork-fury", "arc-coil", "end"]
          )
          assert.strictEqual(second.outcome.enemyHp, 3)
          s.send(AppMessage.PickedLine({ index: 1 })).expectNone()
          s.send(AppMessage.RequestedStepNext()).expectExact(
            StepCard.make({ sessionId, from: root.id, choice: uidOf(root.view, "hex") })
          )
          yield* settle(s, StepCard)
          const afterHex = active(s)
          s.expectExact(SolveNode.make({ sessionId, nodeId: afterHex.id, mode: "optimal", objective: "exact-lethal" }))
          assert.deepStrictEqual(
            s.model.plan?.steps.map((step) => step.card ?? step.kind),
            ["quick-dagger", "cogwork-fury", "arc-coil", "end"]
          )
          // Line 2's next card, not line 1's (Cogwork Fury), even before this node's own solve lands.
          s.send(AppMessage.RequestedStepNext()).expectExact(
            StepCard.make({ sessionId, from: afterHex.id, choice: uidOf(afterHex.view, "quick-dagger") })
          )
          yield* settle(s, StepCard)
          // Auto-Play carries the same line on to its End.
          s.send(AppMessage.ToggledAutoPlay())
          for (let guard = 0; guard < 16 && s.model.autoPlay; guard++) {
            const waiting = s.pending.find((entry) => entry.command.name === Command.nameOf(WaitBeforeAutoStep))
            if (waiting !== undefined) {
              s.resolve(WaitBeforeAutoStep, AppMessage.CompletedWaitBeforeAutoStep({ seq: s.model.autoSeq }))
            } else {
              yield* drain(s)
            }
          }
          yield* drain(s)
          const ended = active(s).view
          assert.deepStrictEqual(ended.played, ["hex", "quick-dagger", "cogwork-fury", "arc-coil"])
          assert.strictEqual(ended.outcome?.result, "survived")
          assert.strictEqual(ended.outcome?.enemyHp, 3)
          assert.isNull(s.model.plan)
          assert.isFalse(s.model.autoPlay)
        })
    )

    it.effect("a manual move drops the followed line: Step Next goes back to the best line", () =>
      Effect.gen(function* () {
        const { initial, root, s } = yield* start("/")
        s.send(AppMessage.PickedLine({ index: 1 }))
        s.send(AppMessage.RequestedStepNext())
        yield* settle(s, StepCard)
        assert.isNotNull(s.model.plan)
        s.send(AppMessage.RequestedUndo())
        assert.isNull(s.model.plan)
        assert.strictEqual(s.model.line, 0)
        // Both lines open with Hex: Step Next from the root jumps to the Hex node already played, asking nothing.
        const hex = s.model.timeline!.nodes.find((node) => node.parentId === root.id)!
        assert.strictEqual(hex.card, "hex")
        assert.strictEqual(optimal(initial.report).lines[0]!.steps[0]!.card, "hex")
        s.send(AppMessage.RequestedStepNext())
        assert.strictEqual(s.model.timeline?.activeId, hex.id)
        assert.isNull(s.model.plan)
        // From there it plays line 1's next card, Cogwork Fury, not line 2's Quick Dagger.
        yield* drain(s)
        s.send(AppMessage.RequestedStepNext())
        yield* drain(s)
        assert.strictEqual(active(s).parentId, hex.id)
        assert.strictEqual(active(s).card, "cogwork-fury")
        assert.isNull(s.model.plan)
        // Picking a line, then playing a card by hand, drops it too.
        s.send(AppMessage.PickedLine({ index: 1 })).send(AppMessage.RequestedStepNext())
        yield* drain(s)
        const node = active(s)
        assert.isNotNull(s.model.plan)
        s.send(AppMessage.RequestedPlayCard({ uid: node.view.hand.find((card) => card.playable)!.uid }))
        assert.isNull(s.model.plan)
        yield* drain(s)
      })
    )

    it.effect("Auto-Play waits between plays and stops when the turn ends", () =>
      Effect.gen(function* () {
        const { s } = yield* start("/?puzzle=gilded-sentinel")
        s.send(AppMessage.ToggledAutoPlay())
        assert.isTrue(s.model.autoPlay)
        for (let guard = 0; guard < 12 && s.model.autoPlay; guard++) {
          const waiting = s.pending.find((entry) => entry.command.name === Command.nameOf(WaitBeforeAutoStep))
          if (waiting !== undefined) {
            s.resolve(WaitBeforeAutoStep, AppMessage.CompletedWaitBeforeAutoStep({ seq: s.model.autoSeq }))
          } else {
            yield* drain(s)
          }
        }
        yield* drain(s)
        assert.isFalse(s.model.autoPlay)
        const ended = active(s).view
        assert.strictEqual(ended.outcome?.result, "lethal")
        assert.deepStrictEqual(ended.played, ["scales", "bash", "twin-slash"])
        s.expectNone()
      })
    )

    it.effect("pausing Auto-Play makes its pending wait do nothing", () =>
      Effect.gen(function* () {
        const { s } = yield* start("/?puzzle=gilded-sentinel")
        s.send(AppMessage.ToggledAutoPlay())
        yield* drain(s)
        s.expectExact(WaitBeforeAutoStep.make({ seq: 1 }))
        s.send(AppMessage.ToggledAutoPlay())
        assert.isFalse(s.model.autoPlay)
        s.resolve(WaitBeforeAutoStep, AppMessage.CompletedWaitBeforeAutoStep({ seq: 1 })).expectNone()
        assert.lengthOf(s.model.timeline!.nodes, 2)
      })
    )

    it.effect("Expectimax on V draws first: the plan's prefix is the Hourglass, then a fresh forked solve", () =>
      Effect.gen(function* () {
        const { initial, root, s, sessionId } = yield* start("/?puzzle=mirror-oracle&mode=expectimax")
        assert.strictEqual(initial.report.mode, "expectimax")
        assert.strictEqual(initial.report.mode === "expectimax" && initial.report.best.lethal, 0.75)
        s.send(AppMessage.RequestedStepNext()).expectExact(
          StepCard.make({ sessionId, from: root.id, choice: uidOf(root.view, "hourglass") })
        )
        yield* settle(s, StepCard)
        const node = active(s)
        assert.lengthOf(node.drew, 1)
        s.expectExact(SolveNode.make({ sessionId, nodeId: node.id, mode: "expectimax", objective: "exact-lethal" }))
        yield* settle(s, SolveNode)
        const report = s.model.solves[solveKey(node.id, "expectimax", "exact-lethal")]
        assert.strictEqual(report?.mode, "expectimax")
      })
    )

    it.effect("a new objective keeps the session and solves for it", () =>
      Effect.gen(function* () {
        const { s, sessionId } = yield* start("/?puzzle=thorned-automaton")
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?puzzle=thorned-automaton&objective=max-survival") })).loaded(
          "initial",
          yield* initialOf("thorned-automaton", "optimal", "max-survival")
        )
        yield* drain(s)
        assert.strictEqual(s.model.objective, "max-survival")
        assert.strictEqual(s.model.timeline?.sessionId, sessionId)
        s.expectNone()
      })
    )
  })

  describe("races", () => {
    it.effect("switching puzzles never lets Step Next play the last puzzle's proof while the new one loads", () =>
      Effect.gen(function* () {
        const { s, sessionId } = yield* start("/")
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?puzzle=gilded-sentinel") })).expectExact(
          CloseSession.make({ sessionId }),
          OpenSession.make({ puzzleId: "gilded-sentinel", request: 1 })
        )
        yield* settle(s, CloseSession)
        // The Sentinel's proof stays unloaded while the table tries to play.
        s.keepPending("initial")
        // Nothing is on the table yet.
        s.send(AppMessage.RequestedStepNext()).expectExact(
          OpenSession.make({ puzzleId: "gilded-sentinel", request: 1 })
        )
        yield* settle(s, OpenSession)
        const dealt = active(s)
        assert.strictEqual(dealt.view.enemy.name, "The Gilded Sentinel")
        // The Sentinel is dealt but its proof hasn't landed: Puzzle I's line (whose uids name cards in this hand too)
        // is neither shown nor played.
        s.send(AppMessage.RequestedStepNext()).send(AppMessage.ToggledAutoPlay()).expectNone()
        assert.lengthOf(s.model.timeline!.nodes, 1)
        s.send(AppMessage.ToggledAutoPlay())
        const sentinel = yield* initialOf("gilded-sentinel")
        assert.strictEqual(sentinel.puzzleId, "gilded-sentinel")
        s.loaded("initial", sentinel)
        s.send(AppMessage.RequestedStepNext()).expectExact(
          StepCard.make({
            sessionId: s.model.timeline!.sessionId,
            from: dealt.id,
            choice: recommendedUid(dealt.view, sentinel.report),
          })
        )
        assert.strictEqual(
          dealt.view.hand.find((card) => card.uid === recommendedUid(dealt.view, sentinel.report))?.card,
          "scales"
        )
        yield* drain(s)
      })
    )

    it.effect("a play that lands after an Undo is kept on the timeline, and the Undo stands", () =>
      Effect.gen(function* () {
        const { root, s, sessionId } = yield* start("/?mode=hand")
        s.send(AppMessage.RequestedPlayCard({ uid: uidOf(root.view, "hex") }))
        yield* settle(s, StepCard)
        const afterHex = active(s)
        const fury = uidOf(afterHex.view, "cogwork-fury")
        s.send(AppMessage.RequestedPlayCard({ uid: fury })).expectExact(
          StepCard.make({ sessionId, from: afterHex.id, choice: fury })
        )
        // Undo while the VM is still playing Fury.
        s.send(AppMessage.RequestedUndo()).expectExact(StepCard.make({ sessionId, from: afterHex.id, choice: fury }))
        assert.strictEqual(s.model.timeline?.activeId, root.id)
        yield* settle(s, StepCard)
        assert.strictEqual(s.model.timeline?.activeId, root.id, "the late reply doesn't reverse the Undo")
        assert.isFalse(s.model.stepping)
        assert.lengthOf(s.model.timeline!.nodes, 3)
        // Its node is kept: Fury from Hex again is a jump, with nothing asked of the VM.
        s.send(AppMessage.PickedBead({ id: afterHex.id })).expectNone()
        s.send(AppMessage.RequestedPlayCard({ uid: fury })).expectNone()
        assert.strictEqual(s.model.timeline?.activeId, 2)
        assert.strictEqual(active(s).view.hero.strength, 2)
      })
    )

    it.effect("an obsolete solve failure neither stops Auto-Play nor clobbers the notice", () =>
      Effect.gen(function* () {
        const { initial, root, s, sessionId } = yield* start("/")
        s.send(
          AppMessage.FailedSolveNode({ sessionId, key: solveKey(root.id, "optimal", "max-damage"), message: "stale" })
        ).expectNone()
        assert.isNull(s.model.notice)
        s.send(AppMessage.ToggledAutoPlay()).expectExact(
          StepCard.make({ sessionId, from: root.id, choice: recommendedUid(root.view, initial.report) })
        )
        yield* settle(s, StepCard)
        const node = active(s)
        const live = solveKey(node.id, "optimal", "exact-lethal")
        s.expectExact(SolveNode.make({ sessionId, nodeId: node.id, mode: "optimal", objective: "exact-lethal" }))
        assert.strictEqual(s.model.solving, live)
        s.send(
          AppMessage.FailedSolveNode({ sessionId, key: solveKey(root.id, "optimal", "exact-lethal"), message: "late" })
        )
        assert.isTrue(s.model.autoPlay)
        assert.isNull(s.model.notice)
        assert.strictEqual(s.model.solving, live)
        // The live solve's own failure does stop it.
        s.send(AppMessage.FailedSolveNode({ sessionId, key: live, message: "budget" }))
        assert.isFalse(s.model.autoPlay)
        assert.strictEqual(s.model.notice, "budget")
        assert.isNull(s.model.solving)
        yield* drain(s)
      })
    )

    it.effect(
      "switching to Play by Hand stops the solve in flight: its late failure raises no notice on the hand table",
      () =>
        Effect.gen(function* () {
          const { initial, root, s, sessionId } = yield* start("/")
          s.send(AppMessage.RequestedStepNext()).expectExact(
            StepCard.make({ sessionId, from: root.id, choice: recommendedUid(root.view, initial.report) })
          )
          yield* settle(s, StepCard)
          const node = active(s)
          const live = solveKey(node.id, "optimal", "exact-lethal")
          s.expectExact(SolveNode.make({ sessionId, nodeId: node.id, mode: "optimal", objective: "exact-lethal" }))
          assert.strictEqual(s.model.solving, live)
          // The same puzzle, by hand: the session stays and the non-root solve stops.
          s.send(AppMessage.ChangedRoute({ route: routeAt("/?mode=hand") }))
          assert.strictEqual(s.model.mode, "hand")
          assert.strictEqual(s.model.timeline?.sessionId, sessionId)
          assert.isNull(s.model.solving)
          assert.isTrue(s.interrupted.some((command) => command.name === Command.nameOf(SolveNode)))
          // The old solve's failure lands late, on the hand table.
          s.send(AppMessage.FailedSolveNode({ sessionId, key: live, message: "budget" }))
          assert.isNull(s.model.notice)
          assert.isNull(s.model.solving)
          assert.isFalse(s.model.autoPlay)
          yield* drain(s)
          assert.isNull(s.model.notice)
        })
    )

    it.effect("a 404 closes the live session and stops Auto-Play", () =>
      Effect.gen(function* () {
        const { initial, root, s, sessionId } = yield* start("/")
        s.send(AppMessage.ToggledAutoPlay()).expectExact(
          StepCard.make({ sessionId, from: root.id, choice: recommendedUid(root.view, initial.report) })
        )
        const step = StepCard.make({ sessionId, from: root.id, choice: recommendedUid(root.view, initial.report) })
        s.send(AppMessage.ChangedRoute({ route: routeAt("/nowhere") })).expectExact(
          step,
          CloseSession.make({ sessionId })
        )
        assert.strictEqual(s.model.route._tag, "NotFound")
        assert.isNull(s.model.timeline)
        assert.isFalse(s.model.autoPlay)
        assert.isFalse(s.model.stepping)
        // The play in flight lands on a page with no table, and changes nothing.
        yield* drain(s)
        assert.isNull(s.model.timeline)
        assert.isNull(s.model.notice)
      })
    )

    it.effect("a 404 forgets an open in flight: the session closes when it arrives", () =>
      Effect.gen(function* () {
        const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
        s.loaded("initial", yield* initialOf("brass-warden")).expectExact(
          OpenSession.make({ puzzleId: "brass-warden", request: 0 })
        )
        s.send(AppMessage.ChangedRoute({ route: routeAt("/nowhere") })).expectExact(
          OpenSession.make({ puzzleId: "brass-warden", request: 0 })
        )
        assert.isNull(s.model.opening)
        const opened = (yield* settle(s, OpenSession)) as AppMessage
        assert.strictEqual(opened._tag, "SucceededOpenSession")
        const late = opened._tag === "SucceededOpenSession" ? opened.session.sessionId : SessionId.make("none")
        s.expectExact(CloseSession.make({ sessionId: late }))
        assert.isNull(s.model.timeline)
        yield* drain(s)
      })
    )
  })

  describe("history", () => {
    it.effect("restore keeps the player's choices and clears every transient flag and VM handle", () =>
      Effect.gen(function* () {
        const { root, s } = yield* start("/?mode=hand")
        s.send(AppMessage.RequestedPlayCard({ uid: uidOf(root.view, "hex") }))
        yield* settle(s, StepCard)
        s.send(AppMessage.RequestedProveLethal())
          .send(AppMessage.RequestedOpenRules())
          .send(AppMessage.RequestedOpenTip({ tip: "intent" }))
          .send(AppMessage.ClickedPile({ pile: "discard" }))
        const saved = restoredModel(s.model, { route: s.model.route })
        assert.isNull(saved.timeline)
        assert.deepStrictEqual(saved.solves, {})
        assert.isNull(saved.solving)
        assert.isNull(saved.proving)
        assert.isFalse(saved.rulesOpen)
        assert.isNull(saved.tip)
        assert.isFalse(saved.tipPinned)
        assert.isFalse(saved.stepping)
        assert.isFalse(saved.autoPlay)
        assert.strictEqual(saved.opening, 0, "init's OpenSession, which restore replays, is request 0")
        assert.strictEqual(saved.tab, "log")
        assert.strictEqual(saved.pile, "discard")
        assert.strictEqual(saved.mode, "hand")
        assert.strictEqual(restoredModel(saved, { route: routeAt("/nowhere") }).opening, null)
        yield* drain(s)
      })
    )
  })

  describe("keys", () => {
    it.effect("maps the table's keys to messages and leaves the rest alone", () =>
      Effect.gen(function* () {
        const { s } = yield* start("/")
        const model = s.model
        assert.deepStrictEqual(
          keyMessage(model, keys("3")),
          AppMessage.RequestedPuzzle({ puzzleId: "clockwork-sovereign" })
        )
        assert.deepStrictEqual(keyMessage(model, keys("P")), AppMessage.ToggledModeGroup({ value: ["hand"] }))
        assert.deepStrictEqual(keyMessage(model, keys("x")), AppMessage.ToggledModeGroup({ value: ["expectimax"] }))
        assert.deepStrictEqual(keyMessage(model, keys("Backspace", { repeat: true })), AppMessage.RequestedUndo())
        assert.isUndefined(keyMessage(model, keys("6")))
        assert.isUndefined(keyMessage(model, keys("n", { repeat: true })))
        assert.isUndefined(keyMessage(model, keys("n", { ctrl: true })))
        assert.isUndefined(keyMessage(model, keys("n", { editable: true })))
        assert.isUndefined(keyMessage(model, keys("n", { defaultPrevented: true })))
        assert.isUndefined(keyMessage(model, keys("n", { modal: true })))
        assert.isUndefined(keyMessage({ ...model, rulesOpen: true }, keys("n")))
        // Play by Hand blocks solver stepping keys (N, A), while Optimal/Expectimax block Hand-only Prove Lethal (L).
        assert.isUndefined(keyMessage(model, keys("l")))
        const handModel = { ...model, mode: "hand" as const }
        assert.isUndefined(keyMessage(handModel, keys("n")))
        assert.isUndefined(keyMessage(handModel, keys("a")))
        assert.deepStrictEqual(keyMessage(handModel, keys("l")), AppMessage.RequestedProveLethal())
        // Even if dispatched directly, RequestedStepNext and ToggledAutoPlay do nothing in Play by Hand.
        const hand = yield* start("/?mode=hand")
        hand.s.send(AppMessage.RequestedStepNext()).send(AppMessage.ToggledAutoPlay()).expectNone()
        assert.strictEqual(hand.s.model.timeline?.activeId, 0)
        assert.isFalse(hand.s.model.autoPlay)
      })
    )
  })

  describe("rules dialog", () => {
    it.effect("SettledDialog scrolls to chooseCard on a fresh open, but never overrides an immediate jump", () =>
      Effect.gen(function* () {
        const scroll = HtmlCommand.ScrollIntoView
        const s = yield* Story.make(RulesDialog, { open: true })
        // Issued Commands match their ref by identity, so check the one pending scroll's ref by name.
        const expectScrollTo = (name: string) => {
          assert.lengthOf(s.pending, 1)
          const { args, name: command } = s.pending[0]!.command
          assert.strictEqual(command, Command.nameOf(scroll))
          assert.strictEqual((args as { readonly ref: { readonly name: string } }).ref.name, name)
          s.resolve(scroll, { found: true }).expectNone()
        }
        // Immediate jump before Settled fires: Settled must not overwrite it with chooseCard.
        s.send(RulesDialogMessage.RequestedJumpToPerform({ target: "drawCard" }))
        expectScrollTo("RulesDrawCardLine")
        assert.isTrue(s.model.jumped)
        // Settled must not issue a second scroll after an explicit jump.
        s.send(RulesDialogMessage.SettledDialog({ open: true })).expectNone()
        // Closing resets `jumped` so the next open scrolls to chooseCard as expected.
        s.send(RulesDialogMessage.SettledDialog({ open: false })).expectNone()
        assert.isFalse(s.model.jumped)
        s.send(RulesDialogMessage.SettledDialog({ open: true }))
        expectScrollTo("RulesChooseCardLine")
      })
    )
  })
})
