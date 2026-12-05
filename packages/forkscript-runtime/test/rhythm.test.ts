import { assert, describe, it } from "@effect/vitest"
import { Arbitrary, Effect, Option, Schema } from "effect"

import * as Rhythm from "../src/rhythm.ts"

const sample = (surface: string, baselineY: number, text = "line"): Rhythm.RhythmSample => ({
  surface,
  selector: `.${surface} p`,
  text,
  baselineY,
  driftPx: Rhythm.baselineDriftPx(baselineY),
})

const integerBetween = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }))

const quarterPixels = (max: number) =>
  Arbitrary.schema(integerBetween(-4 * max, 4 * max)).pipe(Arbitrary.map((quarters) => quarters / 4))

const nearestGridDistance = (value: number) => {
  const rem = ((value % Rhythm.RHYTHM_UNIT) + Rhythm.RHYTHM_UNIT) % Rhythm.RHYTHM_UNIT

  return Math.min(rem, Rhythm.RHYTHM_UNIT - rem)
}

const SNAP_TOLERANCE_PX = 0.05 + 0.005

describe("Rhythm properties", () => {
  it.prop(
    "baseline and boundary drift repeat every 24px",
    { y: quarterPixels(100_000), turns: integerBetween(-1000, 1000) },
    ({ turns, y }) => {
      const shifted = y + Rhythm.RHYTHM_UNIT * turns
      assert.strictEqual(Rhythm.baselineDriftPx(shifted), Rhythm.baselineDriftPx(y))
      assert.strictEqual(Rhythm.boundaryDriftPx(shifted), Rhythm.boundaryDriftPx(y))
    },
    { arbitrary: { runs: 500 } }
  )

  it.prop(
    "signed drift is half-open, in [-period/2, period/2), and lands on the grid",
    { value: quarterPixels(100_000), phase: quarterPixels(240), period: integerBetween(1, 240) },
    ({ period, phase, value }) => {
      const drift = Rhythm.signedModuloDrift(value, period, phase)
      assert.isAtLeast(drift, -period / 2)
      assert.isBelow(drift, period / 2)
      assert.strictEqual((((value - phase - drift) % period) + period) % period, 0)
    },
    { arbitrary: { runs: 500 } }
  )

  it.prop(
    "snap padding is under one unit and lands a block on the grid",
    { height: quarterPixels(10_000) },
    ({ height }) => {
      const padding = Rhythm.snapPaddingForHeight(height)
      assert.isAtLeast(padding, 0)
      assert.isBelow(padding, Rhythm.RHYTHM_UNIT)

      if (height > 0) {
        assert.isAtMost(nearestGridDistance(height + padding), SNAP_TOLERANCE_PX)
      } else {
        assert.strictEqual(padding, 0)
      }
    },
    { arbitrary: { runs: 500 } }
  )

  it.prop(
    "a dock floor padding lands a bar top on the grid",
    { top: quarterPixels(10_000) },
    ({ top }) => {
      const padding = Rhythm.dockFloorPaddingForTop(top)
      assert.isAtLeast(padding, 0)
      assert.isBelow(padding, Rhythm.RHYTHM_UNIT)
      assert.isAtMost(nearestGridDistance(top - padding), SNAP_TOLERANCE_PX)
    },
    { arbitrary: { runs: 500 } }
  )

  it.prop(
    "anything within the snapping tolerance of a grid line needs no padding",
    { units: integerBetween(1, 400), hundredths: integerBetween(-4, 4) },
    ({ hundredths, units }) => {
      const height = units * Rhythm.RHYTHM_UNIT + hundredths / 100
      assert.strictEqual(Rhythm.snapPaddingForHeight(height), 0)
      assert.strictEqual(Rhythm.dockFloorPaddingForTop(height), 0)
    },
    { arbitrary: { runs: 300 } }
  )
})

describe("Rhythm", () => {
  it("puts alphabetic baselines on 5 mod 24", () => {
    assert.strictEqual(Rhythm.RHYTHM_BASELINE_PHASE, 5)

    for (const y of [5, 29, 53, 485]) {
      assert.strictEqual(Rhythm.baselineDriftPx(y), 0)
    }

    assert.strictEqual(Rhythm.baselineDriftPx(6.5), 1.5)
    assert.strictEqual(Rhythm.baselineDriftPx(3), -2)
    assert.strictEqual(Rhythm.baselineDriftPx(17), -12)
    assert.strictEqual(Rhythm.boundaryDriftPx(48), 0)
    assert.strictEqual(Rhythm.boundaryDriftPx(-1), -1)
    assert.strictEqual(Rhythm.signedModuloDrift(-19, 24, 5), 0)
  })

  it("scores and classifies drift into severity tiers", () => {
    assert.strictEqual(Rhythm.lineScoreFromDrift(0), 100)
    assert.strictEqual(Rhythm.lineScoreFromDrift(-6), 50)
    assert.strictEqual(Rhythm.lineScoreFromDrift(30), 0)
    assert.deepStrictEqual(
      [0, 1.5, -1.6, 3.5, 3.6, -6.5, 6.6].map((d) => Rhythm.classifyRhythmDrift(d)),
      ["locked", "locked", "slight", "slight", "moderate", "moderate", "severe"]
    )
    assert.strictEqual(Rhythm.classifyRhythmDrift(2, 2.5), "locked")
  })

  it("snaps block heights and dock floors to the 24px grid", () => {
    assert.strictEqual(Rhythm.snapPaddingForHeight(48), 0)
    assert.strictEqual(Rhythm.snapPaddingForHeight(47.97), 0)
    assert.strictEqual(Rhythm.snapPaddingForHeight(50), 22)
    assert.strictEqual(Rhythm.snapPaddingForHeight(25.333), 22.67)
    assert.strictEqual(Rhythm.snapPaddingForHeight(Number.NaN), 0)
    assert.strictEqual(Rhythm.snapPaddingForHeight(-3), 0)
    assert.strictEqual(Rhythm.dockFloorPaddingForTop(730), 10)
    assert.strictEqual(Rhythm.dockFloorPaddingForTop(720.01), 0)
    assert.strictEqual(Rhythm.dockFloorPaddingForTop(-2), 22)
    assert.strictEqual(Rhythm.dockFloorPaddingForTop(Number.POSITIVE_INFINITY), 0)
  })

  it("measures horizontal columns and plumb shear", () => {
    assert.strictEqual(Rhythm.columnUnitForViewport(640), 16)
    assert.strictEqual(Rhythm.columnUnitForViewport(641), 24)
    assert.strictEqual(Rhythm.columnDistancePx(50, 24), 2)
    assert.strictEqual(Rhythm.columnDistancePx(70, 24), 2)
    assert.strictEqual(Rhythm.columnDistancePx(-3, 16), 3)
    assert.deepStrictEqual(Rhythm.shearPx(Option.some(24.04), Option.some(24)), Option.some(0))
    assert.deepStrictEqual(Rhythm.shearPx(Option.some(30), Option.none()), Option.none())
  })

  it("summarizes an audit per surface with the first drift on each", () => {
    const summary = Rhythm.summarizeRhythmAudit([
      sample("editor", 29),
      sample("editor", 60, "late"),
      sample("editor", 57, "earlier"),
      sample("tree", 5),
      sample("tree", 12.5, "far"),
    ])

    assert.strictEqual(summary.totalLines, 5)
    assert.strictEqual(summary.alignedLines, 2)
    assert.strictEqual(summary.lockedPercent, 40)
    assert.strictEqual(summary.slightCount, 0)
    assert.strictEqual(summary.moderateCount, 1)
    assert.strictEqual(summary.severeCount, 2)
    assert.strictEqual(summary.offGridCount, 3)
    assert.strictEqual(summary.maxAbsDriftPx, 7.5)
    assert.deepStrictEqual(
      summary.bySurface.map((s) => [s.surface, s.totalLines, s.offGridCount]),
      [
        ["editor", 3, 2],
        ["tree", 2, 1],
      ]
    )
    assert.deepStrictEqual(Schema.decodeSync(Rhythm.RhythmAuditSummary)(summary), summary)

    const report = Rhythm.formatRhythmReportForAgent(summary)
    assert.include(report, "score ")
    assert.include(report, "[editor] .editor p @ y=57px: +4px (moderate")
    assert.notInclude(report, '"late"')
    assert.include(report, "[tree] .tree p @ y=12.5px: +7.5px (severe")
  })

  it("scores an empty audit as fully locked", () => {
    const summary = Rhythm.summarizeRhythmAudit([])
    assert.strictEqual(summary.score, 100)
    assert.strictEqual(summary.lockedPercent, 100)
    assert.deepStrictEqual(summary.bySurface, [])
  })

  it.effect("gates horizontal audits decoded from the page", () =>
    Effect.gen(function* gatesHorizontalAuditsDecoded() {
      const audit = yield* Schema.decodeEffect(Rhythm.HorizontalAudit)({
        viewport: { width: 1280, height: 800 },
        colUnit: 24,
        topbarHeight: 48,
        overflowX: 0,
        clippedCount: 0,
        clipped: [],
        leftShears: { selectVsBrand: 0, brandVsColUnit: null },
        rightShears: { badgeVsExpected: 0.4 },
        maxShearPx: 0.4,
      })

      assert.isTrue(Rhythm.isHorizontalRhythmClean(audit))
      assert.isFalse(Rhythm.isHorizontalRhythmClean({ ...audit, maxShearPx: 1.2 }))
      assert.isFalse(Rhythm.isHorizontalRhythmClean({ ...audit, topbarHeight: 47 }))
    })
  )
})
