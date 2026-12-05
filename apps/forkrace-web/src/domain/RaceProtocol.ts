/**
 * The page and the race worker share one operation: run a race. The request names the tape, the PR variant and the
 * user's edited TypeScript (or `null` for the bundled PR).
 */
import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"

import { RaceFailed, RaceRequest, RaceRun } from "./Race.ts"

export const RaceProtocol = makeWorkerProtocol({
  Race: { payload: RaceRequest, success: RaceRun, error: RaceFailed },
})
