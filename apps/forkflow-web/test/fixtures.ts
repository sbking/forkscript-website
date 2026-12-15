import { Command, Component, Router } from "@effect/ui"
import type { HtmlScene } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import type { Steps } from "@effect/ui/testing"
import { Deferred, Effect, Layer, Option, Schema, Predicate } from "effect"
import { AsyncResult } from "effect/reactivity"

import { ForkflowWebMcp } from "#components/forkflow-webmcp"
import { FlowVmError, InvalidSaveTokenError, NodeIdSchema } from "#domain/flow"
import type {
  AuditReport,
  FlowFailure,
  FlowNode,
  FlowSummary,
  InitialState,
  NodeId,
  OpenedSession,
  SessionId,
  WorkflowId,
} from "#domain/flow"
import type { SealToken } from "#domain/seal-token"

import { AppCommandLayers } from "../src/app-commands.ts"
import type { DeskMessage } from "../src/app-message.ts"
import { AppModelSchema, initialModelOf } from "../src/app-state.ts"
import type { AppModel } from "../src/app-state.ts"
import { webMcpStateAt } from "../src/app-webmcp.ts"
import { AppNoDeps } from "../src/app.ts"
import { InitialWorkflowState } from "../src/queries/initial-workflow-state.ts"
import { AppRoute } from "../src/routes.ts"
import type { LocationRoute } from "../src/routes.ts"
import { DeskAudio } from "../src/services/desk-audio.ts"
import { DeskKeys } from "../src/services/desk-keys.ts"
import { FlowVm } from "../src/services/flow-vm.ts"
import type { FlowVmApi } from "../src/services/flow-vm.ts"
import { SaveLinks } from "../src/services/save-links.ts"
import type { SpawnPreview } from "../src/services/server-flow-vm.ts"

const { spawn: spawnProcess } = process.getBuiltinModule("node:child_process")

export const required = <A>(value: A | null | undefined) => Option.getOrThrow(Option.fromNullishOr(value))

export const TestServices = Layer.mergeAll(...AppCommandLayers, InitialWorkflowState.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(FlowVm.layerInline, SaveLinks.layerMemory()))
)

export const routeAt = (url: string): LocationRoute => Option.getOrThrow(AppRoute.parse(url))

export const nodeId: (id: number) => NodeId = Schema.decodeSync(NodeIdSchema)

export const initialOf = (workflowId: WorkflowId, audit = false, token: Option.Option<SealToken> = Option.none()) =>
  Effect.gen(function* runInitialOf() {
    const vm = yield* FlowVm

    return yield* Effect.orDie(vm.initial(workflowId, audit, token))
  })

export const frameOf = (node: FlowNode) => {
  if (!Predicate.isTagged(node.view, "Paused")) {
    throw new Error(`Node ${node.id} has finished`)
  }

  return node.view.frame
}

export const summaryOf = (node: FlowNode): FlowSummary => {
  if (!Predicate.isTagged(node.view, "Finished")) {
    throw new Error(`Node ${node.id} is still paused`)
  }

  return node.view.summary
}

export const stepAll = (sessionId: SessionId, from: FlowNode, choices: readonly string[]) =>
  Effect.gen(function* runStepAll() {
    const vm = yield* FlowVm
    const nodes: FlowNode[] = []
    let node = from

    for (const choice of choices) {
      node = yield* Effect.orDie(vm.step(sessionId, node.id, choice))
      nodes.push(node)
    }

    return nodes
  })

type TestContext = Layer.Success<typeof TestServices>

const isDeskCommand = (
  command: Steps.Pending<DeskMessage>["command"]
): command is Command.Issued<DeskMessage | Component.Noop, TestContext, never, "Effect"> =>
  Predicate.isTagged(command, "Effect") && command.name.startsWith("forkflow/")

export const settle = (steps: Steps.Steps<typeof AppNoDeps>, definition: Command.Definition.Any) =>
  Effect.gen(function* settleCommand() {
    const name = Command.nameOf(definition)
    const entry = steps.pending.find((pending) => pending.status === "running" && pending.command.name === name)

    if (entry === undefined) {
      return yield* Effect.die(
        new Error(`No running ${name}; pending: ${steps.pending.map((pending) => pending.command.name).join(", ")}`)
      )
    }

    const { command } = entry

    if (!isDeskCommand(command)) {
      return yield* Effect.die(new Error(`${name} is not a desk Effect Command`))
    }

    const result = yield* command.effect
    steps.resolve(definition, result)

    return result
  })

export const expectDeskMounts = (scene: HtmlScene.Steps<typeof AppNoDeps>, route: LocationRoute) => {
  scene
    .expectMount(ForkflowWebMcp({ state: webMcpStateAt(initialModelOf(route), AsyncResult.initial(true)) }))
    .expectMount(DeskAudio({ muted: false, frozen: 0, wakes: 0, verified: null }))
    .expectMount(DeskKeys({}))
}

export const pushedRoute = (s: Steps.Steps<typeof AppNoDeps>) => {
  const args = s.pending.find((entry) => entry.command.name === Command.nameOf(Router.Push))?.command.args

  return Predicate.hasProperty(args, "route") ? args.route : undefined
}

export const { noop } = Component

const notWarmed = (key: string) => new FlowVmError({ message: `The test didn't warm ${key}` })

export const warmFlowVm = (warm: Effect.Effect<void, FlowFailure, FlowVm>): Layer.Layer<FlowVm, FlowFailure> =>
  Layer.effect(
    FlowVm,
    Effect.gen(function* runWarmFlowVm() {
      const inline = yield* FlowVm
      const state = { warming: true }

      const memo = <A, E>(answers: Map<string, A>, key: string, run: Effect.Effect<A, E>, cold: (key: string) => E) =>
        Effect.suspend((): Effect.Effect<A, E> => {
          const known = answers.get(key)

          if (known !== undefined) {
            return Effect.succeed(known)
          }

          if (!state.warming) {
            return Effect.fail(cold(key))
          }

          return Effect.tap(run, (answer) => Effect.sync(() => answers.set(key, answer)))
        })

      const initials = new Map<string, InitialState>()
      const sessions = new Map<string, OpenedSession>()
      const steps = new Map<string, FlowNode>()
      const walks = new Map<string, readonly (readonly FlowNode[])[]>()
      const seals = new Map<string, SealToken>()
      const audits = new Map<string, AuditReport>()
      const wakes = new Map<string, OpenedSession>()

      const vm: FlowVmApi = {
        initial: (workflowId, audit, token) =>
          memo(
            initials,
            `initial ${workflowId} ${audit} ${Option.getOrElse(token, () => "-")}`,
            inline.initial(workflowId, audit, token),
            notWarmed
          ),
        openSession: (workflowId, token) =>
          memo(
            sessions,
            `open ${workflowId} ${Option.getOrElse(token, () => "-")}`,
            inline.openSession(workflowId, token),
            notWarmed
          ),
        wake: (token, hint) =>
          memo(
            wakes,
            `wake ${token}`,
            inline.wake(token, hint),
            (key) => new InvalidSaveTokenError({ message: `The test didn't warm ${key}` })
          ),
        step: (sessionId, from, choice) =>
          memo(steps, `step ${sessionId} ${from} ${choice}`, inline.step(sessionId, from, choice), notWarmed),
        walk: (sessionId, from, paths) =>
          memo(
            walks,
            `walk ${sessionId} ${from} ${JSON.stringify(paths)}`,
            inline.walk(sessionId, from, paths),
            notWarmed
          ),
        seal: (sessionId, id) => memo(seals, `seal ${sessionId} ${id}`, inline.seal(sessionId, id), notWarmed),
        audit: (sessionId, id) => memo(audits, `audit ${sessionId} ${id}`, inline.audit(sessionId, id), notWarmed),
        closeSession: () => Effect.void,
      }

      yield* Effect.provideService(warm, FlowVm, vm)
      state.warming = false

      return vm
    })
  ).pipe(Layer.provide(FlowVm.layerInline))

export const appWith = (
  url: string,
  vm: Layer.Layer<FlowVm, FlowFailure>,
  options?: { readonly flush?: TestHost.Flush; readonly hash?: string }
) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), vm, SaveLinks.layerMemory(options?.hash ?? "")).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

export const appAt = (
  url: string,
  warm: Effect.Effect<void, FlowFailure, FlowVm>,
  options?: { readonly flush?: TestHost.Flush; readonly hash?: string }
) => appWith(url, warmFlowVm(warm), options)

const encodeModel = Schema.encodeUnknownSync(AppModelSchema)

const decodeModel = Schema.decodeUnknownSync(AppModelSchema)

export const restoredModel = (model: AppModel, props: { readonly route: LocationRoute }): AppModel => {
  const { restore } = AppNoDeps.definition

  if (!Predicate.isFunction(restore)) {
    throw new TypeError("ForkFlow has no restore function")
  }

  return decodeModel(encodeModel(restore(model, props)))
}

export interface SpawnLog {
  spawns: number
  live: number
  peak: number

  readonly exits: {
    readonly index: number
    readonly code: number | null
    readonly signal: NodeJS.Signals | null
  }[]

  readonly exitedBeforeSpawn: number[]

  readonly stdoutBytes: number[]

  readonly firstSpawn: Effect.Effect<void>
  readonly firstExit: Effect.Effect<void>
}

export const watchedSpawn = (fakes: readonly (string | undefined)[] = []) => {
  const started: Deferred.Deferred<void> = Deferred.makeUnsafe()
  const exited: Deferred.Deferred<void> = Deferred.makeUnsafe()

  const log: SpawnLog = {
    spawns: 0,
    live: 0,
    peak: 0,
    exits: [],
    exitedBeforeSpawn: [],
    stdoutBytes: [],
    firstSpawn: Deferred.await(started),
    firstExit: Deferred.await(exited),
  }

  const spawn: SpawnPreview = (command, args, options) => {
    const index = log.spawns
    log.spawns += 1
    const fake = fakes[index]
    const child = spawnProcess(command, fake === undefined ? args : [...args.slice(0, 1), "-e", fake], options)
    log.exitedBeforeSpawn.push(log.exits.length)
    log.live += 1
    log.peak = Math.max(log.peak, log.live)
    log.stdoutBytes.push(0)
    child.stdout?.on("data", (chunk: Buffer) => {
      log.stdoutBytes[index] = (log.stdoutBytes[index] ?? 0) + chunk.byteLength
    })
    child.once("exit", (code, signal) => {
      log.live -= 1
      log.exits.push({ index, code, signal })
      Deferred.doneUnsafe(exited, Effect.void)
    })
    Deferred.doneUnsafe(started, Effect.void)

    return child
  }

  return { spawn, log }
}

export const FakePreview = {
  hang: "setInterval(() => {}, 1000)",

  crash: "process.exit(3)",

  exhaustHeap: "const kept = []; for (;;) kept.push(new Array(1e5).fill(Math.random()))",

  flood: "process.stdout.write('x'.repeat(4 * 1024 * 1024)); setInterval(() => {}, 1000)",
} as const
