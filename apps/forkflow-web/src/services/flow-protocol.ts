import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

import {
  AuditReportSchema,
  FlowFailureSchema,
  FlowNodeSchema,
  FlowVmError,
  InitialStateSchema,
  InvalidSaveTokenError,
  NodeIdSchema,
  OpenedSessionSchema,
  SessionIdSchema,
  WorkflowIdSchema,
} from "../domain/flow.ts"
import { SealTokenSchema } from "../domain/seal-token.ts"

export const FlowProtocol = makeWorkerProtocol({
  Initial: {
    payload: Schema.Struct({
      workflowId: WorkflowIdSchema,
      audit: Schema.Boolean,
      token: Schema.NullOr(SealTokenSchema),
    }),
    success: InitialStateSchema,
    error: FlowFailureSchema,
  },
  Open: {
    payload: Schema.Struct({
      workflowId: WorkflowIdSchema,
      token: Schema.NullOr(SealTokenSchema),
      seed: Schema.optionalKey(Schema.NullOr(SealTokenSchema)),
    }),
    success: OpenedSessionSchema,
    error: FlowFailureSchema,
  },
  Wake: {
    payload: Schema.Struct({ token: SealTokenSchema, hint: Schema.NullOr(WorkflowIdSchema) }),
    success: OpenedSessionSchema,
    error: InvalidSaveTokenError,
  },
  Step: {
    payload: Schema.Struct({ sessionId: SessionIdSchema, from: NodeIdSchema, choice: Schema.String }),
    success: FlowNodeSchema,
    error: FlowVmError,
  },
  Walk: {
    payload: Schema.Struct({
      sessionId: SessionIdSchema,
      from: NodeIdSchema,
      paths: Schema.Array(Schema.Array(Schema.String)),
    }),
    success: Schema.Array(Schema.Array(FlowNodeSchema)),
    error: FlowVmError,
  },
  Seal: {
    payload: Schema.Struct({ sessionId: SessionIdSchema, nodeId: NodeIdSchema }),
    success: SealTokenSchema,
    error: FlowVmError,
  },
  Audit: {
    payload: Schema.Struct({ sessionId: SessionIdSchema, nodeId: NodeIdSchema }),
    success: AuditReportSchema,
    error: FlowVmError,
  },
  Close: { payload: Schema.Struct({ sessionId: SessionIdSchema }), success: Schema.Null },
})

export type WorkerProtocol = typeof FlowProtocol
