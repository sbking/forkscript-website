/**
 * The solver in this thread: one ForkScript VM run per solve. The program is the compiled solver handler, then a
 * generator (the sheet's own, or the user's edit with its TypeScript stripped), then `return solve(request, generate)`.
 * The page's worker, the server render and the tests all run this.
 */
import { makeGuestRuntime, TypeScriptStripper, type VmError } from "@forkscript-website/forkscript-runtime"
import { Clock, Effect, Schema } from "effect"

import { type SheetId } from "../domain/Sheet.ts"
import { GuestSolveResult, maxNodes, SolveError, type SolveReport, type SolveRequest } from "../domain/Solve.ts"
import { solverCode } from "../domain/SolverSource.ts"
import { unverified, verify } from "../domain/Verify.ts"
import {
  dungeonGeneratorSource,
  pcbGeneratorSource,
  rosterGeneratorSource,
  wfcGeneratorSource,
} from "../guest/solver.guest.bundle.ts"

/** Each sheet's generator program, trimmed identically for display and VM execution. */
const generatorPrograms: Readonly<Record<SheetId, string>> = {
  dungeon: dungeonGeneratorSource,
  wfc: wfcGeneratorSource,
  pcb: pcbGeneratorSource,
  roster: rosterGeneratorSource,
}

/** Drops the blank lines a program keeps around its one function, and trailing spaces. */
const trimProgram = (program: string): string => {
  const lines = program.split("\n").map((line) => line.replace(/\s+$/, ""))
  const first = lines.findIndex((line) => line !== "")
  let last = lines.length - 1
  while (last > first && lines[last] === "") last--
  return first < 0 ? "" : lines.slice(first, last + 1).join("\n")
}

/** The code the Generator Code tab shows for a sheet: byte-for-byte what the VM runs. */
export const generatorCode = (sheet: SheetId): string => trimProgram(generatorPrograms[sheet])

/** How many lines of every program are the solver's. */
export const solverLines = solverCode.split("\n").length

/** How many program lines come before a generator's first: an edit's line `n` is the program's `n + generatorOffset`. */
export const generatorOffset = solverLines + 2

/** What the program throws when the generator's scope holds no `generate` function. */
const noGenerate = "__FORKGEN_NO_GENERATE__"

/**
 * A whole program: the exact displayed solver handler, a generator, and the call that runs one under the other. The
 * solver is pinned before the generator runs, and the generator runs in a scope of its own, so its declarations (a
 * `function solve` of its own, a `const request`) can neither shadow nor overwrite the handler. That scope must end up
 * with a `generate` function: the VM itself says whether it does, so a string or a nested function that mentions one
 * doesn't count. The scope's own return value is never used: a top-level `return` in the edit (bare, or of a function)
 * leaves the scope before `generate` is taken, so it is a missing `generate` too. The generator starts on the third
 * line after the solver, which `generatorOffset` counts on.
 */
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

/** A line of an edit, onto the edit's own lines: never past its end, never before its start. */
const editLine = (line: number, lines: number): number => Math.min(Math.max(1, line), Math.max(1, lines))

/**
 * What a VM failure means for the solve, with its line in the edited code when it points at one. `lines` is the edit's
 * line count, or `null` for a sheet's own generator: a line past the edit (the program's driver) is the edit's last.
 */
const solveErrorOf =
  (lines: number | null) =>
  (error: VmError): SolveError => {
    if (error.message.includes(noGenerate)) return missingGenerate()
    if (error._tag === "VmBudgetExceededError") {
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
    // The VM names the line in the whole program; the edited code's own line is in `line`.
    const cleaned = line === null ? error.message : error.message.replace(/\s*\(line \d+, col \d+\)\.?$/, "")
    const hasErrorPrefix = /^[A-Z][A-Za-z]*Error:/.test(cleaned)
    const message = error.kind === "ExecutionFailure" || hasErrorPrefix ? cleaned : `${error.kind}: ${cleaned}`
    return new SolveError({
      kind: /syntax|parse|compile/i.test(error.kind) ? "syntax" : "runtime",
      message,
      line,
    })
  }

const decodeResult = Schema.decodeUnknownEffect(GuestSolveResult)

export interface SolverEngineShape {
  readonly solve: (request: SolveRequest) => Effect.Effect<SolveReport, SolveError>
}

/** The solver over a VM in this thread. Interrupting a solve aborts its run inside the VM. */
export const makeSolverEngine: Effect.Effect<SolverEngineShape, never, TypeScriptStripper> = Effect.gen(function* () {
  const stripper = yield* TypeScriptStripper
  const runtime = makeGuestRuntime({ timeout: "4 seconds", maxOutputBytes: 8_000_000 })

  const solve = Effect.fn("SolverEngine.solve")(function* (request: SolveRequest) {
    const custom = request.code !== null
    const lines = request.code === null ? null : request.code.split("\n").length
    // An empty buffer has nothing to run; anything else runs, and the program says whether it defined `generate`.
    if (request.code !== null && request.code.trim() === "") return yield* Effect.fail(missingGenerate())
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
    const started = yield* Clock.currentTimeNanos
    const raw = yield* runtime
      .execute(programOf(generator), {
        bindings: {
          request: {
            seed: request.seed,
            maxNodes,
            config: { sheet: request.sheet, seed: request.seed, constraints: request.constraints },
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
      custom,
      status: result.status,
      exhausted: result.status === "unsatisfiable",
      // Only the sheet's own generator can prove a plate impossible. An edit may skip options or vouch for a
      // contradiction with `g.unsat` that isn't one, so its exhausted search is a report, never a proof.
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
          ? verify(request.sheet, request.constraints, final)
          : unverified,
    }
    return report
  })

  return { solve }
})
