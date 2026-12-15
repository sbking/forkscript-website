import { TimeoutDiagnosticKind } from "@forkscript-website/forkscript-runtime"
import type {
  GuestBindings,
  ModelCompileError,
  TypeScriptStripper,
  VmResult,
} from "@forkscript-website/forkscript-runtime"
import { Effect, Predicate, Schema } from "effect"

import { domainMeta, RunBudget, sourceOf, timeoutOf } from "../domain/domains.ts"
import { SimFailed, SimReportSchema } from "../domain/sim.ts"
import type { SimRequest, SimRun, VmKind } from "../domain/sim.ts"
import { simEngineSource } from "../guest/sim.guest.bundle.ts"

export const policyLineOf = (programLine: number, policyLines: number): number | null => {
  const line = programLine - 1

  return line >= 1 && line <= policyLines ? line : null
}

export const programOf = (factorySource: string): string =>
  `const __forksimPolicyFactory = (${factorySource});\n` +
  "return (function (__policyFactory, __request) {\n" +
  `${simEngineSource}\n` +
  "return runSim(__policyFactory, cloneJson(__request));\n" +
  "})(__forksimPolicyFactory, request)"

export interface CompiledSim {
  readonly program: string
  readonly bindings: GuestBindings
  readonly timeoutMs: number
  readonly policyLines: number
}

export const compileSim = (
  stripper: TypeScriptStripper["Service"],
  request: SimRequest,
  where: { readonly vmKind: VmKind; readonly rustAvailable: boolean }
): Effect.Effect<CompiledSim, SimFailed> =>
  Effect.gen(function* compilePolicy() {
    const meta = domainMeta[request.domain]
    const source = sourceOf(request.domain, request.variant, request.source)
    const timeoutMs = timeoutOf(request)

    const factory = yield* stripper.modelFactory(source).pipe(
      Effect.mapError(
        (error: ModelCompileError) =>
          new SimFailed({
            reason: "compile",
            message: error.message.replaceAll(/\bmodel\.ts\b/gu, meta.file),
            line: Predicate.isTagged(error, "MissingModelExportError") ? null : (error.location?.line ?? null),
            vmKind: where.vmKind,
            elapsedMs: 0,
            timeoutMs,
            rustAvailable: where.rustAvailable,
          })
      )
    )

    return {
      program: programOf(factory.source),
      bindings: {
        request: {
          domain: request.domain,
          mode: request.mode,
          paramName: meta.paramName,
          paramValue: request.param,
          candidates: [...meta.candidates],
        },
      },
      timeoutMs,
      policyLines: source.split("\n").length,
    }
  })

const decodeReport = Schema.decodeUnknownEffect(SimReportSchema)

export const settleSim = (
  request: SimRequest,
  compiled: CompiledSim,
  result: VmResult,
  measured: {
    readonly vmKind: VmKind
    readonly elapsedMs: number
    readonly rustAvailable: boolean
    readonly fallback: string | null
    readonly maxHeapBytes: number | null
  }
): Effect.Effect<SimRun, SimFailed> => {
  const fail = (reason: SimFailed["reason"], message: string, line: number | null) =>
    new SimFailed({
      reason,
      message,
      line,
      vmKind: measured.vmKind,
      elapsedMs: measured.elapsedMs,
      timeoutMs: compiled.timeoutMs,
      rustAvailable: measured.rustAvailable,
    })

  if (!result.ok) {
    if (result.error.kind === TimeoutDiagnosticKind) {
      return Effect.fail(
        fail(
          "timeout",
          `VM confined the policy: no result within the ${compiled.timeoutMs} ms budget (${result.error.kind}).`,
          null
        )
      )
    }

    const line =
      result.error.location === undefined ? null : policyLineOf(result.error.location.line, compiled.policyLines)

    const message = result.error.message.replace(/\s*\(line \d+, col \d+\)\s*$/u, "")

    return Effect.fail(
      fail(result.error.kind === "MemoryLimitExceeded" ? "heap" : "runtime", `${result.error.kind}: ${message}`, line)
    )
  }

  if (result.valueTruncated === true) {
    return Effect.fail(fail("output", "The report outgrew the VM's output budget.", null))
  }

  const outputBytes = new TextEncoder().encode(JSON.stringify(result.value)).length

  return decodeReport(result.value).pipe(
    Effect.mapError((issue) =>
      fail("runtime", `The policy's report can't be read: ${issue.message.split("\n")[0] ?? "not a report"}`, null)
    ),
    Effect.map((report): SimRun => ({
      request,
      report,
      vmKind: measured.vmKind,
      elapsedMs: measured.elapsedMs,
      timeoutMs: compiled.timeoutMs,
      outputBytes,
      maxOutputBytes: RunBudget.maxOutputBytes,
      maxHeapBytes: measured.maxHeapBytes,
      rustAvailable: measured.rustAvailable,
      fallback: measured.fallback,
    }))
  )
}
