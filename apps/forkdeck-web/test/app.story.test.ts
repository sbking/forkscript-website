import { Command } from "@effect/ui"
import { HtmlCommand } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { Effect, Predicate } from "effect"

import { CodeDrawer, CodeMessage } from "#components/code-drawer"
import { solveModeOf } from "#domain/table"
import { solveKey } from "#domain/timeline"
import { NodeIdSchema, SessionIdSchema } from "#domain/turn"
import type { OptimalReport, SolveReport } from "#domain/turn"

import { CloseSession, OpenSession, SolveNode, StepCard, WaitBeforeAutoStep } from "../src/app-commands.ts"
import { keyMessage } from "../src/app-keys.ts"
import type { KeyFacts } from "../src/app-keys.ts"
import { Messages } from "../src/app-message.ts"
import { AppNoDeps } from "../src/app.ts"
import { searchOfRoute } from "../src/routes.ts"
import { initialOf, recommendedUid, restoredModel, routeAt, settle, TestServices, uidOf, required } from "./fixtures.ts"

const optimal = (report: SolveReport | undefined): OptimalReport => {
  if (report?.mode !== "optimal") {
    throw new Error("Expected the deterministic proof")
  }

  return report
}

const workCommands = [OpenSession, StepCard, SolveNode, CloseSession] as const

const start = (url: string) =>
  Effect.gen(function* runStart() {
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
    const timeline = required(s.model.timeline)

    return { s, initial, sessionId: timeline.sessionId, root: required(timeline.nodes[0]) }
  })

type AppStory = Effect.Success<ReturnType<typeof start>>["s"]

const drain = (s: AppStory) =>
  Effect.gen(function* runDrain() {
    for (let guard = 0; guard < 40; guard += 1) {
      const running = s.pending.find((entry) => entry.status === "running")

      if (running === undefined) {
        return
      }

      const definition = workCommands.find((command) => Command.nameOf(command) === running.command.name)

      if (definition === undefined) {
        return
      }

      yield* settle(s, definition)
    }
  })

const active = (s: AppStory) => {
  const timeline = required(s.model.timeline)

  return required(timeline.nodes[timeline.activeId])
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
      Effect.gen(function* adoptRootProof() {
        const { initial, root, s } = yield* start("/?mode=optimal")
        assert.strictEqual(s.model.puzzleId, "brass-warden")
        assert.strictEqual(s.model.opening, null)
        assert.strictEqual(root.view.enemy.hp, 36)
        assert.strictEqual(required(optimal(initial.report).lines[0]).outcome.enemyHp, 0)
        s.expectNone()
      })
    )

    it.effect("keeps Exact Lethal playable under the route banner", () =>
      Effect.gen(function* fallbackSession() {
        const { s, sessionId } = yield* start("/nowhere")
        assert.isTrue(Predicate.isTagged(s.model.route, "NotFound"))
        assert.strictEqual(s.model.timeline?.puzzleId, "brass-warden")
        s.send(Messages.ChangedRoute({ route: routeAt("/") })).expectNone()
        assert.strictEqual(s.model.timeline?.sessionId, sessionId)
      })
    )

    it.effect("a new puzzle closes the old session and deals its own; a stale open is closed on arrival", () =>
      Effect.gen(function* replaceStaleSession() {
        const { root, s, sessionId } = yield* start("/?mode=optimal")
        s.send(Messages.ChangedRoute({ route: routeAt("/?puzzle=gilded-sentinel&mode=optimal") }))
          .expectExact(CloseSession.make({ sessionId }), OpenSession.make({ puzzleId: "gilded-sentinel", request: 1 }))
          .loaded("initial", yield* initialOf("gilded-sentinel"))
        assert.isTrue(s.model.timeline === null, "the old session leaves the table at once")
        yield* drain(s)
        assert.strictEqual(s.model.timeline?.puzzleId, "gilded-sentinel")
        assert.strictEqual(active(s).view.enemy.name, "The Gilded Sentinel")
        const stale = SessionIdSchema.make("deck-stale")
        s.send(Messages.SucceededOpenSession({ request: 0, session: { sessionId: stale, root } })).expectExact(
          CloseSession.make({ sessionId: stale })
        )
        yield* drain(s)
        assert.strictEqual(s.model.timeline?.puzzleId, "gilded-sentinel")
      })
    )

    it.effect("switching puzzles after finishing a turn resets turn, animation, and explain state cleanly", () =>
      Effect.gen(function* clearCompletedTurn() {
        const { s } = yield* start("/?mode=hand")

        for (const card of ["hex", "cogwork-fury", "arc-coil", "quick-dagger"] as const) {
          s.send(Messages.RequestedPlayCard({ uid: uidOf(active(s).view, card) }))
          yield* settle(s, StepCard)
        }

        s.send(Messages.RequestedEndTurn())
        yield* settle(s, StepCard)
        assert.strictEqual(active(s).view.outcome?.result, "lethal")
        assert.isTrue(s.model.solved["brass-warden"])
        assert.isNotNull(s.model.playFx)
        s.send(Messages.ToggledExplainTopic({ topic: "arena" }))
        assert.strictEqual(s.model.explainTopic, "arena")

        s.send(Messages.ChangedRoute({ route: routeAt("/?puzzle=thorned-automaton&mode=hand") })).loaded(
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
      Effect.gen(function* branchFromPreservedNode() {
        const { root, s, sessionId } = yield* start("/?mode=hand")
        const hex = uidOf(root.view, "hex")
        s.send(Messages.RequestedPlayCard({ uid: hex })).expectExact(
          StepCard.make({ sessionId, from: root.id, choice: hex })
        )
        assert.isTrue(s.model.stepping)
        yield* settle(s, StepCard)
        s.expectNone()
        const afterHex = active(s)
        assert.strictEqual(afterHex.view.enemy.vulnerable, 2)
        s.send(Messages.ToggledTip({ tip: "enemy-vulnerable" })).expectNone()
        assert.strictEqual(s.model.tip, "enemy-vulnerable")
        assert.isTrue(s.model.tipPinned)
        s.send(Messages.RequestedOpenTip({ tip: "intent" })).expectNone()
        assert.strictEqual(s.model.tip, "intent")
        assert.isFalse(s.model.tipPinned)
        s.send(Messages.ToggledTip({ tip: "intent" })).expectNone()
        assert.strictEqual(s.model.tip, "intent")
        assert.isTrue(s.model.tipPinned)
        s.send(Messages.ToggledTip({ tip: "intent" })).expectNone()
        assert.isNull(s.model.tip)
        assert.isFalse(s.model.tipPinned)
        s.send(Messages.RequestedPlayCard({ uid: uidOf(afterHex.view, "cogwork-fury") }))
        yield* settle(s, StepCard)
        assert.strictEqual(active(s).view.hero.strength, 2)
        assert.strictEqual(s.model.trailEnd, 2)

        s.send(Messages.PickedBead({ id: NodeIdSchema.make(0) })).expectNone()
        assert.strictEqual(s.model.timeline?.activeId, 0)
        assert.strictEqual(s.model.trailEnd, 2)
        s.send(Messages.RequestedPlayCard({ uid: hex })).expectNone()
        assert.strictEqual(s.model.timeline?.activeId, afterHex.id)
        s.send(Messages.RequestedUndo()).expectNone()
        assert.strictEqual(s.model.timeline?.activeId, 0)

        s.send(Messages.RequestedPlayCard({ uid: uidOf(root.view, "arc-coil") }))
        yield* settle(s, StepCard)
        const coil = active(s)
        assert.strictEqual(coil.parentId, 0)
        assert.strictEqual(coil.view.enemy.hp, 28)
        assert.strictEqual(coil.view.hero.strength, 0)
        assert.strictEqual(s.model.trailEnd, coil.id)
        assert.lengthOf(required(s.model.timeline).nodes, 4)
      })
    )

    it.effect("ignores a card that can't be played and a second play while one is in flight", () =>
      Effect.gen(function* ignoreBlockedPlays() {
        const { root, s, sessionId } = yield* start("/?mode=hand&puzzle=gilded-sentinel")
        const bash = uidOf(root.view, "bash")
        s.send(Messages.RequestedPlayCard({ uid: bash }))
          .send(Messages.RequestedPlayCard({ uid: uidOf(root.view, "strike") }))
          .expectExact(StepCard.make({ sessionId, from: root.id, choice: bash }))
        yield* settle(s, StepCard)
        s.send(Messages.RequestedPlayCard({ uid: uidOf(active(s).view, "strike") }))
        yield* settle(s, StepCard)
        const { view } = active(s)
        const twin = required(view.hand.find((card) => card.card === "twin-slash"))
        assert.isFalse(twin.playable)
        s.send(Messages.RequestedPlayCard({ uid: twin.uid }))
          .send(Messages.RequestedPlayCard({ uid: "no-such-card" }))
          .expectNone()
        assert.strictEqual(s.model.timeline?.activeId, 2)
      })
    )

    it.effect("Prove Lethal from Here solves the node on the table, and only that proof shows", () =>
      Effect.gen(function* proveCurrentNode() {
        const { root, s, sessionId } = yield* start("/?mode=hand")
        s.send(Messages.RequestedPlayCard({ uid: uidOf(root.view, "hex") }))
        yield* settle(s, StepCard)
        const node = active(s)
        s.send(Messages.RequestedProveLethal()).expectExact(
          SolveNode.make({ sessionId, nodeId: node.id, mode: "optimal", objective: "exact-lethal" })
        )
        assert.strictEqual(s.model.proving, node.id)
        assert.strictEqual(s.model.tab, "lines")
        yield* settle(s, SolveNode)
        const proof = optimal(s.model.solves[solveKey(node.id, "optimal", "exact-lethal")])
        assert.strictEqual(required(proof.lines[0]).outcome.enemyHp, 0)
        assert.isNull(s.model.solving)
      })
    )

    it.effect("finishing a puzzle at exactly 0 HP by hand seals it", () =>
      Effect.gen(function* sealManualWin() {
        const { s } = yield* start("/?mode=hand")

        for (const card of ["hex", "cogwork-fury", "arc-coil", "quick-dagger"] as const) {
          s.send(Messages.RequestedPlayCard({ uid: uidOf(active(s).view, card) }))
          yield* settle(s, StepCard)
        }

        s.send(Messages.RequestedEndTurn())
        yield* settle(s, StepCard)
        assert.strictEqual(active(s).view.outcome?.result, "lethal")
        assert.strictEqual(active(s).view.outcome?.enemyHp, 0)
        assert.isTrue(s.model.solved["brass-warden"])
      })
    )

    it.effect(
      "stepping cards with the solver and only clicking End Turn in Hand mode does not earn solved by hand",
      () =>
        Effect.gen(function* disallowAssistedWin() {
          const { s } = yield* start("/?mode=optimal")

          for (let step = 0; step < 4; step += 1) {
            s.send(Messages.RequestedStepNext())
            yield* drain(s)
          }

          s.send(Messages.ChangedRoute({ route: routeAt("/?mode=hand") }))
          s.send(Messages.RequestedEndTurn())
          yield* settle(s, StepCard)
          assert.strictEqual(active(s).view.outcome?.result, "lethal")
          assert.isUndefined(s.model.solved["brass-warden"])
          s.send(Messages.RequestedResetTurn()).expectNone()

          for (const card of ["hex", "cogwork-fury", "arc-coil", "quick-dagger"] as const) {
            s.send(Messages.RequestedPlayCard({ uid: uidOf(active(s).view, card) })).expectNone()
          }

          s.send(Messages.RequestedEndTurn()).expectNone()
          assert.strictEqual(active(s).view.outcome?.result, "lethal")
          assert.isTrue(s.model.solved["brass-warden"])
        })
    )

    it.effect(
      "playing cards by hand, rewinding, and replaying them via Optimal Step Next does not earn solved by hand",
      () =>
        Effect.gen(function* disallowReplayedWin() {
          const { s } = yield* start("/?mode=hand")

          for (const card of ["hex", "cogwork-fury", "arc-coil", "quick-dagger"] as const) {
            s.send(Messages.RequestedPlayCard({ uid: uidOf(active(s).view, card) }))
            yield* settle(s, StepCard)
          }

          s.send(Messages.RequestedResetTurn()).expectNone()
          s.send(Messages.ChangedRoute({ route: routeAt("/?mode=optimal") }))
          s.loaded("initial", yield* initialOf("brass-warden"))

          for (let step = 0; step < 4; step += 1) {
            s.send(Messages.RequestedStepNext())
            yield* drain(s)
          }

          s.send(Messages.ChangedRoute({ route: routeAt("/?mode=hand") }))
          s.send(Messages.RequestedEndTurn())
          yield* settle(s, StepCard)
          assert.strictEqual(active(s).view.outcome?.result, "lethal")
          assert.isUndefined(s.model.solved["brass-warden"])
        })
    )

    it.effect("selecting a pile opens the Piles tab and keeps that pile selected", () =>
      Effect.gen(function* inspectSelectedPile() {
        const { s } = yield* start("/?mode=optimal")
        s.send(Messages.ClickedPile({ pile: "exhaust" }))
        assert.strictEqual(s.model.tab, "piles")
        assert.strictEqual(s.model.pile, "exhaust")
        s.expectNone()
      })
    )
  })

  describe("the solvers", () => {
    it.effect("Step Next plays the proved line's first card and keeps a live solve for the next node", () =>
      Effect.gen(function* solveAfterStep() {
        const { initial, root, s, sessionId } = yield* start("/?mode=optimal")
        s.send(Messages.RequestedStepNext()).expectExact(
          StepCard.make({ sessionId, from: root.id, choice: recommendedUid(root.view, initial.report) })
        )
        yield* settle(s, StepCard)
        const node = active(s)
        s.expectExact(SolveNode.make({ sessionId, nodeId: node.id, mode: "optimal", objective: "exact-lethal" }))
        yield* settle(s, SolveNode)
        const line = required(optimal(s.model.solves[solveKey(node.id, "optimal", "exact-lethal")]).lines[0])
        assert.strictEqual(line.outcome.enemyHp, 0)
        assert.strictEqual(line.steps.filter((step) => step.kind === "play").length, 3)
      })
    )

    it.effect(
      "Step Next and Auto-Play follow a picked runner-up line to its end instead of snapping back to line 1",
      () =>
        Effect.gen(function* followAlternateLine() {
          const { initial, root, s, sessionId } = yield* start("/?mode=optimal")
          const alternate = required(optimal(initial.report).lines[2])
          assert.deepStrictEqual(
            alternate.steps.map((step) => step.card ?? step.kind),
            ["hex", "quick-dagger", "cogwork-fury", "arc-coil", "end"]
          )
          assert.strictEqual(alternate.outcome.enemyHp, 3)
          s.send(Messages.PickedLine({ index: 2 })).expectNone()
          s.send(Messages.RequestedStepNext()).expectExact(
            StepCard.make({ sessionId, from: root.id, choice: uidOf(root.view, "hex") })
          )
          yield* settle(s, StepCard)
          const afterHex = active(s)
          s.expectExact(SolveNode.make({ sessionId, nodeId: afterHex.id, mode: "optimal", objective: "exact-lethal" }))
          assert.deepStrictEqual(
            s.model.plan?.steps.map((step) => step.card ?? step.kind),
            ["quick-dagger", "cogwork-fury", "arc-coil", "end"]
          )
          s.send(Messages.RequestedStepNext()).expectExact(
            StepCard.make({ sessionId, from: afterHex.id, choice: uidOf(afterHex.view, "quick-dagger") })
          )
          yield* settle(s, StepCard)
          s.send(Messages.ToggledAutoPlay())

          for (let guard = 0; guard < 16 && s.model.autoPlay; guard += 1) {
            const waiting = s.pending.find((entry) => entry.command.name === Command.nameOf(WaitBeforeAutoStep))

            if (waiting === undefined) {
              yield* drain(s)
            } else {
              s.resolve(WaitBeforeAutoStep, Messages.CompletedWaitBeforeAutoStep({ seq: s.model.autoSeq }))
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
      Effect.gen(function* dropAlternateLine() {
        const { initial, root, s } = yield* start("/?mode=optimal")
        s.send(Messages.PickedLine({ index: 2 }))
        s.send(Messages.RequestedStepNext())
        yield* settle(s, StepCard)
        assert.isNotNull(s.model.plan)
        s.send(Messages.RequestedUndo())
        assert.isNull(s.model.plan)
        assert.strictEqual(s.model.line, 0)
        const hex = required(s.model.timeline?.nodes.find((node) => node.parentId === root.id))
        assert.strictEqual(hex.card, "hex")
        assert.strictEqual(optimal(initial.report).lines[0]?.steps[0]?.card, "hex")
        s.send(Messages.RequestedStepNext())
        assert.strictEqual(s.model.timeline?.activeId, hex.id)
        assert.isNull(s.model.plan)
        yield* drain(s)
        s.send(Messages.RequestedStepNext())
        yield* drain(s)
        assert.strictEqual(active(s).parentId, hex.id)
        assert.strictEqual(active(s).card, "cogwork-fury")
        assert.isNull(s.model.plan)
        s.send(Messages.PickedLine({ index: 1 })).send(Messages.RequestedStepNext())
        yield* drain(s)
        const node = active(s)
        assert.isNotNull(s.model.plan)
        s.send(Messages.RequestedPlayCard({ uid: required(node.view.hand.find((card) => card.playable)).uid }))
        assert.isNull(s.model.plan)
        yield* drain(s)
      })
    )

    it.effect("Auto-Play waits between plays and stops when the turn ends", () =>
      Effect.gen(function* paceAutomaticPlay() {
        const { s } = yield* start("/?puzzle=gilded-sentinel")
        s.send(Messages.ToggledAutoPlay())
        assert.isTrue(s.model.autoPlay)

        for (let guard = 0; guard < 12 && s.model.autoPlay; guard += 1) {
          const waiting = s.pending.find((entry) => entry.command.name === Command.nameOf(WaitBeforeAutoStep))

          if (waiting === undefined) {
            yield* drain(s)
          } else {
            s.resolve(WaitBeforeAutoStep, Messages.CompletedWaitBeforeAutoStep({ seq: s.model.autoSeq }))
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
      Effect.gen(function* cancelPendingStep() {
        const { s } = yield* start("/?puzzle=gilded-sentinel")
        s.send(Messages.ToggledAutoPlay())
        yield* drain(s)
        s.expectExact(WaitBeforeAutoStep.make({ seq: 1 }))
        s.send(Messages.ToggledAutoPlay())
        assert.isFalse(s.model.autoPlay)
        s.resolve(WaitBeforeAutoStep, Messages.CompletedWaitBeforeAutoStep({ seq: 1 })).expectNone()
        assert.lengthOf(required(s.model.timeline).nodes, 2)
      })
    )

    it.effect("Expectimax on V draws first: the plan's prefix is the Hourglass, then a fresh forked solve", () =>
      Effect.gen(function* replanAfterDraw() {
        const { initial, root, s, sessionId } = yield* start("/?puzzle=mirror-oracle&mode=expectimax")
        assert.strictEqual(initial.report.mode, "expectimax")
        assert.strictEqual(initial.report.mode === "expectimax" && initial.report.best.lethal, 0.75)
        s.send(Messages.RequestedStepNext()).expectExact(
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
      Effect.gen(function* solveForNewObjective() {
        const { s, sessionId } = yield* start("/?puzzle=thorned-automaton")
        s.send(Messages.ChangedRoute({ route: routeAt("/?puzzle=thorned-automaton&objective=max-survival") })).loaded(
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
      Effect.gen(function* rejectStaleProof() {
        const { s, sessionId } = yield* start("/?mode=optimal")
        s.send(Messages.ChangedRoute({ route: routeAt("/?puzzle=gilded-sentinel&mode=optimal") })).expectExact(
          CloseSession.make({ sessionId }),
          OpenSession.make({ puzzleId: "gilded-sentinel", request: 1 })
        )
        yield* settle(s, CloseSession)
        s.keepPending("initial")
        s.send(Messages.RequestedStepNext()).expectExact(OpenSession.make({ puzzleId: "gilded-sentinel", request: 1 }))
        yield* settle(s, OpenSession)
        const dealt = active(s)
        assert.strictEqual(dealt.view.enemy.name, "The Gilded Sentinel")
        s.send(Messages.RequestedStepNext()).send(Messages.ToggledAutoPlay()).expectNone()
        assert.lengthOf(required(s.model.timeline).nodes, 1)
        s.send(Messages.ToggledAutoPlay())
        const sentinel = yield* initialOf("gilded-sentinel")
        assert.strictEqual(sentinel.puzzleId, "gilded-sentinel")
        s.loaded("initial", sentinel)
        s.send(Messages.RequestedStepNext()).expectExact(
          StepCard.make({
            sessionId: required(s.model.timeline).sessionId,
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
      Effect.gen(function* preserveStepAfterRewind() {
        const { root, s, sessionId } = yield* start("/?mode=hand")
        s.send(Messages.RequestedPlayCard({ uid: uidOf(root.view, "hex") }))
        yield* settle(s, StepCard)
        const afterHex = active(s)
        const fury = uidOf(afterHex.view, "cogwork-fury")
        s.send(Messages.RequestedPlayCard({ uid: fury })).expectExact(
          StepCard.make({ sessionId, from: afterHex.id, choice: fury })
        )
        s.send(Messages.RequestedUndo()).expectExact(StepCard.make({ sessionId, from: afterHex.id, choice: fury }))
        assert.strictEqual(s.model.timeline?.activeId, root.id)
        yield* settle(s, StepCard)
        assert.strictEqual(s.model.timeline?.activeId, root.id, "the late reply doesn't reverse the Undo")
        assert.isFalse(s.model.stepping)
        assert.lengthOf(required(s.model.timeline).nodes, 3)
        s.send(Messages.PickedBead({ id: afterHex.id })).expectNone()
        s.send(Messages.RequestedPlayCard({ uid: fury })).expectNone()
        assert.strictEqual(s.model.timeline?.activeId, 2)
        assert.strictEqual(active(s).view.hero.strength, 2)
      })
    )

    it.effect("an obsolete solve failure neither stops Auto-Play nor clobbers the notice", () =>
      Effect.gen(function* ignoreObsoleteFailure() {
        const { initial, root, s, sessionId } = yield* start("/?mode=optimal")
        s.send(
          Messages.FailedSolveNode({ sessionId, key: solveKey(root.id, "optimal", "max-damage"), message: "stale" })
        ).expectNone()
        assert.isNull(s.model.notice)
        s.send(Messages.ToggledAutoPlay()).expectExact(
          StepCard.make({ sessionId, from: root.id, choice: recommendedUid(root.view, initial.report) })
        )
        yield* settle(s, StepCard)
        const node = active(s)
        const live = solveKey(node.id, "optimal", "exact-lethal")
        s.expectExact(SolveNode.make({ sessionId, nodeId: node.id, mode: "optimal", objective: "exact-lethal" }))
        assert.strictEqual(s.model.solving, live)
        s.send(
          Messages.FailedSolveNode({ sessionId, key: solveKey(root.id, "optimal", "exact-lethal"), message: "late" })
        )
        assert.isTrue(s.model.autoPlay)
        assert.isNull(s.model.notice)
        assert.strictEqual(s.model.solving, live)
        s.send(Messages.FailedSolveNode({ sessionId, key: live, message: "budget" }))
        assert.isFalse(s.model.autoPlay)
        assert.strictEqual(s.model.notice, "budget")
        assert.isNull(s.model.solving)
        yield* drain(s)
      })
    )

    it.effect(
      "switching to Play by Hand stops the solve in flight: its late failure raises no notice on the hand table",
      () =>
        Effect.gen(function* stopSolveInHandMode() {
          const { initial, root, s, sessionId } = yield* start("/?mode=optimal")
          s.send(Messages.RequestedStepNext()).expectExact(
            StepCard.make({ sessionId, from: root.id, choice: recommendedUid(root.view, initial.report) })
          )
          yield* settle(s, StepCard)
          const node = active(s)
          const live = solveKey(node.id, "optimal", "exact-lethal")
          s.expectExact(SolveNode.make({ sessionId, nodeId: node.id, mode: "optimal", objective: "exact-lethal" }))
          assert.strictEqual(s.model.solving, live)
          s.send(Messages.ChangedRoute({ route: routeAt("/?mode=hand") }))
          assert.strictEqual(s.model.mode, "hand")
          assert.strictEqual(s.model.timeline?.sessionId, sessionId)
          assert.isNull(s.model.solving)
          assert.isTrue(s.interrupted.some((command) => command.name === Command.nameOf(SolveNode)))
          s.send(Messages.FailedSolveNode({ sessionId, key: live, message: "budget" }))
          assert.isNull(s.model.notice)
          assert.isNull(s.model.solving)
          assert.isFalse(s.model.autoPlay)
          yield* drain(s)
          assert.isNull(s.model.notice)
        })
    )

    it.effect("a route banner stops autoplay and preserves the active puzzle session", () =>
      Effect.gen(function* bannerDuringStep() {
        const { initial, root, s, sessionId } = yield* start("/")
        const step = StepCard.make({ sessionId, from: root.id, choice: recommendedUid(root.view, initial.report) })
        s.send(Messages.ToggledAutoPlay()).expectExact(step)
        s.send(Messages.ChangedRoute({ route: routeAt("/nowhere") })).expectExact(step)
        assert.isTrue(Predicate.isTagged(s.model.route, "NotFound"))
        assert.isFalse(s.model.autoPlay)
        yield* drain(s)
        assert.strictEqual(s.model.timeline?.sessionId, sessionId)
        assert.isFalse(s.model.stepping)
        assert.isNull(s.model.notice)
      })
    )

    it.effect("adopts a pending default deal when a missing route is requested", () =>
      Effect.gen(function* inFlightDeal() {
        const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
        s.loaded("initial", yield* initialOf("brass-warden", "expectimax"))
        s.send(Messages.ChangedRoute({ route: routeAt("/nowhere") })).expectExact(
          OpenSession.make({ puzzleId: "brass-warden", request: 0 })
        )
        yield* settle(s, OpenSession)
        assert.strictEqual(s.model.timeline?.puzzleId, "brass-warden")
        s.expectNone()
      })
    )
  })

  describe("history", () => {
    it.effect("restore keeps the player's choices and clears every transient flag and VM handle", () =>
      Effect.gen(function* restoreUserChoices() {
        const { root, s } = yield* start("/?mode=hand")
        s.send(Messages.RequestedPlayCard({ uid: uidOf(root.view, "hex") }))
        yield* settle(s, StepCard)
        s.send(Messages.RequestedProveLethal())
          .send(Messages.RequestedOpenRules())
          .send(Messages.RequestedOpenTip({ tip: "intent" }))
          .send(Messages.ClickedPile({ pile: "discard" }))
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
        assert.strictEqual(saved.tab, "piles")
        assert.strictEqual(saved.pile, "discard")
        assert.strictEqual(saved.mode, "hand")
        assert.strictEqual(restoredModel(saved, { route: routeAt("/nowhere") }).opening, 0)
        yield* drain(s)
      })
    )
  })

  describe("keys", () => {
    it.effect("maps the table's keys to messages and leaves the rest alone", () =>
      Effect.gen(function* mapShortcuts() {
        const { s } = yield* start("/?mode=optimal")
        const { model } = s
        assert.deepStrictEqual(
          keyMessage(model, keys("3")),
          Messages.RequestedPuzzle({ puzzleId: "clockwork-sovereign" })
        )
        assert.deepStrictEqual(keyMessage(model, keys("P")), Messages.ToggledModeGroup({ value: ["hand"] }))
        assert.deepStrictEqual(keyMessage(model, keys("x")), Messages.ToggledModeGroup({ value: ["expectimax"] }))
        assert.deepStrictEqual(keyMessage(model, keys("Backspace", { repeat: true })), Messages.RequestedUndo())
        assert.isUndefined(keyMessage(model, keys("6")))
        assert.isUndefined(keyMessage(model, keys("n", { repeat: true })))
        assert.isUndefined(keyMessage(model, keys("n", { ctrl: true })))
        assert.isUndefined(keyMessage(model, keys("n", { editable: true })))
        assert.isUndefined(keyMessage(model, keys("n", { defaultPrevented: true })))
        assert.isUndefined(keyMessage(model, keys("n", { modal: true })))
        assert.isUndefined(keyMessage({ ...model, rulesOpen: true }, keys("n")))
        assert.isUndefined(keyMessage(model, keys("l")))
        const handModel = { ...model, mode: "hand" as const }
        assert.isUndefined(keyMessage(handModel, keys("n")))
        assert.isUndefined(keyMessage(handModel, keys("a")))
        assert.deepStrictEqual(keyMessage(handModel, keys("l")), Messages.RequestedProveLethal())
        const hand = yield* start("/?mode=hand")
        hand.s.send(Messages.RequestedStepNext()).send(Messages.ToggledAutoPlay()).expectNone()
        assert.strictEqual(hand.s.model.timeline?.activeId, 0)
        assert.isFalse(hand.s.model.autoPlay)
      })
    )
  })

  describe("rules dialog", () => {
    it.effect("SettledDialog scrolls to chooseCard on a fresh open, but never overrides an immediate jump", () =>
      Effect.gen(function* honorImmediateJump() {
        const scroll = HtmlCommand.ScrollIntoView
        const s = yield* Story.make(CodeDrawer, { open: true })

        const expectScrollTo = (name: string) => {
          assert.lengthOf(s.pending, 1)
          const { args, name: command } = required(s.pending[0]).command
          assert.strictEqual(command, Command.nameOf(scroll))
          assert.isTrue(
            Predicate.hasProperty(args, "ref") && Predicate.hasProperty(args.ref, "name") && args.ref.name === name
          )
          s.resolve(scroll, { found: true }).expectNone()
        }

        s.send(CodeMessage.RequestedJumpToPerform({ target: "drawCard" }))
        expectScrollTo("DrawCardLine")
        assert.strictEqual(s.model.activeTarget, "drawCard")
        s.send(CodeMessage.SettledDialog({ open: true })).expectNone()
        s.send(CodeMessage.SettledDialog({ open: false })).expectNone()
        assert.isNull(s.model.activeTarget)
        s.send(CodeMessage.SettledDialog({ open: true }))
        expectScrollTo("ChooseCardLine")
      })
    )
  })
})
