// Deterministic 24px vertical & 24px horizontal Swiss rhythm geometry,
// per-line baseline scoring, block-snap math, and agent diagnostic formatting.
//
// Rhythm contract (ported & adapted from Motive Desk):
// - Major vertical unit: 24px (`RHYTHM_UNIT`), half-unit: 12px (`RHYTHM_HALF`), sub-grid: 4px.
// - Horizontal Swiss column unit: 24px on desktop (>640px), 16px on compact (<=640px).
// - Chrome bars (.topbar, .pane-head, .tabs, .editor-foot, .runbar, .spine-bar, .graph-foot)
//   and container boundaries sit on y ≡ 0 (mod 24) using zero-height inset box-shadow hairlines.
// - 24px text line-boxes sit on y ≡ 12 (mod 24) (vertically centered in 48px chrome bars
//   and padded 12px inside boxed rows/cards).
// - Alphabetic baselines fall on y ≡ (12 + 17) mod 24 = 5 (mod 24).

export const RHYTHM_UNIT = 24
export const RHYTHM_HALF = 12
export const RHYTHM_SUB = 4
export const RHYTHM_BASELINE_IN_LINE = 17
export const RHYTHM_BASELINE_PHASE = (RHYTHM_HALF + RHYTHM_BASELINE_IN_LINE) % RHYTHM_UNIT // 5px

/** Severity thresholds in absolute pixels of baseline drift from `5 mod 24`. */
export const RHYTHM_LOCKED_MAX_PX = 1.5
export const RHYTHM_SLIGHT_MAX_PX = 3.5
export const RHYTHM_MODERATE_MAX_PX = 6.5

/** Signed shortest distance in `[-period / 2, period / 2)` from `value` to `phase (mod period)`. */
export function signedModuloDrift(value, period, phase = 0) {
  const raw = (((value - phase) % period) + period) % period
  return raw >= period / 2 ? raw - period : raw
}

/** Signed pixel drift of a text baseline Y coordinate (in surface space) from `5 mod 24`. */
export function baselineDriftPx(baselineY) {
  return signedModuloDrift(baselineY, RHYTHM_UNIT, RHYTHM_BASELINE_PHASE)
}

/** Signed pixel drift of a container/hairline boundary Y coordinate from `0 mod 24`. */
export function boundaryDriftPx(boundaryY) {
  return signedModuloDrift(boundaryY, RHYTHM_UNIT, 0)
}

/** Per-line rhythm score in `[0, 100]` (0px drift = 100, 12px anti-phase = 0). */
export function lineScoreFromDrift(driftPx) {
  const abs = Math.min(RHYTHM_HALF, Math.abs(driftPx))
  return Math.round(100 * (1 - abs / RHYTHM_HALF))
}

/** Classify signed baseline drift into a visual heatmap & agent severity tier. */
export function classifyRhythmDrift(driftPx, lockedMaxPx = RHYTHM_LOCKED_MAX_PX) {
  const abs = Math.abs(driftPx)
  if (abs <= lockedMaxPx) return 'locked'
  if (abs <= RHYTHM_SLIGHT_MAX_PX) return 'slight'
  if (abs <= RHYTHM_MODERATE_MAX_PX) return 'moderate'
  return 'severe'
}

/** Extra bottom spacer (`0..23.99px`) to snap a variable-height block to an exact 24px multiple. */
export function snapPaddingForHeight(intrinsicHeightPx) {
  if (!Number.isFinite(intrinsicHeightPx) || intrinsicHeightPx <= 0) return 0
  const rem = intrinsicHeightPx % RHYTHM_UNIT
  if (rem < 0.05 || RHYTHM_UNIT - rem < 0.05) return 0
  return Math.round((RHYTHM_UNIT - rem) * 100) / 100
}

/** Extra bottom floor padding (`0..23.99px`) so a bottom-pinned bar lands on `y ≡ 0 (mod 24)`. */
export function dockFloorPaddingForTop(unpaddedDockTopPx) {
  if (!Number.isFinite(unpaddedDockTopPx)) return 0
  const rem = ((unpaddedDockTopPx % RHYTHM_UNIT) + RHYTHM_UNIT) % RHYTHM_UNIT
  if (rem < 0.05 || RHYTHM_UNIT - rem < 0.05) return 0
  return Math.round(rem * 100) / 100
}

/** Aggregate line-level baseline samples into a deterministic scored audit summary. */
export function summarizeRhythmAudit(samples, tolerancePx = RHYTHM_LOCKED_MAX_PX) {
  let alignedLines = 0
  let slightCount = 0
  let moderateCount = 0
  let severeCount = 0
  let maxAbsDriftPx = 0
  let scoreSum = 0
  const offenders = []
  const surfaceAcc = new Map()

  for (const sample of samples) {
    const abs = Math.abs(sample.driftPx)
    const tier = classifyRhythmDrift(sample.driftPx, tolerancePx)
    const score = lineScoreFromDrift(sample.driftPx)

    scoreSum += score
    if (abs > maxAbsDriftPx) maxAbsDriftPx = abs

    let acc = surfaceAcc.get(sample.surface)
    if (!acc) {
      acc = {
        totalLines: 0,
        alignedLines: 0,
        slightCount: 0,
        moderateCount: 0,
        severeCount: 0,
        maxAbsDriftPx: 0,
        scoreSum: 0,
      }
      surfaceAcc.set(sample.surface, acc)
    }
    acc.totalLines += 1
    acc.scoreSum += score
    if (abs > acc.maxAbsDriftPx) acc.maxAbsDriftPx = abs

    if (tier === 'locked') {
      alignedLines += 1
      acc.alignedLines += 1
    } else {
      if (tier === 'slight') {
        slightCount += 1
        acc.slightCount += 1
      } else if (tier === 'moderate') {
        moderateCount += 1
        acc.moderateCount += 1
      } else {
        severeCount += 1
        acc.severeCount += 1
      }
      offenders.push({ ...sample, score, tier })
    }
  }

  const totalLines = samples.length
  const offGridCount = offenders.length
  const lockedPercent = totalLines === 0 ? 100 : Math.round((alignedLines / totalLines) * 100)
  const score = totalLines === 0 ? 100 : Math.round(scoreSum / totalLines)

  const bySurface = []
  for (const [surface, acc] of surfaceAcc) {
    bySurface.push({
      surface,
      score: acc.totalLines === 0 ? 100 : Math.round(acc.scoreSum / acc.totalLines),
      totalLines: acc.totalLines,
      alignedLines: acc.alignedLines,
      slightCount: acc.slightCount,
      moderateCount: acc.moderateCount,
      severeCount: acc.severeCount,
      offGridCount: acc.slightCount + acc.moderateCount + acc.severeCount,
      maxAbsDriftPx: Math.round(acc.maxAbsDriftPx * 10) / 10,
    })
  }

  return {
    score,
    totalLines,
    alignedLines,
    slightCount,
    moderateCount,
    severeCount,
    offGridCount,
    maxAbsDriftPx: Math.round(maxAbsDriftPx * 10) / 10,
    lockedPercent,
    bySurface,
    offenders,
  }
}

/** Concise diagnostic report pinpointing the first root-cause drift in each surface. */
export function formatRhythmReportForAgent(summary) {
  const lines = [
    `Vertical Rhythm Audit (24px baseline, phase 5px): score ${summary.score}/100 · ${summary.alignedLines}/${summary.totalLines} lines locked (${summary.lockedPercent}%) · off-grid: ${summary.offGridCount} (slight ${summary.slightCount}, moderate ${summary.moderateCount}, severe ${summary.severeCount}) · max drift ${summary.maxAbsDriftPx}px.`,
  ]

  if (summary.bySurface.length > 0) {
    lines.push(
      'Per-surface: ' +
        summary.bySurface
          .map(s => `${s.surface}=${s.score}/100(${s.offGridCount}/${s.totalLines} off, max ${s.maxAbsDriftPx}px)`)
          .join(' | '),
    )
  }

  if (summary.offenders.length > 0) {
    const firstBySurface = new Map()
    for (const off of summary.offenders) {
      const existing = firstBySurface.get(off.surface)
      if (!existing || off.baselineY < existing.baselineY) firstBySurface.set(off.surface, off)
    }
    lines.push('First root-cause drift per surface:')
    for (const off of firstBySurface.values()) {
      const sign = off.driftPx >= 0 ? '+' : ''
      lines.push(
        `  - [${off.surface}] ${off.selector} @ y=${off.baselineY}px: ${sign}${off.driftPx}px (${off.tier}, score ${off.score}) "${off.text}"`,
      )
    }
  }

  return lines.join('\n')
}
