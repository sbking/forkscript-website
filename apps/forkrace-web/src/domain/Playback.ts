/**
 * Which schedule the console is showing, and at which step: pure functions from a report and the user's selection,
 * shared by the page's `update` and its `view`, so a selection the report can't satisfy is always clamped the same
 * way on both sides.
 */
import type { Camera, RaceReport, ScheduleRun, Snapshot, TraceEvent } from "./Race.ts"

/** What the user picked: a camera (`null` for the default), a schedule inside it, and a step (`null` for the end). */
export interface Selection {
  readonly camera: number | null
  readonly schedule: number
  readonly tick: number | null
}

export const initialSelection: Selection = { camera: null, schedule: 0, tick: null }

/** What the console shows for a selection. */
export interface Playback {
  readonly cameraIndex: number
  readonly camera: Camera
  readonly scheduleIndex: number
  readonly run: ScheduleRun
  /** The schedule's steps: ticks run from 0 (before either call) to `ticks` (the end). */
  readonly ticks: number
  readonly tick: number
  /** The step that led to `tick`, or `null` at tick 0. */
  readonly event: TraceEvent | null
  /** The page at `tick`. */
  readonly snapshot: Snapshot
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

/** The camera a fresh selection lands on: the first incident, so the bug shows at once, else the first camera. */
export const defaultCameraIndex = (report: RaceReport): number => {
  const incident = report.cameras.findIndex((camera) => camera.verdict === "incident")
  return incident < 0 ? 0 : incident
}

/** The page at `tick` of `run`: the initial page at 0, else the snapshot after step `tick`. */
export const snapshotAt = (report: RaceReport, run: ScheduleRun, tick: number): Snapshot =>
  tick <= 0 ? report.initial : (run.trace[Math.min(tick, run.trace.length) - 1]?.snapshot ?? report.initial)

/** The selection resolved against `report`, clamped into range; `null` when the report has no cameras. */
export const playbackOf = (report: RaceReport, selection: Selection): Playback | null => {
  if (report.cameras.length === 0) return null
  const cameraIndex =
    selection.camera === null
      ? defaultCameraIndex(report)
      : clamp(Math.trunc(selection.camera), 0, report.cameras.length - 1)
  const camera = report.cameras[cameraIndex]!
  const scheduleIndex = clamp(Math.trunc(selection.schedule), 0, Math.max(0, camera.schedules.length - 1))
  const run = camera.schedules[scheduleIndex] ?? {
    schedule: [],
    trace: [],
    traceCapped: false,
    summary: camera.summary,
  }
  const ticks = run.trace.length
  const tick = selection.tick === null ? ticks : clamp(Math.trunc(selection.tick), 0, ticks)
  return {
    cameraIndex,
    camera,
    scheduleIndex,
    run,
    ticks,
    tick,
    event: tick === 0 ? null : (run.trace[tick - 1] ?? null),
    snapshot: snapshotAt(report, run, tick),
  }
}

/** The ticks at which one call was in flight: `[request tick, response tick]`, both inclusive. */
export interface Span {
  readonly lane: number
  readonly from: number
  readonly to: number
  readonly label: string
  /** Whether the lane resumed on the call's response inside the trace. */
  readonly answered: boolean
}

/**
 * The request/response spans of a trace, as the packet bus draws them, paired by call: a lane can have several
 * calls in flight. A request never answered runs to the end.
 */
export const spansOf = (trace: ReadonlyArray<TraceEvent>): ReadonlyArray<Span> => {
  const open = new Map<number, TraceEvent>()
  const spans: Array<Span> = []
  for (const event of trace) {
    if (event.call === null) continue
    if (event.kind === "request") open.set(event.call, event)
    else if (event.kind === "response") {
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
  return spans.sort((a, b) => a.from - b.from || a.lane - b.lane)
}

/** `[0, 1, 0, 1]`: a schedule as the scheduler's picks read. */
export const formatSchedule = (schedule: ReadonlyArray<number>): string =>
  schedule.length === 0 ? "[ ]" : `[${schedule.join(", ")}]`

/** `07`: a tick or a count as the timecode shows it. */
export const pad2 = (n: number): string => String(Math.max(0, Math.trunc(n))).padStart(2, "0")
