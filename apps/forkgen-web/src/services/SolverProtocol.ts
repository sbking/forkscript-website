/**
 * What the page and its solver worker say to each other: one operation, a solve. Both ends encode and decode every
 * payload, reply and failure with these Schemas (see `WorkerChannel`), so nothing crosses the boundary unchecked.
 */
import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"

import { SolveError, SolveReport, SolveRequest } from "../domain/Solve.ts"

export const SolverProtocol = makeWorkerProtocol({
  Solve: { payload: SolveRequest, success: SolveReport, error: SolveError },
})
