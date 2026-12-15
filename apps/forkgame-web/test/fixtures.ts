import { Command, Component } from "@effect/ui"
import type { Steps } from "@effect/ui/testing"
import { Context, Effect, Layer, Option, Scheduler, Schema } from "effect"

import type { Move, ProofReport, TimelineNode } from "#domain/game-state"
import { BuiltinLevels } from "#domain/level"
import type { Level } from "#domain/level"
import { insightOf } from "#domain/timeline"

import { AppCommandLayers } from "../src/app-commands.ts"
import { CopyCode } from "../src/components/code-modal.ts"
import { ProveLevel } from "../src/components/level-editor.ts"
import { InitialLevelSession } from "../src/queries/initial-level-session.ts"
import type { InitialSnapshot } from "../src/queries/initial-level-session.ts"
import { AppRoutes } from "../src/routes.ts"
import type { AppRoute } from "../src/routes.ts"
import { ForkGameVm } from "../src/services/fork-game-vm.ts"
import { Preferences } from "../src/services/preferences.ts"
import { SaveLinks } from "../src/services/save-links.ts"
import { SoundEngine } from "../src/services/sound-engine.ts"
import { required } from "./required.ts"

export const onOwnScheduler = (vm: Layer.Layer<ForkGameVm>): Layer.Layer<ForkGameVm> => {
  const scheduler = new Scheduler.MixedScheduler()
  const own = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideService(effect, Scheduler.Scheduler, scheduler)

  return Layer.effect(
    ForkGameVm,
    Effect.gen(function* verifyOnOwnScheduler() {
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

export const TestPlatform = Layer.mergeAll(
  onOwnScheduler(ForkGameVm.layerInline),
  SoundEngine.layerNoop,
  Preferences.layerMemory(),
  SaveLinks.layerMemory()
)

export const TestServices = Layer.mergeAll(
  ...AppCommandLayers,
  ProveLevel.layer,
  CopyCode.layer,
  InitialLevelSession.layer
).pipe(Layer.provideMerge(TestPlatform))

export class BuiltinProofs extends Context.Service<BuiltinProofs, readonly ProofReport[]>()("test/BuiltinProofs") {
  static readonly layer = Layer.effect(
    BuiltinProofs,
    Effect.gen(function* verifyBuiltinProofs() {
      const vm = yield* ForkGameVm

      return yield* Effect.forEach(BuiltinLevels, (level) => vm.proveLevel(level, Option.none()), { concurrency: 1 })
    })
  )
}

export const TestServicesWithProofs = BuiltinProofs.layer.pipe(Layer.provideMerge(TestServices))

export const solutionOf = (proof: ProofReport): readonly Move[] => proof.optimalMoves ?? []

export const solutionAt = (index: number) =>
  Effect.gen(function* verifySolutionAt() {
    const proofs = yield* BuiltinProofs

    return solutionOf(required(proofs.at(index)))
  })

export const decodeNavigation = Schema.decodeUnknownSync(Schema.Struct({ route: AppRoutes }))

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoutes.parse(url))

export const rootOf = (level: Level): Effect.Effect<TimelineNode, never, ForkGameVm> =>
  Effect.gen(function* verifyRootOf() {
    const vm = yield* ForkGameVm
    const opened = yield* Effect.orDie(vm.openSession(level, Option.none()))
    yield* vm.closeSession(opened.sessionId)

    return opened.root
  })

export const snapshotOf = (level: Level, proven = true): Effect.Effect<InitialSnapshot, never, ForkGameVm> =>
  Effect.gen(function* verifySnapshotOf() {
    const root = yield* rootOf(level)

    if (!proven) {
      return { root, insight: null }
    }

    const vm = yield* ForkGameVm
    const report = yield* Effect.orDie(vm.proveLevel(level, Option.none()))

    return { root, insight: insightOf(report, root.turn) }
  })

type TestContext = Layer.Success<typeof TestServices>

interface CommandQueue {
  readonly pending: readonly {
    readonly status: string
    readonly command: Command.Issued<unknown, TestContext, never, "Effect" | "Stream">
  }[]
}

export const runPending = (steps: CommandQueue, definition: Command.Definition.Any) =>
  Effect.gen(function* verifyRunPending() {
    const name = Command.nameOf(definition)
    const entry = steps.pending.find((pending) => pending.status === "running" && pending.command.name === name)

    if (entry === undefined) {
      return yield* Effect.die(
        new Error(`No running ${name}; pending: ${steps.pending.map((pending) => pending.command.name).join(", ")}`)
      )
    }

    const { command } = entry

    if (command.effect === undefined) {
      return yield* Effect.die(new Error(`${name} is a stream Command`))
    }

    return yield* command.effect
  })

export const settle = (steps: Steps.Steps.Any, definition: Command.Definition.Any) =>
  Effect.gen(function* verifySettle() {
    const result = yield* runPending(steps, definition)

    steps.resolve(definition, result)

    return result
  })

export const { noop } = Component
