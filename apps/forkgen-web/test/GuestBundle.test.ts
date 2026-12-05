/**
 * The solver and the generators reach the VM as string literals generated from `src/guest/*.guest.ts`, never as
 * `Function.prototype.toString` of bundled code: a minifier can't change what the VM runs. These tests keep the
 * checked-in bundle in step with its sources, and each program line for line with its file, so a guest error's line
 * is its source's line.
 */
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { compileGuestBundle, syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

import { guestBundleOptions, guestBundleUrl, guestSources } from "../scripts/guest-bundle.ts"
import {
  dungeonGeneratorSource,
  pcbGeneratorSource,
  rosterGeneratorSource,
  solverGuestSource,
  wfcGeneratorSource,
} from "../src/guest/solver.guest.bundle.ts"
import { generatorCode, programOf } from "../src/services/SolverEngine.ts"

const readSource = (url: URL) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

const programs = [
  { name: "solve", source: guestSources.solver, program: solverGuestSource },
  { name: "generate", source: guestSources.dungeon, program: dungeonGeneratorSource },
  { name: "generate", source: guestSources.wfc, program: wfcGeneratorSource },
  { name: "generate", source: guestSources.pcb, program: pcbGeneratorSource },
  { name: "generate", source: guestSources.roster, program: rosterGeneratorSource },
] as const

layer(NodeServices.layer)("guest bundle", (it) => {
  it.effect("is exactly what the guest sources compile to (run `build:guest` after editing a guest)", () =>
    Effect.gen(function* () {
      const options = guestBundleOptions(true)
      assert.strictEqual(yield* readSource(guestBundleUrl), yield* compileGuestBundle(options))
      assert.strictEqual(yield* syncGuestBundle(options), "up to date")
    })
  )

  it.effect("keeps each program line for line with its source, holding only its one entry function", () =>
    Effect.gen(function* () {
      for (const { name, program, source } of programs) {
        const lines = (yield* readSource(source)).split("\n")
        const compiled = program.split("\n")
        const at = compiled.findIndex((line) => line.startsWith(`function ${name}(`))
        assert.isAtLeast(at, 0, `${name} in ${source.pathname}`)
        assert.isTrue(lines[at]!.startsWith(`function ${name}(`), `${name} sits on its source's line ${at + 1}`)
        assert.strictEqual(compiled.filter((line) => /^function /.test(line)).length, 1)
        // Type annotations are gone: the VM runs plain JavaScript.
        assert.notMatch(program, /^\s*(import|export)\b/m)
        assert.notInclude(program, "): GuestSolveResult")
      }
    })
  )

  it.effect("the shown generator is the program the VM runs, fits its column, and ends in the solve call", () =>
    Effect.gen(function* () {
      for (const sheet of ["dungeon", "wfc", "pcb", "roster"] as const) {
        const code = generatorCode(sheet)
        assert.match(code, /^function generate\(gen, config\) \{/)
        assert.match(code, /\n\}$/)
        assert.match(code, /gen\.(choose|sample)\(/)
        assert.include(code, "gen.fail(")
        for (const line of code.split("\n")) assert.isAtMost(line.length, 118, `${sheet}: ${line}`)
        assert.match(code, /\n {2}\/\/ snapshot board for replay and verification\n {2}gen\.track\(/)
        // Nothing in a generator undoes a write: rewinding is the VM's job.
        const statements = code
          .split("\n")
          .filter((line) => !line.trim().startsWith("//"))
          .join("\n")
        assert.notMatch(statements, /\bundo|restore|structuredClone|rollback/i)
        // The generator runs in a scope of its own, under the solver pinned before it.
        // Only a `generate` the scope reaches its end with counts: the scope's own return value is never used.
        assert.match(programOf(code), /\nconst __solve = solve\nlet __forkgenGenerate = null; \(\(\) => \{\n/)
        assert.match(
          programOf(code),
          /\nif \(typeof generate === "function"\) __forkgenGenerate = generate\n\}\)\(\)\nif \(__forkgenGenerate === null\) throw new Error\("__FORKGEN_NO_GENERATE__"\)\nreturn __solve\(request, __forkgenGenerate\)$/
        )
      }
      assert.include(solverGuestSource, `const Search = Fx.define("Search", { lexical: true })`)
      assert.notMatch(solverGuestSource, /\bdefineEffect\b|\breturns\(|\bEffect\.|\bHandlers\./u)
      assert.include(solverGuestSource, `Fx.handler(`)
      assert.include(solverGuestSource, `Fx.use(`)
      assert.notInclude(solverGuestSource, `Fx.perform(`)
      assert.notInclude(solverGuestSource, `Fx.handle(`)
      assert.include(solverGuestSource, `k.resume(`)
      assert.include(solverGuestSource, `k.abort()`)
      assert.include(solverGuestSource, `Fx.shared(`)
      const solverTrimmed = solverGuestSource.split("\n").map((line) => line.replace(/\s+$/, ""))
      for (const line of solverTrimmed) assert.isAtMost(line.length, 118, `solver: ${line}`)
      for (const { source } of programs) {
        const raw = yield* readSource(source)
        assert.notMatch(raw, /[\]\w]!(?:\.|\[|\b|\+)/, `non-null assertion in ${source.pathname}`)
      }
    })
  )
})
