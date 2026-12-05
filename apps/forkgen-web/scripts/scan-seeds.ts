/**
 * Solves every sheet over a range of seeds, with the default constraints and with the impossible one, and prints a
 * table: status, nodes, backtracks and time. For tuning the generators and picking the default seed.
 *
 *   node scripts/scan-seeds.ts [from] [to]
 */
import { NodeRuntime } from "@effect/platform-node"
import { TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import { Console, Effect } from "effect"

import { defaultConstraints, sheetIds, sheets } from "../src/domain/Sheet.ts"
import { makeSolverEngine } from "../src/services/SolverEngine.ts"

const from = Number(process.argv[2] ?? "1")
const to = Number(process.argv[3] ?? "30")
const only = process.argv[4]

const program = Effect.gen(function* () {
  const engine = yield* makeSolverEngine
  for (const sheet of sheetIds.filter((id) => only === undefined || only.split(",").includes(id))) {
    const impossible = sheets[sheet].constraints.find((spec) => spec.impossible)!.key
    for (let seed = from; seed <= to; seed++) {
      for (const mode of ["default", "impossible"] as const) {
        const constraints = { ...defaultConstraints(sheet), ...(mode === "impossible" ? { [impossible]: true } : {}) }
        const report = yield* Effect.result(engine.solve({ sheet, seed, constraints, code: null }))
        if (report._tag === "Failure") {
          yield* Console.log(`${sheet}\t${seed}\t${mode}\tERROR\t${report.failure.message}`)
          continue
        }
        const r = report.success
        const failed = r.verification.checks.filter((entry) => !entry.ok).map((entry) => entry.label)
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
            r.status === "solved" ? (r.verification.ok ? "VERIFIED" : `UNVERIFIED ${failed.join("; ")}`) : "",
            r.caption ?? "",
          ].join("\t")
        )
      }
    }
  }
})

NodeRuntime.runMain(program.pipe(Effect.provide(TypeScriptStripper.layer)))
