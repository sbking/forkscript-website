/**
 * The operations the page and the ForkFlow VM's Web Worker share, over `@forkscript-website/forkscript-runtime`'s
 * `WorkerChannel`: every payload, answer and failure is encoded and decoded with these Schemas on both ends.
 */
import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

import {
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
import { SealToken } from "../domain/SealToken.ts"

export const FlowProtocol = makeWorkerProtocol({
  Initial: {
    payload: Schema.Struct({ workflowId: WorkflowId, audit: Schema.Boolean, token: Schema.NullOr(SealToken) }),
    success: InitialState,
    error: FlowFailure,
  },
  Open: {
    payload: Schema.Struct({ workflowId: WorkflowId, token: Schema.NullOr(SealToken) }),
    success: OpenedSession,
    error: FlowFailure,
  },
  Wake: {
    payload: Schema.Struct({ token: SealToken, hint: Schema.NullOr(WorkflowId) }),
    success: OpenedSession,
    error: InvalidSaveTokenError,
  },
  Step: {
    payload: Schema.Struct({ sessionId: SessionId, from: NodeId, choice: Schema.String }),
    success: FlowNode,
    error: FlowVmError,
  },
  Walk: {
    payload: Schema.Struct({ sessionId: SessionId, from: NodeId, paths: Schema.Array(Schema.Array(Schema.String)) }),
    success: Schema.Array(Schema.Array(FlowNode)),
    error: FlowVmError,
  },
  Seal: { payload: Schema.Struct({ sessionId: SessionId, nodeId: NodeId }), success: SealToken, error: FlowVmError },
  Audit: { payload: Schema.Struct({ sessionId: SessionId, nodeId: NodeId }), success: AuditReport, error: FlowVmError },
  Close: { payload: Schema.Struct({ sessionId: SessionId }), success: Schema.Null },
})
export type FlowProtocol = typeof FlowProtocol
