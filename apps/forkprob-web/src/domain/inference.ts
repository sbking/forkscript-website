import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

import { DemoInputSchema } from "./demos.ts"
import { EngineModeSchema, InferenceFailed, InferenceRunSchema } from "./engine.ts"

export const InferRequestSchema = Schema.Struct({
  input: DemoInputSchema,
  mode: EngineModeSchema,
  source: Schema.NullOr(Schema.String),
  samples: Schema.Int,
  particles: Schema.Int,
  seed: Schema.Int,
})

export type InferRequest = typeof InferRequestSchema.Type

export const InferenceProtocol = makeWorkerProtocol({
  Infer: { payload: InferRequestSchema, success: InferenceRunSchema, error: InferenceFailed },
})
