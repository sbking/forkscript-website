import { ExpansionNode, ProbeResult, SpineData } from "@forkscript-website/forkcheck-core"
import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

import { CheckFailed, SearchOptions, StudioRun } from "./studio-state.ts"

const slice = { source: Schema.String, path: Schema.Array(Schema.Natural), maxDepth: Schema.Natural }

export const CheckerProtocol = makeWorkerProtocol({
  RunCheck: {
    payload: Schema.Struct({ source: Schema.String, options: SearchOptions }),
    success: StudioRun,
    error: CheckFailed,
  },
  InspectPath: { payload: Schema.Struct(slice), success: SpineData, error: CheckFailed },
  ExpandPrefix: {
    payload: Schema.Struct({ ...slice, maxNodes: Schema.Int }),
    success: Schema.Array(ExpansionNode),
    error: CheckFailed,
  },
  ProbePrefix: {
    payload: Schema.Struct({ ...slice, maxBranches: Schema.Int }),
    success: ProbeResult,
    error: CheckFailed,
  },
})
