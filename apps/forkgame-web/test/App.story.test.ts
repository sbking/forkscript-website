/**
 * The game's logic as stories: messages in, Model and Commands out. Each pending VM Command is answered with its real
 * work against an inline ForkScript VM (`settle`), so the boards, searches and seals in these stories are real.
 */
import { Command, Router } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"

import { summarizeForesight } from "#components/ForesightPanel"
import type { Move, NodeId, SessionId } from "#domain/GameState"
import { BuiltinLevels, Level } from "#domain/Level"
import { encodeCustomLevel, type SealToken } from "#domain/SealToken"
import { activeNode, provenLost, softlockTarget } from "#domain/Timeline"

import {
  AppNoDeps,
  ClearSaveLink,
  CloseSession,
  controlAvailability,
  JumpToNode,
  keyMessage,
  LoadPreferences,
  OpenSession,
  PlaySound,
  ReadSaveLink,
  RunForesight,
  SavePreferences,
  SealSave,
  StepMove,
  WaitBeforeDismissal,
  WakeSave,
  WriteSealLink,
} from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import type { AppRoute } from "../src/routes.ts"
import { ForkGameVm } from "../src/services/ForkGameVm.ts"
import { SaveLinks } from "../src/services/SaveLinks.ts"
import { rootOf, routeAt, runPending, settle, snapshotOf, solutionAt, TestServicesWithProofs } from "./fixtures.ts"

const first = BuiltinLevels[0]!

type AppStory = Effect.Success<ReturnType<typeof Story.make<typeof AppNoDeps>>>

const quiet = { sound: false, progress: {} }

/** The quiet opening search of a node: running, and asked for nothing yet. */
const quietSearch = (nodeId: NodeId) => ({ nodeId, wantPath: false, wantGhosts: false, wantHint: false })

/**
 * The page at `url`, after it read its preferences and hash and opened its level's session in the VM, with the
 * opening turn's quiet search still running.
 */
const bootSearching = (url = "/", preferences: typeof quiet = quiet) =>
  Effect.gen(function* () {
    const s = yield* Story.make(AppNoDeps, { route: routeAt(url) })
    s.loaded("initial", yield* snapshotOf(first))
      .expectExact(LoadPreferences, ReadSaveLink)
      .resolve(LoadPreferences, AppMessage.CompletedLoadPreferences({ preferences }))
      .resolve(ReadSaveLink, AppMessage.CompletedReadSaveLink({ hash: "" }))
      .expectExact(OpenSession)
    yield* settle(s, OpenSession)
    s.expectExact(RunForesight)
    assert.deepStrictEqual(s.model.searching, quietSearch(s.model.timeline!.rootId))
    return s
  })

/** The page at `url` with its session open and the opening turn's quiet search answered. */
const boot = (url = "/") =>
  Effect.gen(function* () {
    const s = yield* bootSearching(url)
    yield* settle(s, RunForesight)
    return s
  })

/** Lets an open (or a `?save=` wake) answer, then the quiet search of the turn it opened. */
const opened = (s: AppStory) =>
  Effect.gen(function* () {
    yield* settle(s, OpenSession)
    s.expectHas(RunForesight)
    yield* settle(s, RunForesight)
  })

const active = (s: AppStory) => activeNode(s.model.timeline!)

/** The route a pending navigation pushes. */
const pushedRoute = (s: AppStory) => {
  const push = s.pending.find((pending) => pending.command.name === Command.nameOf(Router.Push))
  assert.isDefined(push, "a navigation is pending")
  return push!.command.args
}

const isAppMessage = Schema.is(AppMessage)

/** Presses a move and lets the VM take it. */
const step = (s: AppStory, move: Move) =>
  Effect.gen(function* () {
    s.send(AppMessage.RequestedMove({ move })).expectExact(StepMove)
    yield* settle(s, StepMove)
    return active(s)
  })

const playMoves = (s: AppStory, moves: ReadonlyArray<Move>) => Effect.forEach(moves, (move) => step(s, move))

/** Sends a message that jumps, and lets the VM answer. */
const jumpWith = (s: AppStory, message: AppMessage) =>
  Effect.gen(function* () {
    s.send(message).expectExact(JumpToNode)
    yield* settle(s, JumpToNode)
    return active(s)
  })

/** Seals the first level's turn after `moves`, in a session of its own. */
const sealedAfter = (moves: ReadonlyArray<Move>): Effect.Effect<SealToken, never, ForkGameVm> =>
  Effect.gen(function* () {
    const vm = yield* ForkGameVm
    const { root, sessionId } = yield* Effect.orDie(vm.openSession(first, Option.none()))
    let id = root.id
    for (const move of moves) id = (yield* Effect.orDie(vm.step(sessionId, id, move))).id
    const sealed = yield* Effect.orDie(vm.sealSave(sessionId, id))
    yield* vm.closeSession(sessionId)
    return sealed
  })

/** Seals the first level's second turn in a session of its own. */
const sealedFirstTurn = sealedAfter(["S"])

/** The first level after W, S, E, E: the crate is wedged at 18, and no future wins. */
const softlockMoves: ReadonlyArray<Move> = ["W", "S", "E", "E"]

layer(TestServicesWithProofs, { timeout: "300 seconds", excludeTestServices: true })("App story", (it) => {
  // App story: playing
  it.effect("opens the route's level in the VM and shows its first turn", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      assert.isFalse(s.model.sound)
      assert.isTrue(s.model.live)
      assert.strictEqual(s.model.level.id, "first-step")
      assert.strictEqual(s.model.timeline?.levelKey, "first-step")
      assert.deepStrictEqual(active(s).board, (yield* rootOf(first)).board)
      assert.isTrue(active(s).live)
      assert.isNull(s.model.opening)
      // The opening turn was searched quietly: its verdict is known, its path stays hidden until asked for.
      const opening = s.model.insight[String(active(s).id)]!
      assert.isTrue(opening.solvable)
      assert.isFalse(opening.derived)
      assert.deepStrictEqual(opening.optimalMoves, yield* solutionAt(0))
      assert.isNull(s.model.searching)
      assert.isFalse(s.model.showInsight)
      assert.isFalse(s.model.ghosts)
      // The query only served the first render: with a live session it's disabled.
      assert.isTrue(
        s.subscriptions.some((key) => key.includes("keydown")),
        String(s.subscriptions)
      )
    }).pipe(Effect.scoped)
  )

  it.effect("steps through real continuations, and queues a move pressed while one runs", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      s.send(AppMessage.RequestedMove({ move: "S" })).expectExact(StepMove)
      assert.isTrue(s.model.busy)
      // A second move waits for the first.
      s.send(AppMessage.RequestedMove({ move: "E" }))
      assert.deepStrictEqual(s.model.queued, ["E"])
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).turn, 1)
      assert.deepStrictEqual(active(s).board.crates, [23])
      assert.strictEqual(s.model.cue.kind, "step")
      assert.strictEqual(s.model.cue.move, "S")
      // The queued move ran next.
      s.expectExact(StepMove)
      assert.deepStrictEqual(s.model.queued, [])
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).turn, 2)
      assert.strictEqual(s.model.timeline?.nodes.length, 3)
    }).pipe(Effect.scoped)
  )

  it.effect("plays the shortest solution to a win, records the best, and offers the next level", () =>
    Effect.gen(function* () {
      const solution = yield* solutionAt(0)
      const s = yield* boot()
      for (const move of solution.slice(0, -1)) yield* step(s, move)
      s.send(AppMessage.RequestedMove({ move: solution.at(-1)! })).expectExact(StepMove)
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).status, "win")
      assert.deepStrictEqual(active(s).moves, solution)
      assert.deepStrictEqual(s.model.progress, { "first-step": solution.length })
      s.expectExact(SavePreferences)
      yield* settle(s, SavePreferences)
      // Enter after a win takes the next level.
      const enter = keyMessage(s.model, keyFacts("Enter"))
      assert.deepStrictEqual(enter, AppMessage.RequestedNextLevel())
      s.send(enter!).expectExact(Router.Push)
      const route = s.pending[0]!.command.args as { readonly route: unknown }
      assert.deepStrictEqual(route.route, routeAt("/?level=bridge-burn"))
      s.resolve(Router.Push, "navigated")
      // A move on a won timeline is refused.
      s.send(AppMessage.RequestedMove({ move: "N" }))
      assert.strictEqual(s.model.nudges, 1)
    }).pipe(Effect.scoped)
  )

  // App story: branching
  it.effect("jumps back without replaying, branches, and redoes into the branch it left", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const [good] = yield* playMoves(s, ["S"])
      const root = yield* jumpWith(s, AppMessage.RequestedUndo())
      assert.strictEqual(root.id, s.model.timeline!.rootId)
      assert.strictEqual(s.model.cue.kind, "rewind")
      assert.deepStrictEqual(s.model.redo, { [String(root.id)]: good!.id })

      // A different move opens a second branch from the root.
      const west = yield* step(s, "W")
      assert.notStrictEqual(west.id, good!.id)
      assert.strictEqual(west.parentId, root.id)
      assert.strictEqual(s.model.timeline!.nodes.length, 3)

      // Clicking the first branch's node jumps straight to its paused continuation.
      const back = yield* jumpWith(s, AppMessage.PickedTimelineNode({ id: good!.id }))
      assert.deepStrictEqual(back, good)
      // A jump across to the same turn sweeps like a rewind; only a later turn sweeps forward.
      assert.strictEqual(s.model.cue.kind, "rewind")
      // Restart goes to the root; redo comes back down the remembered branch.
      yield* jumpWith(s, AppMessage.RequestedRestart())
      const redone = yield* jumpWith(s, AppMessage.RequestedRedo())
      assert.strictEqual(redone.id, good!.id)
      assert.strictEqual(s.model.cue.kind, "forward")
      // Nothing to redo below the newest node.
      s.send(AppMessage.RequestedRedo())
      assert.strictEqual(s.model.nudges, 1)
    }).pipe(Effect.scoped)
  )

  it.effect("proves a soft-lock exhaustively and points the rewind at the last board that might still win", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      yield* playMoves(s, softlockMoves)
      assert.deepStrictEqual(active(s).board.crates, [18])
      s.send(AppMessage.RequestedForesight()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      const insight = s.model.insight[String(active(s).id)]!
      assert.isFalse(insight.solvable)
      assert.isFalse(insight.truncated)
      assert.isTrue(s.model.showInsight)
      const target = softlockTarget(s.model.timeline!, s.model.insight, s.model.showInsight)
      assert.strictEqual(target, active(s).parentId)
      // No move wins from here, so the hint is off; Undo is the way back.
      const can = controlAvailability(s.model, active(s), insight)
      assert.deepStrictEqual(can, {
        undo: true,
        redo: false,
        restart: true,
        wait: true,
        ghosts: true,
        path: false,
        hint: false,
        save: true,
      })
      // Undo to the parent inherits nothing (it isn't proven lost), so the panel is honest about it.
      yield* jumpWith(s, AppMessage.RequestedUndo())
      assert.isUndefined(s.model.insight[String(active(s).id)])
    }).pipe(Effect.scoped)
  )

  it.effect("a soft-lock's proof passes to the turn after it, where F and H do nothing, like their buttons", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      yield* playMoves(s, softlockMoves)
      s.send(AppMessage.RequestedForesight()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      // A wait from the proven soft-lock: turn 5 inherits the proof rather than searching again.
      const waited = yield* step(s, "WAIT")
      assert.strictEqual(waited.turn, 5)
      const inherited = s.model.insight[String(waited.id)]
      assert.isTrue(inherited?.derived)
      assert.isTrue(provenLost(inherited))
      const can = controlAvailability(s.model, waited, inherited)
      assert.isFalse(can.path)
      assert.isFalse(can.hint)
      // Neither key searches, steps, or changes anything.
      const before = s.model
      s.send(AppMessage.RequestedForesight()).expectNone()
      s.send(AppMessage.RequestedHint()).expectNone()
      assert.strictEqual(s.model, before)
    }).pipe(Effect.scoped)
  )

  // App story: Foresight
  it.effect("finds the shortest line, then follows it without searching again", () =>
    Effect.gen(function* () {
      const solution = yield* solutionAt(0)
      const s = yield* boot()
      const insight = s.model.insight[String(active(s).id)]!
      assert.isTrue(insight.solvable)
      assert.deepStrictEqual(insight.optimalMoves, solution)
      assert.isFalse(insight.derived)
      assert.strictEqual(insight.trail?.length, solution.length + 1)
      // The opening verdict is this board's own: F shows its path at once, without searching again.
      s.send(AppMessage.RequestedForesight()).expectNone()
      assert.isTrue(s.model.showInsight)
      assert.isNull(s.model.searching)

      // The hint takes the line's first move; the child inherits the rest of the line.
      s.send(AppMessage.RequestedHint()).expectExact(StepMove)
      yield* settle(s, StepMove)
      const inherited = s.model.insight[String(active(s).id)]!
      assert.isTrue(inherited.derived)
      assert.deepStrictEqual(inherited.optimalMoves, solution.slice(1))

      // The hint left the path on screen: F hides it. F on the inherited verdict then searches this board
      // afresh and shows its own line; F again hides it.
      assert.isTrue(s.model.showInsight)
      s.send(AppMessage.RequestedForesight()).expectNone()
      assert.isFalse(s.model.showInsight)
      s.send(AppMessage.RequestedForesight()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      assert.isFalse(s.model.insight[String(active(s).id)]!.derived)
      assert.isTrue(s.model.showInsight)
      s.send(AppMessage.RequestedForesight())
      assert.isFalse(s.model.showInsight)
    }).pipe(Effect.scoped)
  )

  it.effect("a move interrupts a running search, which never reports", () =>
    Effect.gen(function* () {
      const s = yield* bootSearching()
      // Moving on interrupts the opening search (`Command.interrupt`) and takes the move.
      s.send(AppMessage.RequestedMove({ move: "S" }))
      assert.isNull(s.model.searching)
      assert.strictEqual(s.interrupted.length, 1)
      s.expectExact(StepMove)
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).turn, 1)
      assert.isUndefined(s.model.insight[String(active(s).id)])
      assert.isUndefined(s.model.insight[String(s.model.timeline!.rootId)])
    }).pipe(Effect.scoped)
  )

  it.effect("F during the opening search takes it over: no second search, and its answer reveals the path", () =>
    Effect.gen(function* () {
      const s = yield* bootSearching()
      s.send(AppMessage.RequestedForesight()).expectExact(RunForesight)
      assert.deepStrictEqual(s.model.searching, { ...quietSearch(active(s).id), wantPath: true })
      yield* settle(s, RunForesight)
      assert.isNull(s.model.searching)
      assert.isTrue(s.model.showInsight)
      assert.isTrue(s.model.insight[String(active(s).id)]!.solvable)
    }).pipe(Effect.scoped)
  )

  it.effect("the opening search is quiet: no sound, no path, even with sound on", () =>
    Effect.gen(function* () {
      const s = yield* bootSearching("/", { sound: true, progress: {} })
      yield* settle(s, RunForesight)
      s.expectNone()
      assert.isFalse(s.model.showInsight)
      assert.isTrue(s.model.insight[String(active(s).id)]!.solvable)
    }).pipe(Effect.scoped)
  )

  it.effect("schedules every sound of the solution on the frame the stage draws it", () =>
    Effect.gen(function* soundsOnFrames() {
      const solution = yield* solutionAt(0)
      const s = yield* bootSearching("/", { sound: true, progress: {} })
      const heard: (readonly unknown[])[] = []

      const scheduled = () =>
        s.pending
          .filter((pending) => pending.command.name === Command.nameOf(PlaySound))
          .map((pending) => pending.command.args)

      yield* settle(s, RunForesight)

      for (const move of solution) {
        s.send(AppMessage.RequestedMove({ move }))
        yield* settle(s, StepMove)
        const sounds = scheduled()
        heard.push(sounds)
        yield* Effect.forEach(sounds, () => settle(s, PlaySound), { discard: true })
      }

      assert.strictEqual(active(s).status, "win")
      assert.deepStrictEqual(heard[0], [{ cue: "push", arg: null, delayMs: 0 }])
      assert.deepStrictEqual(heard.at(-1), [
        { cue: "step", arg: null, delayMs: 44 },
        { cue: "win", arg: null, delayMs: 103 },
      ])
      yield* settle(s, SavePreferences)
      s.send(AppMessage.RequestedUndo())
      yield* settle(s, JumpToNode)
      assert.deepStrictEqual(scheduled(), [{ cue: "rewind", arg: null, delayMs: 2 }])
      yield* settle(s, PlaySound)
    }).pipe(Effect.scoped)
  )

  it.effect("the ghost swarm draws the sampled futures without revealing the path, and G again hides them", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      // The opening search already sampled the futures: the swarm draws at once.
      s.send(AppMessage.ToggledGhosts()).expectNone()
      assert.isTrue(s.model.ghosts)
      assert.isFalse(s.model.showInsight, "the swarm never reveals the winning path")
      const ghosts = s.model.insight[String(active(s).id)]!.ghostPaths!
      assert.isAtMost(ghosts.length, 16)
      assert.isTrue(ghosts.some((ghost) => ghost.outcome === "win"))
      // F reveals the path and leaves the swarm on; F again hides the path only.
      s.send(AppMessage.RequestedForesight()).expectNone()
      assert.isTrue(s.model.showInsight)
      assert.isTrue(s.model.ghosts)
      s.send(AppMessage.RequestedForesight())
      assert.isFalse(s.model.showInsight)
      assert.isTrue(s.model.ghosts)
      s.send(AppMessage.ToggledGhosts())
      assert.isFalse(s.model.ghosts)
      assert.isFalse(s.model.showInsight)
    }).pipe(Effect.scoped)
  )

  it.effect("G then F mid-search: one search, never restarted, answers both the swarm and the path", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      // Off the winning line (a wait), the new board has no verdict of its own.
      yield* step(s, "WAIT")
      const board = active(s).id
      assert.isUndefined(s.model.insight[String(board)])
      s.send(AppMessage.ToggledGhosts()).expectExact(RunForesight)
      assert.deepStrictEqual(s.model.searching, { ...quietSearch(board), wantGhosts: true })
      // F while the swarm's search runs joins it: no interrupt, no second search.
      s.send(AppMessage.RequestedForesight()).expectExact(RunForesight)
      assert.strictEqual(s.interrupted.length, 0)
      assert.deepStrictEqual(s.model.searching, { ...quietSearch(board), wantGhosts: true, wantPath: true })
      yield* settle(s, RunForesight)
      s.expectNone()
      assert.isNull(s.model.searching)
      assert.isTrue(s.model.ghosts, "the swarm the player asked for first is on")
      assert.isTrue(s.model.showInsight, "and so is the path they asked for next")
    }).pipe(Effect.scoped)
  )

  it.effect("F then G mid-search answers both too, and H joining a running search plays its move", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      yield* step(s, "WAIT")
      const board = active(s).id
      s.send(AppMessage.RequestedForesight()).expectExact(RunForesight)
      s.send(AppMessage.ToggledGhosts()).expectExact(RunForesight)
      s.send(AppMessage.RequestedHint()).expectExact(RunForesight)
      assert.strictEqual(s.interrupted.length, 0)
      assert.deepStrictEqual(s.model.searching, { nodeId: board, wantPath: true, wantGhosts: true, wantHint: true })
      yield* settle(s, RunForesight)
      const known = s.model.insight[String(board)]!
      assert.isTrue(s.model.ghosts)
      assert.isTrue(s.model.showInsight)
      if (known.solvable) {
        // The hint takes the line's first move straight away.
        s.expectExact(StepMove)
        yield* settle(s, StepMove)
        assert.strictEqual(active(s).move, known.optimalMoves[0])
      } else {
        s.expectNone()
      }
    }).pipe(Effect.scoped)
  )

  it.effect("Show Path, then Wait off the line, then Ghost Swarm never reveals the new board's path", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      s.send(AppMessage.RequestedForesight()).expectNone()
      assert.isTrue(s.model.showInsight)
      // A wait leaves the shown line for a board nothing is known about: the path is off.
      yield* step(s, "WAIT")
      assert.isUndefined(s.model.insight[String(active(s).id)])
      assert.isFalse(s.model.showInsight)
      // The swarm's search fills in the verdict, and still keeps the path to itself.
      s.send(AppMessage.ToggledGhosts()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      assert.isTrue(s.model.ghosts)
      assert.isDefined(s.model.insight[String(active(s).id)])
      assert.isFalse(s.model.showInsight, "the swarm never reveals the winning path")
    }).pipe(Effect.scoped)
  )

  it.effect("a jump to a board nothing is known about drops a shown path; one with a verdict keeps it", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const [waited] = yield* playMoves(s, ["WAIT"])
      const root = yield* jumpWith(s, AppMessage.RequestedUndo())
      s.send(AppMessage.RequestedForesight()).expectNone()
      assert.isTrue(s.model.showInsight)
      // Redo lands on the unsearched wait: no path is on screen there, now or after its swarm.
      yield* jumpWith(s, AppMessage.RequestedRedo())
      assert.strictEqual(active(s).id, waited!.id)
      assert.isFalse(s.model.showInsight)
      s.send(AppMessage.ToggledGhosts()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      assert.isFalse(s.model.showInsight)
      // Back at the root, whose verdict is known, F shows its path; a jump to the searched wait keeps it shown.
      yield* jumpWith(s, AppMessage.PickedTimelineNode({ id: root.id }))
      s.send(AppMessage.RequestedForesight()).expectNone()
      yield* jumpWith(s, AppMessage.PickedTimelineNode({ id: waited!.id }))
      assert.isTrue(s.model.showInsight)
    }).pipe(Effect.scoped)
  )

  it.effect("before the session opens, the powers are off: nothing advertised would drop a click", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
      const snapshot = yield* snapshotOf(first)
      s.loaded("initial", snapshot)
        .resolve(LoadPreferences, AppMessage.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, AppMessage.CompletedReadSaveLink({ hash: "" }))
        .expectExact(OpenSession)
      assert.isNull(s.model.timeline)
      const cold = controlAvailability(s.model, snapshot.root, snapshot.insight ?? undefined)
      assert.deepStrictEqual(cold, {
        undo: false,
        redo: false,
        restart: false,
        // A move (Wait too) pressed now waits in the queue for the session.
        wait: true,
        ghosts: false,
        path: false,
        hint: false,
        save: false,
      })
      s.send(AppMessage.RequestedMove({ move: "WAIT" }))
      assert.deepStrictEqual(s.model.queued, ["WAIT"])
      yield* settle(s, OpenSession)
      // The queued wait runs once the session is open, and the powers wait for its board.
      const stepping = controlAvailability(s.model, active(s), s.model.insight[String(active(s).id)])
      assert.isTrue(s.model.busy)
      assert.isFalse(stepping.ghosts || stepping.path || stepping.hint || stepping.save)
      assert.isTrue(stepping.wait)
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).move, "WAIT")
      const open = controlAvailability(s.model, active(s), s.model.insight[String(active(s).id)])
      assert.isTrue(open.ghosts && open.path && open.hint && open.save)
    }).pipe(Effect.scoped)
  )

  it.effect("while a step runs, only Wait is on until the queue fills; everything comes back once it lands", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      yield* playMoves(s, ["S", "E"])
      yield* jumpWith(s, AppMessage.RequestedUndo())
      const can = () => controlAvailability(s.model, active(s), s.model.insight[String(active(s).id)])
      const before = can()
      assert.isTrue(before.undo && before.redo && before.restart && before.wait && before.ghosts && before.save)
      s.send(AppMessage.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
      assert.isTrue(s.model.busy)
      assert.deepStrictEqual(can(), {
        undo: false,
        redo: false,
        restart: false,
        wait: true,
        ghosts: false,
        path: false,
        hint: false,
        save: false,
      })
      // Each control turned off would only have dropped its press: none of them starts anything while the step runs.
      for (const message of [
        AppMessage.RequestedUndo(),
        AppMessage.RequestedRedo(),
        AppMessage.RequestedRestart(),
        AppMessage.ToggledGhosts(),
        AppMessage.RequestedForesight(),
        AppMessage.RequestedHint(),
        AppMessage.PickedTimelineNode({ id: s.model.timeline!.rootId }),
      ]) {
        s.send(message).expectExact(StepMove)
      }
      // Wait queues behind the step until the queue is full, and is off from then on.
      for (let queued = 1; queued <= 8; queued++) {
        s.send(AppMessage.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
        assert.strictEqual(s.model.queued.length, queued)
      }
      assert.isFalse(can().wait)
      while (s.model.busy) yield* settle(s, StepMove)
      assert.deepStrictEqual(s.model.queued, [])
      assert.strictEqual(active(s).status, "playing")
      assert.strictEqual(active(s).turn, 10)
      const after = can()
      assert.isTrue(after.undo && after.restart && after.wait && after.ghosts && after.save)
      // The waits branched off the turn Redo remembered: the new turn has nothing to redo.
      assert.isFalse(after.redo)
    }).pipe(Effect.scoped)
  )

  it.effect("turn 0 offers only what it can do: no undo, redo or restart yet", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const known = s.model.insight[String(active(s).id)]
      assert.deepStrictEqual(controlAvailability(s.model, active(s), known), {
        undo: false,
        redo: false,
        restart: false,
        wait: true,
        ghosts: true,
        path: true,
        hint: true,
        save: true,
      })
      yield* playMoves(s, ["S"])
      yield* jumpWith(s, AppMessage.RequestedUndo())
      const root = controlAvailability(s.model, active(s), s.model.insight[String(active(s).id)])
      assert.isTrue(root.redo)
      assert.isFalse(root.undo)
    }).pipe(Effect.scoped)
  )

  it.effect("a resumed soft-locked save says Restart is the way out, and Restart opens the level from turn 0", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const token = yield* sealedAfter(softlockMoves)
      const saved = routeAt(`/?level=first-step&save=${token}`)
      s.send(AppMessage.ChangedRoute({ route: saved })).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      const node = active(s)
      assert.strictEqual(node.turn, 4)
      assert.isNull(node.parentId)
      const known = s.model.insight[String(node.id)]
      assert.isTrue(provenLost(known))
      // Nothing earlier to rewind to: the panel says to restart, Undo is off, and Restart is on.
      const summary = summarizeForesight(node, known, {
        searching: false,
        revealed: false,
        ghosts: false,
        canRewind: node.parentId !== null,
      })
      assert.strictEqual(summary.mode, "lock")
      assert.deepStrictEqual(summary.detail, {
        keys: "No earlier turn in this saved link — press R to restart the level from Turn 0.",
        touch: "No earlier turn in this saved link — tap Restart to start from Turn 0.",
      })
      assert.deepStrictEqual(controlAvailability(s.model, node, known), {
        undo: false,
        redo: false,
        restart: true,
        wait: true,
        ghosts: true,
        path: false,
        hint: false,
        save: true,
      })

      // Restart leaves the save: the level opens afresh, the hash is cleared, and the route drops `?save=`.
      s.send(AppMessage.RequestedRestart()).expectExact(CloseSession, OpenSession, ClearSaveLink, Router.Push)
      assert.isNull(s.model.saveToken)
      assert.deepPropertyVal(pushedRoute(s), "route", routeAt("/?level=first-step"))
      s.resolve(Router.Push, "navigated")
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(active(s).turn, 0)
      const fresh = s.model.timeline!.sessionId
      // The plain route that follows keeps the fresh session.
      s.send(AppMessage.ChangedRoute({ route: routeAt("/?level=first-step") })).expectNone()
      assert.strictEqual(s.model.timeline!.sessionId, fresh)
      assert.isFalse(controlAvailability(s.model, active(s), s.model.insight[String(active(s).id)]).restart)
    }).pipe(Effect.scoped)
  )

  it.effect("while a step runs, ⇧S and C seal nothing, and Z and ⇧Z at the timeline's ends stay quiet", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      yield* playMoves(s, ["S"])
      const from = active(s)
      s.send(AppMessage.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
      assert.isTrue(s.model.busy)
      assert.isFalse(controlAvailability(s.model, from, s.model.insight[String(from.id)]).save)
      for (const key of [keyFacts("S", { shift: true }), keyFacts("c")]) {
        const message = keyMessage(s.model, key)
        assert.deepStrictEqual(message, AppMessage.RequestedSeal())
        s.send(message!).expectExact(StepMove)
        assert.isFalse(s.model.sealBusy)
      }
      // The turn on screen has nothing to redo: a disabled Redo neither jumps nor nudges.
      s.send(keyMessage(s.model, keyFacts("Z", { shift: true }))!).expectExact(StepMove)
      assert.strictEqual(s.model.nudges, 0)
      yield* settle(s, StepMove)
      assert.isFalse(s.model.busy)
      const landed = active(s)
      assert.strictEqual(landed.turn, 2)
      assert.strictEqual(landed.parentId, from.id)
      assert.isTrue(controlAvailability(s.model, landed, s.model.insight[String(landed.id)]).save)

      // From the root, Undo has nowhere to go: while a step runs it stays as quiet as its disabled button.
      yield* jumpWith(s, AppMessage.RequestedRestart())
      s.send(AppMessage.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
      s.send(keyMessage(s.model, keyFacts("z"))!).expectExact(StepMove)
      assert.strictEqual(s.model.nudges, 0)
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).turn, 1)
    }).pipe(Effect.scoped)
  )

  it.effect("R on a resumed save's first turn keeps a running step: no fresh open, and the step lands", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      s.send(AppMessage.ChangedRoute({ route: routeAt(`/?level=first-step&save=${token}`) })).expectExact(
        CloseSession,
        OpenSession,
        ClearSaveLink
      )
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      const root = active(s)
      assert.strictEqual(root.turn, 1)
      assert.isNull(root.parentId)
      const session = s.model.timeline!.sessionId
      const saveToken = s.model.saveToken
      assert.isNotNull(saveToken)
      assert.isTrue(controlAvailability(s.model, root, s.model.insight[String(root.id)]).restart)

      s.send(AppMessage.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
      assert.isFalse(controlAvailability(s.model, root, s.model.insight[String(root.id)]).restart)
      const message = keyMessage(s.model, keyFacts("r"))
      assert.deepStrictEqual(message, AppMessage.RequestedRestart())
      // Restart's button is off: R neither reopens the level nor clears the save, and the pending step stays.
      s.send(message!).expectExact(StepMove)
      assert.strictEqual(s.model.timeline!.sessionId, session)
      assert.strictEqual(s.model.saveToken, saveToken)
      assert.strictEqual(s.model.nudges, 0)
      yield* settle(s, StepMove)
      const landed = active(s)
      assert.strictEqual(landed.turn, 2)
      assert.strictEqual(landed.parentId, root.id)
      assert.strictEqual(s.model.timeline!.sessionId, session)
    }).pipe(Effect.scoped)
  )

  // App story: seal and wake
  it.effect("saves the active turn into a link and resumes it in a fresh session", () =>
    Effect.gen(function* () {
      const solution = yield* solutionAt(0)
      const s = yield* boot()
      const [good] = yield* playMoves(s, ["S"])
      const links = yield* SaveLinks
      yield* links.clearHash
      s.send(AppMessage.RequestedSeal()).expectExact(SealSave)
      assert.isTrue(s.model.sealBusy)
      yield* settle(s, SealSave)
      // Sealing wrote nothing: the link reaches the hash and the clipboard once the seal is known to be current.
      assert.strictEqual(yield* links.readHash, "")
      s.expectHas(WriteSealLink)
      const before = s.model
      yield* settle(s, WriteSealLink)
      assert.strictEqual(s.model, before, "a copy that worked says nothing more")
      assert.match(yield* links.readHash, /^#save=[A-Za-z0-9_-]+&level=first-step$/)
      const notice = s.model.seal!
      assert.match(notice.main, /^\d+\.\d KB turn snapshot link copied$/)
      assert.match(notice.sub, /^[\d,]+ bytes · turn 1 of First Step · [\d,]+-char URL$/)
      assert.match(notice.href!, /#save=[A-Za-z0-9_-]+&level=first-step$/)
      assert.strictEqual(s.model.toast?.message, notice.main)
      const seq = s.model.toast!.seq
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq }))
      assert.isNull(s.model.toast)

      const oldSession = s.model.timeline!.sessionId
      s.send(AppMessage.RequestedOpenSealModal())
      assert.isTrue(s.model.sealModal)
      s.send(AppMessage.RequestedWakeSeal({ text: notice.href! })).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      assert.isFalse(s.model.sealModal)
      assert.notStrictEqual(s.model.timeline!.sessionId, oldSession)
      assert.strictEqual(s.model.timeline!.nodes.length, 1)
      assert.deepStrictEqual(active(s).board, good!.board)
      assert.match(s.model.seal!.main, /^Resumed turn 1 from a \d+\.\d KB saved snapshot$/)
      assert.match(s.model.seal!.sub, /^[\d,]+ bytes · fresh session · no moves replayed$/)
      // The old session is closed in the VM, and the resumed turn is searched quietly like an opened one.
      yield* settle(s, CloseSession)
      yield* settle(s, RunForesight)
      assert.isDefined(s.model.insight[String(active(s).id)])
      assert.isFalse(s.model.showInsight)
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
      // The woken turn plays on.
      const next = yield* step(s, solution[1]!)
      assert.strictEqual(next.turn, 2)
    }).pipe(Effect.scoped)
  )

  it.effect("wakes a #save= hash on load instead of opening the level", () =>
    Effect.gen(function* () {
      const token = yield* sealedFirstTurn
      const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
      s.loaded("initial", yield* snapshotOf(first))
        .resolve(LoadPreferences, AppMessage.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, AppMessage.CompletedReadSaveLink({ hash: `#save=${token}&level=first-step` }))
        .expectExact(WakeSave)
      yield* settle(s, WakeSave)
      assert.strictEqual(active(s).turn, 1)
      yield* settle(s, RunForesight)
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
    }).pipe(Effect.scoped)
  )

  it.effect("moves pressed while a #save= hash wakes on load wait for the woken turn, then run in order", () =>
    Effect.gen(function* () {
      const token = yield* sealedFirstTurn
      const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
      const snapshot = yield* snapshotOf(first)
      s.loaded("initial", snapshot)
        .resolve(LoadPreferences, AppMessage.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, AppMessage.CompletedReadSaveLink({ hash: `#save=${token}&level=first-step` }))
        .expectExact(WakeSave)
      assert.isNull(s.model.timeline)
      assert.isTrue(controlAvailability(s.model, snapshot.root, snapshot.insight ?? undefined).wait)
      // The Wait button, then Space: both wait for the save to wake.
      s.send(AppMessage.RequestedMove({ move: "WAIT" })).expectExact(WakeSave)
      s.send(keyMessage(s.model, keyFacts(" "))!).expectExact(WakeSave)
      assert.deepStrictEqual(s.model.queued, ["WAIT", "WAIT"])
      yield* settle(s, WakeSave)
      // The first wait runs on the woken turn at once, in place of its quiet search; the second waits behind it.
      const woken = active(s)
      assert.strictEqual(woken.turn, 1)
      assert.isTrue(s.model.busy)
      assert.isNull(s.model.searching)
      assert.deepStrictEqual(s.model.queued, ["WAIT"])
      s.expectExact(StepMove, WaitBeforeDismissal)
      yield* settle(s, StepMove)
      const second = active(s)
      assert.strictEqual(second.turn, 2)
      assert.strictEqual(second.move, "WAIT")
      assert.strictEqual(second.parentId, woken.id)
      assert.deepStrictEqual(s.model.queued, [])
      s.expectExact(WaitBeforeDismissal, StepMove)
      yield* settle(s, StepMove)
      const third = active(s)
      assert.strictEqual(third.turn, 3)
      assert.strictEqual(third.move, "WAIT")
      assert.strictEqual(third.parentId, second.id)
      assert.strictEqual(third.status, "playing")
      assert.isFalse(s.model.busy)
      assert.strictEqual(s.model.timeline!.nodes.length, 3)
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("a save woken over a session on screen leaves that session's queued moves behind", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      const old = s.model.timeline!.sessionId
      // A step runs on the session on screen, a wait queues behind it, and a save starts waking meanwhile.
      s.send(AppMessage.RequestedMove({ move: "S" })).expectExact(StepMove)
      s.send(AppMessage.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
      assert.deepStrictEqual(s.model.queued, ["WAIT"])
      s.send(AppMessage.ChangedSaveHash({ hash: `#save=${token}&level=first-step` })).expectExact(StepMove, WakeSave)
      yield* settle(s, WakeSave)
      // The woken turn starts clean: nothing queued, nothing stepping, and its quiet search runs.
      const woken = active(s)
      assert.notStrictEqual(s.model.timeline!.sessionId, old)
      assert.strictEqual(woken.turn, 1)
      assert.strictEqual(s.model.timeline!.nodes.length, 1)
      assert.deepStrictEqual(s.model.queued, [])
      assert.isFalse(s.model.busy)
      assert.deepStrictEqual(s.model.searching, quietSearch(woken.id))
      s.expectExact(StepMove, CloseSession, RunForesight, WaitBeforeDismissal)
      // The old session's step lands on a session the page has left, and runs nothing more.
      yield* settle(s, StepMove)
      assert.strictEqual(s.model.timeline!.nodes.length, 1)
      assert.deepStrictEqual(s.model.queued, [])
      yield* settle(s, CloseSession)
      yield* settle(s, RunForesight)
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("refuses to seal a dead timeline", () =>
    Effect.gen(function* () {
      const s = yield* boot("/?level=crossfire")
      for (const move of ["S", "S", "E", "S", "E", "E"] as const) yield* step(s, move)
      assert.strictEqual(active(s).reason, "laser")
      s.send(AppMessage.RequestedSeal())
      assert.strictEqual(s.model.toast?.message, "Only an active turn can be saved")
      assert.strictEqual(s.model.nudges, 1)
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
    }).pipe(Effect.scoped)
  )

  // App story: levels and the editor
  it.effect("a level pick navigates, and the route change opens that level", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const oldSession = s.model.timeline!.sessionId
      s.send(AppMessage.RequestedLevel({ index: 2 }))
        .expectExact(Router.Push)
        .resolve(Router.Push, "navigated")
      const snapshot = yield* snapshotOf(BuiltinLevels[2]!)
      s.send(AppMessage.ChangedRoute({ route: routeAt("/?level=counterweight") }))
      assert.strictEqual(s.model.level.id, "counterweight")
      assert.isNull(s.model.timeline)
      assert.isNotNull(s.model.opening)
      // Until the session opens, the page shows the level's first board from the query.
      s.loaded("initial", snapshot).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.notStrictEqual(s.model.timeline!.sessionId, oldSession)
      assert.strictEqual(s.model.timeline!.levelKey, "counterweight")
      assert.deepStrictEqual(active(s).board, snapshot.root.board)
      // A level switch searches its opening turn too.
      assert.isDefined(s.model.insight[String(active(s).id)])
    }).pipe(Effect.scoped)
  )

  it.effect(
    "switching levels after solving cleanly resets solved status, overlays, nudges, and open explain popovers",
    () =>
      Effect.gen(function* () {
        const solution = yield* solutionAt(0)
        const s = yield* boot()
        // Turn on Ghost Swarm, Show Path, and an inline explain popover, then solve Level 01.
        s.send(AppMessage.ToggledGhosts())
        s.send(AppMessage.RequestedForesight())
        s.send(AppMessage.ToggledExplainTopic({ topic: "board" }))
        for (const move of solution) yield* step(s, move)
        yield* settle(s, SavePreferences)
        // Bump nudges on the solved board.
        s.send(AppMessage.RequestedMove({ move: "N" }))
        assert.strictEqual(active(s).status, "win")
        assert.strictEqual(s.model.nudges, 1)
        assert.strictEqual(s.model.explainTopic, "board")

        // Switch to Level 02 (Bridge Burn) and verify every solved/overlay/popover field resets cleanly.
        const nextSnapshot = yield* snapshotOf(BuiltinLevels[1]!)
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?level=bridge-burn") }))
        s.loaded("initial", nextSnapshot).expectExact(CloseSession, OpenSession, ClearSaveLink)
        yield* settle(s, CloseSession)
        yield* settle(s, ClearSaveLink)
        yield* opened(s)
        assert.strictEqual(s.model.level.id, "bridge-burn")
        assert.strictEqual(active(s).turn, 0)
        assert.strictEqual(active(s).status, "playing")
        assert.strictEqual(s.model.timeline!.nodes.length, 1)
        assert.isFalse(s.model.showInsight)
        assert.isFalse(s.model.ghosts)
        assert.strictEqual(s.model.nudges, 0)
        assert.isNull(s.model.explainTopic)
        assert.deepStrictEqual(s.model.redo, {})
        assert.isTrue(s.model.insight[String(active(s).id)]!.solvable)
      }).pipe(Effect.scoped)
  )

  it.effect("switches to the editor and back without reopening, and plays an edited level", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const session = s.model.timeline!.sessionId
      s.send(AppMessage.ToggledEditor()).expectExact(Router.Push).resolve(Router.Push, "navigated")
      s.send(AppMessage.ChangedRoute({ route: routeAt("/editor?level=first-step") }))
      assert.strictEqual(s.model.route._tag, "Editor")
      assert.strictEqual(s.model.timeline!.sessionId, session)
      s.expectNone()
      // In the editor the board keys belong to the editor; only M is the app's.
      assert.isUndefined(keyMessage(s.model, keyFacts("w")))
      assert.isUndefined(keyMessage(s.model, keyFacts("Enter")))
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("m")), AppMessage.ToggledSound())
      // Timeline clicks are ignored while editing.
      s.send(AppMessage.PickedTimelineNode({ id: 0 as NodeId }))
      s.expectNone()

      // The editor hands back a level to play: it goes in the URL, and the route change opens it.
      const edited = Schema.decodeUnknownSync(Level)({
        ...first,
        id: "custom",
        name: "Custom",
        par: null,
        grid: ["#######", "#.@G###", "#.B..##", "#>...##", "#######", "#######"],
      })
      s.send(AppMessage.RequestedPlayEditor({ level: edited })).expectExact(Router.Push)
      const pushed = (
        s.pending[0]!.command.args as { readonly route: { readonly search: { readonly custom: string } } }
      ).route
      s.resolve(Router.Push, "navigated")
      const preview = yield* snapshotOf(edited)
      s.send(AppMessage.ChangedRoute({ route: routeAt(`/?custom=${pushed.search.custom}`) }))
      assert.deepStrictEqual(s.model.level, edited)
      s.loaded("initial", preview).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(s.model.timeline!.levelKey.startsWith("custom:"), true)
      const won = yield* step(s, "E")
      assert.strictEqual(won.status, "win")
    }).pipe(Effect.scoped)
  )

  it.effect("one step along the winning line: the touch hint names the Foresight button that turn shows", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const root = active(s)
      const line = s.model.insight[String(root.id)]!
      assert.isTrue(line.solvable)
      assert.strictEqual(line.optimalMoves[0], "S")
      const hidden = { searching: false, revealed: false, ghosts: false }
      // Turn 0's own verdict shows its path at once: its button, and its hint, say Show Path.
      assert.deepStrictEqual(summarizeForesight(root, line, { ...hidden, canRewind: false }).small, {
        keys: "Press G to preview branching futures, or F to reveal the winning path.",
        touch: "Tap Ghost Swarm to preview futures, or Show Path for the route.",
      })
      // Turn 1 inherits the line's verdict without a search: F searches first, so its button reads Foresight.
      const turn1 = yield* step(s, "S")
      const inherited = s.model.insight[String(turn1.id)]!
      assert.isTrue(inherited.derived)
      assert.isFalse(s.model.showInsight)
      assert.deepStrictEqual(summarizeForesight(turn1, inherited, { ...hidden, canRewind: true }).small, {
        keys: "Press G to preview branching futures, or F to reveal the winning path.",
        touch: "Tap Ghost Swarm to preview futures, or Foresight for the route.",
      })
      assert.deepStrictEqual(summarizeForesight(turn1, inherited, { ...hidden, ghosts: true, canRewind: true }).small, {
        keys: "Showing sampled futures — press F to reveal the winning path.",
        touch: "Showing sampled futures — tap Foresight for the route.",
      })
      // That button searches this board, then shows the four moves left.
      s.send(AppMessage.RequestedForesight()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      assert.isTrue(s.model.showInsight)
      assert.strictEqual(s.model.insight[String(turn1.id)]!.optimalMoves.length, 4)
    }).pipe(Effect.scoped)
  )

  it.effect("the 404 shows no turn: play keys and play messages do nothing, and Back to level 01 opens turn 0", () =>
    Effect.gen(function* () {
      const s = yield* boot("/nowhere")
      assert.strictEqual(s.model.route._tag, "NotFound")
      const root = active(s)
      const session = s.model.timeline!.sessionId
      for (const key of [
        keyFacts("ArrowDown"),
        keyFacts("s"),
        keyFacts(" "),
        keyFacts("z"),
        keyFacts("Z", { shift: true }),
        keyFacts("r"),
        keyFacts("f"),
        keyFacts("h"),
        keyFacts("g"),
        keyFacts("S", { shift: true }),
        keyFacts("c"),
        keyFacts("Enter"),
      ]) {
        assert.isUndefined(keyMessage(s.model, key), `${key.shift ? "Shift+" : ""}${key.key}`)
      }
      // The top bar's keys are still the page's.
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("1")), AppMessage.RequestedLevel({ index: 0 }))
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("e")), AppMessage.ToggledEditor())
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("m")), AppMessage.ToggledSound())
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("l")), AppMessage.RequestedOpenSealModal())
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("i")), AppMessage.RequestedOpenCodeModal())
      // A play message that arrives anyway leaves the session alone.
      const before = s.model
      for (const message of [
        AppMessage.RequestedMove({ move: "S" }),
        AppMessage.RequestedMove({ move: "WAIT" }),
        AppMessage.RequestedUndo(),
        AppMessage.RequestedRedo(),
        AppMessage.RequestedRestart(),
        AppMessage.RequestedForesight(),
        AppMessage.RequestedHint(),
        AppMessage.ToggledGhosts(),
        AppMessage.RequestedSeal(),
        AppMessage.RequestedNextLevel(),
        AppMessage.PickedTimelineNode({ id: root.id }),
      ])
        s.send(message).expectNone()
      assert.deepStrictEqual(s.model, before)
      // Back to level 01 comes back to the session the 404 opened, still on turn 0.
      s.send(AppMessage.RequestedLevel({ index: 0 })).expectExact(Router.Push)
      const { route } = pushedRoute(s) as { readonly route: AppRoute }
      s.resolve(Router.Push, "navigated")
      s.send(AppMessage.ChangedRoute({ route })).expectNone()
      assert.strictEqual(s.model.route._tag, "Play")
      assert.strictEqual(s.model.timeline!.sessionId, session)
      assert.strictEqual(active(s).id, root.id)
      assert.strictEqual(active(s).turn, 0)
      assert.strictEqual(Object.values(s.model.timeline!.nodes).length, 1)
      const known = s.model.insight[String(root.id)]
      assert.strictEqual(
        summarizeForesight(active(s), known, { searching: false, revealed: false, ghosts: false, canRewind: false })
          .verdict,
        "Winnable in 5 moves"
      )
    }).pipe(Effect.scoped)
  )

  // App keyboard
  it.effect("maps keys to actions, and leaves typing, modifiers and dialogs alone", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const model = s.model
      assert.deepStrictEqual(keyMessage(model, keyFacts("ArrowUp")), AppMessage.RequestedMove({ move: "N" }))
      assert.deepStrictEqual(keyMessage(model, keyFacts("D")), AppMessage.RequestedMove({ move: "E" }))
      assert.deepStrictEqual(keyMessage(model, keyFacts(" ")), AppMessage.RequestedMove({ move: "WAIT" }))
      assert.deepStrictEqual(keyMessage(model, keyFacts("z")), AppMessage.RequestedUndo())
      assert.deepStrictEqual(keyMessage(model, keyFacts("Z", { shift: true })), AppMessage.RequestedRedo())
      assert.deepStrictEqual(keyMessage(model, keyFacts("S", { shift: true })), AppMessage.RequestedSeal())
      assert.deepStrictEqual(keyMessage(model, keyFacts("f")), AppMessage.RequestedForesight())
      assert.deepStrictEqual(keyMessage(model, keyFacts("r")), AppMessage.RequestedRestart())
      assert.deepStrictEqual(keyMessage(model, keyFacts("3")), AppMessage.RequestedLevel({ index: 2 }))
      assert.isUndefined(keyMessage(model, keyFacts("7")))
      // Held keys repeat only for undo and redo.
      assert.isUndefined(keyMessage(model, keyFacts("w", { repeat: true })))
      assert.deepStrictEqual(keyMessage(model, keyFacts("z", { repeat: true })), AppMessage.RequestedUndo())
      assert.isUndefined(keyMessage(model, keyFacts("w", { editable: true })))
      assert.isUndefined(keyMessage(model, keyFacts("w", { ctrl: true })))
      assert.isUndefined(keyMessage(model, keyFacts("w", { modal: true })))
      assert.isUndefined(keyMessage({ ...model, sealModal: true }, keyFacts("w")))
      assert.isUndefined(keyMessage({ ...model, codeModal: true }, keyFacts("w")))
      // L opens the turn links dialog, I the Code dialog; ⇧S saves the turn straight away.
      assert.deepStrictEqual(keyMessage(model, keyFacts("l")), AppMessage.RequestedOpenSealModal())
      assert.deepStrictEqual(keyMessage(model, keyFacts("i")), AppMessage.RequestedOpenCodeModal())
      assert.deepStrictEqual(keyMessage(model, keyFacts("g")), AppMessage.ToggledGhosts())
      assert.deepStrictEqual(keyMessage(model, keyFacts("h")), AppMessage.RequestedHint())
      // Enter means nothing before a win.
      assert.isUndefined(keyMessage(model, keyFacts("Enter")))
    }).pipe(Effect.scoped)
  )

  // App story: identity and staleness
  it.effect(
    "a newer open interrupts the one it supersedes, and a late answer to that one only closes its session",
    () =>
      Effect.gen(function* () {
        const s = yield* boot()
        const counterweightRoot = yield* snapshotOf(BuiltinLevels[2]!, false)
        const crossfireRoot = yield* snapshotOf(BuiltinLevels[3]!, false)
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?level=counterweight") }))
          .loaded("initial", counterweightRoot)
          .expectExact(CloseSession, OpenSession, ClearSaveLink)
        const superseded = s.model.opening!
        yield* settle(s, CloseSession)
        yield* settle(s, ClearSaveLink)
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?level=crossfire") })).loaded("initial", crossfireRoot)
        assert.strictEqual(s.interrupted.length, 1, "the switch-mode open was interrupted")
        const current = s.model.opening!
        assert.isAbove(current, superseded)
        yield* settle(s, ClearSaveLink)
        yield* opened(s)
        assert.strictEqual(s.model.level.id, "crossfire")
        assert.strictEqual(s.model.timeline!.levelKey, "crossfire")
        // Had the superseded open answered anyway, its session is closed and nothing else changes.
        const late = yield* Effect.orDie((yield* ForkGameVm).openSession(BuiltinLevels[2]!, Option.none()))
        const before = s.model
        s.send(AppMessage.SucceededOpenSession({ request: superseded, session: late }))
        assert.strictEqual(s.model, before)
        s.expectExact(CloseSession)
        yield* settle(s, CloseSession)
        s.send(AppMessage.FailedOpenSession({ request: superseded, message: "late" }))
        assert.strictEqual(s.model, before)
      }).pipe(Effect.scoped)
  )

  it.effect("ignores results for a session the page has left", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const node = active(s)
      const gone = "gone" as SessionId
      const before = s.model
      s.send(AppMessage.SucceededStepMove({ sessionId: gone, from: node.id, move: "S", node }))
      s.send(AppMessage.FailedStepMove({ sessionId: gone, message: "late" }))
      s.send(AppMessage.SucceededJumpToNode({ sessionId: gone, node }))
      s.send(AppMessage.FailedJumpToNode({ sessionId: gone, message: "late" }))
      s.send(AppMessage.FailedRunForesight({ sessionId: gone, nodeId: node.id, message: "late" }))
      s.send(AppMessage.FailedSealSave({ sessionId: gone, message: "late" }))
      assert.strictEqual(s.model, before)
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("a different ?save= on the level on screen wakes it; the same one keeps the session", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      const saved = routeAt(`/?level=first-step&save=${token}`)
      s.send(AppMessage.ChangedRoute({ route: saved })).expectExact(CloseSession, OpenSession, ClearSaveLink)
      assert.strictEqual(s.model.saveToken, token)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(active(s).turn, 1)
      const session = s.model.timeline!.sessionId
      s.send(AppMessage.ChangedRoute({ route: saved })).expectNone()
      assert.strictEqual(s.model.timeline!.sessionId, session)
    }).pipe(Effect.scoped)
  )

  it.effect("removing ?save= on the same level opens it again; the editor and back keeps the session", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      const saved = routeAt(`/?level=first-step&save=${token}`)
      const plain = routeAt("/?level=first-step")
      s.send(AppMessage.ChangedRoute({ route: saved })).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(active(s).turn, 1)

      // The address bar drops `?save=`: the page opens the level's first turn, not the sealed one.
      s.send(AppMessage.ChangedRoute({ route: plain })).expectExact(CloseSession, OpenSession, ClearSaveLink)
      assert.isNull(s.model.saveToken)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(active(s).turn, 0)

      // Woken from `?save=` again, a trip to the editor and back keeps that session.
      s.send(AppMessage.ChangedRoute({ route: saved })).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      const woken = s.model.timeline!.sessionId
      s.send(AppMessage.ChangedRoute({ route: routeAt("/editor?level=first-step") })).expectNone()
      s.send(AppMessage.ChangedRoute({ route: plain })).expectNone()
      assert.strictEqual(s.model.timeline!.sessionId, woken)
      assert.strictEqual(active(s).turn, 1)
    }).pipe(Effect.scoped)
  )

  it.effect("a wake from the editor plays the woken turn: it navigates to play, keeps the session and toasts", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      s.send(AppMessage.ChangedRoute({ route: routeAt("/editor?level=first-step") })).expectNone()
      s.send(AppMessage.RequestedOpenSealModal())
      s.send(AppMessage.RequestedWakeSeal({ text: `#save=${token}&level=first-step` })).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      yield* settle(s, RunForesight)
      const woken = s.model.timeline!.sessionId
      // Still on the editor's route: the toast is up, and the page asks to play the woken level.
      assert.strictEqual(s.model.route._tag, "Editor")
      assert.match(s.model.toast!.message, /^Resumed turn 1 from a [\d.]+ KB saved snapshot$/)
      assert.deepPropertyVal(pushedRoute(s), "route", routeAt("/?level=first-step"))
      s.resolve(Router.Push, "navigated")
      yield* settle(s, CloseSession)
      // The route change that follows keeps the woken session.
      s.send(AppMessage.ChangedRoute({ route: routeAt("/?level=first-step") }))
      assert.strictEqual(s.model.route._tag, "Play")
      assert.strictEqual(s.model.timeline!.sessionId, woken)
      assert.strictEqual(active(s).turn, 1)
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("a wake on a ?save= route moves to the woken level's plain route and keeps the woken session", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      s.send(AppMessage.ChangedRoute({ route: routeAt(`/?level=first-step&save=${token}`) })).expectExact(
        CloseSession,
        OpenSession,
        ClearSaveLink
      )
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      s.send(AppMessage.ChangedSaveHash({ hash: `#save=${token}&level=first-step` })).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      yield* settle(s, RunForesight)
      const woken = s.model.timeline!.sessionId
      assert.deepPropertyVal(pushedRoute(s), "route", routeAt("/?level=first-step"))
      s.resolve(Router.Push, "navigated")
      yield* settle(s, CloseSession)
      s.send(AppMessage.ChangedRoute({ route: routeAt("/?level=first-step") }))
      assert.strictEqual(s.model.timeline!.sessionId, woken)
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("a seal that completes after the page left its session writes no link and copies nothing", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      yield* playMoves(s, ["S"])
      const links = yield* SaveLinks
      yield* links.clearHash
      s.send(AppMessage.RequestedSeal()).expectExact(SealSave)
      // The VM seals the turn; its answer is held back until the page has moved to another level.
      const sealed = yield* runPending(s, SealSave)
      assert.isTrue(isAppMessage(sealed) && sealed._tag === "SucceededSealSave")
      s.keepPending(SealSave)
      s.send(AppMessage.ChangedRoute({ route: routeAt("/?level=counterweight") }))
        .loaded("initial", yield* snapshotOf(BuiltinLevels[2]!))
        .expectExact(SealSave, CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      const before = s.model
      if (isAppMessage(sealed) && sealed._tag === "SucceededSealSave") s.resolve(SealSave, sealed)
      // Stale: no notice, no toast, and no follow-up that would write the hash or copy the link.
      assert.strictEqual(s.model, before)
      assert.isNull(s.model.seal)
      assert.isNull(s.model.toast)
      s.expectNone()
      assert.strictEqual(yield* links.readHash, "")
    }).pipe(Effect.scoped)
  )

  it.effect("a save hash pasted while the page is open wakes it; any other hash is ignored", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      s.send(AppMessage.ChangedSaveHash({ hash: "#about" })).expectNone()
      const token = yield* sealedFirstTurn
      s.send(AppMessage.ChangedSaveHash({ hash: `#save=${token}&level=first-step` })).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      assert.strictEqual(active(s).turn, 1)
      assert.strictEqual(s.model.wakes, 1)
      yield* settle(s, CloseSession)
      yield* settle(s, RunForesight)
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
    }).pipe(Effect.scoped)
  )

  it.effect("a full ?save= page link pasted into Links → Resume wakes like a #save= link", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      s.send(AppMessage.RequestedOpenSealModal())
      s.send(
        AppMessage.RequestedWakeSeal({ text: `https://example.test/forkgame/?save=${token}&level=first-step` })
      ).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      assert.isFalse(s.model.sealModal)
      assert.strictEqual(s.model.wakes, 1)
      assert.strictEqual(active(s).turn, 1)
      assert.strictEqual(s.model.level.id, "first-step")
      assert.match(s.model.toast!.message, /^Resumed turn 1 from a \d+\.\d KB saved snapshot$/)
      yield* settle(s, CloseSession)
      yield* settle(s, RunForesight)
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
    }).pipe(Effect.scoped)
  )

  it.effect("a failed wake keeps the session on screen and the seal dialog open", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      const session = s.model.timeline!.sessionId
      s.send(AppMessage.RequestedOpenSealModal())
      s.send(AppMessage.RequestedWakeSeal({ text: "#save=nope" })).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      assert.isTrue(s.model.sealModal)
      assert.strictEqual(s.model.wakes, 0, "the dialog keeps its draft")
      assert.strictEqual(s.model.timeline!.sessionId, session)
      assert.match(s.model.toast!.message, /^Save did not resume/)
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
    }).pipe(Effect.scoped)
  )

  it.effect("a custom link with a built-in level's content plays as custom and records no best", () =>
    Effect.gen(function* () {
      const twin = Schema.decodeUnknownSync(Level)({ ...first, id: "custom", name: "Twin" })
      const s = yield* boot(`/?custom=${encodeCustomLevel(twin)}`)
      assert.strictEqual(s.model.level.id, "custom")
      assert.isTrue(s.model.levelKey.startsWith("custom:"))
      for (const move of yield* solutionAt(0)) yield* step(s, move)
      assert.strictEqual(active(s).status, "win")
      assert.deepStrictEqual(s.model.progress, {})
      s.expectNone()
      // No next level from a custom one.
      assert.isUndefined(keyMessage(s.model, keyFacts("Enter")))
    }).pipe(Effect.scoped)
  )

  it.effect("I opens the Code dialog over the board, which pauses the board's keys until it closes", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      s.send(keyMessage(s.model, keyFacts("i"))!)
      assert.isTrue(s.model.codeModal)
      assert.isUndefined(keyMessage(s.model, keyFacts("s")))
      assert.isUndefined(keyMessage(s.model, keyFacts("l")))
      // L from the page opens the turn links dialog instead, closing the Code dialog.
      s.send(AppMessage.RequestedOpenSealModal())
      assert.isTrue(s.model.sealModal)
      assert.isFalse(s.model.codeModal)
      s.send(AppMessage.RequestedCloseSealModal())
      s.send(AppMessage.RequestedOpenCodeModal())
      s.send(AppMessage.RequestedCloseCodeModal())
      assert.isFalse(s.model.codeModal)
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("s")), AppMessage.RequestedMove({ move: "S" }))
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("All 10 Demos loads the site's root as a document, not as a route of this app", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      s.send(AppMessage.ClickedDemosLink()).expectExact(Router.Load.make({ href: "/" }))
      s.resolve(Router.Load, "navigated")
    }).pipe(Effect.scoped)
  )

  it.effect("keeps the editor's draft for its level across leaving and re-entering the editor", () =>
    Effect.gen(function* () {
      const s = yield* boot()
      s.send(AppMessage.ChangedRoute({ route: routeAt("/editor?level=first-step") }))
      const draft = { ...first, maxTurns: 20 }
      s.send(AppMessage.EditedLevel({ level: draft }))
      assert.deepStrictEqual(s.model.editorDraft, { levelKey: "first-step", level: draft })
      s.send(AppMessage.RequestedCloseEditor()).expectExact(Router.Push).resolve(Router.Push, "navigated")
      s.send(AppMessage.ChangedRoute({ route: routeAt("/?level=first-step") }))
      s.send(AppMessage.ChangedRoute({ route: routeAt("/editor?level=first-step") }))
      assert.deepStrictEqual(s.model.editorDraft?.level, draft)
      // A patrol half laid (one tile so far) is part of the draft too: Escape and E bring it back unfinished.
      const halfLaid = { ...first, tracks: [{ path: [[2, 3] as const], phase: 0 }] }
      s.send(AppMessage.EditedLevel({ level: halfLaid }))
      s.send(AppMessage.RequestedCloseEditor()).expectExact(Router.Push).resolve(Router.Push, "navigated")
      s.send(AppMessage.ChangedRoute({ route: routeAt("/?level=first-step") }))
      s.send(AppMessage.ChangedRoute({ route: routeAt("/editor?level=first-step") }))
      assert.deepStrictEqual(s.model.editorDraft?.level.tracks, halfLaid.tracks)
      // It is still no level to play: should one reach the App, the App refuses it too, and stays in the editor.
      s.send(AppMessage.RequestedPlayEditor({ level: halfLaid })).expectExact(WaitBeforeDismissal)
      assert.strictEqual(s.model.route._tag, "Editor")
      assert.strictEqual(s.model.toast?.message, "Invalid patrol period")
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: s.model.toast!.seq }))
      // Gameplay messages do nothing in the editor.
      const before = s.model
      s.send(AppMessage.RequestedMove({ move: "S" }))
      s.send(AppMessage.RequestedUndo())
      s.send(AppMessage.RequestedSeal())
      s.send(AppMessage.RequestedForesight())
      s.send(AppMessage.PickedTimelineNode({ id: 0 as NodeId }))
      assert.strictEqual(s.model, before)
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("the custom plate takes the editor back to play its custom level, as a built-in plate does", () =>
    Effect.gen(function* () {
      // Level 01 → Edit → Play it: the editor hands back a custom level, and the route change opens it.
      const s = yield* boot()
      s.send(AppMessage.ToggledEditor()).expectExact(Router.Push).resolve(Router.Push, "navigated")
      s.send(AppMessage.ChangedRoute({ route: routeAt("/editor?level=first-step") }))
      const custom = Schema.decodeUnknownSync(Level)({ ...first, id: "custom", name: "Custom", par: null })
      s.send(AppMessage.RequestedPlayEditor({ level: custom }))
        .expectExact(Router.Push)
        .resolve(Router.Push, "navigated")
      const play = `/?custom=${encodeCustomLevel(custom)}`
      s.send(AppMessage.ChangedRoute({ route: routeAt(play) }))
      s.loaded("initial", yield* snapshotOf(custom)).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      const session = s.model.timeline!.sessionId
      // → Edit: the custom level's plate is the one on.
      s.send(AppMessage.ToggledEditor()).expectExact(Router.Push).resolve(Router.Push, "navigated")
      s.send(AppMessage.ChangedRoute({ route: routeAt(`/editor?custom=${encodeCustomLevel(custom)}`) }))
      assert.strictEqual(s.model.route._tag, "Editor")
      s.expectNone()
      // → Custom: its plate plays that level again, a push to the play page with the level in the URL.
      s.send(AppMessage.RequestedCustomLevel()).expectExact(Router.Push)
      const pushed = (
        s.pending[0]!.command.args as {
          readonly route: { readonly _tag: string; readonly search: { readonly custom?: string } }
        }
      ).route
      assert.strictEqual(pushed._tag, "Play")
      assert.strictEqual(pushed.search.custom, encodeCustomLevel(custom))
      s.resolve(Router.Push, "navigated")
      s.send(AppMessage.ChangedRoute({ route: routeAt(play) }))
      assert.strictEqual(s.model.route._tag, "Play")
      assert.deepStrictEqual(s.model.level, custom)
      // The same level: its session stays open.
      assert.strictEqual(s.model.timeline!.sessionId, session)
      s.expectNone()
      // On the play page the plate's level is already the one in play: the plate asks for nothing more.
      const playing = s.model
      s.send(AppMessage.RequestedCustomLevel())
      assert.strictEqual(s.model, playing)
      s.expectNone()
    }).pipe(Effect.scoped)
  )
})

function keyFacts(key: string, overrides: Partial<Parameters<typeof keyMessage>[1]> = {}) {
  return {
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
    ...overrides,
  }
}
