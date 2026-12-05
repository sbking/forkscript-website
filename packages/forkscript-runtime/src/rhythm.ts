import { Array as Arr, Number as Num, Option, Order, Record, Schema } from "effect"

export const RHYTHM_UNIT = 24

export const RHYTHM_HALF = 12

export const RHYTHM_SUB = 4

export const RHYTHM_BASELINE_IN_LINE = 17

export const RHYTHM_BASELINE_PHASE = (RHYTHM_HALF + RHYTHM_BASELINE_IN_LINE) % RHYTHM_UNIT

export const RHYTHM_LOCKED_MAX_PX = 1.5

export const RHYTHM_SLIGHT_MAX_PX = 3.5

export const RHYTHM_MODERATE_MAX_PX = 6.5

export const RHYTHM_COLUMN_UNIT = 24

export const RHYTHM_COLUMN_UNIT_COMPACT = 16

export const RHYTHM_COMPACT_MAX_WIDTH = 640

export const RHYTHM_BAR_HEIGHT = 2 * RHYTHM_UNIT

export const RHYTHM_MAX_SHEAR_PX = 1

const SNAP_EPSILON_PX = 0.05

// oxlint-disable-next-line eslint/no-redeclare -- A Schema and its decoded type share one name across TypeScript's value and type namespaces.
export const RhythmTier = Schema.Literals(["locked", "slight", "moderate", "severe"])

export type RhythmTier = typeof RhythmTier.Type

// oxlint-disable-next-line eslint/no-redeclare -- A Schema and its decoded type share one name across TypeScript's value and type namespaces.
export const RhythmSample = Schema.Struct({
  surface: Schema.String,
  selector: Schema.String,
  text: Schema.String,
  baselineY: Schema.Finite,
  driftPx: Schema.Finite,
})

export type RhythmSample = typeof RhythmSample.Type

// oxlint-disable-next-line eslint/no-redeclare -- A Schema and its decoded type share one name across TypeScript's value and type namespaces.
export const RhythmOffender = Schema.Struct({
  ...RhythmSample.fields,
  score: Schema.Int,
  tier: RhythmTier,
})

export type RhythmOffender = typeof RhythmOffender.Type

const TierCounts = {
  totalLines: Schema.Int,
  alignedLines: Schema.Int,
  slightCount: Schema.Int,
  moderateCount: Schema.Int,
  severeCount: Schema.Int,
  offGridCount: Schema.Int,
  maxAbsDriftPx: Schema.Finite,
}

// oxlint-disable-next-line eslint/no-redeclare -- A Schema and its decoded type share one name across TypeScript's value and type namespaces.
export const RhythmSurfaceSummary = Schema.Struct({
  surface: Schema.String,
  score: Schema.Int,
  ...TierCounts,
})

export type RhythmSurfaceSummary = typeof RhythmSurfaceSummary.Type

// oxlint-disable-next-line eslint/no-redeclare -- A Schema and its decoded type share one name across TypeScript's value and type namespaces.
export const RhythmAuditSummary = Schema.Struct({
  score: Schema.Int,
  ...TierCounts,
  lockedPercent: Schema.Int,
  bySurface: Schema.Array(RhythmSurfaceSummary),
  offenders: Schema.Array(RhythmOffender),
})

export type RhythmAuditSummary = typeof RhythmAuditSummary.Type

export const ClippedElement = Schema.Struct({
  selector: Schema.String,
  right: Schema.Finite,
  vw: Schema.Finite,
  text: Schema.String,
})

// oxlint-disable-next-line eslint/no-redeclare -- A Schema and its decoded type share one name across TypeScript's value and type namespaces.
export const HorizontalAudit = Schema.Struct({
  viewport: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
  colUnit: Schema.Int,
  topbarHeight: Schema.Finite,
  overflowX: Schema.Finite,
  clippedCount: Schema.Int,
  clipped: Schema.Array(ClippedElement),
  leftShears: Schema.Record(Schema.String, Schema.NullOr(Schema.Finite)),
  rightShears: Schema.Record(Schema.String, Schema.NullOr(Schema.Finite)),
  maxShearPx: Schema.Finite,
})

export type HorizontalAudit = typeof HorizontalAudit.Type

const roundTo = (value: number, places: number): number => Num.round(value, places)

export const signedModuloDrift = (value: number, period: number, phase = 0): number => {
  const raw = (((value - phase) % period) + period) % period

  return raw >= period / 2 ? raw - period : raw
}

export const baselineDriftPx = (baselineY: number): number =>
  signedModuloDrift(baselineY, RHYTHM_UNIT, RHYTHM_BASELINE_PHASE)

export const boundaryDriftPx = (boundaryY: number): number => signedModuloDrift(boundaryY, RHYTHM_UNIT, 0)

export const lineScoreFromDrift = (driftPx: number): number =>
  Math.round(100 * (1 - Math.min(RHYTHM_HALF, Math.abs(driftPx)) / RHYTHM_HALF))

export const classifyRhythmDrift = (driftPx: number, lockedMaxPx = RHYTHM_LOCKED_MAX_PX): RhythmTier => {
  const abs = Math.abs(driftPx)

  if (abs <= lockedMaxPx) {
    return "locked"
  }

  if (abs <= RHYTHM_SLIGHT_MAX_PX) {
    return "slight"
  }

  if (abs <= RHYTHM_MODERATE_MAX_PX) {
    return "moderate"
  }

  return "severe"
}

export const snapPaddingForHeight = (intrinsicHeightPx: number): number => {
  if (!Number.isFinite(intrinsicHeightPx) || intrinsicHeightPx <= 0) {
    return 0
  }

  const rem = intrinsicHeightPx % RHYTHM_UNIT

  if (rem < SNAP_EPSILON_PX || RHYTHM_UNIT - rem < SNAP_EPSILON_PX) {
    return 0
  }

  return roundTo(RHYTHM_UNIT - rem, 2)
}

export const dockFloorPaddingForTop = (unpaddedDockTopPx: number): number => {
  if (!Number.isFinite(unpaddedDockTopPx)) {
    return 0
  }

  const rem = ((unpaddedDockTopPx % RHYTHM_UNIT) + RHYTHM_UNIT) % RHYTHM_UNIT

  if (rem < SNAP_EPSILON_PX || RHYTHM_UNIT - rem < SNAP_EPSILON_PX) {
    return 0
  }

  return roundTo(rem, 2)
}

export const columnUnitForViewport = (viewportWidth: number): number =>
  viewportWidth <= RHYTHM_COMPACT_MAX_WIDTH ? RHYTHM_COLUMN_UNIT_COMPACT : RHYTHM_COLUMN_UNIT

export const columnDistancePx = (value: number, unit: number): number => {
  const rem = ((value % unit) + unit) % unit

  return roundTo(Math.min(rem, unit - rem), 1)
}

export const shearPx = (a: Option.Option<number>, b: Option.Option<number>): Option.Option<number> =>
  Option.zipWith(a, b, (x, y) => roundTo(Math.abs(x - y), 1))

export const isHorizontalRhythmClean = (audit: HorizontalAudit): boolean =>
  audit.overflowX === 0 &&
  audit.clippedCount === 0 &&
  audit.topbarHeight === RHYTHM_BAR_HEIGHT &&
  audit.maxShearPx <= RHYTHM_MAX_SHEAR_PX

interface Scored {
  readonly sample: RhythmSample
  readonly abs: number
  readonly score: number
  readonly tier: RhythmTier
}

const summarizeScored = (scored: readonly Scored[]) => {
  const count = (tier: RhythmTier) => Arr.countBy(scored, (s) => s.tier === tier)
  const totalLines = scored.length
  const alignedLines = count("locked")
  const slightCount = count("slight")
  const moderateCount = count("moderate")
  const severeCount = count("severe")

  return {
    score: totalLines === 0 ? 100 : Math.round(Num.sumAll(scored.map((s) => s.score)) / totalLines),
    totalLines,
    alignedLines,
    slightCount,
    moderateCount,
    severeCount,
    offGridCount: slightCount + moderateCount + severeCount,
    maxAbsDriftPx: roundTo(
      Arr.reduce(scored, 0, (max, s) => Math.max(max, s.abs)),
      1
    ),
  }
}

export const summarizeRhythmAudit = (
  samples: readonly RhythmSample[],
  tolerancePx = RHYTHM_LOCKED_MAX_PX
): RhythmAuditSummary => {
  const scored = samples.map((sample): Scored => ({
    sample,
    abs: Math.abs(sample.driftPx),
    score: lineScoreFromDrift(sample.driftPx),
    tier: classifyRhythmDrift(sample.driftPx, tolerancePx),
  }))

  const totals = summarizeScored(scored)

  const bySurface = Record.toEntries(Arr.groupBy(scored, (s) => s.sample.surface)).map(
    ([surface, group]): RhythmSurfaceSummary => ({ surface, ...summarizeScored(group) })
  )

  return {
    ...totals,
    lockedPercent: totals.totalLines === 0 ? 100 : Math.round((totals.alignedLines / totals.totalLines) * 100),
    bySurface,
    offenders: scored.flatMap((s): RhythmOffender[] =>
      s.tier === "locked" ? [] : [{ ...s.sample, score: s.score, tier: s.tier }]
    ),
  }
}

const byBaseline = Order.mapInput(Order.Number, (offender: RhythmOffender) => offender.baselineY)

export const formatRhythmReportForAgent = (summary: RhythmAuditSummary): string => {
  const lines = [
    `Vertical Rhythm Audit (24px baseline, phase ${RHYTHM_BASELINE_PHASE}px): score ${summary.score}/100 · ` +
      `${summary.alignedLines}/${summary.totalLines} lines locked (${summary.lockedPercent}%) · ` +
      `off-grid: ${summary.offGridCount} (slight ${summary.slightCount}, moderate ${summary.moderateCount}, ` +
      `severe ${summary.severeCount}) · max drift ${summary.maxAbsDriftPx}px.`,
  ]

  if (summary.bySurface.length > 0) {
    lines.push(
      `Per-surface: ${summary.bySurface
        .map((s) => `${s.surface}=${s.score}/100(${s.offGridCount}/${s.totalLines} off, max ${s.maxAbsDriftPx}px)`)
        .join(" | ")}`
    )
  }

  if (summary.offenders.length > 0) {
    lines.push("First root-cause drift per surface:")
    const groups = Arr.groupBy(summary.offenders, (o) => o.surface)

    for (const group of Record.values(groups)) {
      const first = Arr.min(group, byBaseline)
      const sign = first.driftPx >= 0 ? "+" : ""
      lines.push(
        `  - [${first.surface}] ${first.selector} @ y=${first.baselineY}px: ${sign}${first.driftPx}px ` +
          `(${first.tier}, score ${first.score}) "${first.text}"`
      )
    }
  }

  return lines.join("\n")
}
