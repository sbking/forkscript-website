import { assert, it } from "@effect/vitest"
import type { Json } from "@forkscript-website/forkscript-runtime"
import { Effect } from "effect"

import type { PatchRunRequest } from "#domain/patchbay"
import {
  isColorClipped,
  isColorConflict,
  isColorValid,
  isMazeReached,
  isOddsWin,
  isRaceFloorClip,
  isRaceOversell,
  isRaceSafe,
  OddsTotalBranchUnits,
  summarizeOdds,
} from "#domain/patchbay"

import { patchConfigOf, patchRunKeyOf, PatchVm } from "../src/services/patch-vm.ts"

const baseRequest: PatchRunRequest = {
  programId: "maze",
  handler: "branchAll",
  middleware: "budgetCap",
  budgetLimit: 40,
  samples: 24,
  seed: 42,
  singleBias: "low",
}

it.layer(PatchVm.layerInline)("PatchVm live ForkScript execution", (testIt) => {
  testIt.effect("runs 01 MAZE branch-and-bound with setup once and isolates mutable path arrays per branch", () =>
    Effect.gen(function* verifyMazeBranchAndBound() {
      const vm = yield* PatchVm
      const capped = yield* vm.runPatch(baseRequest)
      const full = yield* vm.runPatch({ ...baseRequest, middleware: "none" })

      assert.strictEqual(capped.result.setupRuns, 1)
      assert.strictEqual(capped.result.traces.length, 10)
      assert.strictEqual(capped.result.cleanupRuns, 10)
      assert.strictEqual(capped.result.traces.filter(isMazeReached).length, 5)
      assert.strictEqual(capped.result.clippedCount, 5)

      const best = capped.result.traces.find((t) => t.balance === 70)
      assert.isDefined(best)
      assert.deepStrictEqual(best?.log, ["B1", "B2", "B3", "C3", "D3", "D4"])

      assert.strictEqual(full.result.setupRuns, 1)
      assert.strictEqual(full.result.traces.length, 11)
      assert.strictEqual(full.result.settledCount, 11)
      assert.strictEqual(full.result.clippedCount, 0)
      assert.strictEqual(full.result.traces.filter(isMazeReached).length, 7)
      assert.isAbove(capped.result.scopeFrames?.length ?? 0, 0)

      const held = yield* vm.runPatch({ ...baseRequest, traceScope: false })
      assert.strictEqual(held.result.traces.length, capped.result.traces.length)
      assert.strictEqual(held.result.scopeFrames?.length ?? 0, 0)
    })
  )

  testIt.effect("runs 01 MAZE Monte Carlo and singleRun SAFE/BOLD cleanly", () =>
    Effect.gen(function* verifyMazeHandlers() {
      const vm = yield* PatchVm
      const mc = yield* vm.runPatch({ ...baseRequest, handler: "monteCarlo", samples: 28 })
      assert.strictEqual(mc.result.setupRuns, 1)
      assert.strictEqual(mc.result.traces.length, 28)
      assert.strictEqual(mc.result.cleanupRuns, 28)
      assert.strictEqual(mc.result.settledCount + mc.result.clippedCount, 28)

      const safe = yield* vm.runPatch({ ...baseRequest, handler: "singleRun", middleware: "none", singleBias: "low" })
      const bold = yield* vm.runPatch({ ...baseRequest, handler: "singleRun", middleware: "none", singleBias: "high" })

      assert.strictEqual(safe.result.setupRuns, 1)
      assert.strictEqual(safe.result.traces.length, 1)
      assert.strictEqual(safe.result.traces[0]?.balance, 32)
      assert.deepStrictEqual(safe.result.traces[0]?.log, ["A2", "B2", "B3", "C3", "C4", "D4"])

      assert.strictEqual(bold.result.setupRuns, 1)
      assert.strictEqual(bold.result.traces.length, 1)
      assert.strictEqual(bold.result.traces[0]?.balance, 0)
      assert.deepStrictEqual(bold.result.traces[0]?.log, ["B1", "C1", "D1"])

      const randomSingle = yield* vm.runPatch({
        ...baseRequest,
        handler: "singleRun",
        middleware: "none",
        singleBias: "random",
        seed: 777,
      })

      assert.strictEqual(randomSingle.result.setupRuns, 1)
      assert.strictEqual(randomSingle.result.traces.length, 1)
    })
  )

  testIt.effect("hides the -$20 double-spend in 02 RACE singleRun and exposes all 18 in branchAll", () =>
    Effect.gen(function* verifyRaceExplorer() {
      const vm = yield* PatchVm

      const singleLow = yield* vm.runPatch({
        ...baseRequest,
        programId: "race",
        handler: "singleRun",
        middleware: "budgetCap",
        budgetLimit: 0,
        singleBias: "low",
      })

      const singleHigh = yield* vm.runPatch({
        ...baseRequest,
        programId: "race",
        handler: "singleRun",
        middleware: "budgetCap",
        budgetLimit: 0,
        singleBias: "high",
      })

      assert.strictEqual(singleLow.result.setupRuns, 1)
      assert.strictEqual(singleLow.result.traces.length, 1)
      assert.strictEqual(singleLow.result.clippedCount, 0)
      assert.strictEqual(singleLow.result.traces[0]?.balance, 40)

      assert.strictEqual(singleHigh.result.setupRuns, 1)
      assert.strictEqual(singleHigh.result.traces.length, 1)
      assert.strictEqual(singleHigh.result.clippedCount, 0)
      assert.strictEqual(singleHigh.result.traces[0]?.balance, 40)

      const branchRun = yield* vm.runPatch({
        ...baseRequest,
        programId: "race",
        handler: "branchAll",
        middleware: "budgetCap",
        budgetLimit: 0,
      })

      assert.strictEqual(branchRun.result.setupRuns, 1)
      assert.strictEqual(branchRun.result.traces.length, 20)
      assert.strictEqual(branchRun.result.traces.filter(isRaceSafe).length, 2)
      assert.strictEqual(branchRun.result.traces.filter(isRaceOversell).length, 18)
      assert.strictEqual(branchRun.result.traces.filter(isRaceFloorClip).length, 0)

      for (const race of branchRun.result.traces.filter(isRaceOversell)) {
        assert.strictEqual(race.balance, -20)
      }

      const strictGuard = yield* vm.runPatch({
        ...baseRequest,
        programId: "race",
        handler: "branchAll",
        middleware: "budgetCap",
        budgetLimit: 60,
      })

      assert.strictEqual(strictGuard.result.traces.filter(isRaceOversell).length, 0)
      assert.strictEqual(strictGuard.result.traces.filter(isRaceFloorClip).length, 20)
    })
  )

  testIt.effect(
    "computes exact 150/720 5e / d20 slay probability across 105 branches in 03 ODDS and prunes fragile HP under budgetCap",
    () =>
      Effect.gen(function* verifyOddsScope() {
        const vm = yield* PatchVm

        const exact = yield* vm.runPatch({
          ...baseRequest,
          programId: "odds",
          handler: "branchAll",
          middleware: "budgetCap",
          budgetLimit: 8,
        })

        assert.strictEqual(exact.result.setupRuns, 1)
        assert.strictEqual(exact.result.traces.length, 105)
        assert.strictEqual(exact.result.traces.filter(isOddsWin).length, 50)
        assert.strictEqual(exact.result.clippedCount, 9)

        const summary = summarizeOdds(exact.result.traces, "branchAll")
        assert.strictEqual(summary.winUnits, 150)
        assert.strictEqual(summary.totalUnits, OddsTotalBranchUnits)
        assert.approximately(summary.winRate, (150 / 720) * 100, 0.01)
        assert.strictEqual(summary.fumbleUnits, 36)
        assert.strictEqual(summary.missUnits, 288)
        assert.strictEqual(summary.hitUnits, 360)
        assert.strictEqual(summary.critUnits, 36)

        const strictHp = yield* vm.runPatch({
          ...baseRequest,
          programId: "odds",
          handler: "branchAll",
          middleware: "budgetCap",
          budgetLimit: 14,
        })

        assert.isAbove(strictHp.result.clippedCount, exact.result.clippedCount)

        const mc = yield* vm.runPatch({
          ...baseRequest,
          programId: "odds",
          handler: "monteCarlo",
          middleware: "budgetCap",
          budgetLimit: 8,
          samples: 24,
        })

        assert.strictEqual(mc.result.setupRuns, 1)
        assert.strictEqual(mc.result.traces.length, 24)

        const singleBold = yield* vm.runPatch({
          ...baseRequest,
          programId: "odds",
          handler: "singleRun",
          middleware: "none",
          singleBias: "high",
        })

        assert.strictEqual(singleBold.result.traces[0]?.balance, 24)
        assert.deepStrictEqual(singleBold.result.traces[0]?.log, ["CRIT!"])
        assert.deepStrictEqual(singleBold.result.traces[0]?.rolls, [20, 6, 6])

        const singleSafe = yield* vm.runPatch({
          ...baseRequest,
          programId: "odds",
          handler: "singleRun",
          middleware: "none",
          singleBias: "low",
        })

        assert.strictEqual(singleSafe.result.traces[0]?.balance, 0)
        assert.deepStrictEqual(singleSafe.result.traces[0]?.log, ["NAT 1", "BREATH"])
        assert.deepStrictEqual(singleSafe.result.traces[0]?.rolls, [1])
      })
  )

  testIt.effect(
    "solves 04 COLOR 14-node planar constellation with 1x setup, unique 29 pt optimum, cap pruning, and greedy clashes",
    () =>
      Effect.gen(function* verifyColorScope() {
        const vm = yield* PatchVm

        const full = yield* vm.runPatch({
          ...baseRequest,
          programId: "color",
          handler: "branchAll",
          middleware: "none",
          budgetLimit: 18,
        })

        assert.strictEqual(full.result.setupRuns, 1)
        assert.strictEqual(full.result.traces.length, 115)
        assert.strictEqual(full.result.traces.filter(isColorValid).length, 6)
        assert.strictEqual(full.result.traces.filter(isColorConflict).length, 109)
        assert.strictEqual(full.result.clippedCount, 0)

        const optimal = full.result.traces.find((t) => t.balance === 29)
        assert.isDefined(optimal)
        assert.deepStrictEqual(optimal?.log, [
          "b=R2",
          "c=R3",
          "d=R2",
          "e=R1",
          "f=R1",
          "g=R2",
          "h=R1",
          "i=R2",
          "j=R2",
          "k=R3",
          "l=R1",
          "m=R1",
          "n=R2",
        ])

        const capped = yield* vm.runPatch({
          ...baseRequest,
          programId: "color",
          handler: "branchAll",
          middleware: "budgetCap",
          budgetLimit: 18,
        })

        assert.strictEqual(capped.result.setupRuns, 1)
        assert.strictEqual(capped.result.traces.filter(isColorValid).length, 3)
        assert.strictEqual(capped.result.traces.filter(isColorClipped).length, 3)

        const singleSafe = yield* vm.runPatch({
          ...baseRequest,
          programId: "color",
          handler: "singleRun",
          middleware: "none",
          singleBias: "low",
        })

        assert.strictEqual(singleSafe.result.traces.length, 1)
        assert.strictEqual(singleSafe.result.traces[0]?.balance, 0)
        assert.deepStrictEqual(singleSafe.result.traces[0]?.log, ["b!=R1"])

        const singleBold = yield* vm.runPatch({
          ...baseRequest,
          programId: "color",
          handler: "singleRun",
          middleware: "none",
          singleBias: "high",
        })

        assert.strictEqual(singleBold.result.traces.length, 1)
        assert.strictEqual(singleBold.result.traces[0]?.balance, 0)
        assert.deepStrictEqual(singleBold.result.traces[0]?.log, ["b=R3", "c!=R3"])
      })
  )

  testIt.effect("builds Json-safe patch configs without undefined optional fields and stable cache keys", () =>
    Effect.sync(() => {
      const plainConfig: Json = patchConfigOf(baseRequest)
      assert.isFalse("stepChoices" in plainConfig)
      assert.strictEqual(patchConfigOf(baseRequest).traceScope, true)
      assert.strictEqual(patchConfigOf({ ...baseRequest, traceScope: false }).traceScope, false)
      assert.strictEqual(patchRunKeyOf(baseRequest), patchRunKeyOf({ ...baseRequest, traceScope: true }))

      const steppedRequest: PatchRunRequest = {
        ...baseRequest,
        handler: "singleRun",
        singleBias: "step",
        stepChoices: [1, 0],
      }

      const steppedConfig: Json = patchConfigOf(steppedRequest)
      assert.deepStrictEqual(structuredClone(steppedConfig), steppedConfig)
      assert.notStrictEqual(patchRunKeyOf(steppedRequest), patchRunKeyOf({ ...steppedRequest, stepChoices: [1] }))
    })
  )
})
