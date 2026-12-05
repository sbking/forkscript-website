/** The services the tests run with, and helpers that answer a story's pending Commands with their real work. */
import { Command, Component, Router } from "@effect/ui"
import { type Steps, Story, TestHost } from "@effect/ui/testing"
import { Effect, Layer, Option, Schema } from "effect"

import { TableSound } from "#components/SoundToggle"
import type { PuzzleId } from "#domain/Puzzles"
import {
  type CardId,
  DeckVmError,
  type InitialState,
  NodeId,
  type Objective,
  type OpenedSession,
  type SessionId,
  type SolveMode,
  type SolveReport,
  type TurnNode,
  type TurnView,
} from "#domain/Turn"

import { AppCommandLayers, AppModel, AppNoDeps, OpenSession, tableSnapshot } from "../src/App.ts"
import { InitialPuzzleState } from "../src/queries/InitialPuzzleState.ts"
import { AppRoute } from "../src/routes.ts"
import { DeckVm, type DeckVmApi } from "../src/services/DeckVm.ts"
import { SoundEngine } from "../src/services/SoundEngine.ts"
import { ForkDeckWebMcp } from "../src/webmcp/forkdeck-webmcp.ts"

/** Every Command and query implementation over the inline VM, as `entry.server.ts` provides it. */
export const TestServices = Layer.mergeAll(...AppCommandLayers, InitialPuzzleState.layer).pipe(
  Layer.provideMerge(DeckVm.layerInline)
)

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoute.parse(url))

/** What the `initial` query loads for a puzzle, mode and objective. */
export const initialOf = (puzzleId: PuzzleId, mode: SolveMode = "optimal", objective: Objective = "exact-lethal") =>
  Effect.gen(function* () {
    const vm = yield* DeckVm
    return yield* Effect.orDie(vm.initial(puzzleId, mode, objective))
  })

/** The uid of the first playable copy of `card` in a view's hand. */
export const uidOf = (view: TurnView, card: CardId): string => {
  const found = view.hand.find((held) => held.card === card && held.playable)
  if (found === undefined)
    throw new Error(`No playable ${card} in hand: ${view.hand.map((held) => held.card).join(", ")}`)
  return found.uid
}

/** Plays `cards` (or `"end"`) one after another in a session, from `from`; returns every node it reached. */
export const playCards = (sessionId: SessionId, from: TurnNode, cards: ReadonlyArray<CardId | "end">) =>
  Effect.gen(function* () {
    const vm = yield* DeckVm
    const nodes: Array<TurnNode> = []
    let node = from
    for (const card of cards) {
      node = yield* Effect.orDie(vm.step(sessionId, node.id, card === "end" ? "end" : uidOf(node.view, card)))
      nodes.push(node)
    }
    return nodes
  })

/** Opens a session on `puzzleId`, plays `cards`, and closes it: the last node reached. */
export const playThrough = (puzzleId: PuzzleId, cards: ReadonlyArray<CardId | "end">) =>
  Effect.gen(function* () {
    const vm = yield* DeckVm
    const { root, sessionId } = yield* Effect.orDie(vm.openSession(puzzleId))
    const nodes = yield* playCards(sessionId, root, cards).pipe(Effect.ensuring(vm.closeSession(sessionId)))
    return nodes.at(-1) ?? root
  })

export const nodeId: (id: number) => NodeId = Schema.decodeSync(NodeId)

/** What the test layer provides: every pending Command's work runs against it. */
type TestContext = Layer.Success<typeof TestServices>

/**
 * Runs the oldest running `definition` Command a story or scene holds with its real implementation, against the
 * test layer's VM, and returns what its body returned, without resolving it.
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
    const work: Effect.Effect<unknown, never, TestContext> = command.effect
    return yield* work
  })

/** Runs the oldest running `definition` Command for real and resolves it with what its body returned. */
export const settle = <S extends Steps.Steps.Any>(steps: S, definition: Command.Definition.Any) =>
  Effect.gen(function* () {
    const result = yield* runPending(steps, definition)
    steps.resolve(definition, result)
    return result
  })

export const dealtModel = (route: AppRoute, initial: InitialState | undefined) =>
  Effect.gen(function* () {
    const s = Story.start(AppNoDeps, { route })
    if (initial === undefined) return s.model
    s.loaded("initial", initial)
    yield* settle(s, OpenSession)
    return s.model
  })

export const webMcpMount = (route: AppRoute, initial: InitialState | undefined) =>
  Effect.map(dealtModel(route, initial), (model) => ForkDeckWebMcp({ snapshot: tableSnapshot(model, initial, false) }))

export const tableSoundMount = (route: AppRoute, initial: InitialState | undefined) =>
  Effect.map(dealtModel(route, initial), (model) => TableSound({ enabled: model.sound, score: model.sfx }))

/** The silent `Component.noop` a silent Command resolves with. */
export const noop = Component.noop

// ---------------------------------------------------------------------------------------------------------------
// A warmed VM, for Plays and server renders
// ---------------------------------------------------------------------------------------------------------------

/**
 * The inline VM behind a memo, for tests that settle on `TestHost`: a settle waits a few quiet macrotasks for a
 * Command, not for the VM's real-time slices. While the Layer builds, `warm` makes the calls the test's App will make,
 * against this VM; afterwards each of them answers at once with what the real VM answered, and a call nobody warmed
 * fails with a `DeckVmError` naming it (the table shows it as its notice). `closeSession` keeps the session, so a
 * route that comes back gets the same one; the Layer's Scope closes them all.
 */
export const warmDeckVm = (warm: Effect.Effect<void, DeckVmError, DeckVm>): Layer.Layer<DeckVm, DeckVmError> =>
  Layer.effect(
    DeckVm,
    Effect.gen(function* () {
      const inline = yield* DeckVm
      const state = { warming: true }
      const memo = <A>(answers: Map<string, A>, key: string, run: Effect.Effect<A, DeckVmError>) =>
        Effect.suspend((): Effect.Effect<A, DeckVmError> => {
          const known = answers.get(key)
          if (known !== undefined) return Effect.succeed(known)
          if (!state.warming) return Effect.fail(new DeckVmError({ message: `The test didn't warm ${key}` }))
          return Effect.tap(run, (answer) => Effect.sync(() => answers.set(key, answer)))
        })
      const initials = new Map<string, InitialState>()
      const sessions = new Map<string, OpenedSession>()
      const steps = new Map<string, TurnNode>()
      const solves = new Map<string, SolveReport>()
      const vm: DeckVmApi = {
        initial: (puzzleId, mode, objective) =>
          memo(initials, `initial ${puzzleId} ${mode} ${objective}`, inline.initial(puzzleId, mode, objective)),
        openSession: (puzzleId) => memo(sessions, `open ${puzzleId}`, inline.openSession(puzzleId)),
        step: (sessionId, from, choice) =>
          memo(steps, `step ${sessionId} ${from} ${choice}`, inline.step(sessionId, from, choice)),
        solve: (sessionId, nodeId, mode, objective) =>
          memo(
            solves,
            `solve ${sessionId} ${nodeId} ${mode} ${objective}`,
            inline.solve(sessionId, nodeId, mode, objective)
          ),
        closeSession: () => Effect.void,
      }
      yield* Effect.provideService(warm, DeckVm, vm)
      state.warming = false
      return vm
    })
  ).pipe(Layer.provide(DeckVm.layerInline))

/** The recommended first play of a report, as a uid in `view`'s hand. */
export const recommendedUid = (view: TurnView, report: SolveReport): string => {
  const step = report.mode === "optimal" ? report.lines[0]?.steps[0] : report.prefix[0]
  const found =
    step?.kind === "play" ? view.hand.find((card) => card.uid === step.choice || card.card === step.card) : undefined
  if (found === undefined) throw new Error("The report recommends no play from this view")
  return found.uid
}

/** What `entry.client.ts` provides, in memory: a Router at `url`, `vm` and silent sound, over `TestHost`. */
export const appWith = (
  url: string,
  vm: Layer.Layer<DeckVm, DeckVmError>,
  options?: { readonly flush?: TestHost.Flush }
) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), vm, SoundEngine.layerNoop).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

/** `appWith` a VM warmed with `warm`. */
export const appAt = (
  url: string,
  warm: Effect.Effect<void, DeckVmError, DeckVm>,
  options?: { readonly flush?: TestHost.Flush }
) => appWith(url, warmDeckVm(warm), options)

const encodeModel = Schema.encodeUnknownSync(AppModel)
const decodeModel = Schema.decodeUnknownSync(AppModel)

/** The Model history saves for `model`: its `restore`, round-tripped through the Model Schema as `history.state` is. */
export const restoredModel = (model: AppModel, props: { readonly route: AppRoute }): AppModel => {
  const restore = AppNoDeps.definition.restore
  if (typeof restore !== "function") throw new Error("ForkDeck has no restore function")
  return decodeModel(encodeModel(restore(model, props)))
}
