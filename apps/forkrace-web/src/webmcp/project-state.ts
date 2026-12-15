import { Predicate } from "effect"

import { bundledSource } from "#domain/bundled-source"
import { comparisonOf } from "#domain/comparison"
import { guideItem, guideLead } from "#domain/guide"
import { scheduleKeyOf } from "#domain/playback"
import type { Playback } from "#domain/playback"
import type { Camera, Lane, RaceReport } from "#domain/race"
import { scenarioIds, scenarioMeta } from "#domain/scenario-catalog"

import { fixedRequestOf, playbackFor, premiseText, requestOf, shownOf, tallyText } from "../app-state.ts"
import type { AppModel, AppQueries, Shown } from "../app-state.ts"
import { searchOf } from "../routes.ts"
import type { ForkraceCamera, ForkracePlayback, ForkraceState, ForkraceStatus } from "./forkrace-state.ts"

const tapes = scenarioIds.map((id) => {
  const { number, name, pr, file, title } = scenarioMeta[id]

  return { id, number, name, pr, file, title }
})

const camerasOf = (cameras: readonly Camera[]): ForkraceCamera[] => {
  let offset = 0

  return cameras.map((item, camera) => {
    const firstTiming = offset
    const timings = item.schedules.length
    offset += timings

    return {
      camera,
      cameraId: item.id,
      verdict: item.verdict,
      verdictLabel: item.verdictLabel,
      summary: item.summary,
      firstTiming,
      timings,
      scheduleKeys: item.schedules.map(scheduleKeyOf),
    }
  })
}

const playbackState = (
  playback: Playback | null,
  cameras: readonly ForkraceCamera[],
  lanes: readonly Lane[],
  playing: boolean
): ForkracePlayback | null => {
  if (playback === null) {
    return null
  }

  const { camera, event, scheduleKey, tick, ticks } = playback
  const owner = cameras.find((item) => item.cameraId === camera.id)

  if (owner === undefined) {
    return null
  }

  const schedule = owner.scheduleKeys.indexOf(scheduleKey)

  return {
    camera: owner.camera,
    cameraId: camera.id,
    schedule,
    scheduleKey,
    timing: owner.firstTiming + schedule,
    verdict: camera.verdict,
    summary: playback.run.summary,
    tick,
    ticks,
    anchorTick: playback.fault?.tick ?? ticks,
    playing,
    step:
      event === null
        ? null
        : {
            tick: event.tick,
            lane: lanes[event.lane]?.label ?? `Lane ${event.lane}`,
            kind: event.kind,
            label: event.label,
            detail: event.detail,
            line: event.line,
          },
  }
}

const statusOf = (waiting: boolean, failed: boolean): ForkraceStatus => {
  if (waiting) {
    return "EXPLORING"
  }

  return failed ? "FAILED" : "ON AIR"
}

const comparisonState = (comparison: ReturnType<typeof comparisonOf>, fixed: RaceReport | undefined) =>
  comparison === null || fixed === undefined
    ? null
    : {
        brokenTick: comparison.broken.tick,
        fixedTick: comparison.fixed.tick,
        fixedScheduleKey: comparison.fixed.scheduleKey,
        fixedGuard: comparison.fixed.event?.label ?? "",
        fixedIncidents: fixed.incidents,
      }

const timingsState = (shown: Shown) => {
  const { run } = shown

  return run === null
    ? null
    : {
        tally: tallyText(shown),
        timings: run.report.explored,
        branches: run.report.branches,
        incidents: run.report.incidents,
        clean: run.report.clean,
        bounded: run.report.truncated,
        capped: run.report.capped,
        elapsedMs: run.elapsedMs,
      }
}

const guideState = (model: AppModel, hint: string) => {
  const topic = model.guideTopic === null ? null : guideItem(model.guideTopic)

  return {
    guide: model.guideOpen,
    topic: model.guideTopic,
    card: topic === null ? null : { title: topic.title, lookingAt: topic.text, forkscript: guideLead, tryThis: hint },
  }
}

export const webMcpStateOf = (model: AppModel, queries: AppQueries): ForkraceState => {
  const request = requestOf(model)
  const { tape } = searchOf(model.route)
  const meta = scenarioMeta[tape]
  const pr = request?.variant ?? "buggy"
  const shown = shownOf(queries.race, request)
  const proof = shownOf(queries.fixed, fixedRequestOf(model))
  const { run } = shown
  const report = run?.report
  const cameras = camerasOf(report?.cameras ?? [])
  const lanes = report?.lanes ?? meta.lanes.map((label) => ({ label, arg: "" }))
  const playback = playbackFor(model, queries)
  const edited = (request?.source ?? null) !== null
  const failure = shown.failure ?? proof.failure

  const comparison =
    report === undefined || proof.run === null ? null : comparisonOf(report, proof.run.report, model.scheduleKey)

  return {
    page: Predicate.isTagged(model.route, "Lab") ? "console" : "not-found",
    tape,
    pr,
    tapes,
    runNonce: model.runNonce,
    comparing: model.comparing,
    comparison: comparisonState(comparison, proof.run?.report),
    status: statusOf(shown.waiting || proof.waiting, failure !== null),
    code: { file: meta.file, source: request?.source ?? bundledSource[tape][pr], edited, editorOpen: model.editing },
    failure,
    timings: timingsState(shown),
    cameras,
    playback: playbackState(comparison?.broken ?? playback, cameras, lanes, model.playing),
    explain: guideState(model, meta.fix),
    lesson: {
      title: meta.title,
      premise: premiseText(tape, pr, edited),
      fixHint: meta.fix,
      invariant: meta.invariant,
      prevents: meta.prevents,
      lanes: lanes.map((lane) => lane.label),
    },
  }
}
