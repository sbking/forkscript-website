import { assert, it as test } from "@effect/vitest"
import { Effect } from "effect"

import { marginScale } from "#components/scenario-probe"
import { candidateTone, distributionOf, scenarioValue, steppedCase } from "#components/stress-matrix"
import { cellValue, toneOf, worstIndexOf } from "#components/view-format"
import type { Check, SimRun } from "#domain/sim"

import { BundledRuns } from "./fixtures.ts"

const stressOf = (run: SimRun) => {
  if (run.report.mode !== "stress") {
    throw new TypeError("Expected a stress report")
  }

  return run.report
}

test.layer(BundledRuns.layer)("outcome bay", (it) => {
  it.effect("counts each world once, including the near-limit pass", () =>
    Effect.gen(function* verify() {
      const { pricing } = yield* BundledRuns
      const parts = distributionOf(stressOf(pricing))

      assert.deepStrictEqual(
        parts.map(({ kind, amount, percent }) => [kind, amount, percent]),
        [
          ["pass", 42, 84],
          ["near", 1, 2],
          ["fail", 7, 14],
        ]
      )
    })
  )

  it.effect("leaves a zero-width violation band when every case passes", () =>
    Effect.gen(function* verify() {
      const { pricingFixed, pricingOptimal } = yield* BundledRuns

      for (const run of [pricingFixed, pricingOptimal]) {
        const [pass, near, fail] = distributionOf(stressOf(run))

        assert.strictEqual(fail?.amount, 0)
        assert.strictEqual(fail?.percent, 0)
        assert.strictEqual((pass?.percent ?? 0) + (near?.percent ?? 0), 100)
      }
    })
  )

  it.effect("selects the worst case and displays its broken invoice instead of its passing margin", () =>
    Effect.gen(function* verify() {
      const { pricing } = yield* BundledRuns
      const report = stressOf(pricing)
      const selected = report.scenarios[worstIndexOf(report)]

      if (selected === undefined) {
        throw new TypeError("Missing selected world")
      }

      assert.strictEqual(selected.id, "S18")
      assert.isTrue(selected.checks[0]?.pass)
      assert.strictEqual(scenarioValue(selected, cellValue), "−$1.00")
      assert.strictEqual(toneOf(selected), "fail")
    })
  )

  it.effect("wraps between violations and restores all fifty stops after a fix", () =>
    Effect.gen(function* verify() {
      const { pricing, pricingFixed } = yield* BundledRuns
      const blocked = stressOf(pricing)
      const allowed = stressOf(pricingFixed)

      assert.strictEqual(steppedCase(blocked, 17, 1), 23)
      assert.strictEqual(steppedCase(blocked, 3, -1), 38)
      assert.strictEqual(steppedCase(blocked, 38, 1), 3)
      assert.strictEqual(steppedCase(allowed, 49, 1), 0)
      assert.strictEqual(steppedCase(allowed, 0, -1), 49)
    })
  )

  it.effect("marks the best safe setting separately from other passing candidates", () =>
    Effect.gen(function* verify() {
      const { pricingSweep } = yield* BundledRuns
      const { report } = pricingSweep

      if (report.mode !== "autotune") {
        throw new TypeError("Expected the seven-candidate sweep")
      }

      assert.deepStrictEqual(
        report.candidates.map((row) => [row.value, candidateTone(row, report.optimal)]),
        [
          [10, "pass"],
          [15, "optimal"],
          [20, "fail"],
          [25, "fail"],
          [30, "fail"],
          [35, "fail"],
          [40, "fail"],
        ]
      )
      assert.strictEqual(candidateTone(undefined, null), "idle")
    })
  )
})

test("scales signed margins from zero and clamps both ends at the available half-track", () => {
  const invoice: Check = {
    name: "invoice",
    op: ">=",
    unit: "$",
    actual: 0,
    limit: 0,
    tolerance: 0,
    margin: 0,
    pass: true,
  }

  assert.strictEqual(marginScale(invoice), 0)
  assert.strictEqual(marginScale({ ...invoice, margin: -0.25 }), 0.25)
  assert.strictEqual(marginScale({ ...invoice, margin: 3, limit: 15 }), 0.2)
  assert.strictEqual(marginScale({ ...invoice, margin: 3, tolerance: 4 }), 0.75)
  assert.strictEqual(marginScale({ ...invoice, margin: 100 }), 1)
  assert.strictEqual(marginScale({ ...invoice, margin: -100 }), 1)
})
