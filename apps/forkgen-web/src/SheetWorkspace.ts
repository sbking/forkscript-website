/**
 * One sheet at one seed: the header with its seed dial, the blueprint plate, the replay, and the inspector. The App
 * mounts one per route, keyed `${sheet}:${seed}`, so the Router saves each workspace's state (its constraint switches,
 * its plate, its replay step, its heatmap and ghosts switches) with its history entry, and Back and Forward bring a
 * workspace back as it was left, switches and plate together, without solving again.
 *
 * The App owns what outlives a seed: the code drafts of each sheet, and the switches and view preferences the last
 * workspace left, which the next new workspace starts from. The workspace hears the controls, solves, and tells the
 * App what changed.
 */
import { Command, Mount, Router, Subscription, UiSchema, UiStruct } from "@effect/ui"
import { Switch, Tabs, ToggleGroup } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Cause, Effect, Option, Queue, Random, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"

import { CodeEditor, CodeFailure } from "#components/CodeEditor"
import { ExplainOverlay, ExplainPopover } from "#components/Explain"
import { BlankPlate, Plate, type PlateFailure } from "#components/Plate"
import { explainTopicContent } from "#domain/ExplainContent"
import {
  backtrackLog,
  type BacktrackEntry,
  captionOf,
  conflictCount,
  conflictGroups,
  lastStep,
  type StepView,
  stepView,
} from "#domain/Replay"
import {
  Constraints,
  InspectorTab,
  maxSeed,
  minSeed,
  type SheetId,
  SheetId as SheetIdSchema,
  sheetIds,
  sheets,
  wrapSeed,
} from "#domain/Sheet"
import {
  proofKind,
  type SolveReport,
  SolveReport as SolveReportSchema,
  SolveRequest,
  type SolveStatus,
} from "#domain/Solve"
import { InitialSolve } from "#queries/InitialSolve"

import { AppRoute, studioRoute } from "./routes.ts"
import { SolverClient } from "./services/SolverClient.ts"
import { generatorCode } from "./services/SolverEngine.ts"
import { PlaybackSpeed, ReplayKey, SheetWorkspaceMessage, WorkspaceExplainTopic } from "./sheet-workspace-message.ts"
import { type ForkgenState, verdictOf, webMcpSheetOf } from "./webmcp/forkgen-snapshot.ts"
import { ForkgenWebMcp } from "./webmcp/forkgen-webmcp.ts"

type Speed = typeof PlaybackSpeed.Type
type WorkspaceMessage = typeof SheetWorkspaceMessage.Type

// ---------------------------------------------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------------------------------------------

const playbackIntervalMs: Readonly<Record<Speed, number>> = { "1x": 260, "2x": 120 }

/** The replay's view switches: the App keeps the last ones, and a new workspace starts from them. */
export const ViewPrefs = Schema.Struct({ heatmap: Schema.Boolean, ghosts: Schema.Boolean, speed: PlaybackSpeed })
export type ViewPrefs = typeof ViewPrefs.Type

/** The route and the heatmap pop on first paint; the ghosts of rewound writes are one switch away. */
export const defaultViewPrefs: ViewPrefs = { heatmap: true, ghosts: false, speed: "1x" }

export const SheetWorkspaceProps = Schema.Struct({
  sheet: SheetIdSchema,
  seed: Schema.Int,
  tab: InspectorTab,
  /**
   * The constraints a fresh workspace starts from: the sheet's defaults, with the switches the user last moved. Read
   * only in `init`; from then on the workspace's own switches are in its Model, so Back restores them with its plate.
   */
  initialConstraints: Constraints,
  /** The Generator Code tab's source for this sheet: the user's draft, or the sheet's own generator. */
  draft: Schema.String,
  /** The edit this sheet solves with once the user ran one; `null` runs the sheet's own generator. */
  code: Schema.NullOr(Schema.String),
  /** The view switches a fresh workspace starts from. Read only in `init`. */
  initialView: ViewPrefs,
})
export type SheetWorkspaceProps = typeof SheetWorkspaceProps.Type

const Failure = Schema.Struct({ kind: Schema.String, message: Schema.String, line: Schema.NullOr(Schema.Int) })

export const SheetWorkspaceModel = Schema.Struct({
  /** The request the workspace opened on: the `InitialSolve` query shows its plate until the first solve here. */
  initial: Schema.Struct({ constraints: Constraints, code: Schema.NullOr(Schema.String) }),
  /** This workspace's constraint switches, saved with its history entry beside the plate they solved. */
  constraints: Constraints,
  /**
   * The switches the plate on screen was solved with. A solve still in flight when the workspace is left is dropped
   * from history, so the saved entry rewinds its switches to these, and Back shows switches and plate in step.
   */
  settled: Constraints,
  /** The last solve this workspace ran; `null` until then, while the query's plate shows. */
  report: Schema.NullOr(SolveReportSchema),
  /** Numbers each solve, so a late answer to a superseded one is recognised. */
  request: Schema.Int,
  solving: Schema.Boolean,
  failure: Schema.NullOr(Failure),
  /**
   * The failure of the last solve that answered, beside `settled`: a retry in flight clears `failure`, and when it is
   * dropped from history, Back shows this again instead of a plate with no error over the broken code.
   */
  settledFailure: Schema.NullOr(Failure),
  /** The seed the dial asked the Router for and the route hasn't delivered yet: a second click steps on from it. */
  pendingSeed: Schema.NullOr(Schema.Int),
  /** What the seed field holds while the user types, so a render in between never snaps it back. */
  seedDraft: Schema.String,
  /** The replay step on the plate; `null` follows the search's last step. */
  step: Schema.NullOr(Schema.Int),
  playing: Schema.Boolean,
  speed: PlaybackSpeed,
  heatmap: Schema.Boolean,
  ghosts: Schema.Boolean,
  /** Active inline `?` popover topic, if any. */
  explainTopic: Schema.NullOr(WorkspaceExplainTopic),
  /** Whether the top-bar `? Explain` blueprint guide overlay is active. */
  explainOverlay: Schema.Boolean,
})
export type SheetWorkspaceModel = typeof SheetWorkspaceModel.Type

/** What the workspace tells the App, which owns each sheet's switches and drafts and the view preferences. */
export const SheetWorkspaceEvents = UiSchema.TaggedEnum({
  ToggledConstraint: { key: Schema.String, checked: Schema.Boolean },
  EditedCode: { source: Schema.String },
  RanCode: { source: Schema.String },
  ResetCode: {},
  AdjustedView: { view: ViewPrefs },
  /** The workspace is navigating away: the next one starts from the switches it shows. */
  Left: { constraints: Constraints, view: ViewPrefs },
})
export type SheetWorkspaceEvents = typeof SheetWorkspaceEvents.Type

// ---------------------------------------------------------------------------------------------------------------
// Commands and mounts
// ---------------------------------------------------------------------------------------------------------------

/**
 * Solves one configuration in the ForkScript VM (in the browser, in the solver worker). A newer solve interrupts an
 * older one, which cancels its search inside the worker, so a run of toggles ends on the last one.
 */
export class RunSolve extends Command.Service<RunSolve>()("forkgen/RunSolve", {
  args: { request: Schema.Int, solve: SolveRequest },
  success: SheetWorkspaceMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const solver = yield* SolverClient
      return ({ request, solve }) =>
        solver.solve(solve).pipe(
          Effect.match({
            onSuccess: (report) => SheetWorkspaceMessage.SucceededRunSolve({ request, report }),
            onFailure: (error) =>
              SheetWorkspaceMessage.FailedRunSolve({
                request,
                failure: { kind: error.kind, message: error.message, line: error.line },
              }),
          })
        )
    })
  )
}

/** Draws a random seed for the dial, never the one it's on: New Seed always goes somewhere. */
export const DrawSeed = Command.make("forkgen/DrawSeed", { args: { current: Schema.Int } }, ({ current }) =>
  Effect.map(Random.nextIntBetween(minSeed, maxSeed), (drawn) =>
    SheetWorkspaceMessage.CompletedDrawSeed({ seed: wrapSeed(drawn === current ? drawn + 1 : drawn) })
  )
)

const navigate = (route: AppRoute) => Router.push(AppRoute, route).pipe(Command.asNoop)
const replaceRoute = (route: AppRoute) => Router.replace(AppRoute, route).pipe(Command.asNoop)

/**
 * The gallery of all ten demos, at the site's root, outside this app's base. A full document load: the catch-all
 * route would parse `/` too, so the Router would otherwise render this app's 404 in place.
 */
export const demosHref = "/"
const loadDemos = Router.Load.make({ href: demosHref }).pipe(Command.asNoop)

/**
 * Focus inside any of these keeps the replay keys to the control: a tab list's arrows, a field's caret, a button's
 * Space, a disclosure's Space that opens and closes its `<details>`.
 */
const controlSelector = [
  "input",
  "textarea",
  "select",
  "button",
  "summary",
  "a[href]",
  "[contenteditable]",
  "[role='tablist']",
  "[role='radiogroup']",
  "[role='toolbar']",
  "[role='slider']",
].join(",")

/**
 * The replay's keyboard: ArrowLeft and ArrowRight step, Space plays and pauses. Only while focus is on the page
 * itself: a document Subscription's payload can't tell a focused button or tab list from the page, so this mount
 * reads the key's target and leaves every control's own keys alone.
 */
export const ReplayKeys = Mount.makeStream("ReplayKeys", { args: {} }, (node: HTMLElement) =>
  Stream.callback<typeof ReplayKey.Type>(
    Effect.fnUntraced(function* (queue) {
      const document = node.ownerDocument
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
        if (event.key === "Escape") {
          Queue.offerUnsafe(queue, "Escape")
          return
        }
        const key = event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === " " ? event.key : null
        if (key === null) return
        const target = event.target
        if (typeof Element !== "undefined" && target instanceof Element && target.closest(controlSelector) !== null) {
          return
        }
        event.preventDefault()
        Queue.offerUnsafe(queue, key)
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => document.addEventListener("keydown", onKeyDown)),
        () => Effect.sync(() => document.removeEventListener("keydown", onKeyDown))
      )
    })
  )
)

// ---------------------------------------------------------------------------------------------------------------
// Definition
// ---------------------------------------------------------------------------------------------------------------

const SheetWorkspaceDef = Html.component({
  name: "SheetWorkspace",
  props: SheetWorkspaceProps,
  model: SheetWorkspaceModel,
  message: SheetWorkspaceMessage,
  events: SheetWorkspaceEvents,
  queries: {
    initial: {
      query: InitialSolve,
      // The plate the workspace opened on, until it solves anything itself. The server renders it; Back restores it.
      args: ({ model, props }: { readonly model: SheetWorkspaceModel; readonly props: SheetWorkspaceProps }) =>
        model.report === null
          ? { sheet: props.sheet, seed: props.seed, constraints: model.initial.constraints, code: model.initial.code }
          : undefined,
    },
  },
  /**
   * History keeps the plate, the replay step and the switches; nothing a Command, a timer or the dial was doing. A
   * solve still running is dropped with its switches: the entry keeps the ones its plate was solved with.
   */
  restore: (model, props) =>
    UiStruct.evolve(model, {
      constraints: model.solving ? model.settled : model.constraints,
      failure: model.solving ? model.settledFailure : model.failure,
      solving: false,
      playing: false,
      pendingSeed: null,
      seedDraft: String(props.seed),
      explainTopic: null,
      explainOverlay: false,
    }),
})

// ---------------------------------------------------------------------------------------------------------------
// Derived state
// ---------------------------------------------------------------------------------------------------------------

/** Why the opening plate failed to solve (an edit the user ran, then carried to this seed), as the editor shows it. */
export const initialFailure = (initial: AsyncResult.AsyncResult<SolveReport, unknown>): CodeFailure | null => {
  if (!AsyncResult.isFailure(initial)) return null
  const error = Option.getOrUndefined(AsyncResult.error(initial))
  if (isCodeFailure(error)) return { kind: error.kind, message: error.message, line: error.line }
  const squashed = Cause.squash(initial.cause)
  return { kind: "engine", message: squashed instanceof Error ? squashed.message : String(squashed), line: null }
}

const isCodeFailure = Schema.is(CodeFailure)

/** The plate on screen: the last solve here, or the opening plate. */
export const shownReport = (
  model: SheetWorkspaceModel,
  initial: AsyncResult.AsyncResult<SolveReport, unknown>
): SolveReport | null => model.report ?? (AsyncResult.isSuccess(initial) ? initial.value : null)

const viewOf = (model: SheetWorkspaceModel): ViewPrefs => ({
  heatmap: model.heatmap,
  ghosts: model.ghosts,
  speed: model.speed,
})

/** The seed the dial shows: the one it's navigating to, or this workspace's. */
const dialSeed = (model: SheetWorkspaceModel, props: SheetWorkspaceProps): number => model.pendingSeed ?? props.seed

/** A seed the dial can go to, or `null` for anything else the field holds: the whole field has to be digits. */
const parseSeed = (value: string): number | null => {
  const digits = value.trim()
  if (!/^\d+$/.test(digits)) return null
  const seed = Number.parseInt(digits, 10)
  return Number.isFinite(seed) && seed >= minSeed && seed <= maxSeed ? seed : null
}

// ---------------------------------------------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------------------------------------------

interface SolveChange {
  readonly constraints?: Constraints | undefined
  readonly code?: string | null | undefined
}

/**
 * Solves this sheet and seed again, with `change` over the workspace's switches and code. New switches are kept in the
 * Model with the solve they start.
 */
const solveWith = (change: SolveChange) =>
  SheetWorkspaceDef.update(($) => {
    const request = $.model.request + 1
    const constraints = change.constraints ?? $.model.constraints
    const solve: SolveRequest = {
      sheet: $.props.sheet,
      seed: $.props.seed,
      constraints,
      code: change.code === undefined ? $.props.code : change.code,
    }
    return $.evolve({ request, constraints, solving: true, failure: null, playing: false, step: null }).run(
      RunSolve.make({ request, solve })
    )
  })

/** Tells the App the switches this workspace shows as it navigates away, so the next workspace starts from them. */
const leaving = SheetWorkspaceDef.update(($) =>
  $.emit(SheetWorkspaceEvents.Left({ constraints: $.model.constraints, view: viewOf($.model) }))
)

/**
 * Asks the Router for `seed`, remembering it so a second click before the route lands steps on from it. Back to this
 * workspace's own seed is no navigation at all: the dial just stops being ahead.
 */
const goTo = (seed: number) =>
  SheetWorkspaceDef.update(($) => {
    const target = wrapSeed(seed)
    const seedDraft = String(target)
    if (target === $.props.seed) return $.evolve({ pendingSeed: null, seedDraft })
    return $.combine(
      ($) =>
        $.evolve({ pendingSeed: target, seedDraft }).run(
          navigate(studioRoute({ sheet: $.props.sheet, seed: target, tab: $.props.tab }))
        ),
      leaving
    )
  })

/** Goes to the seed `value` names, unless it's off the dial or the one the dial shows: then the field shows that again. */
const commitSeed = (value: string) =>
  SheetWorkspaceDef.update(($) => {
    const seed = parseSeed(value)
    const current = dialSeed($.model, $.props)
    return seed === null || seed === current ? $.evolve({ seedDraft: String(current) }) : $.combine(goTo(seed))
  })

/** Moves the replay to `step` (`null` for the end), stopping playback. */
const scrubTo = (step: (current: number, last: number) => number) =>
  SheetWorkspaceDef.update(($) => {
    const report = shownReport($.model, $.queries.initial)
    if (report === null) return $.model
    const last = lastStep(report)
    const next = Math.min(Math.max(0, step($.model.step ?? last, last)), last)
    return $.evolve({ step: next >= last ? null : next, playing: false })
  })

/** Watch Replay: plays on from the step shown, or from step 0 when the replay is at its end; Pause stops it. */
const togglePlay = SheetWorkspaceDef.update(($) => {
  if ($.model.playing) return $.evolve({ playing: false })
  const report = shownReport($.model, $.queries.initial)
  if (report === null) return $.model
  const last = lastStep(report)
  const current = $.model.step ?? last
  return $.evolve({ playing: true, step: current >= last ? 0 : current })
})

const tickedPlayback = SheetWorkspaceDef.update("TickedPlayback", ($) => {
  const report = shownReport($.model, $.queries.initial)
  if (!$.model.playing || report === null) return $.model
  const last = lastStep(report)
  const next = ($.model.step ?? last) + 1
  return next >= last ? $.evolve({ step: null, playing: false }) : $.evolve({ step: next })
})

/** Changes a view switch, and tells the App, so the next workspace starts with it. */
const adjustView = (change: Partial<ViewPrefs>) =>
  SheetWorkspaceDef.update(($) => {
    const view = { ...viewOf($.model), ...change }
    return $.evolve(view).emit(SheetWorkspaceEvents.AdjustedView({ view }))
  })

const isSheet = Schema.is(SheetIdSchema)
const isTab = Schema.is(InspectorTab)
const isSpeed = Schema.is(PlaybackSpeed)

const update = {
  SelectedSheetTabs: SheetWorkspaceDef.update("SelectedSheetTabs", ($, { value }) =>
    !isSheet(value) || value === $.props.sheet
      ? $.model
      : $.combine(
          ($) =>
            $.set($.model).run(
              navigate(studioRoute({ sheet: value, seed: dialSeed($.model, $.props), tab: $.props.tab }))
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
      ($) =>
        $.set($.model).run(navigate(studioRoute({ sheet: "dungeon", seed: dialSeed($.model, $.props), tab: "spec" }))),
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
    return $.combine(solveWith({ constraints }), ($) =>
      $.emit(SheetWorkspaceEvents.ToggledConstraint({ key, checked }))
    )
  }),
  ScrubbedReplay: SheetWorkspaceDef.update("ScrubbedReplay", ($, { index }) => $.combine(scrubTo(() => index))),
  ClickedPreviousStep: SheetWorkspaceDef.update("ClickedPreviousStep", ($) =>
    $.combine(scrubTo((current) => current - 1))
  ),
  ClickedNextStep: SheetWorkspaceDef.update("ClickedNextStep", ($) => $.combine(scrubTo((current) => current + 1))),
  ClickedFinalStep: SheetWorkspaceDef.update("ClickedFinalStep", ($) => $.evolve({ step: null, playing: false })),
  ClickedTogglePlay: SheetWorkspaceDef.update("ClickedTogglePlay", ($) => $.combine(togglePlay)),
  PressedReplayKey: SheetWorkspaceDef.update("PressedReplayKey", ($, { key }) =>
    key === "Escape"
      ? $.model.explainOverlay || $.model.explainTopic !== null
        ? $.evolve({ explainOverlay: false, explainTopic: null })
        : $.model
      : key === " "
        ? $.combine(togglePlay)
        : $.combine(scrubTo((current) => current + (key === "ArrowLeft" ? -1 : 1)))
  ),
  TickedPlayback: tickedPlayback,
  ToggledSpeedGroup: SheetWorkspaceDef.update("ToggledSpeedGroup", ($, { value }) => {
    const speed = value[0]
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
  // Running the sheet's own source, untouched or typed back, is the sheet's own generator: never an edit.
  RequestedRunCodeEditor: SheetWorkspaceDef.update("RequestedRunCodeEditor", ($) =>
    $.props.draft === generatorCode($.props.sheet)
      ? $.combine(solveWith({ code: null }), ($) => $.emit(SheetWorkspaceEvents.ResetCode()))
      : $.combine(solveWith({ code: $.props.draft }), ($) =>
          $.emit(SheetWorkspaceEvents.RanCode({ source: $.props.draft }))
        )
  ),
  RequestedResetCodeEditor: SheetWorkspaceDef.update("RequestedResetCodeEditor", ($) =>
    $.combine(solveWith({ code: null }), ($) => $.emit(SheetWorkspaceEvents.ResetCode()))
  ),
  SucceededRunSolve: SheetWorkspaceDef.update("SucceededRunSolve", ($, { report, request }) =>
    request !== $.model.request
      ? $.model
      : $.evolve({
          report,
          settled: report.constraints,
          solving: false,
          failure: null,
          settledFailure: null,
          step: null,
        })
  ),
  FailedRunSolve: SheetWorkspaceDef.update("FailedRunSolve", ($, { failure, request }) =>
    request !== $.model.request ? $.model : $.evolve({ solving: false, failure, settledFailure: failure })
  ),
  ToggledExplainOverlay: SheetWorkspaceDef.update("ToggledExplainOverlay", ($) =>
    $.evolve({ explainOverlay: !$.model.explainOverlay, explainTopic: null })
  ),
  ClosedExplainOverlay: SheetWorkspaceDef.update("ClosedExplainOverlay", ($) =>
    $.model.explainOverlay ? $.evolve({ explainOverlay: false }) : $.model
  ),
  OpenedExplainTopic: SheetWorkspaceDef.update("OpenedExplainTopic", ($, { topic }) =>
    $.evolve({ explainTopic: topic, explainOverlay: false })
  ),
  ClosedExplainTopic: SheetWorkspaceDef.update("ClosedExplainTopic", ($, { topic }) =>
    $.model.explainTopic === topic ? $.evolve({ explainTopic: null }) : $.model
  ),
  RequestedSheetWebMcp: SheetWorkspaceDef.update("RequestedSheetWebMcp", ($, { seed, sheet }) =>
    sheet === $.props.sheet
      ? $.combine(goTo(seed))
      : $.combine(
          ($) => $.set($.model).run(navigate(studioRoute({ sheet, seed: wrapSeed(seed), tab: $.props.tab }))),
          leaving
        )
  ),
}

// ---------------------------------------------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------------------------------------------

type H = Html.H<WorkspaceMessage>

export const Monogram = <M>(h: Html.H<M>) =>
  h.svg
    .class("monogram")
    .attrs({ viewBox: "0 0 32 32", width: "30", height: "30", "aria-hidden": "true" })
    .children(
      h.circle.attrs({ cx: "16", cy: "16", r: "13.5", fill: "none", stroke: "currentColor", "stroke-width": "1.2" }),
      h.circle.attrs({
        cx: "16",
        cy: "16",
        r: "10.5",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "0.6",
        "stroke-dasharray": "1.5 1.8",
      }),
      h.path.attrs({ d: "M16 1.5v5M16 25.5v5M1.5 16h5M25.5 16h5", stroke: "currentColor", "stroke-width": "1" }),
      h.path.attrs({
        d: "M12 23V9.5h8M12 16h6",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.8",
        "stroke-linecap": "square",
      }),
      h.path.attrs({
        d: "M18 16l4 -4M18 16l4 4",
        fill: "none",
        stroke: "#63e6f5",
        "stroke-width": "1.4",
        "stroke-linecap": "round",
      })
    )

/** The wordmark, which opens sheet 01. */
export const Brand = <M>(h: Html.H<M>, onClick: M) =>
  h.button
    .class("brand")
    .attrs({ type: "button", id: "brand", "aria-label": "Forkgen, open sheet 01" })
    .on("click", onClick)
    .children(Monogram(h), h.span.class("wordmark").children("FORKGEN"))

/** A primary click with no modifier key: the one the page takes over; a new tab or window follows the `href`. */
const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

/**
 * The way back to the gallery of all ten demos, left of the wordmark. A real link, so a modified or middle click opens
 * a new tab and a page without JavaScript still follows it; a plain click loads the gallery's document.
 */
export const DemosLink = <M>(h: Html.H<M>, onClick: M) =>
  h.a
    .class("demos-link")
    .attrs({ href: demosHref, id: "demos-link", "aria-label": "All 10 Demos" })
    .on("click", (click) => (isPlainClick(click) ? onClick : undefined), { preventDefault: true })
    .children(
      h.span.attr("aria-hidden", "true").children("←"),
      h.span.class("demos-long").children("All 10 Demos"),
      h.span.class("demos-short").children("Demos")
    )

export type Status = "solving" | "verified" | "unverified" | "unsat" | "sample" | "budget" | "error" | "idle"

const statusOf = (
  model: SheetWorkspaceModel,
  report: SolveReport | null,
  loading: boolean,
  failure: CodeFailure | null
): Status =>
  model.solving || model.pendingSeed !== null || (report === null && loading)
    ? "solving"
    : failure !== null
      ? "error"
      : report === null
        ? "idle"
        : report.status === "unsatisfiable"
          ? // Only a complete search of the sheet's own generator proves the plate impossible.
            proofKind(report) !== "none"
            ? "unsat"
            : "sample"
          : report.status === "budget_exhausted"
            ? "budget"
            : report.verification.ok
              ? "verified"
              : "unverified"

const statusWords: Readonly<Record<Status, string>> = {
  solving: "SOLVING",
  verified: "VERIFIED",
  unverified: "UNVERIFIED",
  unsat: "PROVED IMPOSSIBLE",
  sample: "SAMPLE EXHAUSTED",
  budget: "BUDGET SPENT",
  error: "CODE ERROR",
  idle: "READY",
}

/** The status badge's words: a solve in flight names the seed it's solving, even while the dial is ahead. */
const badgeWords = (status: Status, seed: number, report: SolveReport | null): string =>
  status === "solving"
    ? `SOLVING SEED ${seed}…`
    : status === "sample" && report?.custom === true
      ? "NO SOLUTION"
      : statusWords[status]

export const workspaceSnapshot = (
  model: SheetWorkspaceModel,
  props: SheetWorkspaceProps,
  initial: AsyncResult.AsyncResult<SolveReport, unknown>
): ForkgenState => {
  const report = shownReport(model, initial)
  const loading = report === null && !AsyncResult.isFailure(initial)
  const failure = activeFailure(model, report, initialFailure(initial))
  const status = statusOf(model, report, loading, failure)
  const spec = sheets[props.sheet]
  const view = report === null ? null : stepView(report, model.step ?? lastStep(report))
  return {
    sheet: webMcpSheetOf[props.sheet],
    sheetNumber: spec.number,
    title: spec.title,
    seed: props.seed,
    pendingSeed: model.pendingSeed,
    tab: props.tab,
    verdict: verdictOf[status],
    badge: badgeWords(status, dialSeed(model, props), report),
    busy: status === "solving",
    request: model.request,
    search:
      report === null
        ? null
        : {
            status: report.status,
            custom: report.custom,
            proof: proofKind(report),
            complete: report.complete,
            exhaustedEveryWorld: report.exhausted,
            branches: report.forks,
            rewinds: report.backtracks,
            conflicts: conflictCount(report),
            nodes: report.nodes,
            maxDepth: report.maxDepth,
            undoneWrites: report.undone,
            recordedSteps: report.events.length,
            elapsedMs: report.elapsedMs,
            verification: report.verification,
          },
    conflictReasons:
      report === null
        ? []
        : conflictGroups(report).map((group) => ({ label: group.label, count: group.count, firstStep: group.step })),
    constraints: spec.constraints.map((entry) => ({
      key: entry.key,
      label: entry.label,
      detail: entry.detail,
      impossible: entry.impossible,
      enabled: model.constraints[entry.key] === true,
    })),
    impossibleMode: spec.constraints.some((entry) => entry.impossible && model.constraints[entry.key] === true),
    overlays: { heatmap: model.heatmap, ghosts: model.ghosts, speed: model.speed, playing: model.playing },
    replay:
      report === null || view === null
        ? null
        : {
            step: view.index,
            lastStep: lastStep(report),
            atEnd: view.index >= lastStep(report),
            caption: captionOf(report, view),
            rewindsSoFar: view.rewinds,
            conflictsShown: shownConflicts(view),
          },
    failure,
    code: {
      source: props.draft,
      edited: props.draft !== generatorCode(props.sheet),
      running: props.code !== null,
      unsaved: props.draft !== (props.code ?? generatorCode(props.sheet)),
    },
    explain: { guide: model.explainOverlay, topic: model.explainTopic },
  }
}

const SeedDial = (h: H, draft: string) =>
  h.div
    .class("seed-dial")
    .attrs({ role: "group", "aria-label": "Seed" })
    .children(
      h.span.class("seed-label", "mono").children("SEED"),
      h.button
        .class("dial-btn")
        .attrs({ type: "button", id: "seed-prev", "aria-label": "Previous seed" })
        .on("click", SheetWorkspaceMessage.ClickedPreviousSeed())
        .children("◀"),
      h.input
        .class("seed-input", "mono")
        .attrs({
          id: "seed-input",
          type: "number",
          inputmode: "numeric",
          min: String(minSeed),
          max: String(maxSeed),
          step: "1",
          "aria-label": "Seed number",
        })
        .value(draft)
        .on("input", ({ value }) => SheetWorkspaceMessage.TypedSeed({ value }))
        .on("keydown", ({ composing, key }) =>
          key === "Enter" && !composing ? SheetWorkspaceMessage.CommittedSeedInput() : undefined
        )
        .on("change", ({ value }) => SheetWorkspaceMessage.ChangedSeedInput({ value }))
        .on("blur", SheetWorkspaceMessage.CommittedSeedInput()),
      h.button
        .class("dial-btn")
        .attrs({ type: "button", id: "seed-next", "aria-label": "Next seed" })
        .on("click", SheetWorkspaceMessage.ClickedNextSeed())
        .children("▶")
    )

/** The cyan line, once the host verified the plate it ends on. */
const verifiedWords: Readonly<Record<SheetId, string>> = {
  dungeon: "verified path",
  wfc: "pressurized flow",
  pcb: "routed nets",
  roster: "verified schedule",
}

/** The cyan line mid-search, or on a plate the host didn't verify: what the world on screen is trying. */
const candidateWords: Readonly<Record<SheetId, string>> = {
  dungeon: "candidate path",
  wfc: "pipe layout",
  pcb: "candidate nets",
  roster: "candidate schedule",
}

/**
 * What the cyan line on the plate is at this step: verified only at the end of a search the host verified, nothing at
 * the end of one that proved the plate impossible (no path exists), and a candidate everywhere else.
 */
export const pathLegend = (report: SolveReport, atEnd: boolean): string | null =>
  atEnd && report.status === "unsatisfiable"
    ? null
    : atEnd && report.status === "solved" && report.verification.ok
      ? verifiedWords[report.sheet]
      : candidateWords[report.sheet]

/** The conflicts the heatmap shows at this step: the sum of its cells' counts. */
export const shownConflicts = (view: StepView): number =>
  Object.values(view.heat).reduce((sum, count) => sum + count, 0)

/** Helper for an inline `?` button anchored to a region of the active sheet workspace. */
const TopicHelp = (
  h: H,
  model: SheetWorkspaceModel,
  sheet: SheetId,
  topic: typeof WorkspaceExplainTopic.Type,
  ariaLabel: string,
  options?: {
    readonly side?: "top" | "bottom" | "left" | "right"
    readonly align?: "start" | "center" | "end"
    readonly compact?: boolean
  }
) =>
  ExplainPopover(h, {
    key: `explain-${topic}`,
    id: `explain-${topic}`,
    open: model.explainTopic === topic,
    ariaLabel,
    content: explainTopicContent(topic, sheet),
    ...(options?.side !== undefined ? { side: options.side } : {}),
    ...(options?.align !== undefined ? { align: options.align } : {}),
    ...(options?.compact !== undefined ? { compact: options.compact } : {}),
    onOpen: SheetWorkspaceMessage.OpenedExplainTopic({ topic }),
    onClose: SheetWorkspaceMessage.ClosedExplainTopic({ topic }),
  })

/** The plate's legend line: the displayed plate's own sheet and grid, and what its two inks mean at this step. */
const PlateHead = (
  h: H,
  model: SheetWorkspaceModel,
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
            .attr("id", "legend-heat")
            .children(
              h.span.class("swatch", "is-heat"),
              h.span(conflicts === 0 ? "conflicts" : `conflicts (×${conflicts})`)
            )
        ),
    TopicHelp(h, model, activeSheet, "plate", "Explain the blueprint plate and symbols", {
      side: "bottom",
      align: "end",
      compact: true,
    })
  )
}

const speeds: ReadonlyArray<Speed> = ["1x", "2x"]

/** The tick ruler under the scrubber: a tall mark per conflict, a shorter one per rewind, a faint one per fork. */
const ReplayTicks = (h: H, report: SolveReport) => {
  const total = Math.max(1, report.events.length - 1)
  const fails: Array<string> = []
  const rewinds: Array<string> = []
  const forks: Array<string> = []
  report.events.forEach((event, index) => {
    const x = (index / total) * 1000
    if (event.k === "fail") fails.push(`M${x.toFixed(1)},2V16`)
    else if (event.k === "rewind") rewinds.push(`M${x.toFixed(1)},8V16`)
    else if (event.k === "decide") forks.push(`M${x.toFixed(1)},12V16`)
  })
  return h.svg
    .class("replay-ticks")
    .attrs({ viewBox: "0 0 1000 18", preserveAspectRatio: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M0,16H1000",
        stroke: "rgba(238, 245, 252, 0.28)",
        "stroke-width": "1",
        "vector-effect": "non-scaling-stroke",
      }),
      h.path.attrs({
        d: forks.join(""),
        stroke: "rgba(182, 211, 238, 0.45)",
        "stroke-width": "1",
        "vector-effect": "non-scaling-stroke",
      }),
      h.path.attrs({
        d: rewinds.join(""),
        stroke: "rgba(255, 152, 104, 0.6)",
        "stroke-width": "1",
        "vector-effect": "non-scaling-stroke",
      }),
      h.path.attrs({
        d: fails.join(""),
        stroke: "#ff7e47",
        "stroke-width": "1.4",
        "vector-effect": "non-scaling-stroke",
      })
    )
}

const ViewSwitch = (
  h: H,
  id: string,
  label: string,
  checked: boolean,
  toMessage: (checked: boolean) => WorkspaceMessage
) =>
  Switch(h, {
    props: { checked },
    onToggle: ({ checked }) => toMessage(checked),
    view: (parts) =>
      h.label
        .class("switch")
        .attr("id", `${id}-wrap`)
        .children(
          parts.root(h.button.class("switch-track").id(id)).children(parts.thumb(h.span.class("switch-thumb"))),
          h.span.children(label)
        ),
  })

const ReplayBar = (h: H, model: SheetWorkspaceModel, sheet: SheetId, report: SolveReport, hasError: boolean) => {
  const last = lastStep(report)
  const current = model.step ?? last
  const view = stepView(report, current)
  const percent = last <= 0 ? 100 : (current / last) * 100
  const atEnd = current >= last
  return h.section
    .class("replay")
    .attrs({ id: "replay", "aria-label": "Search replay", "data-playing": model.playing ? "true" : "false" })
    .children(
      h.div.class("replay-row").children(
        // The page's one primary action: watch the search find the plate, dead ends and all.
        h.button
          .class("btn", "watch")
          .attrs({ type: "button", id: "play", "aria-pressed": model.playing ? "true" : "false" })
          .disabled(last <= 0)
          .on("click", SheetWorkspaceMessage.ClickedTogglePlay())
          .children(model.playing ? "❚❚ Pause" : "▶ Watch Replay"),
        h.div
          .class("transport")
          .attrs({ role: "group", "aria-label": "Step through the replay" })
          .children(
            h.button
              .class("tbtn")
              .attrs({ type: "button", id: "step-prev", "aria-label": "Step back" })
              .disabled(current <= 0)
              .on("click", SheetWorkspaceMessage.ClickedPreviousStep())
              .children("◀"),
            h.button
              .class("tbtn")
              .attrs({ type: "button", id: "step-next", "aria-label": "Step forward" })
              .disabled(atEnd)
              .on("click", SheetWorkspaceMessage.ClickedNextStep())
              .children("▶"),
            h.button
              .class("tbtn")
              .attrs({ type: "button", id: "step-final", "aria-label": "Jump to the final step" })
              .disabled(atEnd)
              .on("click", SheetWorkspaceMessage.ClickedFinalStep())
              .children("⏭")
          ),
        ToggleGroup(h, {
          key: "speed",
          props: { value: [model.speed], items: speeds.map((value) => ({ value })) },
          onEmit: ({ value }) => SheetWorkspaceMessage.ToggledSpeedGroup({ value }),
          view: (toggleGroup) =>
            toggleGroup
              .root(h.div.class("seg").attrs({ id: "speed", "aria-label": "Replay speed" }))
              .children(
                speeds.map((speed) =>
                  toggleGroup
                    .item({ element: h.button.key(speed).attr("data-speed", speed), value: speed })
                    .children(speed)
                )
              ),
        }),
        h.span.class("grow"),
        h.div.class("replay-toggles").children(
          ViewSwitch(h, "heatmap", "Heatmap", model.heatmap, (checked) =>
            SheetWorkspaceMessage.ToggledHeatmapSwitch({ checked })
          ),
          ViewSwitch(h, "ghosts", "Ghosts", model.ghosts, (checked) =>
            SheetWorkspaceMessage.ToggledGhostsSwitch({ checked })
          ),
          TopicHelp(h, model, sheet, "replay", "Explain the search replay timeline and overlays", {
            side: "top",
            align: "end",
            compact: true,
          })
        )
      ),
      // The range input's thumb travels 8px in from each end; the ruler and the playhead sit on the same inset rail,
      // so the diamond lines up with its tick and never touches the edge.
      h.div.class("replay-track").children(
        h.input
          .class("scrubber")
          .attrs({
            id: "scrubber",
            type: "range",
            min: "0",
            max: String(last),
            step: "1",
            "aria-label": "Search step",
            "aria-valuetext": `Step ${current + 1} of ${report.events.length}`,
          })
          .disabled(last <= 0)
          .value(String(current))
          .on("input", ({ value }) => SheetWorkspaceMessage.ScrubbedReplay({ index: Math.trunc(Number(value)) || 0 })),
        h.div
          .class("replay-rail")
          .attr("aria-hidden", "true")
          .children(ReplayTicks(h, report), h.span.class("playhead").style({ left: `${percent.toFixed(2)}%` }))
      ),
      // Where the replay is, and what the two orange tick heights mean. No separators: a wrapped line never starts
      // on a dangling dot. The totals are the summary's; mid-replay, the rewinds so far join the step.
      h.div.class("replay-meta", "mono").children(
        h.span
          .class("replay-pos")
          .children(
            h.span.id("step-pos").children(`Step ${current + 1} / ${report.events.length}`),
            !atEnd && h.span.id("step-rewinds").children(`${view.rewinds} / ${report.backtracks} rewinds`)
          ),
        h.span
          .class("tick-key")
          .attr("aria-hidden", "true")
          .children(
            h.span.class("tick-key-item").children(h.span.class("tick-mark", "is-conflict"), "conflict"),
            h.span.class("tick-key-item").children(h.span.class("tick-mark", "is-rewind"), "rewind")
          )
      ),
      h.p
        .class(
          "replay-caption",
          hasError
            ? "is-conflict"
            : view.event?.k === "fail" || view.event?.k === "rewind"
              ? "is-conflict"
              : view.event?.k === "solved"
                ? "is-solved"
                : view.event?.k === "exhausted"
                  ? "is-unsat"
                  : ""
        )
        .attrs({ id: "step-caption", "aria-live": "polite" })
        .children(
          hasError ? "Run failed — showing previous plate. Fix and Run Code, or Reset." : captionOf(report, view)
        )
    )
}

const ConstraintSwitches = (h: H, sheet: SheetId, constraints: Constraints) =>
  h.div
    .class("constraints")
    .attrs({ role: "group", "aria-label": "Hard constraints" })
    .children(
      sheets[sheet].constraints.map((spec) =>
        h.div
          .key(spec.key)
          .class("constraint", spec.impossible && "is-impossible")
          .children(
            Switch(h, {
              props: { checked: constraints[spec.key] === true },
              onToggle: ({ checked }) => SheetWorkspaceMessage.ToggledConstraintSwitch({ key: spec.key, checked }),
              view: (parts) =>
                h.label
                  .class("switch", "constraint-switch")
                  .attr("data-constraint", spec.key)
                  .children(
                    parts
                      .root(h.button.class("switch-track").id(`c-${spec.key}`))
                      .children(parts.thumb(h.span.class("switch-thumb"))),
                    h.span
                      .class("constraint-text")
                      .children(
                        h.span.class("constraint-label").children(spec.label),
                        h.span.class("constraint-detail").children(spec.detail)
                      )
                  ),
            })
          )
      )
    )

const formatMs = (ms: number) => (ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`)

/** The search in four figures: how often it branched, how often it rewound, the undo code it took, and how long. */
const StatStrip = (h: H, report: SolveReport | null) => {
  const stats: ReadonlyArray<readonly [string, string, string]> = [
    ["forks", "Branches", report === null ? "—" : String(report.forks)],
    ["rewinds", "Rewinds", report === null ? "—" : String(report.backtracks)],
    // ForkScript rewinds every world itself: no generator, the user's edits included, holds a line of undo code.
    ["undo", "Undo needed", "0 lines"],
    ["time", "Solve time", report === null ? "—" : formatMs(report.elapsedMs)],
  ]
  return h.dl
    .class("stat-strip")
    .attrs({ id: "metrics", "aria-label": "Search summary" })
    .children(
      stats.map(([key, label, value]) =>
        h.div
          .key(key)
          .class("stat")
          .attr("data-stat", key)
          .children(h.dt.class("stat-label").children(label), h.dd.class("stat-value", "mono").children(value))
      )
    )
}

/** Which rows of the log the step on the plate belongs to: a row is current at its conflict and at its rewind. */
const isCurrentEntry = (entry: BacktrackEntry, current: number) => current === entry.step || current === entry.rewind

/**
 * The dead-end section's heading and its right-hand count. Conflicts are the leaf dead ends (each `g.fail` and
 * `g.unsat`, as the heatmap counts them); rewinds also include enclosing choices whose every sub-option failed, and
 * choices offered no options at all, so the count says how many of the rewinds the conflicts explain. A conflict
 * before the first choice has no choice to rewind, so conflicts can outnumber rewinds: then both are counted
 * side by side, never as "1 of 0 rewinds".
 */
export const reasonsHeading = (
  conflicts: number,
  backtracks: number
): { readonly title: string; readonly count: string } =>
  conflicts === 0
    ? { title: "NO CONFLICTS RECORDED", count: backtracks === 0 ? "0 rewinds" : `0 of ${rewinds(backtracks)}` }
    : conflicts > backtracks
      ? {
          title: "DEAD-END CONFLICTS",
          count: `${conflicts} ${conflicts === 1 ? "conflict" : "conflicts"} · ${rewinds(backtracks)}`,
        }
      : { title: "DEAD-END CONFLICTS", count: `${conflicts} of ${rewinds(backtracks)}` }

const rewinds = (count: number): string => `${count} ${count === 1 ? "rewind" : "rewinds"}`

/**
 * What the dead-end section says when the search recorded no conflict: never that it didn't rewind when it did, and
 * never that every first choice worked when the search found nothing.
 */
export const noConflictsMessage = (backtracks: number, status: SolveStatus): string =>
  backtracks > 0
    ? `No explicit conflicts recorded — ${backtracks} empty-choice ${backtracks === 1 ? "rewind" : "rewinds"}.`
    : status === "solved"
      ? "Every first choice worked without rewinding."
      : status === "budget_exhausted"
        ? "No conflicts recorded before the search budget was reached."
        : "No conflicts recorded — search ended with no valid options."

/**
 * Why branches hit dead ends: every conflict the search met, grouped by reason, most first, summing to the heatmap's
 * count. A row jumps the replay to its group's first conflict.
 */
const ConflictReasons = (h: H, model: SheetWorkspaceModel, report: SolveReport) => {
  const current = model.step ?? lastStep(report)
  const conflicts = conflictCount(report)
  const groups = conflictGroups(report)
  const most = Math.max(1, ...groups.map((group) => group.count))
  const heading = reasonsHeading(conflicts, report.backtracks)
  return h.div.class("reasons-wrap").children(
    h.div
      .class("section-title")
      .attr("id", "reasons-title")
      .children(
        h.span.id("reasons-label").children(heading.title),
        h.span.class("section-count").attr("id", "reasons-count").children(heading.count)
      ),
    groups.length === 0
      ? h.p.class("bt-empty").attr("id", "reasons-empty").children(noConflictsMessage(report.backtracks, report.status))
      : h.ol
          .class("reasons")
          .attrs({ id: "rewind-groups", "aria-label": "Dead-end conflicts by reason" })
          .children(
            groups.map((group, index) =>
              h.li.key(group.label).children(
                h.button
                  .class("reason", group.steps.includes(current) && "is-current")
                  .attrs({
                    type: "button",
                    "data-group": String(index),
                    "data-step": String(group.step),
                    title: `Jump to the first of these dead ends (step ${group.step + 1})`,
                  })
                  .on("click", SheetWorkspaceMessage.PickedBacktrack({ step: group.step }))
                  .children(
                    h.span.class("reason-label").children(group.label),
                    h.span.class("reason-count", "mono").children(`×${group.count}`),
                    h.span
                      .class("reason-bar")
                      .attr("aria-hidden", "true")
                      .children(
                        h.span.class("reason-fill").style({ width: `${((group.count / most) * 100).toFixed(1)}%` })
                      )
                  )
              )
            )
          )
  )
}

/** A disclosure's marker: a crisp chevron that turns down when its `details` opens. */
const Chevron = (h: H) =>
  h.svg
    .class("chevron")
    .attrs({ viewBox: "0 0 10 10", width: "10", height: "10", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M3 1.75 L7 5 L3 8.25",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.6",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      })
    )

/** How many rewind rows the disclosure renders: every one, up to this many. */
export const rewindRowLimit = 300

/** The disclosure's summary: it promises all the rows only when it renders all of them. */
export const rewindStepsSummary = (count: number): string =>
  count > rewindRowLimit
    ? `Inspect first ${rewindRowLimit} of ${count} rewind steps`
    : `Inspect all ${count} rewind steps`

/** Every rewind in order, behind a disclosure: each row jumps the replay to its own rewind. */
const RewindSteps = (h: H, model: SheetWorkspaceModel, report: SolveReport, entries: ReadonlyArray<BacktrackEntry>) => {
  const shown = entries.slice(0, rewindRowLimit)
  const current = model.step ?? lastStep(report)
  return h.details
    .class("disclosure")
    .attr("id", "rewind-steps")
    .children(
      h.summary.class("disclosure-summary").children(Chevron(h), h.span(rewindStepsSummary(entries.length))),
      h.ol
        .class("bt-log")
        .attrs({ id: "bt-log", "aria-label": "Rewind steps" })
        .children(
          shown.map((entry) =>
            h.li.key(String(entry.number)).children(
              h.button
                .class("bt-row", isCurrentEntry(entry, current) && "is-current")
                .attrs({
                  type: "button",
                  "data-step": String(entry.rewind),
                  "data-bt": String(entry.number),
                  title: entry.reason,
                })
                .on("click", SheetWorkspaceMessage.PickedBacktrack({ step: entry.rewind }))
                .children(
                  h.span.class("bt-num", "mono").children(`↩${String(entry.number).padStart(3, "0")}`),
                  h.span.class("bt-what").children(`${entry.label} ${entry.value}`),
                  h.span.class("bt-why").children(entry.reason)
                )
            )
          ),
          entries.length > shown.length &&
            h.li.class("bt-more", "mono").children(`${entries.length - shown.length} more rewinds on the scrubber`)
        )
    )
}

/** The quiet evidence layer: how the generator gets its rewinds for free, and the deeper figures behind this plate. */
const HowItWorks = (h: H, report: SolveReport | null) =>
  h.details
    .class("disclosure")
    .attr("id", "how-it-works")
    .children(
      h.summary.class("disclosure-summary").children(Chevron(h), h.span("How ForkScript works")),
      h.div.class("disclosure-body").children(
        h.p.children(
          "The generator is ordinary code that writes straight into the grid. ",
          h.code.class("t-fork").children("gen.choose()"),
          " picks one option and marks a branch point. When a check fails, ",
          h.code.class("t-fail").children("gen.fail()"),
          " rewinds every write made since that branch point, and the search tries the next option."
        ),
        h.p.children(
          "Because ForkScript restores the grid for you, the generator needs no state-copying or manual undo logic."
        ),
        report !== null &&
          h.p
            .class("mono", "evidence")
            .attr("id", "evidence")
            .children(
              `${report.undone.toLocaleString("en-US")} changed board & path entries reverted across rewinds · max depth ${report.maxDepth} · ${report.events.length.toLocaleString(
                "en-US"
              )} recorded steps`
            )
      )
    )

const inspectorTabs = [{ value: "spec" }, { value: "code" }] as const

const failureOf = (model: SheetWorkspaceModel): CodeFailure | null =>
  model.failure === null
    ? null
    : {
        kind:
          model.failure.kind === "compile" ||
          model.failure.kind === "syntax" ||
          model.failure.kind === "runtime" ||
          model.failure.kind === "timeout"
            ? model.failure.kind
            : "engine",
        message: model.failure.message,
        line: model.failure.line,
      }

/**
 * The one failure the badge, the plate's error card and the editor all show: the last failed solve here, or the
 * opening plate's failed solve while nothing has replaced it on the plate.
 */
export const activeFailure = (
  model: SheetWorkspaceModel,
  report: SolveReport | null,
  opening: CodeFailure | null
): CodeFailure | null => failureOf(model) ?? (report === null ? opening : null)

const Inspector = SheetWorkspaceDef.fragment(
  (h, model: SheetWorkspaceModel, report: SolveReport | null, failure: CodeFailure | null) => {
    const props = h.props
    const sheet = props.sheet
    const entries = report === null ? [] : backtrackLog(report)
    return h.aside
      .class("inspector")
      .attrs({ "aria-label": "Constraints and generator code" })
      .children(
        Tabs(h, {
          key: "inspector",
          props: { value: props.tab, tabs: inspectorTabs },
          onEmit: { Selected: ({ value }) => SheetWorkspaceMessage.SelectedInspectorTabs({ value }) },
          view: (inspector) =>
            inspector.root(h.div.class("inspector-tabs")).children(
              inspector
                .list(h.div.class("tablist").attr("aria-label", "Inspector"))
                .children(
                  inspector
                    .tab({ element: h.button.key("spec").attr("data-tab", "spec"), value: "spec" })
                    .children("Constraints"),
                  inspector
                    .tab({ element: h.button.key("code").attr("data-tab", "code"), value: "code" })
                    .children("Generator Code")
                ),
              inspector.panel({ element: h.div.key("spec").class("panel", "panel-spec"), value: "spec" })?.children(
                h.section
                  .class("block")
                  .attr("aria-labelledby", "constraints-title")
                  .children(
                    h.div.class("section-head").children(
                      h.h2.class("section-title").attr("id", "constraints-title").children(h.span("HARD CONSTRAINTS")),
                      TopicHelp(h, model, sheet, "constraints", "Explain hard constraints and impossibility proofs", {
                        side: "left",
                        align: "start",
                        compact: true,
                      })
                    ),
                    ConstraintSwitches(h, sheet, model.constraints)
                  ),
                h.section
                  .class("block")
                  .attr("aria-labelledby", "summary-title")
                  .children(
                    h.div.class("section-head").children(
                      h.h2.class("section-title").attr("id", "summary-title").children(h.span("SEARCH SUMMARY")),
                      TopicHelp(h, model, sheet, "summary", "Explain the search summary and dead-end conflicts", {
                        side: "left",
                        align: "start",
                        compact: true,
                      })
                    ),
                    StatStrip(h, report),
                    report !== null && ConflictReasons(h, model, report),
                    h.div
                      .class("disclosures")
                      .children(
                        report !== null && entries.length > 0 && RewindSteps(h, model, report, entries),
                        HowItWorks(h, report)
                      )
                  )
              ),
              inspector.panel({ element: h.div.key("code").class("panel", "panel-code"), value: "code" })?.children(
                // Kept alive: switching tabs away and back keeps the editor's caret and scroll.
                h.keepAlive((s) =>
                  CodeEditor(s, {
                    key: "editor",
                    props: {
                      sheet,
                      source: props.draft,
                      edited: props.draft !== generatorCode(sheet),
                      // The tab holds something other than what the plate's solves run: the edit last run, or the
                      // sheet's own generator. True even while the plate shows an earlier run of an edit.
                      unsaved: props.draft !== (props.code ?? generatorCode(sheet)),
                      custom: report?.custom === true,
                      // The same failure the badge and the plate's error card show.
                      failure: model.solving ? null : failure,
                      running: model.solving,
                    },
                    onEmit: {
                      Edited: ({ source }) => SheetWorkspaceMessage.EditedCodeEditor({ source }),
                      RequestedRun: () => SheetWorkspaceMessage.RequestedRunCodeEditor(),
                      RequestedReset: () => SheetWorkspaceMessage.RequestedResetCodeEditor(),
                    },
                  })
                )
              )
            ),
        })
      )
  }
)

/** What the page shows, said once above the plate in plain words. */
export const lede =
  "Procedural generators written as normal loops. When a constraint fails, ForkScript rewinds state automatically."

export const rosterDisclaimer =
  "Fictional hospital staff and simplified scheduling rules for constraint-solving demonstration only."

const Desk = SheetWorkspaceDef.fragment(
  (h, model: SheetWorkspaceModel, report: SolveReport | null, failure: CodeFailure | null) => {
    const props = h.props
    // Nothing has solved yet and the last solve failed: the plate says what broke instead of "solving".
    const failed: PlateFailure | null = report === null && !model.solving && model.pendingSeed === null ? failure : null
    const hasError = !model.solving && model.pendingSeed === null && failure !== null
    const view = report === null ? null : stepView(report, model.step ?? lastStep(report))
    // The inspector keeps one width on both tabs (styles.css): switching to the code never moves the plate or the lede.
    return h.div
      .class("desk", model.solving && "is-solving", hasError && "has-error")
      .onMount(ReplayKeys({}).pipe(Mount.map((key) => SheetWorkspaceMessage.PressedReplayKey({ key }))))
      .children(
        h.section
          .class("plate-wrap")
          .attrs({ "aria-label": "Blueprint plate" })
          .children(
            h.div.class("lede-row").children(
              h.p.class("lede").attr("id", "lede").children(lede),
              TopicHelp(h, model, props.sheet, "overview", `Explain ${sheets[props.sheet].title}`, {
                side: "bottom",
                align: "start",
                compact: true,
              })
            ),
            PlateHead(h, model, props.sheet, report, model.pendingSeed, view, hasError),
            h.div
              .class("plate-frame")
              .children(
                report === null || view === null
                  ? BlankPlate(h, props.sheet, props.seed, failed)
                  : Plate(h, report, view, { heatmap: model.heatmap, ghosts: model.ghosts })
              ),
            report !== null && ReplayBar(h, model, props.sheet, report, hasError),
            props.sheet === "roster" &&
              h.p.class("roster-disclaimer").attr("data-disclaimer", "shift-roster").children(rosterDisclaimer)
          ),
        Inspector(h, model, report, failure)
      )
  }
)

const sheetTabs = sheetIds.map((value) => ({ value }))

const workspaceView = SheetWorkspaceDef.view((h, model) => {
  const props = h.props
  const report = shownReport(model, h.queries.initial)
  const loading = report === null && !AsyncResult.isFailure(h.queries.initial)
  const failure = activeFailure(model, report, initialFailure(h.queries.initial))
  const status = statusOf(model, report, loading, failure)
  const seed = dialSeed(model, props)
  return Tabs(h, {
    key: "sheets",
    props: { value: props.sheet, tabs: sheetTabs },
    onEmit: { Selected: ({ value }) => SheetWorkspaceMessage.SelectedSheetTabs({ value }) },
    view: (sheetTabsParts) =>
      sheetTabsParts.root(h.div.class("app").attrs({ "data-route": "Studio", "data-sheet": props.sheet })).children(
        h.header
          .class("topbar")
          .onMount(ForkgenWebMcp({ snapshot: workspaceSnapshot(model, props, h.queries.initial) }))
          .children(
            DemosLink(h, SheetWorkspaceMessage.ClickedDemosLink()),
            Brand(h, SheetWorkspaceMessage.ClickedHome()),
            h.span
              .class("status-badge", `is-${status}`)
              .attrs({
                id: "status-badge",
                role: "status",
                "data-status": status,
                ...(status === "sample"
                  ? {
                      title:
                        report?.custom === true
                          ? "Your edited generator found no solution: an edit's search is a report, not a proof"
                          : "Every sampled candidate failed: no solution in the sample, which is not a proof",
                    }
                  : {}),
              })
              .children(badgeWords(status, seed, report)),
            h.nav
              .class("sheet-tabs")
              .attr("aria-label", "Generator sheets")
              .children(
                sheetTabsParts.list(h.div.class("sheet-tablist")).children(
                  sheetIds.map((id) =>
                    sheetTabsParts
                      .tab({
                        element: h.button
                          .key(id)
                          .class("sheet-tab")
                          .attrs({
                            "data-sheet": id,
                            "aria-label": `${sheets[id].number} ${sheets[id].tab}`,
                            title: sheets[id].title,
                          }),
                        value: id,
                      })
                      .children(
                        h.span.class("tab-num", "mono").children(sheets[id].number),
                        h.span.class("tab-name").children(sheets[id].tab),
                        h.span.class("tab-short").children(sheets[id].short)
                      )
                  )
                )
              ),
            h.div.class("top-controls").children(
              SeedDial(h, model.seedDraft),
              TopicHelp(h, model, props.sheet, "seed", "Explain the seed dial and verification status", {
                side: "bottom",
                align: "end",
                compact: true,
              }),
              h.button
                .class("btn", "new-seed")
                .attrs({ type: "button", id: "seed-random", title: "Draw a random seed and solve it" })
                .on("click", SheetWorkspaceMessage.ClickedRandomSeed())
                .children("New Seed"),
              h.button
                .class("btn", "explain-toggle-btn", model.explainOverlay && "is-active")
                .attrs({
                  type: "button",
                  id: "explain-toggle-btn",
                  "aria-pressed": model.explainOverlay ? "true" : "false",
                  title: "Toggle guided overlay explaining every region on screen",
                })
                .on("click", SheetWorkspaceMessage.ToggledExplainOverlay())
                .children(h.span.class("explain-toggle-q", "mono").attr("aria-hidden", "true").children("?"), "Explain")
            )
          ),
        sheetIds.map((id) =>
          // A panel on its way out still renders for a moment: only this workspace's sheet draws the desk.
          sheetTabsParts
            .panel({ element: h.main.key(id).class("sheet-panel"), value: id })
            ?.children(id === props.sheet ? Desk(h, model, report, failure) : null)
        ),
        ExplainOverlay(h, {
          open: model.explainOverlay,
          onClose: SheetWorkspaceMessage.ClosedExplainOverlay(),
        })
      ),
  })
})

export const SheetWorkspaceNoDeps = SheetWorkspaceDef.make({
  init: ($) => ({
    initial: { constraints: $.props.initialConstraints, code: $.props.code },
    constraints: $.props.initialConstraints,
    settled: $.props.initialConstraints,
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
    // Playback steps once per interval while it plays. `Stream.tick` fires at once, so the first tick is dropped.
    // The key is the interval: a new speed restarts the ticks at it.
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

/** Every Command Layer the workspace runs with. */
export const SheetWorkspaceCommandLayers = [RunSolve.layer] as const
