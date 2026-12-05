/**
 * One inference request as the page, the worker and the server's render see it, and the worker protocol that carries
 * it. The request names the demo, its controls, the handler, and the user's edited TypeScript (or `null` for the
 * bundled model).
 */
import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

import { DemoInput } from "./Demos.ts"
import { EngineMode, InferenceFailed, InferenceRun } from "./Engine.ts"

export const InferRequest = Schema.Struct({
  input: DemoInput,
  mode: EngineMode,
  /** The edited model's TypeScript, or `null` for the demo's bundled model. */
  source: Schema.NullOr(Schema.String),
  samples: Schema.Int,
  particles: Schema.Int,
  seed: Schema.Int,
})
export type InferRequest = typeof InferRequest.Type

/** The page and the inference worker share one operation. */
export const InferenceProtocol = makeWorkerProtocol({
  Infer: { payload: InferRequest, success: InferenceRun, error: InferenceFailed },
})
