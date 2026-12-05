/**
 * The messages between the studio and its check worker. Both sides encode with these Schemas before
 * `postMessage` and decode what they receive, so nothing crosses the worker boundary unchecked.
 */
import { ExpansionNode, ProbeResult, SpineData } from "@forkscript-website/forkcheck-core"
import { Schema } from "effect"

import { CheckFailed, SearchOptions, StudioRun } from "./StudioState.ts"

const RequestId = Schema.Int
const Path = Schema.Array(Schema.Int)

export const CheckerRequest = Schema.TaggedUnion({
  CheckSource: { id: RequestId, source: Schema.String, options: SearchOptions },
  InspectPath: { id: RequestId, source: Schema.String, branchPath: Path, maxDepth: Schema.Int },
  ExpandPrefix: { id: RequestId, source: Schema.String, prefix: Path, maxNodes: Schema.Int, maxDepth: Schema.Int },
  ProbePrefix: { id: RequestId, source: Schema.String, prefix: Path, maxBranches: Schema.Int, maxDepth: Schema.Int },
})
export type CheckerRequest = typeof CheckerRequest.Type

export const CheckerResponse = Schema.TaggedUnion({
  /** The worker loaded the engine and takes requests. */
  Ready: {},
  CheckedSource: { id: RequestId, run: StudioRun },
  InspectedPath: { id: RequestId, spine: SpineData },
  ExpandedPrefix: { id: RequestId, nodes: Schema.Array(ExpansionNode) },
  ProbedPrefix: { id: RequestId, probe: ProbeResult },
  Failed: { id: RequestId, failure: CheckFailed },
})
export type CheckerResponse = typeof CheckerResponse.Type

export const encodeRequest = Schema.encodeSync(CheckerRequest)
export const decodeRequest = Schema.decodeUnknownEffect(CheckerRequest)
export const encodeResponse = Schema.encodeSync(CheckerResponse)
export const decodeResponse = Schema.decodeUnknownEffect(CheckerResponse)
/** Decodes a response synchronously, for a worker's `message` listener. Anything malformed is `None`. */
export const decodeResponseOption = Schema.decodeUnknownOption(CheckerResponse)
