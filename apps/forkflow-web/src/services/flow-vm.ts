import { Cause, Context, Effect, Exit, Layer, Option, Predicate, Scope } from "effect"

import {
  FlowVmError,
  InvalidSaveTokenError,
  NodeIdSchema,
  NodeViewSchema,
  SessionIdSchema,
  WorkflowIds,
} from "../domain/flow.ts"
import type {
  AuditReport,
  FlowFailure,
  FlowNode,
  InitialState,
  NodeId,
  OpenedSession,
  SessionId,
  WorkflowId,
} from "../domain/flow.ts"
import type { SealToken } from "../domain/seal-token.ts"
import { auditFrom, decodeReply, driverFor, PeekBudget, SealReply, SessionBudget, vmFailure } from "./inline-flow-vm.ts"
import type { InlineSession } from "./inline-flow-vm.ts"

export interface FlowVmApi {
  readonly initial: (
    workflowId: WorkflowId,
    audit: boolean,
    token: Option.Option<SealToken>
  ) => Effect.Effect<InitialState, FlowFailure>

  readonly openSession: (
    workflowId: WorkflowId,
    token: Option.Option<SealToken>,
    seed?: Option.Option<SealToken>
  ) => Effect.Effect<OpenedSession, FlowFailure>

  readonly wake: (
    token: SealToken,
    hint: Option.Option<WorkflowId>
  ) => Effect.Effect<OpenedSession, InvalidSaveTokenError>

  readonly step: (sessionId: SessionId, from: NodeId, choice: string) => Effect.Effect<FlowNode, FlowVmError>

  readonly walk: (
    sessionId: SessionId,
    from: NodeId,
    paths: readonly (readonly string[])[]
  ) => Effect.Effect<readonly (readonly FlowNode[])[], FlowVmError>

  readonly seal: (sessionId: SessionId, nodeId: NodeId) => Effect.Effect<SealToken, FlowVmError>

  readonly audit: (sessionId: SessionId, nodeId: NodeId) => Effect.Effect<AuditReport, FlowVmError>

  readonly closeSession: (sessionId: SessionId) => Effect.Effect<void>
}

const makeInlineFlowVm = (seeds?: ReadonlyMap<WorkflowId, SealToken>): Effect.Effect<FlowVmApi, never, Scope.Scope> =>
  Effect.gen(function* runMakeInlineFlowVm() {
    const layerScope = yield* Effect.scope
    const sessions = new Map<SessionId, InlineSession>()

    const startDriver = driverFor(new Map(seeds))
    const counter = { sessions: 0 }

    const sessionOf = (sessionId: SessionId) =>
      Effect.suspend(() => {
        const session = sessions.get(sessionId)

        return session === undefined
          ? Effect.fail(new FlowVmError({ message: `Session ${sessionId} is closed` }))
          : Effect.succeed(session)
      })

    const openSession = Effect.fn("FlowVm.openSession")(function* runOpenSession(
      workflowId: WorkflowId,
      token: Option.Option<SealToken>,
      seed: Option.Option<SealToken> = Option.none()
    ) {
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* acquireSession() {
          const scope = yield* Scope.fork(layerScope)

          const driver = yield* restore(startDriver(workflowId, token, SessionBudget, seed)).pipe(
            Scope.provide(scope),
            Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause)))
          )

          counter.sessions += 1
          const sessionId = SessionIdSchema.make(`flow-${counter.sessions}`)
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

    const wake = Effect.fn("FlowVm.wake")(function* runWake(token: SealToken, hint: Option.Option<WorkflowId>) {
      const candidates = Option.match(hint, {
        onNone: () => WorkflowIds,
        onSome: (first) => [first, ...WorkflowIds.filter((id) => id !== first)],
      })

      let failure = "The save didn't wake in any workflow"

      for (const workflowId of candidates) {
        const opened = yield* Effect.exit(openSession(workflowId, Option.some(token)))

        if (Exit.isSuccess(opened)) {
          return opened.value
        }

        const error = Cause.findErrorOption(opened.cause)

        if (Option.isSome(error) && !error.value.message.includes("different workflow")) {
          failure = error.value.message
        }
      }

      return yield* new InvalidSaveTokenError({ message: failure })
    })

    const step = Effect.fn("FlowVm.step")(function* runStep(sessionId: SessionId, from: NodeId, choice: string) {
      const entry = yield* sessionOf(sessionId)

      return yield* entry.session.transaction(({ exchange }) =>
        Effect.gen(function* advanceSession() {
          const parent = entry.nodes.get(from)

          if (parent === undefined) {
            return yield* new FlowVmError({ message: "Unknown timeline node" })
          }

          if (!Predicate.isTagged(parent.view, "Paused")) {
            return yield* new FlowVmError({ message: "That workflow has finished" })
          }

          const { askId } = parent.view.frame

          if (!parent.view.frame.options.includes(choice)) {
            return yield* new FlowVmError({ message: `"${choice}" isn't an option of ${askId}` })
          }

          const edge = `${from}:${choice}`
          const known = entry.edges.get(edge)
          const knownNode = known === undefined ? undefined : entry.nodes.get(known)

          if (knownNode !== undefined) {
            return knownNode
          }

          const child = NodeIdSchema.make(entry.nodes.size)

          return yield* Effect.uninterruptible(
            exchange({ op: "step", id: from, child, choice }).pipe(
              Effect.mapError(vmFailure),
              Effect.flatMap((reply) => decodeReply(NodeViewSchema, reply)),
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

    const walk = Effect.fn("FlowVm.walk")(function* runWalk(
      sessionId: SessionId,
      from: NodeId,
      paths: readonly (readonly string[])[]
    ) {
      const walked: (readonly FlowNode[])[] = []

      for (const path of paths) {
        const nodes: FlowNode[] = []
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

    const seal = Effect.fn("FlowVm.seal")(function* runSeal(sessionId: SessionId, nodeId: NodeId) {
      const entry = yield* sessionOf(sessionId)

      return yield* entry.session.transaction(({ exchange }) => {
        const node = entry.nodes.get(nodeId)

        return node === undefined || !Predicate.isTagged(node.view, "Paused")
          ? Effect.fail(new FlowVmError({ message: "Only a paused decision can be sealed" }))
          : exchange({ op: "seal", id: nodeId }).pipe(
              Effect.mapError(vmFailure),
              Effect.flatMap((reply) => decodeReply(SealReply, reply)),
              Effect.map((reply) => reply.token)
            )
      })
    })

    const audit = Effect.fn("FlowVm.audit")(function* runAudit(sessionId: SessionId, nodeId: NodeId) {
      const entry = yield* sessionOf(sessionId)

      return yield* entry.session.transaction(({ exchangeCancellable }) =>
        entry.nodes.has(nodeId)
          ? auditFrom(exchangeCancellable, entry.workflowId, nodeId)
          : Effect.fail(new FlowVmError({ message: "Unknown timeline node" }))
      )
    })

    const initial = Effect.fn("FlowVm.initial")(function* runInitial(
      workflowId: WorkflowId,
      withAudit: boolean,
      token: Option.Option<SealToken>
    ) {
      return yield* Effect.scoped(
        Effect.gen(function* previewSession() {
          const driver = yield* startDriver(workflowId, token, PeekBudget)

          const report = withAudit
            ? yield* driver.session.transaction(({ exchangeCancellable }) =>
                auditFrom(exchangeCancellable, workflowId, driver.root.id)
              )
            : null

          return {
            workflowId,
            root: driver.root,
            rootToken: driver.woken ? null : driver.rootToken,
            woken: driver.woken,
            audit: report,
          } satisfies InitialState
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

export class FlowVm extends Context.Service<FlowVm, FlowVmApi>()("@forkscript-website/forkflow-web/FlowVm") {
  static readonly layerInline: Layer.Layer<FlowVm> = Layer.effect(FlowVm, makeInlineFlowVm())

  static readonly layerInlineWithSeeds = (seeds?: ReadonlyMap<WorkflowId, SealToken>): Layer.Layer<FlowVm> =>
    Layer.effect(FlowVm, makeInlineFlowVm(seeds))
}
