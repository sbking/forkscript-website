/**
 * One simulation as a ForkScript program: the user's policy compiled into a module factory by `TypeScriptStripper`,
 * then the guest engine (`sim.guest.bundle.ts`) inside a closure of its own that calls `runSim`, with the request
 * bound as JSON. The TypeScript VM and the Rust runner run exactly this text, so they can only disagree if a VM does.
 *
 * The policy is untrusted code. Its factory is defined first, at the top of the program, and the engine's functions
 * are declared only inside the closure after it, so no grader binding (`runSim`, `assessOf`, `suiteOf`, the domain
 * assessors, `stats`) is in the policy's lexical scope: a policy can't read, call or reassign any of them.
 */
import {
  type GuestBindings,
  type ModelCompileError,
  TimeoutDiagnosticKind,
  TypeScriptStripper,
  type VmResult,
} from "@forkscript-website/forkscript-runtime"
import { Effect, Schema } from "effect"

import { domainMeta, RunBudget, sourceOf } from "../domain/Domains.ts"
import { SimFailed, SimReport, type SimRequest, type SimRun, type VmKind } from "../domain/Sim.ts"
import { simEngineSource } from "../guest/sim.guest.bundle.ts"

/**
 * The policy line a program line points at, or `null` when it points into the engine. The program's line 1 opens the
 * policy's factory (`const __forksimPolicyFactory = (function() {`), so the policy's line 1 is the program's line 2.
 */
export const policyLineOf = (programLine: number, policyLines: number): number | null => {
  const line = programLine - 1
  return line >= 1 && line <= policyLines ? line : null
}

/**
 * The program around a compiled policy factory. The engine runs in its own function scope, after the factory: the
 * policy's scope holds only the factory, the VM's globals and the bound `request`, and the engine hands `runSim` a
 * private copy of `request` before the policy module is instantiated, so nothing the policy writes to the binding
 * reaches the engine either.
 */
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

export const timeoutOf = (request: SimRequest): number =>
  request.mode === "stress" ? RunBudget.stressTimeoutMs : RunBudget.autotuneTimeoutMs

/** Compiles a request's policy and binds its parameters: the same program for both VMs. */
export const compileSim = (
  request: SimRequest,
  where: { readonly vmKind: VmKind; readonly rustAvailable: boolean }
): Effect.Effect<CompiledSim, SimFailed, TypeScriptStripper> =>
  Effect.gen(function* () {
    const stripper = yield* TypeScriptStripper
    const meta = domainMeta[request.domain]
    const source = sourceOf(request.domain, request.variant, request.source)
    const timeoutMs = timeoutOf(request)
    const factory = yield* stripper.modelFactory(source).pipe(
      Effect.mapError(
        (error: ModelCompileError) =>
          new SimFailed({
            reason: "compile",
            message: error.message.replace(/\bmodel\.ts\b/g, meta.file),
            line: error._tag === "MissingModelExportError" ? null : (error.location?.line ?? null),
            vmKind: where.vmKind,
            elapsedMs: 0,
            timeoutMs,
            rustAvailable: where.rustAvailable,
          })
      )
    )
    // The engine instantiates the factory once, inside the handled block and before any fork.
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

const decodeReport = Schema.decodeUnknownEffect(SimReport)

/** Turns a VM's settled result into the page's run or typed failure. */
export const settleSim = (
  request: SimRequest,
  compiled: CompiledSim,
  result: VmResult,
  measured: {
    readonly vmKind: VmKind
    readonly elapsedMs: number
    readonly rustAvailable: boolean
    readonly fallback: string | null
    /** The heap ceiling the VM that ran enforced, or `null` for a VM that enforces none (the TypeScript VM). */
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
    // The TypeScript VM appends the program's own "(line N, col M)": the bay shows the policy's line instead.
    const message = result.error.message.replace(/\s*\(line \d+, col \d+\)\s*$/, "")
    return Effect.fail(
      fail(result.error.kind === "MemoryLimitExceeded" ? "heap" : "runtime", `${result.error.kind}: ${message}`, line)
    )
  }
  if (result.valueTruncated === true) {
    return Effect.fail(fail("output", "The report outgrew the VM's output budget.", null))
  }
  const outputBytes = new TextEncoder().encode(JSON.stringify(result.value)).length
  return decodeReport(result.value).pipe(
    Effect.mapError((error) =>
      fail("runtime", `The policy's report can't be read: ${error.message.split("\n")[0] ?? "not a report"}`, null)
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
