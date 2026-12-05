import type { WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Cause, Context, Effect, Exit, Layer, type Option, Scope } from "effect"

import type {
  AuditReport,
  FlowFailure,
  FlowNode,
  FlowVmError,
  InitialState,
  InvalidSaveTokenError,
  NodeId,
  OpenedSession,
  SessionId,
  WorkflowId,
} from "../domain/Flow.ts"
import type { SealToken } from "../domain/SealToken.ts"
import { makeInlineFlowVm } from "./InlineFlowVm.ts"
import { makeWorkerFlowVm } from "./WorkerFlowVm.ts"

/** What the ForkFlow VM offers: the shape both the inline and the Worker implementations build. */
export interface FlowVmApi {
  /**
   * A workflow's first pause (or the pause `token` wakes to) and, when `audit`, the exhaustive policy audit from the
   * workflow's start, in a guest run that ends with the call. The server renders the page from it.
   */
  readonly initial: (
    workflowId: WorkflowId,
    audit: boolean,
    token: Option.Option<SealToken>
  ) => Effect.Effect<InitialState, FlowFailure>
  /** Starts a live session: one guest run holding every paused continuation by node id. */
  readonly openSession: (
    workflowId: WorkflowId,
    token: Option.Option<SealToken>
  ) => Effect.Effect<OpenedSession, FlowFailure>
  /** Wakes a sealed continuation in a fresh session: in `hint`'s workflow, or whichever workflow it belongs to. */
  readonly wake: (
    token: SealToken,
    hint: Option.Option<WorkflowId>
  ) => Effect.Effect<OpenedSession, InvalidSaveTokenError>
  /**
   * Resumes `from`'s continuation with `choice`. The same choice from the same node returns the node it made before:
   * a jump, never a replay.
   */
  readonly step: (sessionId: SessionId, from: NodeId, choice: string) => Effect.Effect<FlowNode, FlowVmError>
  /** Steps along each path of choices from `from`, one step at a time; each path's nodes in order. */
  readonly walk: (
    sessionId: SessionId,
    from: NodeId,
    paths: ReadonlyArray<ReadonlyArray<string>>
  ) => Effect.Effect<ReadonlyArray<ReadonlyArray<FlowNode>>, FlowVmError>
  /** Seals a paused node's continuation into a portable `FRKSEAL1` token. */
  readonly seal: (sessionId: SessionId, nodeId: NodeId) => Effect.Effect<SealToken, FlowVmError>
  /** Explores every reachable path from a node by multi-shot resumes. Interrupting it stops the search in the VM. */
  readonly audit: (sessionId: SessionId, nodeId: NodeId) => Effect.Effect<AuditReport, FlowVmError>
  /** Ends a session, aborting its continuations (their `finally` blocks run). */
  readonly closeSession: (sessionId: SessionId) => Effect.Effect<void>
}

/**
 * The ForkFlow ForkScript VM. Every figure on the page comes from it: the workflows run inside the VM, a session keeps
 * each paused `wf.ask(...)` as a continuation, What-If scenarios resume copies of those continuations, and the policy
 * audit resumes every option of every pause.
 */
export class FlowVm extends Context.Service<FlowVm, FlowVmApi>()("@forkscript-website/forkflow-web/FlowVm") {
  /**
   * The VM in this thread: for the tests, browsers without module Workers, and the server render's trusted first
   * pauses. The server itself runs `ServerFlowVm.layerServer`, which moves `?save=` previews into bounded child
   * processes.
   */
  static readonly layerInline: Layer.Layer<FlowVm> = Layer.effect(FlowVm, makeInlineFlowVm)

  /**
   * The VM in a module Web Worker, so the page stays responsive while an audit runs. Falls back to the inline VM when
   * the worker can't start or doesn't answer. The worker starts in a Scope of its own, closed (terminating the
   * worker) before the fallback starts, so a fallback never leaves a worker behind.
   */
  static readonly layerWorker = (spawn: () => WorkerPort): Layer.Layer<FlowVm> =>
    Layer.effect(
      FlowVm,
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const startup = yield* Scope.fork(yield* Effect.scope)
          const started = yield* restore(makeWorkerFlowVm(spawn)).pipe(Scope.provide(startup), Effect.exit)
          if (Exit.isSuccess(started)) return started.value
          yield* Scope.close(startup, started)
          if (Cause.hasInterruptsOnly(started.cause)) return yield* Effect.interrupt
          yield* Effect.logWarning(
            "The ForkFlow VM worker is unavailable; running the VM inline",
            Cause.pretty(started.cause)
          )
          return yield* restore(makeInlineFlowVm)
        })
      )
    )
}
