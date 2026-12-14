import { makeGuestRuntime, TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import type { VmError } from "@forkscript-website/forkscript-runtime"
import { Clock, Context, Effect, Layer, Predicate, Schema } from "effect"

import { GuestSolveResultSchema, maxNodes, SolveError } from "../domain/solve.ts"
import type { SolveReport, SolveRequest } from "../domain/solve.ts"
import { generatorCode, solverCode } from "../domain/solver-source.ts"
import { unverified, verify } from "../domain/verify.ts"

export { generatorCode }

export const solverLines = solverCode.split("\n").length

export const generatorOffset = solverLines + 2

const noGenerate = "__FORKGEN_NO_GENERATE__"

export const programOf = (generator: string): string =>
  [
    solverCode,
    "const __solve = solve",
    "let __forkgenGenerate = null; (() => {",
    generator,
    `if (typeof generate === "function") __forkgenGenerate = generate`,
    "})()",
    `if (__forkgenGenerate === null) throw new Error("${noGenerate}")`,
    "return __solve(request, __forkgenGenerate)",
  ].join("\n")

const missingGenerate = () =>
  new SolveError({ kind: "compile", message: "Define a top-level function generate(g, config)", line: 1 })

const editLine = (line: number, lines: number): number => Math.min(Math.max(1, line), Math.max(1, lines))

const solveErrorOf =
  (lines: number | null) =>
  (error: VmError): SolveError => {
    if (error.message.includes(noGenerate)) {
      return missingGenerate()
    }

    if (Predicate.isTagged(error, "VmBudgetExceededError")) {
      return new SolveError({
        kind: "timeout",
        message: `The generator ran past its time budget: ${error.message}`,
        line: null,
      })
    }

    const programLine = error.location?.line

    const line =
      lines !== null && programLine !== undefined && programLine > solverLines
        ? editLine(programLine - generatorOffset, lines)
        : null

    const cleaned = line === null ? error.message : error.message.replace(/\s*\(line \d+, col \d+\)\.?$/u, "")
    const hasErrorPrefix = /^[A-Z][A-Za-z]*Error:/u.test(cleaned)
    const message = error.kind === "ExecutionFailure" || hasErrorPrefix ? cleaned : `${error.kind}: ${cleaned}`

    return new SolveError({
      kind: /syntax|parse|compile/iu.test(error.kind) ? "syntax" : "runtime",
      message,
      line,
    })
  }

const decodeResult = Schema.decodeUnknownEffect(GuestSolveResultSchema)

export interface InlineSolver {
  readonly solve: (request: SolveRequest) => Effect.Effect<SolveReport, SolveError>
}

const makeSolverEngine: Effect.Effect<InlineSolver, never, TypeScriptStripper> = Effect.gen(
  function* createInlineSolver() {
    const stripper = yield* TypeScriptStripper
    const runtime = makeGuestRuntime({ timeout: "4 seconds", maxOutputBytes: 8_000_000 })

    const solve = Effect.fn("SolverEngine.solve")(function* runSolve(request: SolveRequest) {
      const custom = request.code !== null
      const lines = request.code === null ? null : request.code.split("\n").length

      if (request.code !== null && request.code.trim() === "") {
        return yield* missingGenerate()
      }

      const generator =
        request.code === null
          ? generatorCode(request.sheet)
          : yield* stripper.strip(request.code).pipe(
              Effect.mapError(
                (error) =>
                  new SolveError({
                    kind: "syntax",
                    message: error.message,
                    line: error.location === undefined ? null : editLine(error.location.line, lines ?? 1),
                  })
              )
            )

      const pinnedWalls = request.pinnedWalls ?? []
      const started = yield* Clock.currentTimeNanos

      const raw = yield* runtime
        .execute(programOf(generator), {
          bindings: {
            request: {
              seed: request.seed,
              maxNodes,
              config: { sheet: request.sheet, seed: request.seed, constraints: request.constraints, pinnedWalls },
            },
          },
        })
        .pipe(Effect.mapError(solveErrorOf(lines)))

      const elapsedMs = Number((yield* Clock.currentTimeNanos) - started) / 1_000_000

      const result = yield* decodeResult(raw).pipe(
        Effect.mapError(
          (error) =>
            new SolveError({
              kind: custom ? "runtime" : "engine",
              message: `The solver's answer didn't decode: ${error.message}`,
              line: null,
            })
        )
      )

      const final = result.snaps[result.final]

      const report: SolveReport = {
        sheet: request.sheet,
        seed: request.seed,
        constraints: request.constraints,
        pinnedWalls,
        custom,
        status: result.status,
        exhausted: result.status === "unsatisfiable",

        complete: custom ? result.status === "solved" : result.complete,
        sampled: result.sampled,
        nodes: result.nodes,
        forks: result.forks,
        backtracks: result.backtracks,
        undone: result.undone,
        maxDepth: result.maxDepth,
        heat: result.heat,
        events: result.events,
        snaps: result.snaps,
        final: result.final,
        caption: result.caption,
        elapsedMs: Math.round(elapsedMs * 10) / 10,
        verification:
          result.status === "solved" && final !== undefined
            ? verify(request.sheet, request.constraints, final, pinnedWalls)
            : unverified,
      }

      return report
    })

    return { solve }
  }
)

export class SolverEngine extends Context.Service<SolverEngine, InlineSolver>()(
  "@forkscript-website/forkgen-web/SolverEngine"
) {
  static readonly layer = Layer.effect(SolverEngine, makeSolverEngine.pipe(Effect.provide(TypeScriptStripper.layer)))
}
