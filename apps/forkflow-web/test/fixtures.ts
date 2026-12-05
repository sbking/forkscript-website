import { spawn as spawnProcess } from "node:child_process"

/** The services the tests run with, and helpers that answer a story's pending Commands with their real work. */
import { Command, Component, Router } from "@effect/ui"
import { type Steps, TestHost } from "@effect/ui/testing"
import { Effect, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import { ForkflowWebMcp } from "#components/forkflow-webmcp"
import {
  type AuditReport,
  type FlowFailure,
  type FlowNode,
  FlowVmError,
  type InitialState,
  InvalidSaveTokenError,
  NodeId,
  type OpenedSession,
  type SessionId,
  type WorkflowId,
} from "#domain/Flow"
import type { SealToken } from "#domain/SealToken"

import { AppCommandLayers, AppModel, AppNoDeps, initialModelOf, webMcpStateAt } from "../src/App.ts"
import { InitialWorkflowState } from "../src/queries/InitialWorkflowState.ts"
import { AppRoute } from "../src/routes.ts"
import { FlowVm, type FlowVmApi } from "../src/services/FlowVm.ts"
import { SaveLinks } from "../src/services/SaveLinks.ts"
import type { SpawnPreview } from "../src/services/ServerFlowVm.ts"

/** Every Command and query implementation over the inline VM, as `entry.server.ts` provides it. */
export const TestServices = Layer.mergeAll(...AppCommandLayers, InitialWorkflowState.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(FlowVm.layerInline, SaveLinks.layerMemory()))
)

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoute.parse(url))

export const nodeId: (id: number) => NodeId = Schema.decodeSync(NodeId)

/** What the `initial` query loads for a workflow. */
export const initialOf = (workflowId: WorkflowId, audit = false, token: Option.Option<SealToken> = Option.none()) =>
  Effect.gen(function* () {
    const vm = yield* FlowVm
    return yield* Effect.orDie(vm.initial(workflowId, audit, token))
  })

/** The frame of a paused node; fails the test on a finished one. */
export const frameOf = (node: FlowNode) => {
  if (node.view._tag !== "Paused") throw new Error(`Node ${node.id} has finished`)
  return node.view.frame
}

/** Steps `choices` one after another from `from`; returns every node it reached. */
export const stepAll = (sessionId: SessionId, from: FlowNode, choices: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const vm = yield* FlowVm
    const nodes: Array<FlowNode> = []
    let node = from
    for (const choice of choices) {
      node = yield* Effect.orDie(vm.step(sessionId, node.id, choice))
      nodes.push(node)
    }
    return nodes
  })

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

/**
 * The browser agent's WebMCP mount as the page first renders `route`, before the `initial` query loads: a scene starts
 * it at `make` and acknowledges it running there, since a scene keeps no Model to read it back from.
 */
export const webMcpMountAt = (route: AppRoute) =>
  ForkflowWebMcp({ state: webMcpStateAt(initialModelOf(route), AsyncResult.initial(true)) })

/** The silent `Component.noop` a silent Command resolves with. */
export const noop = Component.noop

// ---------------------------------------------------------------------------------------------------------------
// A warmed VM, for Plays and server renders
// ---------------------------------------------------------------------------------------------------------------

/**
 * The inline VM behind a memo, for tests that settle on `TestHost`: a settle waits a few quiet macrotasks for a
 * Command, not for the VM's real-time slices. While the Layer builds, `warm` makes the calls the test's App will make,
 * against this VM; afterwards each of them answers at once with what the real VM answered, and a call nobody warmed
 * fails with a `FlowVmError` naming it (the page shows it as its notice). `closeSession` keeps the session, so a route
 * that comes back gets the same one; the Layer's Scope closes them all.
 */
export const warmFlowVm = (warm: Effect.Effect<void, FlowFailure, FlowVm>): Layer.Layer<FlowVm, FlowFailure> =>
  Layer.effect(
    FlowVm,
    Effect.gen(function* () {
      const inline = yield* FlowVm
      const state = { warming: true }
      const memo = <A, E>(answers: Map<string, A>, key: string, run: Effect.Effect<A, E>, cold: (key: string) => E) =>
        Effect.suspend((): Effect.Effect<A, E> => {
          const known = answers.get(key)
          if (known !== undefined) return Effect.succeed(known)
          if (!state.warming) return Effect.fail(cold(key))
          return Effect.tap(run, (answer) => Effect.sync(() => answers.set(key, answer)))
        })
      const notWarmed = (key: string) => new FlowVmError({ message: `The test didn't warm ${key}` })
      const initials = new Map<string, InitialState>()
      const sessions = new Map<string, OpenedSession>()
      const steps = new Map<string, FlowNode>()
      const walks = new Map<string, ReadonlyArray<ReadonlyArray<FlowNode>>>()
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
        seal: (sessionId, nodeId) =>
          memo(seals, `seal ${sessionId} ${nodeId}`, inline.seal(sessionId, nodeId), notWarmed),
        audit: (sessionId, nodeId) =>
          memo(audits, `audit ${sessionId} ${nodeId}`, inline.audit(sessionId, nodeId), notWarmed),
        closeSession: () => Effect.void,
      }
      yield* Effect.provideService(warm, FlowVm, vm)
      state.warming = false
      return vm
    })
  ).pipe(Layer.provide(FlowVm.layerInline))

/** What `entry.client.ts` provides, in memory: a Router at `url`, `vm` and save links, over `TestHost`. */
export const appWith = (
  url: string,
  vm: Layer.Layer<FlowVm, FlowFailure>,
  options?: { readonly flush?: TestHost.Flush; readonly hash?: string }
) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), vm, SaveLinks.layerMemory(options?.hash ?? "")).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

/** `appWith` a VM warmed with `warm`. */
export const appAt = (
  url: string,
  warm: Effect.Effect<void, FlowFailure, FlowVm>,
  options?: { readonly flush?: TestHost.Flush; readonly hash?: string }
) => appWith(url, warmFlowVm(warm), options)

const encodeModel = Schema.encodeUnknownSync(AppModel)
const decodeModel = Schema.decodeUnknownSync(AppModel)

/** The Model history saves for `model`: its `restore`, round-tripped through the Model Schema as `history.state` is. */
export const restoredModel = (model: AppModel, props: { readonly route: AppRoute }): AppModel => {
  const restore = AppNoDeps.definition.restore
  if (typeof restore !== "function") throw new Error("ForkFlow has no restore function")
  return decodeModel(encodeModel(restore(model, props)))
}

// ---------------------------------------------------------------------------------------------------------------
// Watching the server's ?save= preview processes
// ---------------------------------------------------------------------------------------------------------------

/** What a watched `spawn` saw of the preview processes it started. */
export interface SpawnLog {
  spawns: number
  live: number
  peak: number
  /** Every process's exit, in order. */
  readonly exits: Array<{
    readonly index: number
    readonly code: number | null
    readonly signal: NodeJS.Signals | null
  }>
  /** For each process, how many had already exited when it started. */
  readonly exitedBeforeSpawn: Array<number>
  /** The bytes each process wrote to its stdout. */
  readonly stdoutBytes: Array<number>
  /** Resolves when the first process has started. */
  readonly firstSpawn: Promise<void>
}

/**
 * A `spawn` for `makeServerFlowVm` that records every preview process. `fakes[i]`, when given, is an inline script
 * that runs instead of the i-th process's preview module, under the same heap cap.
 */
export const watchedSpawn = (fakes: ReadonlyArray<string | undefined> = []) => {
  let started!: () => void
  const log: SpawnLog = {
    spawns: 0,
    live: 0,
    peak: 0,
    exits: [],
    exitedBeforeSpawn: [],
    stdoutBytes: [],
    firstSpawn: new Promise<void>((resolve) => {
      started = resolve
    }),
  }
  const spawn: SpawnPreview = (command, args, options) => {
    const index = log.spawns++
    const fake = fakes[index]
    const child = spawnProcess(command, fake === undefined ? args : [...args.slice(0, 1), "-e", fake], options)
    log.exitedBeforeSpawn.push(log.exits.length)
    log.live++
    log.peak = Math.max(log.peak, log.live)
    log.stdoutBytes.push(0)
    child.stdout?.on("data", (chunk: Buffer) => {
      log.stdoutBytes[index] = (log.stdoutBytes[index] ?? 0) + chunk.byteLength
    })
    child.once("exit", (code, signal) => {
      log.live--
      log.exits.push({ index, code, signal })
    })
    started()
    return child
  }
  return { spawn, log }
}

/** Inline preview processes that misbehave: each is what a hostile continuation could make the real one do. */
export const FakePreview = {
  /** Never answers. */
  hang: "setInterval(() => {}, 1000)",
  /** Dies before answering. */
  crash: "process.exit(3)",
  /** Allocates until its capped heap runs out. */
  exhaustHeap: "const kept = []; for (;;) kept.push(new Array(1e5).fill(Math.random()))",
  /** Writes far past any reply budget, and stays alive. */
  flood: "process.stdout.write('x'.repeat(4 * 1024 * 1024)); setInterval(() => {}, 1000)",
} as const
