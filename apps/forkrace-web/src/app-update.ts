import { Command, Router } from "@effect/ui"
import { Predicate, Record, Schema } from "effect"

import { loadDemos } from "#components/demos-link"
import { bundledSource } from "#domain/bundled-source"
import { cameraForSchedule, initialSelection } from "#domain/playback"
import type { Playback } from "#domain/playback"
import { ScenarioIdSchema } from "#domain/scenario-catalog"
import type { Variant } from "#domain/scenario-catalog"

import { AppDef, playbackFor, requestOf, shownOf } from "./app-state.ts"
import { AppRoute, searchOf } from "./routes.ts"
import type { RaceRoute, RaceSearch } from "./routes.ts"

const dispatch = AppDef.update(($) => $.model)

type Step = Parameters<typeof dispatch>[0]

const isScenario = Schema.is(ScenarioIdSchema)

const patch = (route: RaceRoute, changes: Partial<RaceSearch>) =>
  Predicate.isTagged(route, "Lab")
    ? [Router.patchSearch(AppRoute, route, changes, { history: "push" }).pipe(Command.asNoop)]
    : []

const paused = { ...initialSelection, playing: false }

const switched = {
  ...paused,
  comparing: false,
  hintOpen: false,
  bundledRetry: false,
  guideOpen: false,
  guideTopic: null,
  engineOpen: false,
}

const selectMode = ($: Step, pr: Variant) => {
  if (Predicate.isTagged($.model.route, "Lab") && $.model.route.search.pr === pr && !$.model.comparing) {
    return $.model
  }

  return $.evolve({ ...switched, editing: false }).run(...patch($.model.route, { pr }))
}

const seek = ($: Step, tick: (playback: Playback) => number) => {
  const playback = playbackFor($.model, $.queries)

  if (playback === null || $.model.comparing) {
    return $.model
  }

  return $.evolve({ tick: Math.min(playback.ticks, Math.max(0, tick(playback))), playing: false })
}

const reportOf = ($: Step) => shownOf($.queries.race, requestOf($.model)).run?.report

export const update = {
  ChangedRoute: AppDef.update("ChangedRoute", ($, { route }) => {
    const before = searchOf($.model.route)
    const after = searchOf(route)

    if (before.tape === after.tape && before.pr === after.pr) {
      return $.evolve({ route })
    }

    return $.evolve({ route, ...switched })
  }),
  ClickedDemosLink: AppDef.update("ClickedDemosLink", ($) => $.run(loadDemos)),
  SelectedTapeTab: AppDef.update("SelectedTapeTab", ($, { value }) =>
    isScenario(value) && value !== searchOf($.model.route).tape
      ? $.run(...patch($.model.route, { tape: value, pr: "buggy" }))
      : $.model
  ),
  ToggledSound: AppDef.update("ToggledSound", ($) => $.evolve({ muted: !$.model.muted })),
  RequestedOpenEngineDialog: AppDef.update("RequestedOpenEngineDialog", ($) =>
    $.evolve({ engineOpen: true, playing: false, guideOpen: false, guideTopic: null })
  ),
  RequestedCloseEngineDialog: AppDef.update("RequestedCloseEngineDialog", ($) => $.evolve({ engineOpen: false })),
  OpenedGuide: AppDef.update("OpenedGuide", ($, { topic }) =>
    $.evolve({ guideOpen: true, guideTopic: topic, playing: false, engineOpen: false })
  ),
  ClosedGuide: AppDef.update("ClosedGuide", ($) => $.evolve({ guideOpen: false, guideTopic: null })),
  ToggledEditLiveSwitch: AppDef.update("ToggledEditLiveSwitch", ($, { checked }) =>
    $.evolve({ editing: checked, comparing: false, playing: false })
  ),
  ClickedApplyFix: AppDef.update("ClickedApplyFix", ($) => selectMode($, "fixed")),
  ClickedCompare: AppDef.update("ClickedCompare", ($) => {
    const current = playbackFor($.model, $.queries)
    const same = current?.camera.verdict === "incident" && current.fault !== null

    return $.evolve({
      ...switched,
      comparing: true,
      editing: false,
      cameraId: same ? current.camera.id : null,
      scheduleKey: same ? current.scheduleKey : null,
    })
  }),
  ClickedRebreakPr: AppDef.update("ClickedRebreakPr", ($) => selectMode($, "buggy")),
  ClickedHintToggle: AppDef.update("ClickedHintToggle", ($) => $.evolve({ hintOpen: !$.model.hintOpen })),
  RequestedRunEditor: AppDef.update("RequestedRunEditor", ($, { source }) => {
    const { pr, tape } = searchOf($.model.route)
    const edit = source === bundledSource[tape][pr] ? null : source

    return $.evolve({
      edits: (edits) => Record.set(edits, tape, Record.set(edits[tape], pr, edit)),
      runNonce: $.model.runNonce + 1,
      bundledRetry: edit === null,
      comparing: false,
      ...paused,
    })
  }),
  RequestedResetEditor: AppDef.update("RequestedResetEditor", ($) => {
    const { pr, tape } = searchOf($.model.route)

    return $.evolve({
      edits: (edits) => Record.set(edits, tape, Record.set(edits[tape], pr, null)),
      bundledRetry: false,
      comparing: false,
      ...paused,
    })
  }),
  SelectedCamera: AppDef.update("SelectedCamera", ($, { cameraId }) =>
    reportOf($)?.cameras.some((camera) => camera.id === cameraId) === true ? $.evolve({ ...paused, cameraId }) : $.model
  ),
  SelectedSchedule: AppDef.update("SelectedSchedule", ($, { scheduleKey }) => {
    const report = reportOf($)

    if (report === undefined) {
      return $.model
    }

    const owner = cameraForSchedule(report, scheduleKey)

    return owner === undefined ? $.model : $.evolve({ ...paused, cameraId: owner.id, scheduleKey })
  }),
  ClickedFirstStep: AppDef.update("ClickedFirstStep", ($) => seek($, () => 0)),
  ClickedPreviousStep: AppDef.update("ClickedPreviousStep", ($) => seek($, (playback) => playback.tick - 1)),
  ClickedNextStep: AppDef.update("ClickedNextStep", ($) => seek($, (playback) => playback.tick + 1)),
  ClickedLastStep: AppDef.update("ClickedLastStep", ($) => seek($, (playback) => playback.ticks)),
  ClickedStepColumn: AppDef.update("ClickedStepColumn", ($, { tick }) => seek($, () => tick)),
  MovedScrubber: AppDef.update("MovedScrubber", ($, { value }) => {
    const tick = Number(value)

    return value.trim() === "" || !Number.isFinite(tick) ? $.model : seek($, () => Math.round(tick))
  }),
  ClickedPlay: AppDef.update("ClickedPlay", ($) => {
    const playback = playbackFor($.model, $.queries)

    if (playback === null || playback.ticks === 0 || $.model.comparing) {
      return $.model
    }

    return $.evolve({
      cameraId: playback.camera.id,
      scheduleKey: playback.scheduleKey,
      tick: playback.tick >= playback.ticks ? 0 : playback.tick,
      playing: true,
    })
  }),
  ClickedPause: AppDef.update("ClickedPause", ($) => $.evolve({ playing: false })),
  Ticked: AppDef.update("Ticked", ($) => {
    const playback = playbackFor($.model, $.queries)

    if (!$.model.playing || playback === null) {
      return $.evolve({ playing: false })
    }

    const tick = Math.min(playback.tick + 1, playback.ticks)

    return $.evolve({ tick, playing: tick < playback.ticks })
  }),
}
