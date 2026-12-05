/**
 * The race engine reaches the VM as string literals generated from `src/guest/race.guest.ts` and `src/guest/engine/`,
 * never as `Function.prototype.toString` of bundled code, so a minifier can't change what the VM runs. These tests
 * keep the checked-in bundle in step with its sources.
 */
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"

import {
  bundleUrl,
  compileEngineSource,
  engineModuleUrl,
  expectedBundle,
  scenarioFiles,
  scenarioUrl,
  stripEngineModule,
  syncRaceGuestBundle,
} from "../scripts/guest-bundle.ts"
import { engineExcerpts } from "../src/components/EngineDialog.ts"
import * as Bundle from "../src/guest/race.guest.bundle.ts"

const readSource = (url: URL) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

layer(NodeServices.layer)("guest bundle", (it) => {
  it.effect("is exactly what its sources compile to (run `build:guest` after editing the engine or a PR)", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* readSource(bundleUrl), yield* expectedBundle)
      assert.strictEqual(yield* syncRaceGuestBundle(true), "up to date")
    })
  )

  it.effect("keeps the driver line for line with race.guest.ts, so excerpts and VM diagnostics align", () =>
    Effect.gen(function* () {
      const driverSource = yield* readSource(engineModuleUrl("race.guest.ts"))
      const strippedDriver = yield* stripEngineModule("race.guest.ts", driverSource)
      const assembled = yield* compileEngineSource
      assert.strictEqual(Bundle.raceEngineSource, assembled)
      const bundleLines = Bundle.raceEngineSource.split("\n")
      const driverLines = driverSource.split("\n")
      assert.strictEqual(strippedDriver.split("\n").length, driverLines.length)
      assert.strictEqual(bundleLines.slice(0, driverLines.length).join("\n"), strippedDriver)
      const at = bundleLines.findIndex((line) => line.startsWith("function runRace("))
      assert.isAtLeast(at, 0)
      assert.include(driverLines[at]!, "function runRace(")
      // The driver is ForkScript's real Promise sub-scheduler, not a list of hand-written schedules.
      assert.include(Bundle.raceEngineSource, "Fx.explorePromisesReport(")
    })
  )

  it.effect("ships each PR's TypeScript as written, as plain async/await code a reviewer would recognise", () =>
    Effect.gen(function* () {
      for (const [name, file] of scenarioFiles) {
        const text = Bundle[name]
        assert.strictEqual(text, yield* readSource(scenarioUrl(file)), file)
        assert.match(text, /^import type \{ \w+Ctx \} from "#forkrace"/, file)
        assert.match(text, /export default async function \w+\(/, file)
        // A PR is ordinary code: no scheduler, no schedule, no exploration in sight.
        assert.notMatch(text, /explorePromises|schedule|Fx\./, file)
        // The PR desk shows every line whole, at 1280 pixels wide as at 1440.
        text.split("\n").forEach((line, i) => assert.isAtMost(line.length, 62, `${file} line ${i + 1}: ${line}`))
      }
    })
  )

  it("cuts the engine dialog's excerpts whole from the shipped engine", () => {
    const excerpts = engineExcerpts()
    assert.lengthOf(excerpts, 2)
    for (const code of excerpts) {
      assert.isAbove(code.lines.length, 10, code.title)
      assert.strictEqual(code.lines.at(-1), "}", code.title)
      assert.strictEqual(Bundle.raceEngineSource.split("\n")[code.start - 1], code.lines[0])
    }
  })
})
