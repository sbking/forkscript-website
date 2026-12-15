import { assert, layer } from "@effect/vitest"
import { ExchangeReplySpan } from "@forkscript-website/forkscript-runtime"
import { Deferred, Effect, Exit, Fiber, Option, Schema, Tracer } from "effect"

import { DefaultMaxStates, NodeIdSchema } from "#domain/game-state"
import type { Move, SessionId, TimelineNode } from "#domain/game-state"
import { BuiltinLevels } from "#domain/level"
import type { Level } from "#domain/level"
import { SealTokenSchema, sealInfo } from "#domain/seal-token"

import { ForkGameVm } from "../src/services/fork-game-vm.ts"
import type { ForkGameVmApi } from "../src/services/fork-game-vm.ts"
import { BuiltinProofs, solutionOf, TestServicesWithProofs } from "./fixtures.ts"
import { required } from "./required.ts"

const level = (index: number): Level => required(BuiltinLevels.at(index))

const withVm = <A, E, R>(
  body: (vm: ForkGameVmApi, solutions: readonly (readonly Move[])[]) => Effect.Effect<A, E, R>
) =>
  Effect.gen(function* verifyWithVm() {
    const proofs = yield* BuiltinProofs

    return yield* body(yield* ForkGameVm, proofs.map(solutionOf))
  })

const play = (vm: ForkGameVmApi, sessionId: SessionId, from: TimelineNode, moves: readonly Move[]) =>
  Effect.gen(function* verifyPlay() {
    let node = from

    for (const move of moves) {
      node = yield* vm.step(sessionId, node.id, move)
    }

    return node
  })

const bounds = (maxDepth: number) => Option.some({ maxStates: DefaultMaxStates, maxDepth })

layer(TestServicesWithProofs, { excludeTestServices: true })("ForkGameVm", (it) => {
  it.effect("proves every built-in level solvable at exactly its par, and plays the proof to a win", () =>
    withVm((vm, solutions) =>
      Effect.forEach(
        BuiltinLevels,
        (current, index) =>
          Effect.gen(function* verifyProvesEveryBuiltInLevelSolvableAtExactlyItsP() {
            const proof = required((yield* BuiltinProofs)[index])
            const moves = required(solutions[index])
            assert.isTrue(proof.solvable, current.name)
            assert.strictEqual(moves.length, current.par, current.name)
            assert.isFalse(proof.stats.truncated, current.name)
            assert.isAtMost(proof.ghostPaths.length, 16)
            assert.isTrue(proof.ghostPaths.some((ghost) => ghost.outcome === "win"))

            for (const ghost of proof.ghostPaths) {
              assert.strictEqual(ghost.trail.length, ghost.moves.length + 1)
            }

            const { root, sessionId } = yield* vm.openSession(current, Option.none())
            const shorter = yield* vm.foresight(sessionId, root.id, bounds(required(current.par) - 1))
            assert.isFalse(shorter.solvable, `No shorter solution: ${current.name}`)
            const won = yield* play(vm, sessionId, root, moves)
            assert.strictEqual(won.status, "win")
            assert.deepStrictEqual(won.moves, moves)
            yield* vm.closeSession(sessionId)
          }),
        { concurrency: 1 }
      )
    )
  )

  it.effect("proves a soft-lock exhaustively, branches around it, and seals and wakes the good branch", () =>
    withVm((vm, solutions) =>
      Effect.gen(function* verifyProvesASoftLockExhaustivelyBranchesAroundItA() {
        const first = level(0)
        const { root, sessionId } = yield* vm.openSession(first, Option.none())
        const bad = yield* play(vm, sessionId, root, ["W", "S", "E", "E"])
        assert.deepStrictEqual(bad.board.crates, [18])
        const stuck = yield* vm.foresight(sessionId, bad.id, Option.none())
        assert.isFalse(stuck.solvable)
        assert.isFalse(stuck.stats.truncated)

        assert.deepStrictEqual(yield* vm.jumpTo(sessionId, root.id), root)
        const good = yield* vm.step(sessionId, root.id, "S")
        const answer = yield* vm.foresight(sessionId, good.id, Option.none())
        assert.isTrue(answer.solvable)
        assert.deepStrictEqual(answer.optimalMoves, required(solutions[0]).slice(1))
        assert.deepStrictEqual(root.board.crates, [16])
        assert.deepStrictEqual(good.board.crates, [23])

        assert.deepStrictEqual(yield* vm.jumpTo(sessionId, bad.id), bad)
        assert.isFalse((yield* vm.foresight(sessionId, bad.id, Option.none())).solvable)

        assert.strictEqual((yield* vm.step(sessionId, root.id, "S")).id, good.id)

        const limited = yield* vm.foresight(sessionId, good.id, bounds(1))
        assert.isFalse(limited.solvable)
        assert.isTrue(limited.stats.truncated)

        const token = yield* vm.sealSave(sessionId, good.id)
        const info = sealInfo(token)
        assert.strictEqual(info.magic, "FRKSEAL1")
        assert.isAbove(info.bytes, 10_000, "a seal is the whole continuation")
        yield* vm.closeSession(sessionId)

        const fresh = yield* vm.wakeSave(first, token)
        assert.deepStrictEqual(fresh.root.board, good.board)
        const won = yield* play(vm, fresh.sessionId, fresh.root, answer.optimalMoves ?? [])
        assert.strictEqual(won.status, "win")
        assert.deepStrictEqual(won.moves, solutions[0])
        yield* vm.closeSession(fresh.sessionId)

        const elsewhere = yield* Effect.flip(vm.wakeSave(level(1), token))
        assert.match(elsewhere.message, /different level/u)
        const flipped = token.slice(0, 15) + (token[15] === "a" ? "b" : "a") + token.slice(16)
        const tampered = yield* Schema.decodeEffect(SealTokenSchema)(flipped)
        const rejected = yield* Effect.flip(vm.wakeSave(first, tampered))
        assert.oneOf(rejected._tag, ["InvalidSaveTokenError", "GameVmError"])
      })
    )
  )

  it.effect("collapses a crumbling bridge behind the player, proves the loss, and rewinds to before it", () =>
    withVm((vm) =>
      Effect.gen(function* verifyCollapsesACrumblingBridgeBehindThePlayerProv() {
        const { root, sessionId } = yield* vm.openSession(level(1), Option.none())
        const crossed = yield* play(vm, sessionId, root, ["S", "W", "E"])
        assert.strictEqual(required(crossed.board.grid[2])[3], "X")
        const burned = yield* vm.foresight(sessionId, crossed.id, Option.none())
        assert.isFalse(burned.solvable)
        assert.isFalse(burned.stats.truncated)
        assert.strictEqual((yield* vm.step(sessionId, crossed.id, "W")).reason, "pit")
        const back = yield* vm.jumpTo(sessionId, NodeIdSchema.make(0))
        assert.deepStrictEqual(back.board.pits, [])
        yield* vm.closeSession(sessionId)
      })
    )
  )

  it.effect("seals the Paradox Vault two moves from the goal, and Foresight finds those two moves after waking", () =>
    withVm((vm, solutions) =>
      Effect.gen(function* verifySealsTheParadoxVaultTwoMovesFromTheGoalAndFo() {
        const vault = level(-1)
        const path = required(solutions.at(-1))
        const { root, sessionId } = yield* vm.openSession(vault, Option.none())
        const near = yield* play(vm, sessionId, root, path.slice(0, -2))
        assert.isTrue(near.board.doorsOpen)
        assert.isAbove(near.board.pits.length, 0)
        const token = yield* vm.sealSave(sessionId, near.id)
        yield* vm.closeSession(sessionId)

        const restored = yield* vm.wakeSave(vault, token)
        assert.deepStrictEqual(restored.root.board, near.board)
        const suffix = yield* vm.foresight(restored.sessionId, restored.root.id, Option.none())
        assert.deepStrictEqual(suffix.optimalMoves, path.slice(-2))
        const won = yield* play(vm, restored.sessionId, restored.root, suffix.optimalMoves ?? [])
        assert.deepStrictEqual(won.moves, path)
        yield* vm.closeSession(restored.sessionId)
      })
    )
  )

  it.effect("ends a timeline at the turn limit, with no continuation left", () =>
    withVm((vm) =>
      Effect.gen(function* verifyEndsATimelineAtTheTurnLimitWithNoContinuatio() {
        const { root, sessionId } = yield* vm.openSession({ ...level(0), maxTurns: 1 }, Option.none())
        const expired = yield* vm.step(sessionId, root.id, "WAIT")
        assert.strictEqual(expired.reason, "out_of_turns")
        assert.strictEqual(expired.status, "timeout")
        assert.isFalse(expired.live)
        yield* vm.closeSession(sessionId)
        const exact = yield* vm.proveLevel({ ...level(0), maxTurns: required(level(0).par) }, Option.none())
        assert.strictEqual(exact.optimalMoves?.length, level(0).par)
      })
    )
  )

  it.effect("kills the player with a laser, and with the sentinel when its timing is ignored", () =>
    withVm((vm, solutions) =>
      Effect.gen(function* verifyKillsThePlayerWithALaserAndWithTheSentinelWh() {
        const fire = yield* vm.openSession(level(3), Option.none())
        const lasered = yield* play(vm, fire.sessionId, fire.root, ["S", "S", "E", "S", "E", "E"])
        assert.strictEqual(lasered.reason, "laser")
        yield* vm.closeSession(fire.sessionId)

        const patrol = yield* vm.openSession(level(4), Option.none())
        let node = patrol.root

        for (const move of required(solutions[4]).filter((direction) => direction !== "WAIT")) {
          node = yield* vm.step(patrol.sessionId, node.id, move)

          if (node.status !== "playing") {
            break
          }
        }

        assert.strictEqual(node.reason, "sentinel")
        yield* vm.closeSession(patrol.sessionId)
      })
    )
  )

  it.effect("interrupting Foresight stops the search in the VM and keeps the session usable", () =>
    withVm((vm, solutions) =>
      Effect.gen(function* verifyInterruptingForesightStopsTheSearchInTheVMAn() {
        const { root, sessionId } = yield* vm.openSession(level(-1), Option.none())

        const started = yield* Deferred.make<string>()
        const base = yield* Effect.tracer

        const watching = Tracer.make({
          span(options) {
            if (options.name === ExchangeReplySpan) {
              Deferred.doneUnsafe(started, Exit.succeed(options.name))
            }

            return base.span(options)
          },
          context: base.context,
        })

        const search = yield* Effect.forkChild(
          vm.foresight(sessionId, root.id, Option.none()).pipe(Effect.withTracer(watching))
        )

        assert.strictEqual(yield* Deferred.await(started), ExchangeReplySpan)
        yield* Fiber.interrupt(search)
        assert.isTrue(Exit.isFailure(yield* Fiber.await(search)))

        const stepped = yield* vm.step(sessionId, root.id, required(required(solutions.at(-1))[0]))
        assert.strictEqual(stepped.turn, 1)
        const report = yield* vm.foresight(sessionId, stepped.id, Option.none())
        assert.deepStrictEqual(report.optimalMoves, required(solutions.at(-1)).slice(1))
        yield* vm.closeSession(sessionId)
      })
    )
  )

  it.effect("reports a closed session", () =>
    withVm((vm) =>
      Effect.gen(function* verifyReportsAClosedSession() {
        const { root, sessionId } = yield* vm.openSession(level(0), Option.none())
        yield* vm.closeSession(sessionId)
        const error = yield* Effect.flip(vm.step(sessionId, root.id, "S"))
        assert.strictEqual(error._tag, "SessionNotFoundError")
      })
    )
  )
  it.effect(
    "serializes concurrent steps: one move from a node makes one child, distinct moves make distinct children",
    () =>
      withVm((vm) =>
        Effect.gen(function* verifySerializesConcurrentStepsOneMoveFromANodeMak() {
          const { root, sessionId } = yield* vm.openSession(level(0), Option.none())

          const [south, again, west, waited] = yield* Effect.all(
            [
              vm.step(sessionId, root.id, "S"),
              vm.step(sessionId, root.id, "S"),
              vm.step(sessionId, root.id, "W"),
              vm.step(sessionId, root.id, "WAIT"),
            ],
            { concurrency: "unbounded" }
          )

          assert.strictEqual(again.id, south.id)
          assert.deepStrictEqual(again, south)
          assert.strictEqual(new Set([south.id, west.id, waited.id]).size, 3)

          for (const child of [south, west, waited]) {
            assert.strictEqual(child.parentId, root.id)
          }

          const [fromSouth, fromWest] = yield* Effect.all(
            [vm.step(sessionId, south.id, "E"), vm.step(sessionId, west.id, "E")],
            { concurrency: "unbounded" }
          )

          assert.strictEqual(fromSouth.parentId, south.id)
          assert.strictEqual(fromWest.parentId, west.id)
          assert.deepStrictEqual(south.board.crates, [23])
          assert.deepStrictEqual(yield* vm.jumpTo(sessionId, south.id), south)

          const [report, token] = yield* Effect.all(
            [vm.foresight(sessionId, south.id, Option.none()), vm.sealSave(sessionId, west.id)],
            { concurrency: "unbounded" }
          )

          assert.isTrue(report.solvable)
          assert.strictEqual(sealInfo(token).magic, "FRKSEAL1")
          yield* vm.closeSession(sessionId)
        })
      )
  )

  it.effect("keeps sessions apart, and fails every call to a session after it closes", () =>
    withVm((vm) =>
      Effect.gen(function* verifyKeepsSessionsApartAndFailsEveryCallToASessio() {
        const [a, b] = yield* Effect.all(
          [vm.openSession(level(0), Option.none()), vm.openSession(level(3), Option.none())],
          { concurrency: "unbounded" }
        )

        assert.notStrictEqual(a.sessionId, b.sessionId)

        const [stepA, stepB] = yield* Effect.all(
          [vm.step(a.sessionId, a.root.id, "S"), vm.step(b.sessionId, b.root.id, "S")],
          { concurrency: "unbounded" }
        )

        assert.deepStrictEqual(stepA.board.crates, [23])
        assert.strictEqual(stepB.board.width, 8)
        yield* vm.closeSession(a.sessionId)

        const failures = yield* Effect.all(
          [
            Effect.flip(vm.step(a.sessionId, a.root.id, "E")),
            Effect.flip(vm.foresight(a.sessionId, a.root.id, Option.none())),
            Effect.flip(vm.sealSave(a.sessionId, a.root.id)),
          ],
          { concurrency: "unbounded" }
        )

        for (const error of failures) {
          assert.strictEqual(error._tag, "SessionNotFoundError")
        }

        assert.strictEqual((yield* vm.step(b.sessionId, stepB.id, "S")).turn, 2)
        yield* vm.closeSession(b.sessionId)
      })
    )
  )

  it.effect("peeks at a level's first turn, or a sealed turn, without keeping a session", () =>
    withVm((vm) =>
      Effect.gen(function* verifyPeeksAtALevelSFirstTurnOrASealedTurnWithoutK() {
        const peeked = yield* vm.peekSession(level(0), Option.none())
        const { root, sessionId } = yield* vm.openSession(level(0), Option.none())
        assert.deepStrictEqual(peeked.board, root.board)
        const good = yield* vm.step(sessionId, root.id, "S")
        const token = yield* vm.sealSave(sessionId, good.id)
        yield* vm.closeSession(sessionId)
        const woken = yield* vm.peekSession(level(0), Option.some(token))
        assert.deepStrictEqual(woken.board, good.board)
        const wrong = yield* Effect.flip(vm.peekSession(level(1), Option.some(token)))
        assert.strictEqual(wrong._tag, "InvalidSaveTokenError")
      })
    )
  )
})
