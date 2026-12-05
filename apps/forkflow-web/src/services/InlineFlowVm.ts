/**
 * The ForkFlow VM in this thread, over `@forkscript-website/forkscript-runtime`'s guest sessions: the server render, the
 * tests, the browser's fallback and the Web Worker all run this one implementation.
 *
 * - The workflow unit (`workflowUnitProgram`) runs a workflow's intake once, pauses at its first `wf.ask(...)`, and
 *   seals that root continuation into a `FRKSEAL1` token.
 * - A session is one run of the driver program (`driverProgram`) that wakes a token and holds every paused
 *   continuation by node id. The host keeps the timeline beside it; every operation that reads host state, exchanges
 *   with the driver and commits the reply does so inside one `GuestSession.transaction`, so two steps never allocate
 *   the same node id.
 */
import {
  type GuestSession,
  type GuestSessionEndedError,
  makeGuestRuntime,
  makeGuestSession,
  type VmError,
} from "@forkscript-website/forkscript-runtime"
import { Cause, Duration, Effect, Exit, Option, Schema, Scope } from "effect"

import {
  type AuditReport,
  type FlowFailure,
  type FlowNode,
  FlowVmError,
  GuestAudit,
  type InitialState,
  InvalidSaveTokenError,
  NodeId,
  NodeView,
  type OpenedSession,
  SessionId,
  type WorkflowId,
  WorkflowIds,
} from "../domain/Flow.ts"
import { SealToken } from "../domain/SealToken.ts"
import { driverProgram, workflowUnitProgram } from "../guest/workflow.guest.bundle.ts"
import type { GuestCommand } from "../guest/workflow.guest.ts"
import type { FlowVmApi } from "./FlowVm.ts"

/**
 * The secret that seals ForkFlow's continuations. It is public on purpose: any ForkFlow VM can wake any save link, so
 * a `FRKSEAL1` envelope proves only that a ForkFlow VM wrote it. Keep privileged host APIs out of the workflow VM: its
 * only host functions are `exchange` and `cancelled`.
 */
export const ContinuationKey = "ForkFlow / public demo / workflows v1"

/** How long and how much one driver run may take. */
interface Budget {
  readonly timeout: Duration.Input
  readonly maxOutputBytes: number
}

/** A live session the page drives: long, since a visitor may leave a tab open. */
const SessionBudget: Budget = { timeout: Duration.minutes(30), maxOutputBytes: 4 * 1024 * 1024 }
/** A peek (the server render's first pause, a `?save=` it wakes, and an audit): seconds, not minutes. */
const PeekBudget: Budget = { timeout: Duration.seconds(15), maxOutputBytes: 4 * 1024 * 1024 }
/** Running a workflow's intake to its first pause and sealing it. */
const SealRootBudget = Duration.seconds(30)

// ---------------------------------------------------------------------------------------------------------------
// Guest replies
// ---------------------------------------------------------------------------------------------------------------

const SealReply = Schema.Struct({ token: SealToken })
const ErrorReply = Schema.Struct({ error: Schema.String })
const isErrorReply = Schema.is(ErrorReply)

const decodeReply = <S extends Schema.Decoder<unknown>>(schema: S, reply: unknown) =>
  isErrorReply(reply)
    ? Effect.fail(new FlowVmError({ message: reply.error }))
    : Schema.decodeUnknownEffect(schema)(reply).pipe(
        Effect.mapError(
          (error) => new FlowVmError({ message: `The VM answered outside its protocol: ${error.message}` })
        )
      )

const vmFailure = (error: VmError | GuestSessionEndedError): FlowVmError => new FlowVmError({ message: error.message })

/** A wake's VM failure, in the words a visitor reads. */
const wakeFailure = (message: string): string =>
  /different workflow/.test(message)
    ? "That save was sealed in a different workflow"
    : /seal|authenticat|snapshot|continuation|MAC|tag/i.test(message)
      ? "The save is damaged or was sealed by another VM"
      : message

/** A guest audit with the host's wall-clock time. */
export const timedAudit = (workflowId: WorkflowId, audit: GuestAudit, elapsed: Duration.Duration): AuditReport => ({
  workflowId,
  paths: audit.paths,
  invariants: audit.invariants,
  minIndex: audit.minIndex,
  maxIndex: audit.maxIndex,
  intakeRuns: audit.intakeRuns,
  stats: audit.stats,
  durationMs: Math.round(Duration.toMillis(elapsed) * 10) / 10,
})

const rootNode = (view: NodeView): FlowNode => ({ id: NodeId.make(0), parentId: null, askId: null, choice: null, view })

// ---------------------------------------------------------------------------------------------------------------
// Drivers
// ---------------------------------------------------------------------------------------------------------------

/** One running driver: its guest session, its workflow and its root node. */
interface Driver {
  readonly session: GuestSession<GuestCommand>
  readonly workflowId: WorkflowId
  readonly root: FlowNode
  readonly woken: boolean
}

/** A registered session: its driver, the timeline the host committed, and the Scope that owns it. */
interface InlineSession extends Driver {
  readonly nodes: Map<NodeId, FlowNode>
  readonly edges: Map<string, NodeId>
  readonly scope: Scope.Closeable
}

const auditFrom = (
  exchangeCancellable: (command: GuestCommand) => Effect.Effect<unknown, GuestSessionEndedError>,
  workflowId: WorkflowId,
  nodeId: NodeId
) =>
  exchangeCancellable({ op: "audit", id: nodeId }).pipe(
    Effect.mapError(vmFailure),
    Effect.flatMap((reply) => decodeReply(GuestAudit, reply)),
    Effect.timed,
    Effect.map(([elapsed, audit]) => timedAudit(workflowId, audit, elapsed))
  )

/**
 * The ForkFlow VM in this thread, for the Layer's Scope: sessions are child scopes of it, and closing it closes them.
 * The Web Worker runs this same implementation.
 */
export const makeInlineFlowVm: Effect.Effect<FlowVmApi, never, Scope.Scope> = Effect.gen(function* () {
  const layerScope = yield* Effect.scope
  const sessions = new Map<SessionId, InlineSession>()
  // Each workflow's sealed root, made once per VM: every session of a workflow wakes the same intake.
  const roots = new Map<WorkflowId, SealToken>()
  const counter = { sessions: 0 }

  const sealRoot = (workflowId: WorkflowId) =>
    Effect.suspend(() => {
      const known = roots.get(workflowId)
      if (known !== undefined) return Effect.succeed(known)
      return makeGuestRuntime({ continuationKey: ContinuationKey, timeout: SealRootBudget })
        .execute(workflowUnitProgram, { bindings: { workflowId } })
        .pipe(
          Effect.mapError(vmFailure),
          Effect.flatMap((token) => decodeReply(SealToken, token)),
          Effect.tap((token) => Effect.sync(() => roots.set(workflowId, token))),
          Effect.withSpan("FlowVm.sealRoot", { attributes: { workflowId } })
        )
    })

  /**
   * Starts a driver in the current Scope: the workflow's sealed root, or the continuation `token` names, woken and
   * checked against the workflow. A token that doesn't wake for this workflow fails with `InvalidSaveTokenError`.
   */
  const startDriver = Effect.fnUntraced(function* (
    workflowId: WorkflowId,
    token: Option.Option<SealToken>,
    budget: Budget
  ) {
    const woken = Option.isSome(token)
    const rootToken = Option.isSome(token) ? token.value : yield* sealRoot(workflowId)
    const session = yield* makeGuestSession<GuestCommand>({
      program: driverProgram,
      bindings: { workflowId, token: rootToken },
      continuationKey: ContinuationKey,
      timeout: budget.timeout,
      maxOutputBytes: budget.maxOutputBytes,
      closeCommand: { op: "close" },
    }).pipe(
      Effect.mapError((error): FlowFailure =>
        woken ? new InvalidSaveTokenError({ message: wakeFailure(error.message) }) : vmFailure(error)
      )
    )
    const view = yield* decodeReply(NodeView, session.greeting)
    return { session, workflowId, root: rootNode(view), woken } satisfies Driver
  })

  const sessionOf = (sessionId: SessionId) =>
    Effect.suspend(() => Effect.fromOption(Option.fromNullishOr(sessions.get(sessionId)))).pipe(
      Effect.mapError(() => new FlowVmError({ message: `Session ${sessionId} is closed` }))
    )

  const openSession = Effect.fn("FlowVm.openSession")(function* (
    workflowId: WorkflowId,
    token: Option.Option<SealToken>
  ) {
    // The session's Scope is provisional until it's registered: any failure or interruption before then closes it.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const scope = yield* Scope.fork(layerScope)
        const driver = yield* restore(startDriver(workflowId, token, SessionBudget)).pipe(
          Scope.provide(scope),
          Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : Scope.close(scope, exit)))
        )
        const sessionId = SessionId.make(`flow-${++counter.sessions}`)
        sessions.set(sessionId, {
          ...driver,
          nodes: new Map([[driver.root.id, driver.root]]),
          edges: new Map(),
          scope,
        })
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => sessions.delete(sessionId))
        )
        return { sessionId, workflowId, root: driver.root, woken: driver.woken } satisfies OpenedSession
      })
    )
  })

  const wake = Effect.fn("FlowVm.wake")(function* (token: SealToken, hint: Option.Option<WorkflowId>) {
    const candidates = Option.match(hint, {
      onNone: () => WorkflowIds,
      onSome: (first) => [first, ...WorkflowIds.filter((id) => id !== first)],
    })
    let failure = "The save didn't wake in any workflow"
    for (const workflowId of candidates) {
      const opened = yield* Effect.exit(openSession(workflowId, Option.some(token)))
      if (Exit.isSuccess(opened)) return opened.value
      const error = Cause.findErrorOption(opened.cause)
      if (Option.isSome(error) && !/different workflow/.test(error.value.message)) failure = error.value.message
    }
    return yield* new InvalidSaveTokenError({ message: failure })
  })

  const step = Effect.fn("FlowVm.step")(function* (sessionId: SessionId, from: NodeId, choice: string) {
    const entry = yield* sessionOf(sessionId)
    // Lookup, id allocation, the exchange and the commit hold the session's permit together.
    return yield* entry.session.transaction(({ exchange }) =>
      Effect.gen(function* () {
        const parent = entry.nodes.get(from)
        if (parent === undefined) return yield* new FlowVmError({ message: "Unknown timeline node" })
        if (parent.view._tag !== "Paused") return yield* new FlowVmError({ message: "That workflow has finished" })
        const askId = parent.view.frame.askId
        if (!parent.view.frame.options.includes(choice)) {
          return yield* new FlowVmError({ message: `"${choice}" isn't an option of ${askId}` })
        }
        const edge = `${from}:${choice}`
        const known = entry.edges.get(edge)
        const knownNode = known === undefined ? undefined : entry.nodes.get(known)
        if (knownNode !== undefined) return knownNode
        const child = NodeId.make(entry.nodes.size)
        // Uninterruptible from the guest's write to the host's: once the driver holds `child`, so does the host.
        return yield* Effect.uninterruptible(
          exchange({ op: "step", id: from, child, choice }).pipe(
            Effect.mapError(vmFailure),
            Effect.flatMap((reply) => decodeReply(NodeView, reply)),
            Effect.map((view) => {
              const node: FlowNode = { id: child, parentId: from, askId, choice, view }
              entry.nodes.set(child, node)
              entry.edges.set(edge, child)
              return node
            })
          )
        )
      })
    )
  })

  const walk = Effect.fn("FlowVm.walk")(function* (
    sessionId: SessionId,
    from: NodeId,
    paths: ReadonlyArray<ReadonlyArray<string>>
  ) {
    const walked: Array<ReadonlyArray<FlowNode>> = []
    for (const path of paths) {
      const nodes: Array<FlowNode> = []
      let cursor = from
      for (const choice of path) {
        const node = yield* step(sessionId, cursor, choice)
        nodes.push(node)
        cursor = node.id
      }
      walked.push(nodes)
    }
    return walked
  })

  const seal = Effect.fn("FlowVm.seal")(function* (sessionId: SessionId, nodeId: NodeId) {
    const entry = yield* sessionOf(sessionId)
    return yield* entry.session.transaction(({ exchange }) => {
      const node = entry.nodes.get(nodeId)
      return node === undefined || node.view._tag !== "Paused"
        ? Effect.fail(new FlowVmError({ message: "Only a paused decision can be sealed" }))
        : exchange({ op: "seal", id: nodeId }).pipe(
            Effect.mapError(vmFailure),
            Effect.flatMap((reply) => decodeReply(SealReply, reply)),
            Effect.map((reply) => reply.token)
          )
    })
  })

  const audit = Effect.fn("FlowVm.audit")(function* (sessionId: SessionId, nodeId: NodeId) {
    const entry = yield* sessionOf(sessionId)
    return yield* entry.session.transaction(({ exchangeCancellable }) =>
      entry.nodes.has(nodeId)
        ? auditFrom(exchangeCancellable, entry.workflowId, nodeId)
        : Effect.fail(new FlowVmError({ message: "Unknown timeline node" }))
    )
  })

  // A temporary driver lives exactly as long as the call: `Effect.scoped` closes it on success, failure and
  // interruption alike, and it's never registered, so nothing else can reach it.
  const initial = Effect.fn("FlowVm.initial")(function* (
    workflowId: WorkflowId,
    withAudit: boolean,
    token: Option.Option<SealToken>
  ) {
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const driver = yield* startDriver(workflowId, token, PeekBudget)
        const report = withAudit
          ? yield* driver.session.transaction(({ exchangeCancellable }) =>
              auditFrom(exchangeCancellable, workflowId, driver.root.id)
            )
          : null
        return { workflowId, root: driver.root, woken: driver.woken, audit: report } satisfies InitialState
      })
    )
  })

  const closeSession = (sessionId: SessionId) =>
    Effect.suspend(() => {
      const entry = sessions.get(sessionId)
      return entry === undefined ? Effect.void : Scope.close(entry.scope, Exit.void)
    }).pipe(Effect.withSpan("FlowVm.closeSession"))

  return { initial, openSession, wake, step, walk, seal, audit, closeSession } satisfies FlowVmApi
})
