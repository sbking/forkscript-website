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
  peakTraceOf,
  programIds,
  programSpecs,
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
  testIt.effect("resumes the best frontier entry first and stops at the goal on all four unchanged programs", () =>
    Effect.gen(function* verifyPrioritySearch() {
      const vm = yield* PatchVm

      for (const programId of programIds) {
        for (const middleware of ["none", "budgetCap"] as const) {
          const request = { ...baseRequest, programId, middleware, budgetLimit: programSpecs[programId].defaultLimit }
          const { result: all } = yield* vm.runPatch({ ...request, branchMode: "all" })
          const { result: search } = yield* vm.runPatch({ ...request, branchMode: "astar" })
          const last = search.traces.at(-1)
          const label = `${programId} / ${middleware}`

          assert.strictEqual(search.setupRuns, 1, label)
          assert.strictEqual(search.cleanupRuns, search.traces.length, label)
          assert.isBelow(search.forks, all.forks, label)
          assert.isBelow(search.expansions, all.expansions, label)
          assert.isAbove(search.scopeFrames?.length ?? 0, 0, label)

          if (last === undefined) {
            throw new Error(`No terminal trace for ${label}`)
          }

          if (programId === "race") {
            assert.deepStrictEqual(last.log, ["A:read", "B:read", "A:check", "B:check", "A:write", "B:write"])
            assert.strictEqual(last.balance, -20)
            assert.strictEqual(last.status, middleware === "budgetCap" ? "clipped" : "settled")
            assert.strictEqual(last.clipAt, middleware === "budgetCap" ? 6 : null)
            assert.strictEqual(search.traces.length, 1)
          } else if (programId === "odds") {
            assert.deepStrictEqual(last.rolls, [20, 6, 6])
            assert.strictEqual(last.balance, 24)
            assert.deepStrictEqual(last.log, ["CRIT!"])
            assert.strictEqual(search.traces.length, 1)
          } else {
            const valid = programId === "maze" ? isMazeReached : isColorValid
            const witness = peakTraceOf(all.traces.filter(valid))

            assert.strictEqual(last.balance, programId === "maze" ? 70 : 29)
            assert.strictEqual(last.balance, witness?.balance)
            assert.strictEqual(search.traces.filter(valid).length, 1)
            assert.deepStrictEqual(last.log, witness?.log)
            assert.deepStrictEqual(last.points, witness?.points)
            assert.strictEqual(search.expansions, search.scopeFrames?.length)
          }
        }
      }
    })
  )

  testIt.effect("restores branch-local histories out of order and respects GHOST and strict budget limits", () =>
    Effect.gen(function* verifySearchMiddleware() {
      const vm = yield* PatchVm
      const request = { ...baseRequest, branchMode: "astar" as const }
      const maze = yield* vm.runPatch(request)
      const held = yield* vm.runPatch({ ...request, traceScope: false })

      assert.deepStrictEqual(maze.result.traces[0]?.log, ["B1", "B2", "B3", "C3", "D3", "D4"])
      assert.deepStrictEqual(maze.result.traces[0]?.points, [100, 95, 90, 85, 80, 75, 70])
      assert.deepStrictEqual(held.result, { ...maze.result, scopeFrames: [] })

      const strictMaze = yield* vm.runPatch({ ...request, budgetLimit: 71 })
      const exhausted = yield* vm.runPatch({ ...baseRequest, budgetLimit: 71 })
      assert.strictEqual(strictMaze.result.settledCount, 0)
      assert.strictEqual(strictMaze.result.forks, exhausted.result.forks)
      assert.strictEqual(strictMaze.result.expansions, exhausted.result.expansions)
      assert.strictEqual(strictMaze.result.clippedCount, exhausted.result.clippedCount)
      assert.isAbove(strictMaze.result.clippedCount, 0)
      assert.deepStrictEqual(strictMaze.result.traces[0]?.points, [100, 95, 90, 85, 80, 75, 70])
      assert.deepStrictEqual(strictMaze.result.scopeFrames?.slice(5, 7), [
        { seq: 5, depth: 6, event: "D4", metric: 70 },
        { seq: 6, depth: 2, event: "C1", metric: 90 },
      ])

      const strictColor = yield* vm.runPatch({ ...request, programId: "color", budgetLimit: 30 })
      assert.isAbove(strictColor.result.clippedCount, 0)
      assert.isFalse(strictColor.result.traces.some(isColorValid))

      const strictRace = yield* vm.runPatch({ ...request, programId: "race", budgetLimit: 60 })
      assert.isTrue(strictRace.result.traces.every(isRaceFloorClip))
      assert.strictEqual(strictRace.result.settledCount, 0)
    })
  )

  testIt.effect("keeps the saved branch mode dormant while another handler is wired", () =>
    Effect.gen(function* verifyOtherHandlers() {
      const vm = yield* PatchVm

      for (const handler of ["monteCarlo", "singleRun"] as const) {
        const regular = yield* vm.runPatch({ ...baseRequest, handler })
        const saved = yield* vm.runPatch({ ...baseRequest, handler, branchMode: "astar" })
        assert.deepStrictEqual(saved.result, regular.result)
      }
    })
  )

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
      assert.strictEqual(patchConfigOf(baseRequest).branchMode, "all")
      assert.strictEqual(patchRunKeyOf(baseRequest), patchRunKeyOf({ ...baseRequest, branchMode: "all" }))
      assert.notStrictEqual(patchRunKeyOf(baseRequest), patchRunKeyOf({ ...baseRequest, branchMode: "astar" }))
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
