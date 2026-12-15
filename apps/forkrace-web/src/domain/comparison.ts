import { cameraForSchedule, initialSelection, playbackOf } from "./playback.ts"
import type { Playback } from "./playback.ts"
import type { RaceReport, TraceEvent } from "./race.ts"

export interface Comparison {
  readonly broken: Playback
  readonly fixed: Playback
  readonly setup: number
  readonly ticks: number
}

export const isBlockingGuard = (step: TraceEvent) =>
  step.kind === "guard" && (step.label.startsWith("ignoreClick(") || step.label.startsWith("dropStale("))

const guardEvent = (playback: Playback) => {
  const { trace } = playback.run
  const explicitGuard = trace.find(isBlockingGuard)

  if (explicitGuard !== undefined) {
    return explicitGuard
  }

  const rotation = trace.find((step) => step.label.startsWith("POST /oauth/token"))

  if (rotation === undefined) {
    return playback.event
  }

  return trace.find((step) => step.lane !== rotation.lane && step.label.startsWith("401 ")) ?? rotation
}

const blockingRun = (report: RaceReport, scheduleKey: string) => {
  const matched = cameraForSchedule(report, scheduleKey)
  const key = matched === undefined ? null : scheduleKey
  const candidate = playbackOf(report, { ...initialSelection, scheduleKey: key })

  if (candidate === null) {
    return null
  }

  const guard = guardEvent(candidate)

  return playbackOf(report, {
    cameraId: candidate.camera.id,
    scheduleKey: candidate.scheduleKey,
    tick: guard?.tick ?? null,
  })
}

export const comparisonOf = (
  buggy: RaceReport,
  fixedReport: RaceReport,
  scheduleKey: string | null
): Comparison | null => {
  const chosen = playbackOf(buggy, { ...initialSelection, scheduleKey })
  const broken = chosen?.camera.verdict === "incident" && chosen.fault !== null ? chosen : playbackOf(buggy)

  if (broken === null || buggy.scenario !== fixedReport.scenario) {
    return null
  }

  const fixed = blockingRun(fixedReport, broken.scheduleKey)

  if (fixed === null) {
    return null
  }

  const firstRequest = fixed.run.trace.find((event) => event.kind === "request")
  const setup = Math.max(0, (firstRequest?.tick ?? 1) - 1)
  const preflight = fixed.run.trace.slice(0, setup).every((event) => event.kind === "guard") ? setup : 0

  return { broken, fixed, setup: preflight, ticks: Math.max(broken.ticks, fixed.ticks - preflight) }
}
