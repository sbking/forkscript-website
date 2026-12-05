/**
 * The check worker: runs `ForkCheckEngine` off the main thread. It announces `Ready` once the engine has loaded,
 * then answers each decoded request with a response of the same id. A request that fails to decode has no id to
 * answer and is dropped.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Stream } from "effect"

import {
  type CheckerRequest,
  CheckerRequest as CheckerRequestSchema,
  type CheckerResponse,
  decodeRequest,
  encodeResponse,
} from "../domain/CheckerProtocol.ts"
import { CheckerClient, type CheckerClientShape } from "../services/CheckerClient.ts"

// The ForkScript VM yields between slices with `setImmediate`, which Web Workers lack.
installBrowserYieldShim()

const post = (response: CheckerResponse) => Effect.sync(() => self.postMessage(encodeResponse(response)))

const answer =
  (checker: CheckerClientShape) =>
  (request: CheckerRequest): Effect.Effect<CheckerResponse> =>
    CheckerRequestSchema.match(request, {
      CheckSource: ({ id, options, source }) =>
        Effect.map(checker.checkSource(source, options), (run): CheckerResponse => ({
          _tag: "CheckedSource",
          id,
          run,
        })),
      InspectPath: ({ branchPath, id, maxDepth, source }) =>
        Effect.map(checker.inspectPath(source, branchPath, { maxDepth }), (spine): CheckerResponse => ({
          _tag: "InspectedPath",
          id,
          spine,
        })),
      ExpandPrefix: ({ id, maxDepth, maxNodes, prefix, source }) =>
        Effect.map(checker.expandPrefix(source, prefix, { maxDepth, maxNodes }), (nodes): CheckerResponse => ({
          _tag: "ExpandedPrefix",
          id,
          nodes,
        })),
      ProbePrefix: ({ id, maxBranches, maxDepth, prefix, source }) =>
        Effect.map(checker.probePrefix(source, prefix, { maxBranches, maxDepth }), (probe): CheckerResponse => ({
          _tag: "ProbedPrefix",
          id,
          probe,
        })),
    }).pipe(
      Effect.catchTag("CheckFailed", (failure) =>
        Effect.succeed<CheckerResponse>({ _tag: "Failed", id: request.id, failure })
      )
    )

const main = Effect.gen(function* () {
  const checker = yield* CheckerClient
  yield* post({ _tag: "Ready" })
  yield* Stream.fromEventListener<MessageEvent<unknown>>(self, "message").pipe(
    Stream.mapEffect(
      (event) =>
        decodeRequest(event.data).pipe(
          Effect.flatMap(answer(checker)),
          Effect.flatMap(post),
          Effect.catchTag("SchemaError", (error) =>
            Effect.logWarning("Dropped a malformed check request", error.message)
          )
        ),
      { concurrency: "unbounded" }
    ),
    Stream.runDrain
  )
}).pipe(Effect.provide(CheckerClient.layerInline))

Effect.runFork(main)
