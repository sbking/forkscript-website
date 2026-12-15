import { makeGuestRuntime, TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import type { VmError, VmResult } from "@forkscript-website/forkscript-runtime"
import { Clock, Duration, Effect, Layer, Predicate } from "effect"

import { RunBudget } from "../domain/domains.ts"
import type { SimRequest, VmKind } from "../domain/sim.ts"
import { SimEngine } from "./sim-engine.ts"
import { compileSim, settleSim } from "./sim-program.ts"

export const vmErrorToResult = (error: VmError): VmResult => {
  if (Predicate.isTagged(error, "VmBudgetExceededError")) {
    return error.budget === "time"
      ? { ok: false, error: { kind: "TimeoutExceeded", message: error.message } }
      : { ok: true, value: null, valueTruncated: true }
  }

  return error.location === undefined
    ? { ok: false, error: { kind: error.kind, message: error.message } }
    : { ok: false, error: { kind: error.kind, message: error.message, location: error.location } }
}

const elapsedSince = (started: bigint) =>
  Clock.currentTimeNanos.pipe(Effect.map((ended) => Math.max(0, Number(ended - started) / 1_000_000)))

export const executeTypeScript = Effect.fn("SimEngine.runTypeScript")(function* executeTypeScript(
  kind: VmKind,
  stripper: TypeScriptStripper["Service"],
  request: SimRequest,
  fallback: string | null = null
) {
  yield* Effect.annotateCurrentSpan({
    vmKind: kind,
    domain: request.domain,
    mode: request.mode,
    edited: request.source !== null,
  })

  const compiled = yield* compileSim(stripper, request, { vmKind: kind, rustAvailable: false })

  const runtime = makeGuestRuntime({
    timeout: Duration.millis(compiled.timeoutMs),
    maxOutputBytes: RunBudget.maxOutputBytes,
  })

  const started = yield* Clock.currentTimeNanos

  const result = yield* runtime.execute(compiled.program, { bindings: compiled.bindings }).pipe(
    Effect.match({
      onSuccess: (value): VmResult => ({ ok: true, value }),
      onFailure: vmErrorToResult,
    })
  )

  const elapsedMs = yield* elapsedSince(started)

  return yield* settleSim(request, compiled, result, {
    vmKind: kind,
    elapsedMs,
    rustAvailable: false,
    fallback,
    maxHeapBytes: null,
  })
})

export const runBundledTemplate = (request: SimRequest, fallback: string | null) =>
  TypeScriptStripper.pipe(
    Effect.flatMap((stripper) => executeTypeScript("browser-ts-inline", stripper, request, fallback)),
    Effect.provide(TypeScriptStripper.layer)
  )

export const layerInline = (kind: VmKind): Layer.Layer<SimEngine> =>
  SimEngine.layer(
    Effect.gen(function* makeInline() {
      const stripper = yield* TypeScriptStripper

      const run = Effect.fn("SimEngine.runInline")((request: SimRequest) => executeTypeScript(kind, stripper, request))

      return run
    })
  ).pipe(Layer.provide(TypeScriptStripper.layer))
