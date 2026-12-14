import { Command, Component, Router } from "@effect/ui"
import { Story, TestHost } from "@effect/ui/testing"
import type { Steps } from "@effect/ui/testing"
import { Effect, Layer, Option, Predicate, Schema } from "effect"

import { TableSound } from "#components/sound-toggle"
import type { PuzzleId } from "#domain/puzzles"
import { NodeIdSchema } from "#domain/turn"
import type {
  CardId,
  InitialState,
  NodeId,
  Objective,
  SessionId,
  SolveMode,
  SolveReport,
  TurnNode,
  TurnView,
} from "#domain/turn"
import { InitialPuzzleState } from "#queries/initial-puzzle-state"
import { DeckVm } from "#services/deck-vm"
import { SoundEngine } from "#services/sound-engine"

import { tableSnapshot } from "../src/app-analysis.ts"
import { AppCommandLayers, CloseSession, OpenSession, SolveNode, StepCard } from "../src/app-commands.ts"
import type { AppMessage } from "../src/app-message.ts"
import { AppModelSchema } from "../src/app-state.ts"
import type { AppModel } from "../src/app-state.ts"
import { AppNoDeps } from "../src/app.ts"
import { AppRoutes } from "../src/routes.ts"
import type { AppRoute } from "../src/routes.ts"
import { ForkDeckWebMcp } from "../src/webmcp/forkdeck-webmcp.ts"

export const TestServices = Layer.mergeAll(...AppCommandLayers, InitialPuzzleState.layer).pipe(
  Layer.provideMerge(DeckVm.layerInline)
)

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoutes.parse(url))

export const initialOf = (puzzleId: PuzzleId, mode: SolveMode = "optimal", objective: Objective = "exact-lethal") =>
  Effect.gen(function* runInitialOf() {
    const vm = yield* DeckVm

    return yield* Effect.orDie(vm.initial(puzzleId, mode, objective))
  })

export const uidOf = (view: TurnView, card: CardId): string => {
  const found = view.hand.find((held) => held.card === card && held.playable)

  if (found === undefined) {
    throw new Error(`No playable ${card} in hand: ${view.hand.map((held) => held.card).join(", ")}`)
  }

  return found.uid
}

export const playCards = (sessionId: SessionId, from: TurnNode, cards: readonly (CardId | "end")[]) =>
  Effect.gen(function* runPlayCards() {
    const vm = yield* DeckVm
    const nodes: TurnNode[] = []
    let node = from

    for (const card of cards) {
      node = yield* Effect.orDie(vm.step(sessionId, node.id, card === "end" ? "end" : uidOf(node.view, card)))
      nodes.push(node)
    }

    return nodes
  })

export const playThrough = (puzzleId: PuzzleId, cards: readonly (CardId | "end")[]) =>
  Effect.gen(function* runPlayThrough() {
    const vm = yield* DeckVm
    const { root, sessionId } = yield* Effect.orDie(vm.openSession(puzzleId))
    const nodes = yield* playCards(sessionId, root, cards).pipe(Effect.ensuring(vm.closeSession(sessionId)))

    return nodes.at(-1) ?? root
  })

export const nodeId: (id: number) => NodeId = Schema.decodeSync(NodeIdSchema)

type TestContext = Layer.Success<typeof TestServices>

const vmCommands = [OpenSession, CloseSession, StepCard, SolveNode] as const

const isVmCommand = (
  command: Steps.Pending<AppMessage>["command"]
): command is Command.Issued<AppMessage | Component.Noop, TestContext, never, "Effect"> =>
  Predicate.isTagged(command, "Effect") && vmCommands.some((definition) => Command.nameOf(definition) === command.name)

export const runPending = (steps: Steps.Steps<typeof AppNoDeps>, definition: Command.Definition.Any) =>
  Effect.gen(function* executeCommand() {
    const name = Command.nameOf(definition)
    const pendingCommands: readonly Steps.Pending<AppMessage>[] = steps.pending
    const entry = pendingCommands.find((pending) => pending.status === "running" && pending.command.name === name)

    if (entry === undefined) {
      return yield* Effect.die(
        new Error(`No running ${name}; pending: ${steps.pending.map((pending) => pending.command.name).join(", ")}`)
      )
    }

    const { command } = entry

    if (!isVmCommand(command)) {
      return yield* Effect.die(new Error(`${name} is not a VM command`))
    }

    return yield* command.effect
  })

export const settle = (steps: Steps.Steps<typeof AppNoDeps>, definition: Command.Definition.Any) =>
  Effect.gen(function* runSettle() {
    const result = yield* runPending(steps, definition)
    steps.resolve(definition, result)

    return result
  })

export const dealtModel = (route: AppRoute, initial: InitialState | undefined) =>
  Effect.gen(function* runDealtModel() {
    const s = Story.start(AppNoDeps, { route })

    if (initial === undefined) {
      return s.model
    }

    s.loaded("initial", initial)
    yield* settle(s, OpenSession)

    return s.model
  })

export const webMcpMount = (route: AppRoute, initial: InitialState | undefined) =>
  Effect.map(dealtModel(route, initial), (model) => ForkDeckWebMcp({ snapshot: tableSnapshot(model, initial, false) }))

export const tableSoundMount = (route: AppRoute, initial: InitialState | undefined) =>
  Effect.map(dealtModel(route, initial), (model) => TableSound({ enabled: model.sound, score: model.sfx }))

export const { noop } = Component

export const recommendedUid = (view: TurnView, report: SolveReport): string => {
  const step = report.mode === "optimal" ? report.lines[0]?.steps[0] : report.prefix[0]

  const found =
    step?.kind === "play" ? view.hand.find((card) => card.uid === step.choice || card.card === step.card) : undefined

  if (found === undefined) {
    throw new Error("The report recommends no play from this view")
  }

  return found.uid
}

export const settleGuest = (root: { readonly pending: () => readonly TestHost.Pending[] }) =>
  Effect.gen(function* awaitGuestCommands() {
    while (
      root
        .pending()
        .some(
          (work) =>
            Predicate.isTagged(work, "Fetch") ||
            (Predicate.isTagged(work, "Command") && work.name.startsWith("forkdeck/"))
        )
    ) {
      yield* Effect.yieldNow
      yield* TestHost.settle
    }
  })

export const appAt = (url: string, flush?: TestHost.Flush) =>
  Layer.mergeAll(Router.memory({ routes: AppRoutes, url }), SoundEngine.layerNoop).pipe(
    Layer.provideMerge(TestHost.layer(flush === undefined ? undefined : { flush })),
    Layer.merge(DeckVm.layerInline)
  )

export const required = <A>(value: A | null | undefined): A => {
  if (value === undefined || value === null) {
    throw new Error("Required state is missing")
  }

  return value
}

const encodeModel = Schema.encodeUnknownSync(AppModelSchema)

const decodeModel = Schema.decodeSync(AppModelSchema)

export const restoredModel = (model: AppModel, props: { readonly route: AppRoute }): AppModel => {
  const { restore } = AppNoDeps.definition

  if (!Predicate.isFunction(restore)) {
    throw new TypeError("ForkDeck has no restore function")
  }

  return decodeModel(encodeModel(restore(model, props)))
}
