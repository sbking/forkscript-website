import { NodeServices } from "@effect/platform-node"
import { assert, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"

import { bundleUrl, expectedBundle } from "../scripts/guest-bundle.ts"
import { handlerSources, programSources } from "../src/guest/patchbay.guest.bundle.ts"

it.layer(NodeServices.layer)("patchbay guest bundle", (testIt) => {
  testIt.effect("matches the checked-in bundle file byte for byte", () =>
    Effect.gen(function* verifyBundleFreshness() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const expected = yield* expectedBundle
      const actual = yield* path.fromFileUrl(bundleUrl).pipe(Effect.flatMap((file) => fs.readFileString(file)))
      assert.strictEqual(actual, expected)
    })
  )

  testIt.effect("exports clean domain-named guest programs with zero banned jargon", () =>
    Effect.sync(() => {
      assert.include(programSources.maze, "const Nav = Fx.define<{")
      assert.include(programSources.maze, '}>("Nav")')
      assert.include(programSources.maze, "function findExit()")
      assert.include(programSources.race, "const Sched = Fx.define<{")
      assert.include(programSources.race, '}>("Sched")')
      assert.include(programSources.race, "function withdrawTwice()")
      assert.include(programSources.odds, "const Dice = Fx.define<{")
      assert.include(programSources.odds, '}>("Dice")')
      assert.include(programSources.odds, "function dragonStrike()")
      assert.include(programSources.color, "const Color = Fx.define<{")
      assert.include(programSources.color, '}>("Color")')
      assert.include(programSources.color, "function colorGraph()")

      for (const source of [programSources.maze, programSources.race, programSources.odds, programSources.color]) {
        assert.notInclude(source, "defineEffect")
        assert.notInclude(source, "returns<")
        assert.notInclude(source, "Fork.choose")
        assert.notInclude(source, "FRKSEAL1")
        assert.notInclude(source, "k.abort")
        assert.notInclude(source, ";")

        for (const line of source.split("\n")) {
          assert.isAtMost(line.length, 68, line)
        }
      }

      for (const key of ["cap", "branch", "mc", "single"] as const) {
        const snippet = handlerSources[key]
        assert.include(snippet, key === "cap" ? "Fx.handler" : "Fx.collector")
        assert.notInclude(snippet, "Effect.handler")
        assert.notInclude(snippet, "Handlers.use")

        if (key === "cap") {
          assert.include(snippet, "capObserve")
        } else {
          assert.include(snippet, "k.resume")
        }

        assert.include(snippet, "Fx.use")
        assert.notInclude(snippet, "k.abort()")
        const lines = snippet.split("\n")
        assert.isAtLeast(lines.length, 14)
        assert.isAtMost(lines.length, 23)

        for (const line of lines) {
          assert.isFalse(line.trimEnd().endsWith(";"), `${key}: ${line}`)
          assert.isAtMost(line.length, 46, `${key}: ${line}`)
        }
      }

      const search = handlerSources.aStar
      assert.include(search, "const aStar = Fx.handler(Nav, {")
      assert.include(search, "Fx.use(aStar)")
      assert.include(search, "pushCandidate(")
      assert.include(search, "popMin()")
      assert.include(search, "k.resume(choice)")
      assert.include(search, "isGoal(trace)")
      assert.isAtMost(search.split("\n").length, 26)
      assert.include(handlerSources.cap, 'k.abort("budget_cap")')
      assert.include(handlerSources.cap, "return: capReturn,")
      assert.include(handlerSources.cap, "capObserve(limit, ev, energy, k)")
      assert.include(handlerSources.branch, "primaryObserve(ev, energy, k)")
      assert.include(handlerSources.mc, "primaryObserve(ev, energy, k)")
      assert.include(handlerSources.mc, "let first = true")
      assert.include(handlerSources.mc, "for (let i = 0; i < samples; i++)")
      assert.include(handlerSources.single, "primaryObserve(ev, energy, k)")
      assert.include(handlerSources.single, 'policy === "random"')

      const raceNonBlank = programSources.race.split("\n").filter((line) => line.trim() !== "").length
      assert.isAtMost(raceNonBlank, 24)

      const colorNonBlank = programSources.color.split("\n").filter((line) => line.trim() !== "").length
      assert.isAtMost(colorNonBlank, 26)

      const oddsNonBlank = programSources.odds.split("\n").filter((line) => line.trim() !== "").length
      assert.isAtMost(oddsNonBlank, 28)

      for (const key of ["branch", "mc"] as const) {
        assert.notInclude(handlerSources[key], "forks.value", key)
      }
    })
  )
})
