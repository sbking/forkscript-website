import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"

import {
  bundleUrl,
  compileEngineSource,
  expectedBundle,
  probDeclaration,
  syncProbGuestBundle,
} from "../scripts/guest-bundle.ts"
import { fullEngine, handlerExcerpt } from "../src/components/HandlerPeek.ts"
import {
  bayesModelSource,
  probDeclarationSource,
  probEngineSource,
  sonarModelSource,
  trueskillModelSource,
  wordleModelSource,
} from "../src/guest/prob.guest.bundle.ts"

const readSource = (url: URL) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

const modelUrl = (name: string) => new URL(`../src/guest/models/${name}.model.ts`, import.meta.url)

layer(NodeServices.layer)("guest bundle", (it) => {
  it.effect("is exactly what its sources compile to (run `build:guest` after editing the engine or a model)", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* readSource(bundleUrl), yield* expectedBundle)
      assert.strictEqual(yield* syncProbGuestBundle(true), "up to date")
    })
  )

  it.effect("assembles the modular engine sources cleanly with runInference and systematicResample", () =>
    Effect.gen(function* () {
      const compiled = yield* compileEngineSource
      assert.strictEqual(probEngineSource, compiled.code)
      const lines = probEngineSource.split("\n")
      const entryIndex = lines.findIndex((line) => line.startsWith("function runInference("))
      const resampleIndex = lines.findIndex((line) => line.startsWith("function systematicResample("))
      assert.isAtLeast(entryIndex, 0)
      assert.isAtLeast(resampleIndex, 0)
    })
  )

  it.effect("ships each model's TypeScript as written, for the Live Model editor", () =>
    Effect.gen(function* () {
      const shipped = {
        wordle: wordleModelSource,
        sonar: sonarModelSource,
        bayes: bayesModelSource,
        trueskill: trueskillModelSource,
      }
      for (const [name, text] of Object.entries(shipped)) {
        assert.strictEqual(text, yield* readSource(modelUrl(name)), name)
        assert.match(text, /export function model\(\s*prob: Prob, input: /, name)
        assert.notMatch(text, /runInference|Fx\.handler|k\.resume/, name)
        text
          .split("\n")
          .forEach((line, index) => assert.isAtMost(line.length, 98, `${name} line ${index + 1}: ${line}`))
      }
    })
  )

  it.effect("opens each model on its `model` function with readable line widths", () =>
    Effect.gen(function* () {
      const shipped = {
        wordle: wordleModelSource,
        sonar: sonarModelSource,
        bayes: bayesModelSource,
        trueskill: trueskillModelSource,
      }
      for (const [name, text] of Object.entries(shipped)) {
        const lines = text.split("\n")
        const first = lines.findIndex((line) => /^(export )?(function|const) /.test(line))
        assert.match(lines[first] ?? "", /^export function model\(/, name)
        for (const opening of ["export function model(", "function medical(", "function monty("]) {
          const at = lines.findIndex((line) => line.startsWith(opening))
          if (at < 0) continue
          const end = lines.indexOf("}", at)
          lines
            .slice(at, end + 1)
            .forEach((line, index) =>
              assert.isAtMost(line.length, 100, `${name} ${opening} line ${at + index + 1}: ${line}`)
            )
        }
      }
    })
  )

  it.effect("shows the Prob declaration as written, numbered where its stripped form runs in the engine", () =>
    Effect.gen(function* showsDeclaration() {
      assert.strictEqual(probDeclarationSource, yield* probDeclaration)
      const [shown] = fullEngine()
      const start = shown?.start ?? 0
      const lines = shown?.lines ?? []
      const stripped = probEngineSource.split("\n").slice(start - 1, start - 1 + lines.length)
      assert.match(stripped[0] ?? "", /^\s*const Prob = Fx\.define$/u)
      assert.match(stripped.at(-1) ?? "", /^\s*\("Prob"\)$/u)
      assert.strictEqual(lines[0], "const Prob = Fx.define<{")
      assert.strictEqual(lines.at(-1), '}>("Prob")')

      const operations = lines.slice(1, -1)

      assert.deepStrictEqual(
        operations.map((line) => /^\s*(?<name>\w+)/u.exec(line)?.groups?.name),
        ["flip", "categorical", "uniformInt", "observe", "factor"]
      )

      for (const operation of operations) {
        assert.include(operation, "label?: string")
      }
    })
  )

  it("keeps every line the Handler Peek shows readable and non-empty", () => {
    const excerpts = [...fullEngine(), handlerExcerpt("exact"), handlerExcerpt("importance"), handlerExcerpt("smc")]
    assert.lengthOf(fullEngine(), 7)
    for (const code of excerpts) {
      assert.isAbove(code.lines.length, 3, code.title)
      code.lines.forEach((line, index) =>
        assert.isAtMost(line.length, 96, `${code.title} line ${code.start + index}: ${line}`)
      )
    }
  })
})
