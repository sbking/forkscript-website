import { NodeRuntime } from "@effect/platform-node"
import { Console, Effect, Result } from "effect"

import { defaultConstraints, sheetIds, sheets } from "../src/domain/sheet.ts"
import { SolverEngine } from "../src/services/solver-engine.ts"

const [first = "1", last = "30", only] = process.argv.slice(2)

const from = Number(first)

const to = Number(last)

const program = Effect.gen(function* runProgram() {
  const engine = yield* SolverEngine

  for (const sheet of sheetIds.filter((id) => only === undefined || only.split(",").includes(id))) {
    const impossible = sheets[sheet].constraints.find((spec) => spec.impossible)

    if (impossible === undefined) {
      continue
    }

    for (let seed = from; seed <= to; seed += 1) {
      for (const mode of ["default", "impossible"] as const) {
        const constraints = { ...defaultConstraints(sheet), [impossible.key]: mode === "impossible" }
        const report = yield* Effect.result(engine.solve({ sheet, seed, constraints, code: null }))

        if (Result.isFailure(report)) {
          yield* Console.log(`${sheet}\t${seed}\t${mode}\tERROR\t${report.failure.message}`)
          continue
        }

        const r = report.success
        const failed = r.verification.checks.flatMap((entry) => (entry.ok ? [] : [entry.label]))
        const verification = r.verification.ok ? "VERIFIED" : `UNVERIFIED ${failed.join("; ")}`
        yield* Console.log(
          [
            sheet,
            seed,
            mode,
            r.status,
            `nodes=${r.nodes}`,
            `bt=${r.backtracks}`,
            `undone=${r.undone}`,
            `events=${r.events.length}`,
            `snaps=${r.snaps.length}`,
            `${r.elapsedMs}ms`,
            r.status === "solved" ? verification : "",
            r.caption ?? "",
          ].join("\t")
        )
      }
    }
  }
})

NodeRuntime.runMain(program.pipe(Effect.provide(SolverEngine.layer)))
