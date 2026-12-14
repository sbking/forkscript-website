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
import { generatorCode, programOf } from "../src/services/solver-engine.ts"
import { required } from "./required.ts"

const readSource = (url: URL) =>
  Effect.gen(function* runReadSource() {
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
    Effect.gen(function* checkIsExactlyWhatTheGuestSources() {
      const options = guestBundleOptions(true)
      assert.strictEqual(yield* readSource(guestBundleUrl), yield* compileGuestBundle(options))
      assert.strictEqual(yield* syncGuestBundle(options), "up to date")
    })
  )

  it.effect("keeps each program line for line with its source, holding only its one entry function", () =>
    Effect.gen(function* checkKeepsEachProgramLineForLine() {
      for (const { name, program, source } of programs) {
        const lines = (yield* readSource(source)).split("\n")
        const compiled = program.split("\n")
        const at = compiled.findIndex((line) => line.startsWith(`function ${name}(`))
        assert.isAtLeast(at, 0, `${name} in ${source.pathname}`)
        assert.isTrue(
          required(lines[at]).startsWith(`function ${name}(`),
          `${name} sits on its source's line ${at + 1}`
        )
        assert.strictEqual(compiled.filter((line) => line.startsWith("function ")).length, 1)

        assert.notMatch(program, /^\s*(?:import|export)\b/mu)
        assert.notInclude(program, "): GuestSolveResult")
      }
    })
  )

  it.effect("the shown generator is the program the VM runs, fits its column, and ends in the solve call", () =>
    Effect.gen(function* checkTheShownGeneratorIsTheProgram() {
      for (const sheet of ["dungeon", "wfc", "pcb", "roster"] as const) {
        const code = generatorCode(sheet)
        assert.match(code, /^function generate\(gen, config\) \{/u)
        assert.match(code, /\n\}$/u)
        assert.match(code, /gen\.(?:choose|sample)\(/u)
        assert.include(code, "gen.fail(")

        for (const line of code.split("\n")) {
          assert.isAtMost(line.length, 118, `${sheet}: ${line}`)
        }

        assert.match(code, /\n {2}\/\/ snapshot board for replay and verification\n {2}gen\.track\(/u)

        const statements = code
          .split("\n")
          .filter((line) => !line.trim().startsWith("//"))
          .join("\n")

        assert.notMatch(statements, /\bundo|restore|structuredClone|rollback/iu)

        assert.match(programOf(code), /\nconst __solve = solve\nlet __forkgenGenerate = null; \(\(\) => \{\n/u)
        assert.match(
          programOf(code),
          /\nif \(typeof generate === "function"\) __forkgenGenerate = generate\n\}\)\(\)\nif \(__forkgenGenerate === null\) throw new Error\("__FORKGEN_NO_GENERATE__"\)\nreturn __solve\(request, __forkgenGenerate\)$/u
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
      const solverTrimmed = solverGuestSource.split("\n").map((line) => line.replace(/\s+$/u, ""))

      for (const line of solverTrimmed) {
        assert.isAtMost(line.length, 118, `solver: ${line}`)
      }

      for (const { source } of programs) {
        const raw = yield* readSource(source)
        assert.notMatch(raw, /[\]\w]!(?:\.|\[|\b|\+)/u, `non-null assertion in ${source.pathname}`)
      }
    })
  )
})
