import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"

import { SolveError, SolveReportSchema, SolveRequestSchema } from "../domain/solve.ts"

export const SolverProtocol = makeWorkerProtocol({
  Solve: { payload: SolveRequestSchema, success: SolveReportSchema, error: SolveError },
})
