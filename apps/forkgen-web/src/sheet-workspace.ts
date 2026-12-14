import { Mount, Subscription } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"

import type { CodeFailure } from "#components/code-drawer"
import { HeaderBar } from "#components/header-bar"
import { Inspector } from "#components/inspector-panel"
import { BlankPlate, Plate } from "#components/plate-svg"
import type { PlateFailure } from "#components/plate-svg"
import { ReplayBar } from "#components/replay-ribbon"
import { lastStep, stepView } from "#domain/replay"
import type { StepView } from "#domain/replay"
import { InspectorTabSchema, isInteriorWall, maxSeed, minSeed, SheetIdSchema, sheets, wrapSeed } from "#domain/sheet"
import type { Constraints, SheetId } from "#domain/sheet"
import type { SolveReport, SolveRequest } from "#domain/solve"
import { generatorCode } from "#domain/solver-source"

import { studioRoute } from "./routes.ts"
import { Plotter } from "./services/plotter-audio.ts"
import { DrawSeed, loadDemos, navigate, replaceRoute, ReplayKeys, RunSolve } from "./sheet-workspace-commands.ts"
import { PlaybackSpeed, SheetWorkspaceMessage } from "./sheet-workspace-message.ts"
import {
  activeFailure,
  dialSeed,
  initialFailure,
  SheetWorkspaceDef,
  SheetWorkspaceEvents,
  shownConflicts,
  shownReport,
  statusOf,
  viewOf,
} from "./sheet-workspace-state.ts"
import type { SheetWorkspaceModel, ViewPrefs } from "./sheet-workspace-state.ts"

export { noConflictsMessage, reasonsHeading } from "#components/inspector-panel"

export { Brand, DemosLink } from "#components/header-bar"

export { demosHref, DrawSeed, ReplayKeys, RunSolve } from "./sheet-workspace-commands.ts"

export {
  defaultViewPrefs,
  SheetWorkspaceEvents,
  SheetWorkspaceModelSchema,
  ViewPrefsSchema,
  workspaceSnapshot,
} from "./sheet-workspace-state.ts"

export type { SheetWorkspaceModel, SheetWorkspaceProps, ViewPrefs } from "./sheet-workspace-state.ts"

type Speed = typeof PlaybackSpeed.Type

type WorkspaceMessage = typeof SheetWorkspaceMessage.Type

const playbackIntervalMs: Readonly<Record<Speed, number>> = { "1x": 260, "2x": 120 }

const parseSeed = (value: string): number | null => {
  const digits = value.trim()

  if (!/^\d+$/u.test(digits)) {
    return null
  }

  const seed = Number(digits)

  return Number.isFinite(seed) && seed >= minSeed && seed <= maxSeed ? seed : null
}

interface SolveChange {
  readonly pinnedWalls?: readonly number[]
  readonly constraints?: Constraints | undefined
  readonly code?: string | null | undefined
}

const solveWith = (change: SolveChange) =>
  SheetWorkspaceDef.update(($) => {
    const request = $.model.request + 1
    const constraints = change.constraints ?? $.model.constraints
    const pinnedWalls = change.pinnedWalls ?? $.model.pinnedWalls

    const solve: SolveRequest = {
      sheet: $.props.sheet,
      seed: $.props.seed,
      constraints,
      pinnedWalls,
      code: change.code === undefined ? $.props.code : change.code,
    }

    return $.evolve({
      request,
      constraints,
      pinnedWalls,
      solving: true,
      failure: null,
      playing: false,
      step: null,
    }).run(RunSolve.make({ request, solve }))
  })

const leaving = SheetWorkspaceDef.update(($) =>
  $.emit(SheetWorkspaceEvents.Left({ constraints: $.model.constraints, view: viewOf($.model) }))
)

const goTo = (seed: number) =>
  SheetWorkspaceDef.update(($) => {
    const target = wrapSeed(seed)
    const seedDraft = String(target)

    if (target === $.props.seed) {
      return $.evolve({ pendingSeed: null, seedDraft })
    }

    return $.combine(
      (next) =>
        next
          .evolve({ pendingSeed: target, seedDraft })
          .run(navigate(studioRoute({ sheet: next.props.sheet, seed: target, tab: next.props.tab }))),
      leaving
    )
  })

const commitSeed = (value: string) =>
  SheetWorkspaceDef.update(($) => {
    const seed = parseSeed(value)
    const current = dialSeed($.model, $.props)

    return seed === null || seed === current ? $.evolve({ seedDraft: String(current) }) : $.combine(goTo(seed))
  })

const scrubTo = (step: (current: number, last: number) => number) =>
  SheetWorkspaceDef.update(($) => {
    const report = shownReport($.model, $.queries.initial)

    if (report === null) {
      return $.model
    }

    const last = lastStep(report)
    const next = Math.min(Math.max(0, step($.model.step ?? last, last)), last)

    return $.evolve({ step: next >= last ? null : next, playing: false })
  })

const togglePlay = SheetWorkspaceDef.update(($) => {
  if ($.model.playing) {
    return $.evolve({ playing: false })
  }

  const report = shownReport($.model, $.queries.initial)

  if (report === null) {
    return $.model
  }

  const last = lastStep(report)
  const current = $.model.step ?? last

  return $.evolve({ playing: true, step: current >= last ? 0 : current })
})

const tickedPlayback = SheetWorkspaceDef.update("TickedPlayback", ($) => {
  const report = shownReport($.model, $.queries.initial)

  if (!$.model.playing || report === null) {
    return $.model
  }

  const last = lastStep(report)
  const next = ($.model.step ?? last) + 1

  return next >= last ? $.evolve({ step: null, playing: false }) : $.evolve({ step: next })
})

const adjustView = (change: Partial<ViewPrefs>) =>
  SheetWorkspaceDef.update(($) => {
    const view = { ...viewOf($.model), ...change }

    return $.evolve(view).emit(SheetWorkspaceEvents.AdjustedView({ view }))
  })

const isSheet = Schema.is(SheetIdSchema)

const isTab = Schema.is(InspectorTabSchema)

const isSpeed = Schema.is(PlaybackSpeed)

const update = {
  SelectedSheetTabs: SheetWorkspaceDef.update("SelectedSheetTabs", ($, { value }) =>
    !isSheet(value) || value === $.props.sheet
      ? $.model
      : $.combine(
          (next) =>
            next
              .set(next.model)
              .run(
                navigate(studioRoute({ sheet: value, seed: dialSeed(next.model, next.props), tab: next.props.tab }))
              ),
          leaving
        )
  ),
  SelectedInspectorTabs: SheetWorkspaceDef.update("SelectedInspectorTabs", ($, { value }) =>
    !isTab(value) || value === $.props.tab
      ? $.model
      : $.evolve({ explainTopic: null }).run(
          replaceRoute(studioRoute({ sheet: $.props.sheet, seed: $.props.seed, tab: value }))
        )
  ),
  ClickedHome: SheetWorkspaceDef.update("ClickedHome", ($) =>
    $.combine(
      (next) =>
        next
          .set(next.model)
          .run(navigate(studioRoute({ sheet: "dungeon", seed: dialSeed(next.model, next.props), tab: "spec" }))),
      leaving
    )
  ),
  ClickedDemosLink: SheetWorkspaceDef.update("ClickedDemosLink", ($) => $.set($.model).run(loadDemos)),
  ClickedPreviousSeed: SheetWorkspaceDef.update("ClickedPreviousSeed", ($) =>
    $.combine(goTo(dialSeed($.model, $.props) - 1))
  ),
  ClickedNextSeed: SheetWorkspaceDef.update("ClickedNextSeed", ($) => $.combine(goTo(dialSeed($.model, $.props) + 1))),
  ClickedRandomSeed: SheetWorkspaceDef.update("ClickedRandomSeed", ($) =>
    $.set($.model).run(DrawSeed.make({ current: dialSeed($.model, $.props) }))
  ),
  CompletedDrawSeed: SheetWorkspaceDef.update("CompletedDrawSeed", ($, { seed }) => $.combine(goTo(seed))),
  TypedSeed: SheetWorkspaceDef.update("TypedSeed", ($, { value }) => $.evolve({ seedDraft: value })),
  ChangedSeedInput: SheetWorkspaceDef.update("ChangedSeedInput", ($, { value }) => $.combine(commitSeed(value))),
  CommittedSeedInput: SheetWorkspaceDef.update("CommittedSeedInput", ($) => $.combine(commitSeed($.model.seedDraft))),
  ToggledConstraintSwitch: SheetWorkspaceDef.update("ToggledConstraintSwitch", ($, { checked, key }) => {
    const constraints = { ...$.model.constraints, [key]: checked }

    return $.combine(solveWith({ constraints }), (next) =>
      next.emit(SheetWorkspaceEvents.ToggledConstraint({ key, checked }))
    )
  }),
  ToggledSound: SheetWorkspaceDef.update("ToggledSound", ($) => $.emit(SheetWorkspaceEvents.ToggledSound())),
  ToggledWall: SheetWorkspaceDef.update("ToggledWall", ($, { cell }) => {
    if ($.props.sheet !== "dungeon" || !isInteriorWall(cell)) {
      return $.model
    }

    const pins = $.model.pinnedWalls
    const pinnedWalls = pins.includes(cell) ? pins.filter((pin) => pin !== cell) : [...pins, cell]

    return $.combine(solveWith({ pinnedWalls }))
  }),
  ClearedWalls: SheetWorkspaceDef.update("ClearedWalls", ($) => $.combine(solveWith({ pinnedWalls: [] }))),
  ScrubbedReplay: SheetWorkspaceDef.update("ScrubbedReplay", ($, { index }) => $.combine(scrubTo(() => index))),
  ClickedPreviousStep: SheetWorkspaceDef.update("ClickedPreviousStep", ($) =>
    $.combine(scrubTo((current) => current - 1))
  ),
  ClickedNextStep: SheetWorkspaceDef.update("ClickedNextStep", ($) => $.combine(scrubTo((current) => current + 1))),
  ClickedFinalStep: SheetWorkspaceDef.update("ClickedFinalStep", ($) => $.evolve({ step: null, playing: false })),
  ClickedTogglePlay: SheetWorkspaceDef.update("ClickedTogglePlay", ($) => $.combine(togglePlay)),
  PressedReplayKey: SheetWorkspaceDef.update("PressedReplayKey", ($, { key }) => {
    if (key === "?") {
      return $.evolve({ explainOverlay: !$.model.explainOverlay, explainTopic: null })
    }

    if (key === "Escape") {
      return $.model.explainOverlay || $.model.explainTopic !== null
        ? $.evolve({ explainOverlay: false, explainTopic: null })
        : $.model
    }

    if ($.model.explainOverlay) {
      return $.model
    }

    if (key === " ") {
      return $.combine(togglePlay)
    }

    return $.combine(scrubTo((current) => current + (key === "ArrowLeft" ? -1 : 1)))
  }),
  TickedPlayback: tickedPlayback,
  ToggledSpeedGroup: SheetWorkspaceDef.update("ToggledSpeedGroup", ($, { value }) => {
    const [speed] = value

    return speed !== undefined && isSpeed(speed) ? $.combine(adjustView({ speed })) : $.model
  }),
  ToggledHeatmapSwitch: SheetWorkspaceDef.update("ToggledHeatmapSwitch", ($, { checked }) =>
    $.combine(adjustView({ heatmap: checked }))
  ),
  ToggledGhostsSwitch: SheetWorkspaceDef.update("ToggledGhostsSwitch", ($, { checked }) =>
    $.combine(adjustView({ ghosts: checked }))
  ),
  PickedBacktrack: SheetWorkspaceDef.update("PickedBacktrack", ($, { step }) => $.combine(scrubTo(() => step))),
  EditedCodeEditor: SheetWorkspaceDef.update("EditedCodeEditor", ($, { source }) =>
    $.emit(SheetWorkspaceEvents.EditedCode({ source }))
  ),
  RequestedRunCodeEditor: SheetWorkspaceDef.update("RequestedRunCodeEditor", ($) =>
    $.props.draft === generatorCode($.props.sheet)
      ? $.combine(solveWith({ code: null }), (next) => next.emit(SheetWorkspaceEvents.ResetCode()))
      : $.combine(solveWith({ code: $.props.draft }), (next) =>
          next.emit(SheetWorkspaceEvents.RanCode({ source: next.props.draft }))
        )
  ),
  RequestedResetCodeEditor: SheetWorkspaceDef.update("RequestedResetCodeEditor", ($) =>
    $.combine(solveWith({ code: null }), (next) => next.emit(SheetWorkspaceEvents.ResetCode()))
  ),
  SucceededRunSolve: SheetWorkspaceDef.update("SucceededRunSolve", ($, { report, request }) =>
    request === $.model.request
      ? $.evolve({
          report,
          settled: report.constraints,
          solving: false,
          failure: null,
          settledFailure: null,
          step: null,
        })
      : $.model
  ),
  FailedRunSolve: SheetWorkspaceDef.update("FailedRunSolve", ($, { failure, request }) =>
    request === $.model.request ? $.evolve({ solving: false, failure, settledFailure: failure }) : $.model
  ),
  ToggledExplainOverlay: SheetWorkspaceDef.update("ToggledExplainOverlay", ($) =>
    $.evolve({ explainOverlay: !$.model.explainOverlay, explainTopic: null })
  ),
  ClosedExplainOverlay: SheetWorkspaceDef.update("ClosedExplainOverlay", ($) =>
    $.model.explainOverlay ? $.evolve({ explainOverlay: false, explainTopic: null }) : $.model
  ),
  OpenedExplainTopic: SheetWorkspaceDef.update("OpenedExplainTopic", ($, { topic }) =>
    $.evolve({ explainTopic: topic, explainOverlay: true })
  ),
  ClosedExplainTopic: SheetWorkspaceDef.update("ClosedExplainTopic", ($, { topic }) =>
    $.model.explainTopic === topic ? $.evolve({ explainTopic: null }) : $.model
  ),
  RequestedSheetWebMcp: SheetWorkspaceDef.update("RequestedSheetWebMcp", ($, { seed, sheet }) =>
    sheet === $.props.sheet
      ? $.combine(goTo(seed))
      : $.combine(
          (next) =>
            next.set(next.model).run(navigate(studioRoute({ sheet, seed: wrapSeed(seed), tab: next.props.tab }))),
          leaving
        )
  ),
}

type H = Html.H<WorkspaceMessage>

const verifiedWords: Readonly<Record<SheetId, string>> = {
  dungeon: "verified path",
  wfc: "pressurized flow",
  pcb: "routed nets",
  roster: "verified schedule",
}

const candidateWords: Readonly<Record<SheetId, string>> = {
  dungeon: "candidate path",
  wfc: "pipe layout",
  pcb: "candidate nets",
  roster: "candidate schedule",
}

export const pathLegend = (report: SolveReport, atEnd: boolean): string | null => {
  if (atEnd && report.status === "unsatisfiable") {
    return null
  }

  return atEnd && report.status === "solved" && report.verification.ok
    ? verifiedWords[report.sheet]
    : candidateWords[report.sheet]
}

const PlateHead = (
  h: H,
  sheet: SheetId,
  report: SolveReport | null,
  ahead: number | null,
  view: StepView | null,
  hasError: boolean
) => {
  const activeSheet = report?.sheet ?? sheet
  const spec = sheets[activeSheet]
  const path = report === null || view === null ? null : pathLegend(report, view.index >= lastStep(report))
  const conflicts = view === null ? 0 : shownConflicts(view)

  return h.div.class("plate-head").children(
    h.span
      .class("plate-title", "mono")
      .attrs({ id: "plate-seed", "data-seed": report === null ? "" : String(report.seed) })
      .children(`${spec.title.toUpperCase()} · ${spec.width} × ${spec.height}`),
    ahead !== null &&
      h.span.class("chip", "is-ahead", "mono").attr("id", "solving-seed").children(`SOLVING SEED ${ahead}…`),
    hasError &&
      report !== null &&
      h.span.class("chip", "is-error", "mono").attr("id", "stale-chip").children("PREVIOUS RUN"),
    !hasError &&
      report?.custom === true &&
      h.span.class("chip", "mono").attr("id", "edited-chip").children("EDITED CODE"),
    h.span.class("grow"),
    report !== null &&
      h.span
        .class("legend")
        .attr("id", "legend")
        .children(
          path !== null &&
            h.span
              .class("legend-item")
              .attr("id", "legend-path")
              .children(h.span.class("swatch", "is-path"), h.span(path)),
          h.span
            .class("legend-item")
            .id("legend-ghosts")
            .children(h.span.class("swatch", "is-ghost"), h.span("rejected ghosts")),
          h.span
            .class("legend-item")
            .attr("id", "legend-heat")
            .children(
              h.span.class("swatch", "is-heat"),
              h.span(conflicts === 0 ? "conflicts" : `conflicts (×${conflicts})`)
            )
        )
  )
}

export const lede =
  "Four procedural generators written as ordinary loops. When a constraint fails, ForkScript rewinds every mutation automatically."

const Prompt = (h: H, sheet: SheetId, count: number) => {
  const wall = count === 1 ? "wall" : "walls"

  const hint =
    count > 0
      ? `${count} custom ${wall} pinned · click a wall to remove`
      : "Click any open floor cell to place a bedrock wall and re-solve live."

  return h.div.class("plate-prompt").children(
    h.span
      .class("hint")
      .id("plate-hint")
      .children(sheet === "dungeon" ? hint : "Click any marked conflict cell to jump straight to that backtrack step."),
    count > 0 &&
      h.button
        .class("text-button")
        .attrs({ type: "button", id: "clear-walls" })
        .on("click", SheetWorkspaceMessage.ClearedWalls())
        .children("Clear walls"),
    h.span.class("plate-coordinate", "mono").id("plate-coordinate").attr("aria-hidden", "true")
  )
}

export const rosterDisclaimer =
  "Fictional hospital staff and simplified scheduling rules for constraint-solving demonstration only."

const Desk = SheetWorkspaceDef.fragment(
  (h, model: SheetWorkspaceModel, report: SolveReport | null, failure: CodeFailure | null) => {
    const { props } = h

    const failed: PlateFailure | null = report === null && !model.solving && model.pendingSeed === null ? failure : null
    const hasError = !model.solving && model.pendingSeed === null && failure !== null
    const view = report === null ? null : stepView(report, model.step ?? lastStep(report))

    return h.div
      .class("desk", model.solving && "is-solving", hasError && "has-error")
      .onMount(ReplayKeys({}).pipe(Mount.map((key) => SheetWorkspaceMessage.PressedReplayKey({ key }))))
      .children(
        h.section
          .class("plate-wrap")
          .attrs({ "aria-label": "Blueprint plate" })
          .children(
            h.div.class("lede-row").children(h.p.class("lede").attr("id", "lede").children(lede)),
            PlateHead(h, props.sheet, report, model.pendingSeed, view, hasError),
            Prompt(h, props.sheet, model.pinnedWalls.length),
            h.div.class("plate-frame").children(
              report === null || view === null
                ? BlankPlate(h, props.sheet, props.seed, failed)
                : Plate(h, report, view, {
                    heatmap: model.heatmap,
                    ghosts: model.ghosts,
                    pinnedWalls: model.pinnedWalls,
                  })
            ),
            report !== null && ReplayBar(h, model, report, hasError),
            props.sheet === "roster" &&
              h.p.class("roster-disclaimer").attr("data-disclaimer", "shift-roster").children(rosterDisclaimer)
          ),
        Inspector(h, model, report, failure)
      )
  }
)

const workspaceView = SheetWorkspaceDef.view((h, model) => {
  const report = shownReport(model, h.queries.initial)
  const loading = report === null && !AsyncResult.isFailure(h.queries.initial)
  const failure = activeFailure(model, report, initialFailure(h.queries.initial))
  const status = statusOf(model, report, loading, failure)
  const trace = report?.events[model.step ?? lastStep(report)]?.k ?? ""

  return HeaderBar(h, model, status, trace, () => Desk(h, model, report, failure))
})

export const SheetWorkspaceNoDeps = SheetWorkspaceDef.make({
  init: ($) => ({
    initial: { constraints: $.props.initialConstraints, code: $.props.code },
    constraints: $.props.initialConstraints,
    settled: $.props.initialConstraints,
    pinnedWalls: [],
    report: null,
    request: 0,
    solving: false,
    failure: null,
    settledFailure: null,
    pendingSeed: null,
    seedDraft: String($.props.seed),
    step: null,
    playing: false,
    speed: $.props.initialView.speed,
    heatmap: $.props.initialView.heatmap,
    ghosts: $.props.initialView.ghosts,
    explainTopic: null,
    explainOverlay: false,
  }),
  update,
  subscriptions: ({ model }) => [
    model.playing &&
      Subscription.make("playback", playbackIntervalMs[model.speed], (intervalMs) =>
        Stream.tick(`${intervalMs} millis`).pipe(
          Stream.drop(1),
          Stream.map(() => SheetWorkspaceMessage.TickedPlayback())
        )
      ),
  ],
  view: workspaceView,
})

export const SheetWorkspaceCommandLayers = [RunSolve.layer, Plotter.layer] as const
