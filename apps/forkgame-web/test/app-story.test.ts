import { Command, Router } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Predicate, Effect, Option, Schema } from "effect"

import { summarizeForesight } from "#components/foresight-panel"
import { NodeIdSchema, SessionIdSchema } from "#domain/game-state"
import type { Move, NodeId } from "#domain/game-state"
import { BuiltinLevels, LevelSchema } from "#domain/level"
import { encodeCustomLevel } from "#domain/seal-token"
import type { SealToken } from "#domain/seal-token"
import { activeNode, provenLost, softlockTarget } from "#domain/timeline"

import {
  ClearSaveLink,
  CloseSession,
  JumpToNode,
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
} from "../src/app-commands.ts"
import { Messages } from "../src/app-message.ts"
import type { AppMessage } from "../src/app-message.ts"
import { controlAvailability } from "../src/app-view.ts"
import { AppNoDeps, keyMessage } from "../src/app.ts"
import { ForkGameVm } from "../src/services/fork-game-vm.ts"
import { SaveLinks } from "../src/services/save-links.ts"
import {
  decodeNavigation,
  rootOf,
  routeAt,
  runPending,
  settle,
  snapshotOf,
  solutionAt,
  TestServicesWithProofs,
} from "./fixtures.ts"
import { required } from "./required.ts"

const [first] = BuiltinLevels

type AppStory = Effect.Success<ReturnType<typeof Story.make<typeof AppNoDeps>>>

const quiet = { sound: false, progress: {} }

const quietSearch = (nodeId: NodeId) => ({ nodeId, wantPath: false, wantGhosts: false, wantHint: false })

const bootSearching = (url = "/", preferences: typeof quiet = quiet) =>
  Effect.gen(function* verifyBootSearching() {
    const s = yield* Story.make(AppNoDeps, { route: routeAt(url) })
    s.loaded("initial", yield* snapshotOf(first, false))
      .expectExact(LoadPreferences, ReadSaveLink)
      .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences }))
      .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: "" }))
      .expectExact(OpenSession)
    yield* settle(s, OpenSession)
    s.expectExact(RunForesight)
    assert.deepStrictEqual(s.model.searching, quietSearch(timelineOf(s).rootId))

    return s
  })

const boot = (url = "/") =>
  Effect.gen(function* verifyBoot() {
    const s = yield* bootSearching(url)
    yield* settle(s, RunForesight)

    return s
  })

const opened = (s: AppStory) =>
  Effect.gen(function* verifyOpened() {
    yield* settle(s, OpenSession)
    s.expectHas(RunForesight)
    yield* settle(s, RunForesight)
  })

const timelineOf = (s: AppStory) => required(s.model.timeline)

const toastOf = (s: AppStory) => required(s.model.toast)

const active = (s: AppStory) => activeNode(timelineOf(s))

const pushedRoute = (s: AppStory) => {
  const push = s.pending.find((pending) => pending.command.name === Command.nameOf(Router.Push))
  assert.isDefined(push, "a navigation is pending")

  return decodeNavigation(required(push).command.args)
}

const isAppMessage = Schema.is(Messages)

const step = (s: AppStory, move: Move) =>
  Effect.gen(function* verifyStep() {
    s.send(Messages.RequestedMove({ move })).expectExact(StepMove)
    yield* settle(s, StepMove)

    return active(s)
  })

const playMoves = (s: AppStory, moves: readonly Move[]) =>
  Effect.forEach(moves, (move) => step(s, move), { concurrency: 1 })

const jumpWith = (s: AppStory, message: AppMessage) =>
  Effect.gen(function* verifyJumpWith() {
    s.send(message).expectExact(JumpToNode)
    yield* settle(s, JumpToNode)

    return active(s)
  })

const sealedAfter = (moves: readonly Move[]): Effect.Effect<SealToken, never, ForkGameVm> =>
  Effect.gen(function* verifySealedAfter() {
    const vm = yield* ForkGameVm
    const { root, sessionId } = yield* Effect.orDie(vm.openSession(first, Option.none()))
    let { id } = root

    for (const move of moves) {
      ;({ id } = yield* Effect.orDie(vm.step(sessionId, id, move)))
    }

    const sealed = yield* Effect.orDie(vm.sealSave(sessionId, id))
    yield* vm.closeSession(sessionId)

    return sealed
  })

const sealedFirstTurn = sealedAfter(["S"])

const softlockMoves: readonly Move[] = ["W", "S", "E", "E"]

layer(TestServicesWithProofs, { excludeTestServices: true })("App story", (it) => {
  it.effect("opens the route's level in the VM and shows its first turn", () =>
    Effect.gen(function* verifyOpensTheRouteSLevelInTheVMAndShowsItsFirstTu() {
      const s = yield* boot()
      assert.isFalse(s.model.sound)
      assert.isTrue(s.model.live)
      assert.strictEqual(s.model.level.id, "first-step")
      assert.strictEqual(s.model.timeline?.levelKey, "first-step")
      assert.deepStrictEqual(active(s).board, (yield* rootOf(first)).board)
      assert.isTrue(active(s).live)
      assert.isNull(s.model.opening)

      const opening = required(s.model.insight[String(active(s).id)])
      assert.isTrue(opening.solvable)
      assert.isFalse(opening.derived)
      assert.deepStrictEqual(opening.optimalMoves, yield* solutionAt(0))
      assert.isNull(s.model.searching)
      assert.isFalse(s.model.showInsight)
      assert.isFalse(s.model.ghosts)

      assert.isTrue(
        s.subscriptions.some((key) => key.includes("keydown")),
        String(s.subscriptions)
      )
    }).pipe(Effect.scoped)
  )

  it.effect("adopts the SSR proof without searching again and searches the next live turn on demand", () =>
    Effect.gen(function* adoptOpeningProof() {
      const snapshot = yield* snapshotOf(first)
      const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
      s.loaded("initial", snapshot)
        .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: "" }))
        .expectExact(OpenSession)
      yield* settle(s, OpenSession)
      s.expectNone()
      assert.isNull(s.model.searching)
      assert.deepStrictEqual(s.model.insight[String(active(s).id)], required(snapshot.insight))

      const next = yield* step(s, "WAIT")
      s.send(Messages.RequestedForesight()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      assert.strictEqual(s.model.insight[String(next.id)]?.turn, 1)
      assert.isTrue(s.model.showInsight)
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("searches the live root when the opening snapshot belongs to another board", () =>
    Effect.gen(function* rejectMismatchedProof() {
      const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
      s.loaded("initial", yield* snapshotOf(BuiltinLevels[1]))
        .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: "" }))
        .expectExact(OpenSession)
      yield* settle(s, OpenSession)
      s.expectExact(RunForesight)
      yield* settle(s, RunForesight)
      assert.deepStrictEqual(s.model.insight[String(active(s).id)]?.optimalMoves, yield* solutionAt(0))
    }).pipe(Effect.scoped)
  )

  it.effect("steps through real continuations, and queues a move pressed while one runs", () =>
    Effect.gen(function* verifyStepsThroughRealContinuationsAndQueuesAMoveP() {
      const s = yield* boot()
      s.send(Messages.RequestedMove({ move: "S" })).expectExact(StepMove)
      assert.isTrue(s.model.busy)

      s.send(Messages.RequestedMove({ move: "E" }))
      assert.deepStrictEqual(s.model.queued, ["E"])
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).turn, 1)
      assert.deepStrictEqual(active(s).board.crates, [23])
      assert.strictEqual(s.model.cue.kind, "step")
      assert.strictEqual(s.model.cue.move, "S")

      s.expectExact(StepMove)
      assert.deepStrictEqual(s.model.queued, [])
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).turn, 2)
      assert.strictEqual(s.model.timeline?.nodes.length, 3)
    }).pipe(Effect.scoped)
  )

  it.effect("plays the shortest solution to a win, records the best, and offers the next level", () =>
    Effect.gen(function* verifyPlaysTheShortestSolutionToAWinRecordsTheBest() {
      const solution = yield* solutionAt(0)
      const s = yield* boot()

      for (const move of solution.slice(0, -1)) {
        yield* step(s, move)
      }

      s.send(Messages.RequestedMove({ move: required(solution.at(-1)) })).expectExact(StepMove)
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).status, "win")
      assert.deepStrictEqual(active(s).moves, solution)
      assert.deepStrictEqual(s.model.progress, { "first-step": solution.length })
      s.expectExact(SavePreferences)
      yield* settle(s, SavePreferences)

      const enter = keyMessage(s.model, keyFacts("Enter"))
      assert.deepStrictEqual(enter, Messages.RequestedNextLevel())
      s.send(required(enter)).expectExact(Router.Push)
      const route = pushedRoute(s)
      assert.deepStrictEqual(route.route, routeAt("/?level=bridge-burn"))
      s.resolve(Router.Push, "navigated")

      s.send(Messages.RequestedMove({ move: "N" }))
      assert.strictEqual(s.model.nudges, 1)
    }).pipe(Effect.scoped)
  )

  it.effect("jumps back without replaying, branches, and redoes into the branch it left", () =>
    Effect.gen(function* verifyJumpsBackWithoutReplayingBranchesAndRedoesIn() {
      const s = yield* boot()
      const [good] = yield* playMoves(s, ["S"])
      const root = yield* jumpWith(s, Messages.RequestedUndo())
      assert.strictEqual(root.id, timelineOf(s).rootId)
      assert.strictEqual(s.model.cue.kind, "rewind")
      assert.deepStrictEqual(s.model.redo, { [String(root.id)]: required(good).id })

      const west = yield* step(s, "W")
      assert.notStrictEqual(west.id, required(good).id)
      assert.strictEqual(west.parentId, root.id)
      assert.strictEqual(timelineOf(s).nodes.length, 3)

      const back = yield* jumpWith(s, Messages.PickedTimelineNode({ id: required(good).id }))
      assert.deepStrictEqual(back, good)

      assert.strictEqual(s.model.cue.kind, "rewind")

      yield* jumpWith(s, Messages.RequestedRestart())
      const redone = yield* jumpWith(s, Messages.RequestedRedo())
      assert.strictEqual(redone.id, required(good).id)
      assert.strictEqual(s.model.cue.kind, "forward")

      s.send(Messages.RequestedRedo())
      assert.strictEqual(s.model.nudges, 1)
    }).pipe(Effect.scoped)
  )

  it.effect("proves a soft-lock exhaustively and points the rewind at the last board that might still win", () =>
    Effect.gen(function* verifyProvesASoftLockExhaustivelyAndPointsTheRewin() {
      const s = yield* boot()
      yield* playMoves(s, softlockMoves)
      assert.deepStrictEqual(active(s).board.crates, [18])
      s.send(Messages.RequestedForesight()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      const insight = required(s.model.insight[String(active(s).id)])
      assert.isFalse(insight.solvable)
      assert.isFalse(insight.truncated)
      assert.isTrue(s.model.showInsight)
      const target = softlockTarget(timelineOf(s), s.model.insight, s.model.showInsight)
      assert.strictEqual(target, active(s).parentId)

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

      yield* jumpWith(s, Messages.RequestedUndo())
      assert.isUndefined(s.model.insight[String(active(s).id)])
    }).pipe(Effect.scoped)
  )

  it.effect("a soft-lock's proof passes to the turn after it, where F and H do nothing, like their buttons", () =>
    Effect.gen(function* verifyASoftLockSProofPassesToTheTurnAfterItWhereFA() {
      const s = yield* boot()
      yield* playMoves(s, softlockMoves)
      s.send(Messages.RequestedForesight()).expectExact(RunForesight)
      yield* settle(s, RunForesight)

      const waited = yield* step(s, "WAIT")
      assert.strictEqual(waited.turn, 5)
      const inherited = s.model.insight[String(waited.id)]
      assert.isTrue(inherited?.derived)
      assert.isTrue(provenLost(inherited))
      const can = controlAvailability(s.model, waited, inherited)
      assert.isFalse(can.path)
      assert.isFalse(can.hint)

      const before = s.model
      s.send(Messages.RequestedForesight()).expectNone()
      s.send(Messages.RequestedHint()).expectNone()
      assert.strictEqual(s.model, before)
    }).pipe(Effect.scoped)
  )

  it.effect("finds the shortest line, then follows it without searching again", () =>
    Effect.gen(function* verifyFindsTheShortestLineThenFollowsItWithoutSear() {
      const solution = yield* solutionAt(0)
      const s = yield* boot()
      const insight = required(s.model.insight[String(active(s).id)])
      assert.isTrue(insight.solvable)
      assert.deepStrictEqual(insight.optimalMoves, solution)
      assert.isFalse(insight.derived)
      assert.strictEqual(insight.trail?.length, solution.length + 1)

      s.send(Messages.RequestedForesight()).expectNone()
      assert.isTrue(s.model.showInsight)
      assert.isNull(s.model.searching)

      s.send(Messages.RequestedHint()).expectExact(StepMove)
      yield* settle(s, StepMove)
      const inherited = required(s.model.insight[String(active(s).id)])
      assert.isTrue(inherited.derived)
      assert.deepStrictEqual(inherited.optimalMoves, solution.slice(1))

      assert.isTrue(s.model.showInsight)
      s.send(Messages.RequestedForesight()).expectNone()
      assert.isFalse(s.model.showInsight)
      s.send(Messages.RequestedForesight()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      assert.isFalse(required(s.model.insight[String(active(s).id)]).derived)
      assert.isTrue(s.model.showInsight)
      s.send(Messages.RequestedForesight())
      assert.isFalse(s.model.showInsight)
    }).pipe(Effect.scoped)
  )

  it.effect("a move interrupts a running search, which never reports", () =>
    Effect.gen(function* verifyAMoveInterruptsARunningSearchWhichNeverRepor() {
      const s = yield* bootSearching()

      s.send(Messages.RequestedMove({ move: "S" }))
      assert.isNull(s.model.searching)
      assert.strictEqual(s.interrupted.length, 1)
      s.expectExact(StepMove)
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).turn, 1)
      assert.isUndefined(s.model.insight[String(active(s).id)])
      assert.isUndefined(s.model.insight[String(timelineOf(s).rootId)])
    }).pipe(Effect.scoped)
  )

  it.effect("F during the opening search takes it over: no second search, and its answer reveals the path", () =>
    Effect.gen(function* verifyFDuringTheOpeningSearchTakesItOverNoSecondSe() {
      const s = yield* bootSearching()
      s.send(Messages.RequestedForesight()).expectExact(RunForesight)
      assert.deepStrictEqual(s.model.searching, { ...quietSearch(active(s).id), wantPath: true })
      yield* settle(s, RunForesight)
      assert.isNull(s.model.searching)
      assert.isTrue(s.model.showInsight)
      assert.isTrue(required(s.model.insight[String(active(s).id)]).solvable)
    }).pipe(Effect.scoped)
  )

  it.effect("the opening search is quiet: no sound, no path, even with sound on", () =>
    Effect.gen(function* verifyTheOpeningSearchIsQuietNoSoundNoPathEvenWith() {
      const s = yield* bootSearching("/", { sound: true, progress: {} })
      yield* settle(s, RunForesight)
      s.expectNone()
      assert.isFalse(s.model.showInsight)
      assert.isTrue(required(s.model.insight[String(active(s).id)]).solvable)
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
        s.send(Messages.RequestedMove({ move }))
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
      s.send(Messages.RequestedUndo())
      yield* settle(s, JumpToNode)
      assert.deepStrictEqual(scheduled(), [{ cue: "rewind", arg: null, delayMs: 2 }])
      yield* settle(s, PlaySound)
    }).pipe(Effect.scoped)
  )

  it.effect("the ghost trails draws the sampled futures without revealing the path, and G again hides them", () =>
    Effect.gen(function* verifyTheGhostSwarmDrawsTheSampledFuturesWithoutRe() {
      const s = yield* boot()

      s.send(Messages.ToggledGhosts()).expectNone()
      assert.isTrue(s.model.ghosts)
      assert.isFalse(s.model.showInsight, "the swarm never reveals the winning path")
      const ghosts = required(required(s.model.insight[String(active(s).id)]).ghostPaths)
      assert.isAtMost(ghosts.length, 16)
      assert.isTrue(ghosts.some((ghost) => ghost.outcome === "win"))

      s.send(Messages.RequestedForesight()).expectNone()
      assert.isTrue(s.model.showInsight)
      assert.isTrue(s.model.ghosts)
      s.send(Messages.RequestedForesight())
      assert.isFalse(s.model.showInsight)
      assert.isTrue(s.model.ghosts)
      s.send(Messages.ToggledGhosts())
      assert.isFalse(s.model.ghosts)
      assert.isFalse(s.model.showInsight)
    }).pipe(Effect.scoped)
  )

  it.effect("G then F mid-search: one search, never restarted, answers both the swarm and the path", () =>
    Effect.gen(function* verifyGThenFMidSearchOneSearchNeverRestartedAnswer() {
      const s = yield* boot()

      yield* step(s, "WAIT")
      const board = active(s).id
      assert.isUndefined(s.model.insight[String(board)])
      s.send(Messages.ToggledGhosts()).expectExact(RunForesight)
      assert.deepStrictEqual(s.model.searching, { ...quietSearch(board), wantGhosts: true })

      s.send(Messages.RequestedForesight()).expectExact(RunForesight)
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
    Effect.gen(function* verifyFThenGMidSearchAnswersBothTooAndHJoiningARun() {
      const s = yield* boot()
      yield* step(s, "WAIT")
      const board = active(s).id
      s.send(Messages.RequestedForesight()).expectExact(RunForesight)
      s.send(Messages.ToggledGhosts()).expectExact(RunForesight)
      s.send(Messages.RequestedHint()).expectExact(RunForesight)
      assert.strictEqual(s.interrupted.length, 0)
      assert.deepStrictEqual(s.model.searching, { nodeId: board, wantPath: true, wantGhosts: true, wantHint: true })
      yield* settle(s, RunForesight)
      const known = required(s.model.insight[String(board)])
      assert.isTrue(s.model.ghosts)
      assert.isTrue(s.model.showInsight)

      if (known.solvable) {
        s.expectExact(StepMove)
        yield* settle(s, StepMove)
        assert.strictEqual(active(s).move, known.optimalMoves[0])
      } else {
        s.expectNone()
      }
    }).pipe(Effect.scoped)
  )

  it.effect("Show Path, then Wait off the line, then Ghost Trails never reveals the new board's path", () =>
    Effect.gen(function* verifyShowPathThenWaitOffTheLineThenGhostSwarmNeve() {
      const s = yield* boot()
      s.send(Messages.RequestedForesight()).expectNone()
      assert.isTrue(s.model.showInsight)

      yield* step(s, "WAIT")
      assert.isUndefined(s.model.insight[String(active(s).id)])
      assert.isFalse(s.model.showInsight)

      s.send(Messages.ToggledGhosts()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      assert.isTrue(s.model.ghosts)
      assert.isDefined(s.model.insight[String(active(s).id)])
      assert.isFalse(s.model.showInsight, "the swarm never reveals the winning path")
    }).pipe(Effect.scoped)
  )

  it.effect("a jump to a board nothing is known about drops a shown path; one with a verdict keeps it", () =>
    Effect.gen(function* verifyAJumpToABoardNothingIsKnownAboutDropsAShownP() {
      const s = yield* boot()
      const [waited] = yield* playMoves(s, ["WAIT"])
      const root = yield* jumpWith(s, Messages.RequestedUndo())
      s.send(Messages.RequestedForesight()).expectNone()
      assert.isTrue(s.model.showInsight)

      yield* jumpWith(s, Messages.RequestedRedo())
      assert.strictEqual(active(s).id, required(waited).id)
      assert.isFalse(s.model.showInsight)
      s.send(Messages.ToggledGhosts()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      assert.isFalse(s.model.showInsight)

      yield* jumpWith(s, Messages.PickedTimelineNode({ id: root.id }))
      s.send(Messages.RequestedForesight()).expectNone()
      yield* jumpWith(s, Messages.PickedTimelineNode({ id: required(waited).id }))
      assert.isTrue(s.model.showInsight)
    }).pipe(Effect.scoped)
  )

  it.effect("before the session opens, the powers are off: nothing advertised would drop a click", () =>
    Effect.gen(function* verifyBeforeTheSessionOpensThePowersAreOffNothingA() {
      const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
      const snapshot = yield* snapshotOf(first)
      s.loaded("initial", snapshot)
        .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: "" }))
        .expectExact(OpenSession)
      assert.isNull(s.model.timeline)
      const cold = controlAvailability(s.model, snapshot.root, snapshot.insight ?? undefined)
      assert.deepStrictEqual(cold, {
        undo: false,
        redo: false,
        restart: false,

        wait: true,
        ghosts: false,
        path: false,
        hint: false,
        save: false,
      })
      s.send(Messages.RequestedMove({ move: "WAIT" }))
      assert.deepStrictEqual(s.model.queued, ["WAIT"])
      yield* settle(s, OpenSession)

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
    Effect.gen(function* verifyWhileAStepRunsOnlyWaitIsOnUntilTheQueueFills() {
      const s = yield* boot()
      yield* playMoves(s, ["S", "E"])
      yield* jumpWith(s, Messages.RequestedUndo())
      const can = () => controlAvailability(s.model, active(s), s.model.insight[String(active(s).id)])
      const before = can()
      assert.isTrue(before.undo && before.redo && before.restart && before.wait && before.ghosts && before.save)
      s.send(Messages.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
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

      for (const message of [
        Messages.RequestedUndo(),
        Messages.RequestedRedo(),
        Messages.RequestedRestart(),
        Messages.ToggledGhosts(),
        Messages.RequestedForesight(),
        Messages.RequestedHint(),
        Messages.PickedTimelineNode({ id: timelineOf(s).rootId }),
      ]) {
        s.send(message).expectExact(StepMove)
      }

      for (let queued = 1; queued <= 8; queued += 1) {
        s.send(Messages.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
        assert.strictEqual(s.model.queued.length, queued)
      }

      assert.isFalse(can().wait)

      while (s.model.busy) {
        yield* settle(s, StepMove)
      }

      assert.deepStrictEqual(s.model.queued, [])
      assert.strictEqual(active(s).status, "playing")
      assert.strictEqual(active(s).turn, 10)
      const after = can()
      assert.isTrue(after.undo && after.restart && after.wait && after.ghosts && after.save)

      assert.isFalse(after.redo)
    }).pipe(Effect.scoped)
  )

  it.effect("turn 0 offers only what it can do: no undo, redo or restart yet", () =>
    Effect.gen(function* verifyTurn0OffersOnlyWhatItCanDoNoUndoRedoOrRestar() {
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
      yield* jumpWith(s, Messages.RequestedUndo())
      const root = controlAvailability(s.model, active(s), s.model.insight[String(active(s).id)])
      assert.isTrue(root.redo)
      assert.isFalse(root.undo)
    }).pipe(Effect.scoped)
  )

  it.effect("a resumed soft-locked save says Restart is the way out, and Restart opens the level from turn 0", () =>
    Effect.gen(function* verifyAResumedSoftLockedSaveSaysRestartIsTheWayOut() {
      const s = yield* boot()
      const token = yield* sealedAfter(softlockMoves)
      const saved = routeAt(`/?level=first-step&save=${token}`)
      s.send(Messages.ChangedRoute({ route: saved })).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      const node = active(s)
      assert.strictEqual(node.turn, 4)
      assert.isNull(node.parentId)
      const known = s.model.insight[String(node.id)]
      assert.isTrue(provenLost(known))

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

      s.send(Messages.RequestedRestart()).expectExact(CloseSession, OpenSession, ClearSaveLink, Router.Push)
      assert.isNull(s.model.saveToken)
      assert.deepPropertyVal(pushedRoute(s), "route", routeAt("/?level=first-step"))
      s.resolve(Router.Push, "navigated")
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(active(s).turn, 0)
      const fresh = timelineOf(s).sessionId

      s.send(Messages.ChangedRoute({ route: routeAt("/?level=first-step") })).expectNone()
      assert.strictEqual(timelineOf(s).sessionId, fresh)
      assert.isFalse(controlAvailability(s.model, active(s), s.model.insight[String(active(s).id)]).restart)
    }).pipe(Effect.scoped)
  )

  it.effect("while a step runs, ⇧S and C seal nothing, and Z and ⇧Z at the timeline's ends stay quiet", () =>
    Effect.gen(function* verifyWhileAStepRunsSAndCSealNothingAndZAndZAtTheT() {
      const s = yield* boot()
      yield* playMoves(s, ["S"])
      const from = active(s)
      s.send(Messages.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
      assert.isTrue(s.model.busy)
      assert.isFalse(controlAvailability(s.model, from, s.model.insight[String(from.id)]).save)

      for (const key of [keyFacts("S", { shift: true }), keyFacts("c")]) {
        const message = keyMessage(s.model, key)
        assert.deepStrictEqual(message, Messages.RequestedSeal())
        s.send(required(message)).expectExact(StepMove)
        assert.isFalse(s.model.sealBusy)
      }

      s.send(required(keyMessage(s.model, keyFacts("Z", { shift: true })))).expectExact(StepMove)
      assert.strictEqual(s.model.nudges, 0)
      yield* settle(s, StepMove)
      assert.isFalse(s.model.busy)
      const landed = active(s)
      assert.strictEqual(landed.turn, 2)
      assert.strictEqual(landed.parentId, from.id)
      assert.isTrue(controlAvailability(s.model, landed, s.model.insight[String(landed.id)]).save)

      yield* jumpWith(s, Messages.RequestedRestart())
      s.send(Messages.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
      s.send(required(keyMessage(s.model, keyFacts("z")))).expectExact(StepMove)
      assert.strictEqual(s.model.nudges, 0)
      yield* settle(s, StepMove)
      assert.strictEqual(active(s).turn, 1)
    }).pipe(Effect.scoped)
  )

  it.effect("R on a resumed save's first turn keeps a running step: no fresh open, and the step lands", () =>
    Effect.gen(function* verifyROnAResumedSaveSFirstTurnKeepsARunningStepNo() {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      s.send(Messages.ChangedRoute({ route: routeAt(`/?level=first-step&save=${token}`) })).expectExact(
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
      const session = timelineOf(s).sessionId
      const { saveToken } = s.model
      assert.isNotNull(saveToken)
      assert.isTrue(controlAvailability(s.model, root, s.model.insight[String(root.id)]).restart)

      s.send(Messages.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
      assert.isFalse(controlAvailability(s.model, root, s.model.insight[String(root.id)]).restart)
      const message = keyMessage(s.model, keyFacts("r"))
      assert.deepStrictEqual(message, Messages.RequestedRestart())

      s.send(required(message)).expectExact(StepMove)
      assert.strictEqual(timelineOf(s).sessionId, session)
      assert.strictEqual(s.model.saveToken, saveToken)
      assert.strictEqual(s.model.nudges, 0)
      yield* settle(s, StepMove)
      const landed = active(s)
      assert.strictEqual(landed.turn, 2)
      assert.strictEqual(landed.parentId, root.id)
      assert.strictEqual(timelineOf(s).sessionId, session)
    }).pipe(Effect.scoped)
  )

  it.effect("saves the active turn into a link and resumes it in a fresh session", () =>
    Effect.gen(function* verifySavesTheActiveTurnIntoALinkAndResumesItInAFr() {
      const solution = yield* solutionAt(0)
      const s = yield* boot()
      const [good] = yield* playMoves(s, ["S"])
      const links = yield* SaveLinks
      yield* links.clearHash
      s.send(Messages.RequestedSeal()).expectExact(SealSave)
      assert.isTrue(s.model.sealBusy)
      yield* settle(s, SealSave)

      assert.strictEqual(yield* links.readHash, "")
      s.expectHas(WriteSealLink)
      const before = s.model
      yield* settle(s, WriteSealLink)
      assert.strictEqual(s.model, before, "a copy that worked says nothing more")
      assert.match(yield* links.readHash, /^#save=[A-Za-z0-9_-]+&level=first-step$/u)
      const notice = required(s.model.seal)
      assert.match(notice.main, /^\d+\.\d KB turn snapshot link copied$/u)
      assert.match(notice.sub, /^[\d,]+ bytes · turn 1 of First Step · [\d,]+-char URL$/u)
      assert.match(required(notice.href), /#save=[A-Za-z0-9_-]+&level=first-step$/u)
      assert.strictEqual(s.model.toast?.message, notice.main)
      const { seq } = toastOf(s)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq }))
      assert.isNull(s.model.toast)

      const oldSession = timelineOf(s).sessionId
      s.send(Messages.RequestedOpenSealModal())
      assert.isTrue(s.model.sealModal)
      s.send(Messages.RequestedWakeSeal({ text: required(notice.href) })).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      assert.isFalse(s.model.sealModal)
      assert.notStrictEqual(timelineOf(s).sessionId, oldSession)
      assert.strictEqual(timelineOf(s).nodes.length, 1)
      assert.deepStrictEqual(active(s).board, required(good).board)
      assert.match(required(s.model.seal).main, /^Resumed turn 1 from a \d+\.\d KB saved snapshot$/u)
      assert.match(required(s.model.seal).sub, /^[\d,]+ bytes · fresh session · no moves replayed$/u)

      yield* settle(s, CloseSession)
      yield* settle(s, RunForesight)
      assert.isDefined(s.model.insight[String(active(s).id)])
      assert.isFalse(s.model.showInsight)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))

      const next = yield* step(s, required(solution[1]))
      assert.strictEqual(next.turn, 2)
    }).pipe(Effect.scoped)
  )

  it.effect("wakes a #save= hash on load instead of opening the level", () =>
    Effect.gen(function* verifyWakesASaveHashOnLoadInsteadOfOpeningTheLevel() {
      const token = yield* sealedFirstTurn
      const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
      s.loaded("initial", yield* snapshotOf(first))
        .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: `#save=${token}&level=first-step` }))
        .expectExact(WakeSave)
      yield* settle(s, WakeSave)
      assert.strictEqual(active(s).turn, 1)
      yield* settle(s, RunForesight)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))
    }).pipe(Effect.scoped)
  )

  it.effect("moves pressed while a #save= hash wakes on load wait for the woken turn, then run in order", () =>
    Effect.gen(function* verifyMovesPressedWhileASaveHashWakesOnLoadWaitFor() {
      const token = yield* sealedFirstTurn
      const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
      const snapshot = yield* snapshotOf(first)
      s.loaded("initial", snapshot)
        .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: `#save=${token}&level=first-step` }))
        .expectExact(WakeSave)
      assert.isNull(s.model.timeline)
      assert.isTrue(controlAvailability(s.model, snapshot.root, snapshot.insight ?? undefined).wait)

      s.send(Messages.RequestedMove({ move: "WAIT" })).expectExact(WakeSave)
      s.send(required(keyMessage(s.model, keyFacts(" ")))).expectExact(WakeSave)
      assert.deepStrictEqual(s.model.queued, ["WAIT", "WAIT"])
      yield* settle(s, WakeSave)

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
      assert.strictEqual(timelineOf(s).nodes.length, 3)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("a save woken over a session on screen leaves that session's queued moves behind", () =>
    Effect.gen(function* verifyASaveWokenOverASessionOnScreenLeavesThatSess() {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      const old = timelineOf(s).sessionId

      s.send(Messages.RequestedMove({ move: "S" })).expectExact(StepMove)
      s.send(Messages.RequestedMove({ move: "WAIT" })).expectExact(StepMove)
      assert.deepStrictEqual(s.model.queued, ["WAIT"])
      s.send(Messages.ChangedSaveHash({ hash: `#save=${token}&level=first-step` })).expectExact(StepMove, WakeSave)
      yield* settle(s, WakeSave)

      const woken = active(s)
      assert.notStrictEqual(timelineOf(s).sessionId, old)
      assert.strictEqual(woken.turn, 1)
      assert.strictEqual(timelineOf(s).nodes.length, 1)
      assert.deepStrictEqual(s.model.queued, [])
      assert.isFalse(s.model.busy)
      assert.deepStrictEqual(s.model.searching, quietSearch(woken.id))
      s.expectExact(StepMove, CloseSession, RunForesight, WaitBeforeDismissal)

      yield* settle(s, StepMove)
      assert.strictEqual(timelineOf(s).nodes.length, 1)
      assert.deepStrictEqual(s.model.queued, [])
      yield* settle(s, CloseSession)
      yield* settle(s, RunForesight)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("refuses to seal a dead timeline", () =>
    Effect.gen(function* verifyRefusesToSealADeadTimeline() {
      const s = yield* boot("/?level=crossfire")

      for (const move of ["S", "S", "E", "S", "E", "E"] as const) {
        yield* step(s, move)
      }

      assert.strictEqual(active(s).reason, "laser")
      s.send(Messages.RequestedSeal())
      assert.strictEqual(s.model.toast?.message, "Only an active turn can be saved")
      assert.strictEqual(s.model.nudges, 1)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))
    }).pipe(Effect.scoped)
  )

  it.effect("a level pick navigates, and the route change opens that level", () =>
    Effect.gen(function* verifyALevelPickNavigatesAndTheRouteChangeOpensTha() {
      const s = yield* boot()
      const oldSession = timelineOf(s).sessionId
      s.send(Messages.RequestedLevel({ index: 2 }))
        .expectExact(Router.Push)
        .resolve(Router.Push, "navigated")
      const snapshot = yield* snapshotOf(BuiltinLevels[2])
      s.send(Messages.ChangedRoute({ route: routeAt("/?level=counterweight") }))
      assert.strictEqual(s.model.level.id, "counterweight")
      assert.isNull(s.model.timeline)
      assert.isNotNull(s.model.opening)

      s.loaded("initial", snapshot).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.notStrictEqual(timelineOf(s).sessionId, oldSession)
      assert.strictEqual(timelineOf(s).levelKey, "counterweight")
      assert.deepStrictEqual(active(s).board, snapshot.root.board)

      assert.isDefined(s.model.insight[String(active(s).id)])
    }).pipe(Effect.scoped)
  )

  it.effect("switching levels after solving cleanly resets solved status, overlays, nudges, and the Guide", () =>
    Effect.gen(function* verifySwitchingLevelsAfterSolvingCleanlyResetsSolv() {
      const solution = yield* solutionAt(0)
      const s = yield* boot()

      s.send(Messages.ToggledGhosts())
      s.send(Messages.RequestedForesight())
      s.send(Messages.ToggledGuide())

      for (const move of solution) {
        yield* step(s, move)
      }

      yield* settle(s, SavePreferences)

      s.send(Messages.RequestedMove({ move: "N" }))
      assert.strictEqual(active(s).status, "win")
      assert.strictEqual(s.model.nudges, 1)
      assert.isTrue(s.model.guide)

      const nextSnapshot = yield* snapshotOf(BuiltinLevels[1])
      s.send(Messages.ChangedRoute({ route: routeAt("/?level=bridge-burn") }))
      s.loaded("initial", nextSnapshot).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(s.model.level.id, "bridge-burn")
      assert.strictEqual(active(s).turn, 0)
      assert.strictEqual(active(s).status, "playing")
      assert.strictEqual(timelineOf(s).nodes.length, 1)
      assert.isFalse(s.model.showInsight)
      assert.isFalse(s.model.ghosts)
      assert.strictEqual(s.model.nudges, 0)
      assert.isFalse(s.model.guide)
      assert.deepStrictEqual(s.model.redo, {})
      assert.isTrue(required(s.model.insight[String(active(s).id)]).solvable)
    }).pipe(Effect.scoped)
  )

  it.effect("switches to the editor and back without reopening, and plays an edited level", () =>
    Effect.gen(function* verifySwitchesToTheEditorAndBackWithoutReopeningAn() {
      const s = yield* boot()
      const session = timelineOf(s).sessionId
      s.send(Messages.ToggledEditor()).expectExact(Router.Push).resolve(Router.Push, "navigated")
      s.send(Messages.ChangedRoute({ route: routeAt("/editor?level=first-step") }))
      assert.strictEqual(s.model.route._tag, "Editor")
      assert.strictEqual(timelineOf(s).sessionId, session)
      s.expectNone()

      assert.isUndefined(keyMessage(s.model, keyFacts("w")))
      assert.isUndefined(keyMessage(s.model, keyFacts("Enter")))
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("m")), Messages.ToggledSound())

      s.send(Messages.PickedTimelineNode({ id: NodeIdSchema.make(0) }))
      s.expectNone()

      const edited = yield* Schema.decodeEffect(LevelSchema)({
        ...first,
        id: "custom",
        name: "Custom",
        par: null,
        grid: ["#######", "#.@G###", "#.B..##", "#>...##", "#######", "#######"],
      })

      s.send(Messages.RequestedPlayEditor({ level: edited })).expectExact(Router.Push)

      const { route: pushed } = pushedRoute(s)
      assert.isTrue(Predicate.isTagged(pushed, "Play"))

      if (!Predicate.isTagged(pushed, "Play")) {
        return
      }

      s.resolve(Router.Push, "navigated")
      const preview = yield* snapshotOf(edited)
      s.send(Messages.ChangedRoute({ route: routeAt(`/?custom=${pushed.search.custom}`) }))
      assert.deepStrictEqual(s.model.level, edited)
      s.loaded("initial", preview).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(timelineOf(s).levelKey.startsWith("custom:"), true)
      const won = yield* step(s, "E")
      assert.strictEqual(won.status, "win")
    }).pipe(Effect.scoped)
  )

  it.effect("one step along the winning line: the touch hint names the Foresight button that turn shows", () =>
    Effect.gen(function* verifyOneStepAlongTheWinningLineTheTouchHintNamesT() {
      const s = yield* boot()
      const root = active(s)
      const line = required(s.model.insight[String(root.id)])
      assert.isTrue(line.solvable)
      assert.strictEqual(line.optimalMoves[0], "S")
      const hidden = { searching: false, revealed: false, ghosts: false }

      assert.deepStrictEqual(summarizeForesight(root, line, { ...hidden, canRewind: false }).small, {
        keys: "Press G for Ghost Trails, or F to trace the shortest route.",
        touch: "Tap Ghost Trails to preview futures, or Show Path for the route.",
      })

      const turn1 = yield* step(s, "S")
      const inherited = required(s.model.insight[String(turn1.id)])
      assert.isTrue(inherited.derived)
      assert.isFalse(s.model.showInsight)
      assert.deepStrictEqual(summarizeForesight(turn1, inherited, { ...hidden, canRewind: true }).small, {
        keys: "Press G for Ghost Trails, or F to trace the shortest route.",
        touch: "Tap Ghost Trails to preview futures, or Foresight for the route.",
      })
      assert.deepStrictEqual(summarizeForesight(turn1, inherited, { ...hidden, ghosts: true, canRewind: true }).small, {
        keys: "Showing Ghost Trails — press F to trace the shortest route.",
        touch: "Showing Ghost Trails — tap Foresight for the route.",
      })

      s.send(Messages.RequestedForesight()).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      assert.isTrue(s.model.showInsight)
      assert.strictEqual(required(s.model.insight[String(turn1.id)]).optimalMoves.length, 4)
    }).pipe(Effect.scoped)
  )

  it.effect("the 404 shows no turn: play keys and play messages do nothing, and Back to level 01 opens turn 0", () =>
    Effect.gen(function* verifyThe404ShowsNoTurnPlayKeysAndPlayMessagesDoNo() {
      const s = yield* boot("/nowhere")
      assert.strictEqual(s.model.route._tag, "NotFound")
      const root = active(s)
      const session = timelineOf(s).sessionId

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

      assert.deepStrictEqual(keyMessage(s.model, keyFacts("1")), Messages.RequestedLevel({ index: 0 }))
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("e")), Messages.ToggledEditor())
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("m")), Messages.ToggledSound())
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("l")), Messages.RequestedOpenSealModal())
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("i")), Messages.RequestedOpenCodeModal())

      const before = s.model

      for (const message of [
        Messages.RequestedMove({ move: "S" }),
        Messages.RequestedMove({ move: "WAIT" }),
        Messages.RequestedUndo(),
        Messages.RequestedRedo(),
        Messages.RequestedRestart(),
        Messages.RequestedForesight(),
        Messages.RequestedHint(),
        Messages.ToggledGhosts(),
        Messages.RequestedSeal(),
        Messages.RequestedNextLevel(),
        Messages.PickedTimelineNode({ id: root.id }),
      ]) {
        s.send(message).expectNone()
      }

      assert.deepStrictEqual(s.model, before)

      s.send(Messages.RequestedLevel({ index: 0 })).expectExact(Router.Push)
      const { route } = pushedRoute(s)
      s.resolve(Router.Push, "navigated")
      s.send(Messages.ChangedRoute({ route })).expectNone()
      assert.strictEqual(s.model.route._tag, "Play")
      assert.strictEqual(timelineOf(s).sessionId, session)
      assert.strictEqual(active(s).id, root.id)
      assert.strictEqual(active(s).turn, 0)
      assert.strictEqual(Object.values(timelineOf(s).nodes).length, 1)
      const known = s.model.insight[String(root.id)]
      assert.strictEqual(
        summarizeForesight(active(s), known, { searching: false, revealed: false, ghosts: false, canRewind: false })
          .verdict,
        "Solvable in 5 moves"
      )
    }).pipe(Effect.scoped)
  )

  it.effect("maps keys to actions, and leaves typing, modifiers and dialogs alone", () =>
    Effect.gen(function* verifyMapsKeysToActionsAndLeavesTypingModifiersAnd() {
      const s = yield* boot()
      const { model } = s
      assert.deepStrictEqual(keyMessage(model, keyFacts("ArrowUp")), Messages.RequestedMove({ move: "N" }))
      assert.deepStrictEqual(keyMessage(model, keyFacts("D")), Messages.RequestedMove({ move: "E" }))
      assert.deepStrictEqual(keyMessage(model, keyFacts(" ")), Messages.RequestedMove({ move: "WAIT" }))
      assert.deepStrictEqual(keyMessage(model, keyFacts("z")), Messages.RequestedUndo())
      assert.deepStrictEqual(keyMessage(model, keyFacts("Z", { shift: true })), Messages.RequestedRedo())
      assert.deepStrictEqual(keyMessage(model, keyFacts("S", { shift: true })), Messages.RequestedSeal())
      assert.deepStrictEqual(keyMessage(model, keyFacts("f")), Messages.RequestedForesight())
      assert.deepStrictEqual(keyMessage(model, keyFacts("r")), Messages.RequestedRestart())
      assert.deepStrictEqual(keyMessage(model, keyFacts("3")), Messages.RequestedLevel({ index: 2 }))
      assert.isUndefined(keyMessage(model, keyFacts("7")))

      assert.isUndefined(keyMessage(model, keyFacts("w", { repeat: true })))
      assert.deepStrictEqual(keyMessage(model, keyFacts("z", { repeat: true })), Messages.RequestedUndo())
      assert.isUndefined(keyMessage(model, keyFacts("w", { editable: true })))
      assert.isUndefined(keyMessage(model, keyFacts("w", { ctrl: true })))
      assert.isUndefined(keyMessage(model, keyFacts("w", { modal: true })))
      assert.isUndefined(keyMessage({ ...model, sealModal: true }, keyFacts("w")))
      assert.isUndefined(keyMessage({ ...model, codeModal: true }, keyFacts("w")))

      assert.deepStrictEqual(keyMessage(model, keyFacts("l")), Messages.RequestedOpenSealModal())
      assert.deepStrictEqual(keyMessage(model, keyFacts("i")), Messages.RequestedOpenCodeModal())
      assert.deepStrictEqual(keyMessage(model, keyFacts("g")), Messages.ToggledGhosts())
      assert.deepStrictEqual(keyMessage(model, keyFacts("h")), Messages.RequestedHint())

      assert.isUndefined(keyMessage(model, keyFacts("Enter")))
    }).pipe(Effect.scoped)
  )

  it.effect(
    "a newer open interrupts the one it supersedes, and a late answer to that one only closes its session",
    () =>
      Effect.gen(function* verifyANewerOpenInterruptsTheOneItSupersedesAndALa() {
        const s = yield* boot()
        const counterweightRoot = yield* snapshotOf(BuiltinLevels[2], false)
        const crossfireRoot = yield* snapshotOf(BuiltinLevels[3], false)
        s.send(Messages.ChangedRoute({ route: routeAt("/?level=counterweight") }))
          .loaded("initial", counterweightRoot)
          .expectExact(CloseSession, OpenSession, ClearSaveLink)
        const superseded = required(s.model.opening)
        yield* settle(s, CloseSession)
        yield* settle(s, ClearSaveLink)
        s.send(Messages.ChangedRoute({ route: routeAt("/?level=crossfire") })).loaded("initial", crossfireRoot)
        assert.strictEqual(s.interrupted.length, 1, "the switch-mode open was interrupted")
        const current = required(s.model.opening)
        assert.isAbove(current, superseded)
        yield* settle(s, ClearSaveLink)
        yield* opened(s)
        assert.strictEqual(s.model.level.id, "crossfire")
        assert.strictEqual(timelineOf(s).levelKey, "crossfire")

        const late = yield* Effect.orDie((yield* ForkGameVm).openSession(BuiltinLevels[2], Option.none()))
        const before = s.model
        s.send(Messages.SucceededOpenSession({ request: superseded, session: late }))
        assert.strictEqual(s.model, before)
        s.expectExact(CloseSession)
        yield* settle(s, CloseSession)
        s.send(Messages.FailedOpenSession({ request: superseded, message: "late" }))
        assert.strictEqual(s.model, before)
      }).pipe(Effect.scoped)
  )

  it.effect("ignores results for a session the page has left", () =>
    Effect.gen(function* verifyIgnoresResultsForASessionThePageHasLeft() {
      const s = yield* boot()
      const node = active(s)
      const gone = SessionIdSchema.make("gone")
      const before = s.model
      s.send(Messages.SucceededStepMove({ sessionId: gone, from: node.id, move: "S", node }))
      s.send(Messages.FailedStepMove({ sessionId: gone, message: "late" }))
      s.send(Messages.SucceededJumpToNode({ sessionId: gone, node }))
      s.send(Messages.FailedJumpToNode({ sessionId: gone, message: "late" }))
      s.send(Messages.FailedRunForesight({ sessionId: gone, nodeId: node.id, message: "late" }))
      s.send(Messages.FailedSealSave({ sessionId: gone, message: "late" }))
      assert.strictEqual(s.model, before)
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("a different ?save= on the level on screen wakes it; the same one keeps the session", () =>
    Effect.gen(function* verifyADifferentSaveOnTheLevelOnScreenWakesItTheSa() {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      const saved = routeAt(`/?level=first-step&save=${token}`)
      s.send(Messages.ChangedRoute({ route: saved })).expectExact(CloseSession, OpenSession, ClearSaveLink)
      assert.strictEqual(s.model.saveToken, token)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(active(s).turn, 1)
      const session = timelineOf(s).sessionId
      s.send(Messages.ChangedRoute({ route: saved })).expectNone()
      assert.strictEqual(timelineOf(s).sessionId, session)
    }).pipe(Effect.scoped)
  )

  it.effect("removing ?save= on the same level opens it again; the editor and back keeps the session", () =>
    Effect.gen(function* verifyRemovingSaveOnTheSameLevelOpensItAgainTheEdi() {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      const saved = routeAt(`/?level=first-step&save=${token}`)
      const plain = routeAt("/?level=first-step")
      s.send(Messages.ChangedRoute({ route: saved })).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(active(s).turn, 1)

      s.send(Messages.ChangedRoute({ route: plain })).expectExact(CloseSession, OpenSession, ClearSaveLink)
      assert.isNull(s.model.saveToken)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      assert.strictEqual(active(s).turn, 0)

      s.send(Messages.ChangedRoute({ route: saved })).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      const woken = timelineOf(s).sessionId
      s.send(Messages.ChangedRoute({ route: routeAt("/editor?level=first-step") })).expectNone()
      s.send(Messages.ChangedRoute({ route: plain })).expectNone()
      assert.strictEqual(timelineOf(s).sessionId, woken)
      assert.strictEqual(active(s).turn, 1)
    }).pipe(Effect.scoped)
  )

  it.effect("a wake from the editor plays the woken turn: it navigates to play, keeps the session and toasts", () =>
    Effect.gen(function* verifyAWakeFromTheEditorPlaysTheWokenTurnItNavigat() {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      s.send(Messages.ChangedRoute({ route: routeAt("/editor?level=first-step") })).expectNone()
      s.send(Messages.RequestedOpenSealModal())
      s.send(Messages.RequestedWakeSeal({ text: `#save=${token}&level=first-step` })).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      yield* settle(s, RunForesight)
      const woken = timelineOf(s).sessionId

      assert.strictEqual(s.model.route._tag, "Editor")
      assert.match(toastOf(s).message, /^Resumed turn 1 from a [\d.]+ KB saved snapshot$/u)
      assert.deepPropertyVal(pushedRoute(s), "route", routeAt("/?level=first-step"))
      s.resolve(Router.Push, "navigated")
      yield* settle(s, CloseSession)

      s.send(Messages.ChangedRoute({ route: routeAt("/?level=first-step") }))
      assert.strictEqual(s.model.route._tag, "Play")
      assert.strictEqual(timelineOf(s).sessionId, woken)
      assert.strictEqual(active(s).turn, 1)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("a wake on a ?save= route moves to the woken level's plain route and keeps the woken session", () =>
    Effect.gen(function* verifyAWakeOnASaveRouteMovesToTheWokenLevelSPlainR() {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      s.send(Messages.ChangedRoute({ route: routeAt(`/?level=first-step&save=${token}`) })).expectExact(
        CloseSession,
        OpenSession,
        ClearSaveLink
      )
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      s.send(Messages.ChangedSaveHash({ hash: `#save=${token}&level=first-step` })).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      yield* settle(s, RunForesight)
      const woken = timelineOf(s).sessionId
      assert.deepPropertyVal(pushedRoute(s), "route", routeAt("/?level=first-step"))
      s.resolve(Router.Push, "navigated")
      yield* settle(s, CloseSession)
      s.send(Messages.ChangedRoute({ route: routeAt("/?level=first-step") }))
      assert.strictEqual(timelineOf(s).sessionId, woken)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("a seal that completes after the page left its session writes no link and copies nothing", () =>
    Effect.gen(function* verifyASealThatCompletesAfterThePageLeftItsSession() {
      const s = yield* boot()
      yield* playMoves(s, ["S"])
      const links = yield* SaveLinks
      yield* links.clearHash
      s.send(Messages.RequestedSeal()).expectExact(SealSave)

      const sealed = yield* runPending(s, SealSave)
      assert.isTrue(isAppMessage(sealed) && Predicate.isTagged(sealed, "SucceededSealSave"))
      s.keepPending(SealSave)
      s.send(Messages.ChangedRoute({ route: routeAt("/?level=counterweight") }))
        .loaded("initial", yield* snapshotOf(BuiltinLevels[2]))
        .expectExact(SealSave, CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      const before = s.model

      if (isAppMessage(sealed) && Predicate.isTagged(sealed, "SucceededSealSave")) {
        s.resolve(SealSave, sealed)
      }

      assert.strictEqual(s.model, before)
      assert.isNull(s.model.seal)
      assert.isNull(s.model.toast)
      s.expectNone()
      assert.strictEqual(yield* links.readHash, "")
    }).pipe(Effect.scoped)
  )

  it.effect("a save hash pasted while the page is open wakes it; any other hash is ignored", () =>
    Effect.gen(function* verifyASaveHashPastedWhileThePageIsOpenWakesItAnyO() {
      const s = yield* boot()
      s.send(Messages.ChangedSaveHash({ hash: "#about" })).expectNone()
      const token = yield* sealedFirstTurn
      s.send(Messages.ChangedSaveHash({ hash: `#save=${token}&level=first-step` })).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      assert.strictEqual(active(s).turn, 1)
      assert.strictEqual(s.model.wakes, 1)
      yield* settle(s, CloseSession)
      yield* settle(s, RunForesight)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))
    }).pipe(Effect.scoped)
  )

  it.effect("a full ?save= page link pasted into Seal → Wake turn wakes like a #save= link", () =>
    Effect.gen(function* verifyAFullSavePageLinkPastedIntoLinksResumeWakesL() {
      const s = yield* boot()
      const token = yield* sealedFirstTurn
      s.send(Messages.RequestedOpenSealModal())
      s.send(
        Messages.RequestedWakeSeal({ text: `https://example.test/forkgame/?save=${token}&level=first-step` })
      ).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      assert.isFalse(s.model.sealModal)
      assert.strictEqual(s.model.wakes, 1)
      assert.strictEqual(active(s).turn, 1)
      assert.strictEqual(s.model.level.id, "first-step")
      assert.match(toastOf(s).message, /^Resumed turn 1 from a \d+\.\d KB saved snapshot$/u)
      yield* settle(s, CloseSession)
      yield* settle(s, RunForesight)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))
    }).pipe(Effect.scoped)
  )

  it.effect("a failed wake keeps the session on screen and the seal dialog open", () =>
    Effect.gen(function* verifyAFailedWakeKeepsTheSessionOnScreenAndTheSeal() {
      const s = yield* boot()
      const session = timelineOf(s).sessionId
      s.send(Messages.RequestedOpenSealModal())
      s.send(Messages.RequestedWakeSeal({ text: "#save=nope" })).expectExact(WakeSave)
      yield* settle(s, WakeSave)
      assert.isTrue(s.model.sealModal)
      assert.strictEqual(s.model.wakes, 0, "the dialog keeps its draft")
      assert.strictEqual(timelineOf(s).sessionId, session)
      assert.match(toastOf(s).message, /^Save did not resume/u)
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))
    }).pipe(Effect.scoped)
  )

  it.effect("a custom link with a built-in level's content plays as custom and records no best", () =>
    Effect.gen(function* verifyACustomLinkWithABuiltInLevelSContentPlaysAsC() {
      const twin = yield* Schema.decodeEffect(LevelSchema)({ ...first, id: "custom", name: "Twin" })
      const s = yield* boot(`/?custom=${encodeCustomLevel(twin)}`)
      assert.strictEqual(s.model.level.id, "custom")
      assert.isTrue(s.model.levelKey.startsWith("custom:"))

      for (const move of yield* solutionAt(0)) {
        yield* step(s, move)
      }

      assert.strictEqual(active(s).status, "win")
      assert.deepStrictEqual(s.model.progress, {})
      s.expectNone()

      assert.isUndefined(keyMessage(s.model, keyFacts("Enter")))
    }).pipe(Effect.scoped)
  )

  it.effect("I opens the Code dialog over the board, which pauses the board's keys until it closes", () =>
    Effect.gen(function* verifyIOpensTheCodeDialogOverTheBoardWhichPausesTh() {
      const s = yield* boot()
      s.send(required(keyMessage(s.model, keyFacts("i"))))
      assert.isTrue(s.model.codeModal)
      assert.isUndefined(keyMessage(s.model, keyFacts("s")))
      assert.isUndefined(keyMessage(s.model, keyFacts("l")))

      s.send(Messages.RequestedOpenSealModal())
      assert.isTrue(s.model.sealModal)
      assert.isFalse(s.model.codeModal)
      s.send(Messages.RequestedCloseSealModal())
      s.send(Messages.RequestedOpenCodeModal())
      s.send(Messages.RequestedCloseCodeModal())
      assert.isFalse(s.model.codeModal)
      assert.deepStrictEqual(keyMessage(s.model, keyFacts("s")), Messages.RequestedMove({ move: "S" }))
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("All 10 Demos loads the site's root as a document, not as a route of this app", () =>
    Effect.gen(function* verifyAll10DemosLoadsTheSiteSRootAsADocumentNotAsA() {
      const s = yield* boot()
      s.send(Messages.ClickedDemosLink()).expectExact(Router.Load.make({ href: "/" }))
      s.resolve(Router.Load, "navigated")
    }).pipe(Effect.scoped)
  )

  it.effect("keeps the editor's draft for its level across leaving and re-entering the editor", () =>
    Effect.gen(function* verifyKeepsTheEditorSDraftForItsLevelAcrossLeaving() {
      const s = yield* boot()
      s.send(Messages.ChangedRoute({ route: routeAt("/editor?level=first-step") }))
      const draft = { ...first, maxTurns: 20 }
      s.send(Messages.EditedLevel({ level: draft }))
      assert.deepStrictEqual(s.model.editorDraft, { levelKey: "first-step", level: draft })
      s.send(Messages.RequestedCloseEditor()).expectExact(Router.Push).resolve(Router.Push, "navigated")
      s.send(Messages.ChangedRoute({ route: routeAt("/?level=first-step") }))
      s.send(Messages.ChangedRoute({ route: routeAt("/editor?level=first-step") }))
      assert.deepStrictEqual(s.model.editorDraft?.level, draft)

      const halfLaid = { ...first, tracks: [{ path: [[2, 3] as const], phase: 0 }] }
      s.send(Messages.EditedLevel({ level: halfLaid }))
      s.send(Messages.RequestedCloseEditor()).expectExact(Router.Push).resolve(Router.Push, "navigated")
      s.send(Messages.ChangedRoute({ route: routeAt("/?level=first-step") }))
      s.send(Messages.ChangedRoute({ route: routeAt("/editor?level=first-step") }))
      assert.deepStrictEqual(s.model.editorDraft?.level.tracks, halfLaid.tracks)

      s.send(Messages.RequestedPlayEditor({ level: halfLaid })).expectExact(WaitBeforeDismissal)
      assert.strictEqual(s.model.route._tag, "Editor")
      assert.strictEqual(s.model.toast?.message, "Invalid patrol period")
      s.resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: toastOf(s).seq }))

      const before = s.model
      s.send(Messages.RequestedMove({ move: "S" }))
      s.send(Messages.RequestedUndo())
      s.send(Messages.RequestedSeal())
      s.send(Messages.RequestedForesight())
      s.send(Messages.PickedTimelineNode({ id: NodeIdSchema.make(0) }))
      assert.strictEqual(s.model, before)
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect("the custom plate takes the editor back to play its custom level, as a built-in plate does", () =>
    Effect.gen(function* verifyTheCustomPlateTakesTheEditorBackToPlayItsCus() {
      const s = yield* boot()
      s.send(Messages.ToggledEditor()).expectExact(Router.Push).resolve(Router.Push, "navigated")
      s.send(Messages.ChangedRoute({ route: routeAt("/editor?level=first-step") }))
      const custom = yield* Schema.decodeEffect(LevelSchema)({ ...first, id: "custom", name: "Custom", par: null })
      s.send(Messages.RequestedPlayEditor({ level: custom }))
        .expectExact(Router.Push)
        .resolve(Router.Push, "navigated")
      const play = `/?custom=${encodeCustomLevel(custom)}`
      s.send(Messages.ChangedRoute({ route: routeAt(play) }))
      s.loaded("initial", yield* snapshotOf(custom)).expectExact(CloseSession, OpenSession, ClearSaveLink)
      yield* settle(s, CloseSession)
      yield* settle(s, ClearSaveLink)
      yield* opened(s)
      const session = timelineOf(s).sessionId

      s.send(Messages.ToggledEditor()).expectExact(Router.Push).resolve(Router.Push, "navigated")
      s.send(Messages.ChangedRoute({ route: routeAt(`/editor?custom=${encodeCustomLevel(custom)}`) }))
      assert.strictEqual(s.model.route._tag, "Editor")
      s.expectNone()

      s.send(Messages.RequestedCustomLevel()).expectExact(Router.Push)

      const { route: pushed } = pushedRoute(s)
      assert.isTrue(Predicate.isTagged(pushed, "Play"))

      if (!Predicate.isTagged(pushed, "Play")) {
        return
      }

      assert.strictEqual(pushed._tag, "Play")
      assert.strictEqual(pushed.search.custom, encodeCustomLevel(custom))
      s.resolve(Router.Push, "navigated")
      s.send(Messages.ChangedRoute({ route: routeAt(play) }))
      assert.strictEqual(s.model.route._tag, "Play")
      assert.deepStrictEqual(s.model.level, custom)

      assert.strictEqual(timelineOf(s).sessionId, session)
      s.expectNone()

      const playing = s.model
      s.send(Messages.RequestedCustomLevel())
      assert.strictEqual(s.model, playing)
      s.expectNone()
    }).pipe(Effect.scoped)
  )
})

const keyFacts = (key: string, overrides: Partial<Parameters<typeof keyMessage>[1]> = {}) => ({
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
})
