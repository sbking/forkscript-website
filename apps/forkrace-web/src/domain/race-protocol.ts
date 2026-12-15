import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"

import { RaceFailed, RaceRequestSchema, RaceRunSchema } from "./race.ts"

export const RaceProtocol = makeWorkerProtocol({
  Race: { payload: RaceRequestSchema, success: RaceRunSchema, error: RaceFailed },
})
