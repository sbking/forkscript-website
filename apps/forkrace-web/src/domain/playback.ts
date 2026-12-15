import type { Camera, RaceReport, ScheduleRun, Snapshot, TraceEvent } from "./race.ts"

export interface Selection {
  readonly cameraId: string | null
  readonly scheduleKey: string | null
  readonly tick: number | null
}

export const initialSelection: Selection = { cameraId: null, scheduleKey: null, tick: null }

export const scheduleKeyOf = (run: ScheduleRun) => {
  const picks = run.schedule.join(".") || "root"

  if (run.traceCapped) {
    return `p-${picks}-cap-${run.trace.length}`
  }

  return run.schedule.length === 0 ? `p-${picks}-end-${run.trace.length}` : `p-${picks}`
}

export interface Playback {
  readonly camera: Camera
  readonly run: ScheduleRun
  readonly scheduleKey: string
  readonly ticks: number
  readonly tick: number
  readonly fault: TraceEvent | null
  readonly event: TraceEvent | null
  readonly snapshot: Snapshot
}

export const firstFault = (run: ScheduleRun) => run.trace.find((event) => event.kind === "fault") ?? null

export const snapshotAt = (report: RaceReport, run: ScheduleRun, tick: number): Snapshot =>
  tick <= 0 ? report.initial : (run.trace[Math.min(tick, run.trace.length) - 1]?.snapshot ?? report.initial)

export const defaultCamera = (report: RaceReport) =>
  report.cameras.find(
    (camera) => camera.verdict === "incident" && camera.schedules.some((run) => firstFault(run) !== null)
  ) ??
  report.cameras.find((camera) => camera.verdict === "incident") ??
  report.cameras[0]

export const cameraForSchedule = (report: RaceReport, key: string) =>
  report.cameras.find((camera) => camera.schedules.some((run) => scheduleKeyOf(run) === key))

const resolveCamera = (report: RaceReport, selection: Selection) => {
  const owner = selection.scheduleKey === null ? undefined : cameraForSchedule(report, selection.scheduleKey)

  return owner ?? report.cameras.find((camera) => camera.id === selection.cameraId) ?? defaultCamera(report)
}

const defaultRun = (camera: Camera) => {
  if (camera.verdict === "incident") {
    return camera.schedules.find((run) => firstFault(run) !== null) ?? camera.schedules[0]
  }

  return camera.schedules[0]
}

export const playbackOf = (report: RaceReport, selection: Selection = initialSelection): Playback | null => {
  const camera = resolveCamera(report, selection)

  if (camera === undefined) {
    return null
  }

  const run =
    camera.schedules.find((candidate) => scheduleKeyOf(candidate) === selection.scheduleKey) ?? defaultRun(camera)

  if (run === undefined) {
    return null
  }

  const ticks = run.trace.length
  const fault = firstFault(run)
  const initial = fault?.tick ?? ticks
  const tick = Math.min(ticks, Math.max(0, Math.trunc(selection.tick ?? initial)))

  return {
    camera,
    run,
    scheduleKey: scheduleKeyOf(run),
    ticks,
    tick,
    fault,
    event: run.trace[tick - 1] ?? null,
    snapshot: snapshotAt(report, run, tick),
  }
}

export interface Span {
  readonly lane: number
  readonly from: number
  readonly to: number
  readonly label: string
  readonly answered: boolean
}

export const spansOf = (trace: readonly TraceEvent[]): readonly Span[] => {
  const open = new Map<number, TraceEvent>()
  const spans: Span[] = []

  for (const event of trace) {
    if (event.call === null) {
      continue
    }

    if (event.kind === "request") {
      open.set(event.call, event)
    } else if (event.kind === "response") {
      const request = open.get(event.call)

      if (request !== undefined) {
        spans.push({ lane: request.lane, from: request.tick, to: event.tick, label: request.label, answered: true })
        open.delete(event.call)
      }
    }
  }

  for (const request of open.values()) {
    spans.push({ lane: request.lane, from: request.tick, to: trace.length, label: request.label, answered: false })
  }

  return spans.toSorted((a, b) => a.from - b.from || a.lane - b.lane)
}

export const formatSchedule = (schedule: readonly number[]): string =>
  schedule.length === 0 ? "[ ]" : `[${schedule.join(", ")}]`

export const pad2 = (n: number): string => String(Math.max(0, Math.trunc(n))).padStart(2, "0")

export const tickLabel = (tick: number) => `t${pad2(tick)}`
