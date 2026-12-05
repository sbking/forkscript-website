/** The services the tests run with, and helpers that answer a story's pending Commands with their real work. */
import { Command, Component } from "@effect/ui"
import type { Steps } from "@effect/ui/testing"
import { Context, Effect, Layer, Option, Scheduler } from "effect"

import type { Move, ProofReport, TimelineNode } from "#domain/GameState"
import { BuiltinLevels, type Level } from "#domain/Level"
import { insightOf } from "#domain/Timeline"

import { AppCommandLayers } from "../src/App.ts"
import { CopyCode } from "../src/components/CodeModal.ts"
import { PlayEditorSound, ProveLevel } from "../src/components/LevelEditor.ts"
import { InitialLevelSession, type InitialSnapshot } from "../src/queries/InitialLevelSession.ts"
import { AppRoute } from "../src/routes.ts"
import { ForkGameVm } from "../src/services/ForkGameVm.ts"
import { Preferences } from "../src/services/Preferences.ts"
import { SaveLinks } from "../src/services/SaveLinks.ts"
import { SoundEngine } from "../src/services/SoundEngine.ts"

/**
 * A VM whose guests run on Effect's own scheduler, as the browser's VM Worker runs them on its own thread: every call
 * runs there, so a guest's driver fiber (forked by `openSession`) and its host calls never wait on `TestHost`'s test
 * scheduler. On that scheduler a search long enough to yield between VM slices never got its next slice, so a play
 * test hung on any Foresight beyond a few boards.
 */
export const onOwnScheduler = (vm: Layer.Layer<ForkGameVm>): Layer.Layer<ForkGameVm> => {
  const scheduler = new Scheduler.MixedScheduler()
  const own = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideService(effect, Scheduler.Scheduler, scheduler)
  return Layer.effect(
    ForkGameVm,
    Effect.gen(function* () {
      const inner = yield* ForkGameVm
      return ForkGameVm.of({
        openSession: (level, token) => own(inner.openSession(level, token)),
        step: (sessionId, from, move) => own(inner.step(sessionId, from, move)),
        jumpTo: (sessionId, id) => own(inner.jumpTo(sessionId, id)),
        foresight: (sessionId, id, bounds) => own(inner.foresight(sessionId, id, bounds)),
        sealSave: (sessionId, id) => own(inner.sealSave(sessionId, id)),
        wakeSave: (level, token) => own(inner.wakeSave(level, token)),
        peekSession: (level, token) => own(inner.peekSession(level, token)),
        proveLevel: (level, bounds) => own(inner.proveLevel(level, bounds)),
        closeSession: (sessionId) => own(inner.closeSession(sessionId)),
      })
    })
  ).pipe(Layer.provide(vm))
}

/** What `entry.server.ts` provides: the VM in-process, silent sound, and in-memory preferences and links. */
export const TestPlatform = Layer.mergeAll(
  onOwnScheduler(ForkGameVm.layerInline),
  SoundEngine.layerNoop,
  Preferences.layerMemory(),
  SaveLinks.layerMemory()
)

/** Every Command and query implementation over the test platform. */
export const TestServices = Layer.mergeAll(
  ...AppCommandLayers,
  ProveLevel.layer,
  PlayEditorSound.layer,
  CopyCode.layer,
  InitialLevelSession.layer
).pipe(Layer.provideMerge(TestPlatform))

/** The proof of every built-in level, computed once per test file, for the shortest solutions the tests play. */
export class BuiltinProofs extends Context.Service<BuiltinProofs, ReadonlyArray<ProofReport>>()("test/BuiltinProofs") {
  static readonly layer = Layer.effect(
    BuiltinProofs,
    Effect.gen(function* () {
      const vm = yield* ForkGameVm
      return yield* Effect.forEach(BuiltinLevels, (level) => vm.proveLevel(level, Option.none()))
    })
  )
}

/** The test services, plus the built-in proofs over the same VM. */
export const TestServicesWithProofs = BuiltinProofs.layer.pipe(Layer.provideMerge(TestServices))

export const solutionOf = (proof: ProofReport): ReadonlyArray<Move> => proof.optimalMoves ?? []

/** The shortest solution of the built-in level at `index`. */
export const solutionAt = (index: number) =>
  Effect.gen(function* () {
    const proofs = yield* BuiltinProofs
    return solutionOf(proofs.at(index)!)
  })

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoute.parse(url))

/** A level's first turn as the VM reports it: what the `initial` query loads. */
export const rootOf = (level: Level): Effect.Effect<TimelineNode, never, ForkGameVm> =>
  Effect.gen(function* () {
    const vm = yield* ForkGameVm
    const opened = yield* Effect.orDie(vm.openSession(level, Option.none()))
    yield* vm.closeSession(opened.sessionId)
    return opened.root
  })

/**
 * What the `initial` query loads for a level's opening board: its first turn and, unless `proven` is false (as for a
 * `?save=` turn), what Foresight proved about it.
 */
export const snapshotOf = (level: Level, proven = true): Effect.Effect<InitialSnapshot, never, ForkGameVm> =>
  Effect.gen(function* () {
    const root = yield* rootOf(level)
    if (!proven) return { root, insight: null }
    const vm = yield* ForkGameVm
    const report = yield* Effect.orDie(vm.proveLevel(level, Option.none()))
    return { root, insight: insightOf(report, root.turn) }
  })

/** What the test layer provides: every pending Command's work runs against it. */
type TestContext = Layer.Success<typeof TestServices>

/**
 * Runs the oldest running `definition` Command a story or scene holds with its real implementation, against the
 * test layer's VM, and returns what its body returned, without resolving it: the test decides when, or whether, the
 * component hears about it.
 */
export const runPending = <S extends Steps.Steps.Any>(steps: S, definition: Command.Definition.Any) =>
  Effect.gen(function* () {
    const name = Command.nameOf(definition)
    const entry = steps.pending.find((pending) => pending.status === "running" && pending.command.name === name)
    if (entry === undefined) {
      return yield* Effect.die(
        new Error(`No running ${name}; pending: ${steps.pending.map((pending) => pending.command.name).join(", ")}`)
      )
    }
    const { command } = entry
    if (command._tag !== "Effect") return yield* Effect.die(new Error(`${name} is a stream Command`))
    // A Service Command's body already returns the component's message, so its result is its message.
    const work: Effect.Effect<unknown, never, TestContext> = command.effect
    return yield* work
  })

/**
 * Runs the oldest running `definition` Command a story or scene holds with its real implementation, against the
 * test layer's VM, and resolves it with what the body returned: the story sees exactly what the app would.
 */
export const settle = <S extends Steps.Steps.Any>(steps: S, definition: Command.Definition.Any) =>
  Effect.gen(function* () {
    const result = yield* runPending(steps, definition)
    // `resolve` takes the oldest running `definition` Command: the one `runPending` ran.
    steps.resolve(definition, result)
    return result
  })

/** The silent `Component.noop` a silent Command resolves with. */
export const noop = Component.noop
