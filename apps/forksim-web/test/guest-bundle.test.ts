import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"

import { handlerExcerpts } from "#components/engine-dialog"
import { policyTemplates } from "#domain/domains"

import {
  bundleUrl,
  compileEngineSource,
  expectedBundle,
  policyFiles,
  policyUrl,
  syncSimGuestBundle,
} from "../scripts/guest-bundle.ts"
import { domainIds } from "../src/domain/sim.ts"
import * as Bundle from "../src/guest/sim.guest.bundle.ts"

const readSource = (url: URL) =>
  Effect.gen(function* readGuestSource() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

layer(NodeServices.layer)("guest bundle", (it) => {
  it.effect("is exactly what its sources compile to (run `build:guest` after editing the engine or a policy)", () =>
    Effect.gen(function* verify() {
      assert.strictEqual(yield* readSource(bundleUrl), yield* expectedBundle)
      assert.strictEqual(yield* syncSimGuestBundle(true), "up to date")
    })
  )

  it.effect("assembles the modular engine sources cleanly with runSim and all four suites", () =>
    Effect.gen(function* verify() {
      const compiled = yield* compileEngineSource
      assert.strictEqual(Bundle.simEngineSource, compiled.code)
      const entryIndex = Bundle.simEngineSource.split("\n").findIndex((line) => line.startsWith("function runSim("))
      assert.isAtLeast(entryIndex, 0)
      assert.notInclude(Bundle.simEngineSource, ".toString()")
    })
  )

  it.effect("ships each policy template's TypeScript as written, for the Policy Rule Bay", () =>
    Effect.gen(function* verify() {
      const sources = { ...Bundle }

      for (const [name, file] of policyFiles) {
        const text = sources[name]
        assert.strictEqual(text, yield* readSource(policyUrl(file)), file)
        assert.match(text, /^export default function policy\(/mu, file)
        assert.notMatch(text, /Sim\.|runSim|k\.resume|\bFx\./u, file)

        for (const [index, line] of text.split("\n").entries()) {
          assert.isAtMost(line.length, 54, `${file} line ${index + 1}: ${line}`)
        }
      }

      for (const domain of domainIds) {
        assert.notStrictEqual(policyTemplates[domain].buggy, policyTemplates[domain].fixed, domain)
      }
    })
  )

  it("cuts the VM handler dialog's excerpts from the typed guest engine source", () => {
    const excerpts = handlerExcerpts()
    assert.lengthOf(excerpts, 4)

    for (const code of excerpts) {
      assert.isAbove(code.lines.length, 3, code.title)
      assert.notMatch(code.lines[0] ?? "", /is missing from the engine bundle/u, code.title)

      for (const line of code.lines) {
        assert.isAtMost(line.length, 54, `${code.title} ${line}`)
      }
    }

    const codeAt = (index: number) => excerpts[index]?.lines.join("\n") ?? ""

    assert.include(codeAt(0), "const Sim = Fx.define<{")
    assert.match(codeAt(0), /choose\(\s+label: string,\s+options: ReadonlyArray<number>\s+\): number/u)
    assert.strictEqual(excerpts[0]?.lines.at(-1), '  }>("Sim")')
    assert.include(codeAt(1), "Fx.shared")
    assert.include(codeAt(2), "function simClauses(): SimClauses")
    assert.include(codeAt(2), "k.abort(label)")
    assert.include(codeAt(3), "function body(): WorldResult")
    assert.include(codeAt(3), "stats.value.setupRuns++")
    assert.include(codeAt(3), "Fx.handler(Sim, simClauses)")
    assert.include(codeAt(3), "Fx.use(handler).run(body)")
  })
})
