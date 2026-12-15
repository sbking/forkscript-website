import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

import {
  ForesightReportSchema,
  GameVmError,
  InvalidLevelError,
  InvalidSaveTokenError,
  MoveSchema,
  NodeIdSchema,
  OpenedSessionSchema,
  SearchBoundsSchema,
  SessionIdSchema,
  SessionNotFoundError,
  TimelineNodeSchema,
} from "#domain/game-state"
import { LevelSchema } from "#domain/level"
import { SealTokenSchema } from "#domain/seal-token"

const Start = Schema.Struct({ level: LevelSchema, token: Schema.NullOr(SealTokenSchema) })

const Node = Schema.Struct({ sessionId: SessionIdSchema, id: NodeIdSchema })

const Bounds = Schema.NullOr(SearchBoundsSchema)

const StartError = Schema.Union([InvalidLevelError, InvalidSaveTokenError, GameVmError])

const SessionError = Schema.Union([SessionNotFoundError, GameVmError])

export const GameProtocol = makeWorkerProtocol({
  Open: { payload: Start, success: OpenedSessionSchema, error: StartError },
  Step: {
    payload: Schema.Struct({ sessionId: SessionIdSchema, from: NodeIdSchema, move: MoveSchema }),
    success: TimelineNodeSchema,
    error: SessionError,
  },
  JumpTo: { payload: Node, success: TimelineNodeSchema, error: SessionError },
  Foresight: {
    payload: Schema.Struct({ ...Node.fields, bounds: Bounds }),
    success: ForesightReportSchema,
    error: SessionError,
  },
  Seal: { payload: Node, success: SealTokenSchema, error: SessionError },
  Peek: { payload: Start, success: TimelineNodeSchema, error: StartError },
  Prove: {
    payload: Schema.Struct({ level: LevelSchema, bounds: Bounds }),
    success: ForesightReportSchema,
    error: Schema.Union([InvalidLevelError, GameVmError]),
  },
  Close: { payload: Schema.Struct({ sessionId: SessionIdSchema }), success: Schema.Null },
})
