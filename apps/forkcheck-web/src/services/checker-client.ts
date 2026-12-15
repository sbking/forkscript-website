import type { ExpansionNode, ProbeResult, SpineData } from "@forkscript-website/forkcheck-core"
import { attachWorkerEndpoint, makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type {
  WorkerChannelError,
  WorkerEndpointPort,
  WorkerPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Context, Effect, Layer, Predicate } from "effect"

import { CheckerProtocol } from "#domain/checker-protocol"
import { CheckFailed } from "#domain/studio-state"
import type { Run, SearchBudget } from "#domain/studio-state"

export interface Checker {
  readonly kind: "worker" | "inline"
  readonly checkSource: (source: string, options: SearchBudget) => Effect.Effect<Run, CheckFailed>
  readonly inspectPath: (
    source: string,
    path: readonly number[],
    maxDepth: number
  ) => Effect.Effect<SpineData, CheckFailed>
  readonly expandPrefix: (
    source: string,
    path: readonly number[],
    maxDepth: number,
    maxNodes: number
  ) => Effect.Effect<readonly ExpansionNode[], CheckFailed>
  readonly probePrefix: (
    source: string,
    path: readonly number[],
    maxDepth: number,
    maxBranches: number
  ) => Effect.Effect<ProbeResult, CheckFailed>
}

const fromChannel = (error: WorkerChannelError | CheckFailed) =>
  Predicate.isTagged(error, "CheckFailed")
    ? error
    : new CheckFailed({ message: error.message, line: null, cause: error })

const workerChecker = Effect.fn("CheckerClient.connect")(function* connect(spawn: () => WorkerPort) {
  const channel = yield* makeWorkerChannel(CheckerProtocol, spawn, { name: "forkcheck-vm", readyTimeout: "10 seconds" })
  yield* channel.ready

  return {
    kind: "worker",
    checkSource: (source, options) => channel.call("RunCheck", { source, options }).pipe(Effect.mapError(fromChannel)),
    inspectPath: (source, path, maxDepth) =>
      channel.call("InspectPath", { source, path, maxDepth }).pipe(Effect.mapError(fromChannel)),
    expandPrefix: (source, path, maxDepth, maxNodes) =>
      channel.call("ExpandPrefix", { source, path, maxDepth, maxNodes }).pipe(Effect.mapError(fromChannel)),
    probePrefix: (source, path, maxDepth, maxBranches) =>
      channel.call("ProbePrefix", { source, path, maxDepth, maxBranches }).pipe(Effect.mapError(fromChannel)),
  } satisfies Checker
})

const inline = Effect.flatMap(
  Effect.promise(() => import("./inline-checker.ts")),
  (module) => module.inline
)

export class CheckerClient extends Context.Service<CheckerClient, Checker>()(
  "@forkscript-website/forkcheck-web/CheckerClient"
) {
  static readonly layerInline: Layer.Layer<CheckerClient> = Layer.effect(CheckerClient, inline)

  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<CheckerClient> =>
    Layer.effect(CheckerClient, workerChecker(spawn).pipe(Effect.catchTag("WorkerChannelError", () => inline)))
}

export const attachChecker = Effect.fn("CheckerClient.attach")(function* attach(port?: WorkerEndpointPort) {
  const checker = yield* CheckerClient

  yield* attachWorkerEndpoint(
    CheckerProtocol,
    {
      RunCheck: ({ source, options }) => checker.checkSource(source, options),
      InspectPath: ({ source, path, maxDepth }) => checker.inspectPath(source, path, maxDepth),
      ExpandPrefix: ({ source, path, maxDepth, maxNodes }) => checker.expandPrefix(source, path, maxDepth, maxNodes),
      ProbePrefix: ({ source, path, maxDepth, maxBranches }) =>
        checker.probePrefix(source, path, maxDepth, maxBranches),
    },
    { port }
  )
})
