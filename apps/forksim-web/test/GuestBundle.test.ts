import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"

import {
  bundleUrl,
  compileEngineSource,
  expectedBundle,
  policyFiles,
  policyUrl,
  syncSimGuestBundle,
} from "../scripts/guest-bundle.ts"
import { handlerExcerpts } from "../src/components/Bays.ts"
import { policyTemplates } from "../src/domain/Domains.ts"
import { domainIds } from "../src/domain/Sim.ts"
import * as Bundle from "../src/guest/sim.guest.bundle.ts"

const readSource = (url: URL) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

layer(NodeServices.layer)("guest bundle", (it) => {
  it.effect("is exactly what its sources compile to (run `build:guest` after editing the engine or a policy)", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* readSource(bundleUrl), yield* expectedBundle)
      assert.strictEqual(yield* syncSimGuestBundle(true), "up to date")
    })
  )

  it.effect("assembles the modular engine sources cleanly with runSim and all four suites", () =>
    Effect.gen(function* () {
      const compiled = yield* compileEngineSource
      assert.strictEqual(Bundle.simEngineSource, compiled.code)
      const entryIndex = Bundle.simEngineSource.split("\n").findIndex((line) => line.startsWith("function runSim("))
      assert.isAtLeast(entryIndex, 0)
      assert.notInclude(Bundle.simEngineSource, ".toString()")
    })
  )

  it.effect("ships each policy template's TypeScript as written, for the Policy Rule Bay", () =>
    Effect.gen(function* () {
      for (const [name, file] of policyFiles) {
        const text = Bundle[name]
        assert.strictEqual(text, yield* readSource(policyUrl(file)), file)
        assert.match(text, /^export default function policy\(/m, file)
        assert.notMatch(text, /Sim\.|runSim|k\.resume|\bFx\./, file)
        text
          .split("\n")
          .forEach((line, index) => assert.isAtMost(line.length, 96, `${file} line ${index + 1}: ${line}`))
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
      assert.notMatch(code.lines[0]!, /is missing from the engine bundle/, code.title)
    }
    assert.include(excerpts[0]!.lines.join("\n"), "const Sim = Fx.define<{")
    assert.include(excerpts[0]!.lines.join("\n"), "choose(label: string, options: ReadonlyArray<number>): number")
    assert.strictEqual(excerpts[0]?.lines.at(-1), '  }>("Sim")')
    assert.include(excerpts[1]!.lines.join("\n"), "Fx.shared")
    assert.include(excerpts[2]!.lines.join("\n"), "function simClauses(): SimClauses")
    assert.include(excerpts[2]!.lines.join("\n"), "k.abort(label)")
    assert.include(excerpts[3]!.lines.join("\n"), "function body(): WorldResult")
    assert.include(excerpts[3]!.lines.join("\n"), "stats.value.setupRuns++")
    assert.include(excerpts[3]!.lines.join("\n"), "Fx.use(Fx.handler(Sim, simClauses)).run(body)")
  })
})
