import { makeGuestRuntime, makeGuestSession } from "@forkscript-website/forkscript-runtime"
import type { GuestSession, GuestSessionEndedError, VmError } from "@forkscript-website/forkscript-runtime"
import { Duration, Effect, Option, Schema } from "effect"
import type { Scope } from "effect"

import { FlowVmError, GuestAuditSchema, InvalidSaveTokenError, NodeIdSchema, NodeViewSchema } from "../domain/flow.ts"
import type { AuditReport, FlowFailure, FlowNode, GuestAudit, NodeId, NodeView, WorkflowId } from "../domain/flow.ts"
import { SealTokenSchema } from "../domain/seal-token.ts"
import type { SealToken } from "../domain/seal-token.ts"
import { driverProgram, workflowUnitProgram } from "../guest/workflow.guest.bundle.ts"
import type { GuestCommand } from "../guest/workflow.guest.ts"

export const ContinuationKey = "ForkFlow / public demo / workflows v1"

interface Budget {
  readonly timeout: Duration.Input
  readonly maxOutputBytes: number
}

export const SessionBudget: Budget = { timeout: Duration.minutes(30), maxOutputBytes: 4 * 1024 * 1024 }

export const PeekBudget: Budget = { timeout: Duration.seconds(15), maxOutputBytes: 4 * 1024 * 1024 }

const SealRootBudget = Duration.seconds(30)

export const SealReply = Schema.Struct({ token: SealTokenSchema })

const ErrorReply = Schema.Struct({ error: Schema.String })

const isErrorReply = Schema.is(ErrorReply)

export const decodeReply = <S extends Schema.Decoder<unknown>>(
  schema: S,
  reply: GuestSession<GuestCommand>["greeting"]
) =>
  isErrorReply(reply)
    ? Effect.fail(new FlowVmError({ message: reply.error }))
    : Schema.decodeUnknownEffect(schema)(reply).pipe(
        Effect.mapError(
          (cause) => new FlowVmError({ message: `The VM answered outside its protocol: ${cause.message}` })
        )
      )

export const vmFailure = (error: VmError | GuestSessionEndedError): FlowVmError =>
  new FlowVmError({ message: error.message })

const wakeFailure = (message: string): string => {
  if (message.includes("different workflow")) {
    return "That save was sealed in a different workflow"
  }

  return /seal|authenticat|snapshot|continuation|MAC|tag/iu.test(message)
    ? "The save is damaged or was sealed by another VM"
    : message
}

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

const rootNode = (view: NodeView): FlowNode => ({
  id: NodeIdSchema.make(0),
  parentId: null,
  askId: null,
  choice: null,
  view,
})

interface Driver {
  readonly session: GuestSession<GuestCommand>
  readonly workflowId: WorkflowId
  readonly root: FlowNode
  readonly rootToken: SealToken
  readonly woken: boolean
}

export interface InlineSession extends Driver {
  readonly nodes: Map<NodeId, FlowNode>
  readonly edges: Map<string, NodeId>
  readonly scope: Scope.Closeable
}

export const auditFrom = (
  exchangeCancellable: (command: GuestCommand) => Effect.Effect<unknown, GuestSessionEndedError>,
  workflowId: WorkflowId,
  nodeId: NodeId
) =>
  exchangeCancellable({ op: "audit", id: nodeId }).pipe(
    Effect.mapError(vmFailure),
    Effect.flatMap((reply) => decodeReply(GuestAuditSchema, reply)),
    Effect.timed,
    Effect.map(([elapsed, audit]) => timedAudit(workflowId, audit, elapsed))
  )

export const driverFor = (roots: Map<WorkflowId, SealToken>) => {
  const sealRoot = (workflowId: WorkflowId) =>
    Effect.suspend(() => {
      const known = roots.get(workflowId)

      if (known !== undefined) {
        return Effect.succeed(known)
      }

      return makeGuestRuntime({ continuationKey: ContinuationKey, timeout: SealRootBudget })
        .execute(workflowUnitProgram, { bindings: { workflowId } })
        .pipe(
          Effect.mapError(vmFailure),
          Effect.flatMap((token) => decodeReply(SealTokenSchema, token)),
          Effect.tap((token) => Effect.sync(() => roots.set(workflowId, token))),
          Effect.withSpan("FlowVm.sealRoot", { attributes: { workflowId } })
        )
    })

  return Effect.fnUntraced(function* runStartDriver(
    workflowId: WorkflowId,
    token: Option.Option<SealToken>,
    budget: Budget,
    seed: Option.Option<SealToken> = Option.none()
  ) {
    const woken = Option.isSome(token)
    const seeded = !woken && Option.isSome(seed) ? seed.value : undefined

    if (seeded !== undefined) {
      roots.set(workflowId, seeded)
    }

    const rootToken = Option.isSome(token) ? token.value : (seeded ?? (yield* sealRoot(workflowId)))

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

    const view = yield* decodeReply(NodeViewSchema, session.greeting)

    return { session, workflowId, root: rootNode(view), rootToken, woken } satisfies Driver
  })
}
