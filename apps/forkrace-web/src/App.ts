import { Command, Component, Head, Router, Subscription, UiStruct } from "@effect/ui"
import { Switch, Tabs } from "@effect/ui-kit"
import { Html, HtmlHead } from "@effect/ui/html"
import { Cause, Effect, Option, Queue, Record, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"

/**
 * forkrace: an async race-condition lab, laid out as a broadcast master control room reviewing four "LGTM" pull
 * requests.
 *
 * Each tape is one PR: ordinary `async`/`await` code that two clicks, two keystrokes or two widgets call at once.
 * The `Race` query compiles it and runs it twice, concurrently, inside ForkScript's `Fx.explorePromisesReport`,
 * which forks the run at every point where two of its awaits are ready together. Every schedule that ends on the
 * same page is one camera on the multiviewer wall; the packet bus replays any schedule of any camera, step by step,
 * with the PR line it ran on lit on the review desk.
 *
 * The route's search holds the tape and whether the fix is applied, so a link or a reload shows the same incident.
 * The server renders the first exploration, the client adopts it, and every other one runs in a Web Worker.
 */
import { CodeReel } from "#components/CodeReel"
import { DemosLink, loadDemos } from "#components/DemosLink"
import { EngineDialog } from "#components/EngineDialog"
import {
  explainCardFor,
  ExplainPopoverLayer,
  ExplainToggleButton,
  ExplainTrigger,
  ExplainXrayOverlay,
} from "#components/ExplainGuide"
import { LivePrEditor } from "#components/LivePrEditor"
import { MultiviewerWall } from "#components/MultiviewerWall"
import { PacketBusDeck } from "#components/PacketBusDeck"
import type { H } from "#components/View"
import { lineDiff, plainLines } from "#domain/Diff"
import { type Playback, playbackOf, type Selection } from "#domain/Playback"
import type { RaceFailed, RaceReport, RaceRequest, RaceRun } from "#domain/Race"
import {
  type ScenarioId,
  ScenarioId as ScenarioIdSchema,
  scenarioIds,
  scenarioMeta,
  type Variant,
} from "#domain/Scenarios"
import { Race } from "#queries/Race"

import { AppMessage, ExplainTopic } from "./AppMessage.ts"
import { AppRoute } from "./routes.ts"
import { bundledSource } from "./services/RaceEngine.ts"
import type { ForkraceState } from "./webmcp/forkrace-state.ts"
import { ForkraceWebMcp } from "./webmcp/forkrace-web-mcp.ts"

/** How long one replay step stays on screen. */
export const STEP_MILLIS = 650

export const AppProps = Schema.Struct({ route: AppRoute })
export type AppProps = typeof AppProps.Type

/** The user's edited source for one tape's two PRs, or `null` for the PR as written. */
export const EditPair = Schema.Struct({ buggy: Schema.NullOr(Schema.String), fixed: Schema.NullOr(Schema.String) })
export type EditPair = typeof EditPair.Type

export const EditedSources = Schema.Struct({ checkout: EditPair, search: EditPair, cart: EditPair, auth: EditPair })
export type EditedSources = typeof EditedSources.Type

export const AppModel = Schema.Struct({
  route: AppRoute,
  edits: EditedSources,
  /** Edit Live is on: the desk shows the editor instead of the review. */
  editing: Schema.Boolean,
  /** How many times the user has asked to run an edit or retry a failed run: each ask is a fresh race. */
  runNonce: Schema.Int,
  /** True when the user explicitly retried the current unedited bundled PR after a failure. */
  bundledRetry: Schema.Boolean,
  /** The camera on program (`null`: the first incident), the schedule inside it, and the step (`null`: the end). */
  camera: Schema.NullOr(Schema.Int),
  schedule: Schema.Int,
  tick: Schema.NullOr(Schema.Int),
  playing: Schema.Boolean,
  engineOpen: Schema.Boolean,
  /** The buggy PR's fix hint is showing: hidden until asked for, and hidden again on another tape or PR. */
  hintOpen: Schema.Boolean,
  /** Screen-wide X-ray guide overlay toggled from `? Explain` in the header bar (off at rest). */
  explainGuide: Schema.Boolean,
  /** Active inline `?` popover topic, or `null` when none is open. */
  explainTopic: Schema.NullOr(ExplainTopic),
})
export type AppModel = typeof AppModel.Type

/** The query results, as `h.queries` and `$.queries` show them. */
export interface AppQueries {
  readonly race: AsyncResult.AsyncResult<RaceRun, RaceFailed>
}

const noEdits: EditPair = { buggy: null, fixed: null }

const defaultSearch = { tape: "checkout", pr: "buggy" } as const satisfies { tape: ScenarioId; pr: Variant }

export const searchOf = (route: AppRoute): { readonly tape: ScenarioId; readonly pr: Variant } =>
  route._tag === "Lab" ? route.search : defaultSearch

/** The TypeScript one tape's PR runs as now: the user's last explored edit, or the PR as written. */
export const activeSourceOf = (model: AppModel, tape: ScenarioId, pr: Variant): string =>
  model.edits[tape][pr] ?? bundledSource[tape][pr]

/**
 * The race a page shows: its request, or `undefined` on a page that isn't the console. An edit carries the run
 * nonce, so asking to run it again (a Retry after a failure) is a new race; the PR as written is always attempt 0.
 */
export const requestOf = (model: AppModel): RaceRequest | undefined => {
  if (model.route._tag === "NotFound") return undefined
  const { pr, tape } = model.route.search
  const source = model.edits[tape][pr]
  return { scenario: tape, variant: pr, source, attempt: source === null && !model.bundledRetry ? 0 : model.runNonce }
}

/** What the page shows: the latest race (or the last good one), the failure of the latest, and whether one is coming. */
export interface Shown {
  readonly run: RaceRun | null
  readonly failure: { readonly message: string; readonly line: number | null } | null
  readonly waiting: boolean
}

/**
 * What the page shows for one tape's PR, as `source`. A race kept from another tape, variant or edit (the last result
 * stays in the query while the next one runs) is never drawn under this one: until its own race lands, the page shows
 * it as loading, so one edit's trace and lines are never paired with another edit's source.
 */
export const shownOf = (queries: AppQueries, scenario: ScenarioId, variant: Variant, source: string): Shown => {
  const result = queries.race
  const own = (run: RaceRun | null) =>
    run !== null && run.scenario === scenario && run.variant === variant && run.source === source ? run : null
  if (AsyncResult.isSuccess(result)) {
    const run = own(result.value)
    return { run, failure: null, waiting: result.waiting || run === null }
  }
  if (AsyncResult.isFailure(result)) {
    // A retry is running: the failure it may replace is stale until it settles.
    const failure = result.waiting
      ? null
      : Option.match(Cause.findErrorOption(result.cause), {
          onNone: () => ({ message: "The engine stopped unexpectedly. Try again, or reset the PR.", line: null }),
          onSome: (error) => ({ message: error.message, line: error.line }),
        })
    return {
      run: own(Option.match(result.previousSuccess, { onNone: () => null, onSome: (success) => success.value })),
      failure,
      waiting: result.waiting,
    }
  }
  return { run: null, failure: null, waiting: true }
}

/** The broadcast bar's status: a failure outranks a settled race, and a pending race outranks both. */
export const statusOf = (shown: Shown): "EXPLORING" | "FAILED" | "ON AIR" =>
  shown.waiting ? "EXPLORING" : shown.failure !== null ? "FAILED" : "ON AIR"

export const selectionOf = (model: AppModel): Selection => ({
  camera: model.camera,
  schedule: model.schedule,
  tick: model.tick,
})

/** The schedule and step on program, for the page's model and query results. */
export const playbackFor = (model: AppModel, queries: AppQueries): Playback | null => {
  const { pr, tape } = searchOf(model.route)
  const run = shownOf(queries, tape, pr, activeSourceOf(model, tape, pr)).run
  return run === null ? null : playbackOf(run.report, selectionOf(model))
}

const isScenario = Schema.is(ScenarioIdSchema)

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  queries: {
    race: { query: Race, args: ({ model }) => requestOf(model) },
  },
  // After Back no replay is running and no dialog or explain overlay is open; the step the user stopped on stays.
  restore: (model) =>
    UiStruct.evolve(model, { playing: false, engineOpen: false, explainGuide: false, explainTopic: null }),
})

const anyUpdate = AppDef.update(($) => $.model)
type Up = Parameters<typeof anyUpdate>[0]

const patchSearch = (route: AppRoute, patch: { readonly tape?: ScenarioId; readonly pr?: Variant }) =>
  route._tag === "Lab" ? [Router.patchSearch(AppRoute, route, patch, { history: "push" }).pipe(Command.asNoop)] : []

/** A fresh selection: the default camera at its last step, paused. */
const resetSelection = {
  camera: null,
  schedule: 0,
  tick: null,
  playing: false,
} as const satisfies UiStruct.EvolveFields<AppModel>

/** Moves the playhead to `tick` (clamped by the view), pausing any replay. */
const seek = ($: Up, tick: (playback: Playback) => number) => {
  const playback = playbackFor($.model, $.queries)
  return playback === null
    ? $.model
    : $.evolve({ tick: Math.min(playback.ticks, Math.max(0, tick(playback))), playing: false })
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------

const tapeTabs = scenarioIds.map((value) => ({ value }))

const prFile = (tape: ScenarioId, pr: Variant, edited: boolean): string =>
  `${scenarioMeta[tape].file}${pr === "fixed" && !edited ? " · fix applied" : ""}`

/**
 * The broadcast bar's tally of arrival orders (identical traces grouped as one; Inspect Engine counts every VM
 * branch): all of them when the search ran to the end, a floor when its limit cut it short, the runs kept when some
 * hit the step limit (those are never grouped), or why there is none.
 */
export const tallyText = (shown: Shown): string => {
  const run = shown.run
  if (run === null) return shown.waiting ? "TESTING…" : "NO REPLAY"
  const report = run.report
  if (report.truncated) {
    const unit = report.capped ? (report.explored === 1 ? "RUN" : "RUNS") : report.explored === 1 ? "TIMING" : "TIMINGS"
    return `${report.explored} ${unit} (BOUNDED)`
  }
  if (report.capped) return `${report.explored} RECORDED ${report.explored === 1 ? "RUN" : "RUNS"}`
  return report.explored === 1 ? "1 EXECUTION PATH" : `ALL ${report.explored} TIMINGS`
}

/** The tally's tooltip, in the reader's words: the engine's branch counts stay in Inspect Engine. */
export const tallyTitle = (report: RaceReport): string =>
  report.truncated
    ? report.capped
      ? `${report.explored} recorded ${report.explored === 1 ? "run" : "runs"} checked before the search limit`
      : `${report.explored} promise ${report.explored === 1 ? "timing" : "timings"} checked before the search limit`
    : report.capped
      ? `${report.explored} recorded ${report.explored === 1 ? "run" : "runs"} (some hit the step limit)`
      : `${report.explored} ${report.explored === 1 ? "execution path" : "distinct promise timings"} checked`

/** `4 INCIDENTS`, `1 INCIDENT`, `0 INCIDENTS`. */
export const incidentsText = (incidents: number): string => `${incidents} INCIDENT${incidents === 1 ? "" : "S"}`

const Tally = (h: H, shown: Shown) => {
  const report = shown.run?.report ?? null
  const status = statusOf(shown)
  const incidents = report?.incidents ?? 0
  return h.div
    .class("bar-tally")
    .attrs({
      id: "tally",
      role: "status",
      "aria-live": "polite",
      "data-status": status === "ON AIR" ? "on-air" : status.toLowerCase(),
      "data-waiting": String(shown.waiting),
      ...(report === null ? {} : { title: tallyTitle(report) }),
    })
    .children(
      h.span.class("tally-text").attr("id", "schedule-tally").children(tallyText(shown)),
      report !== null &&
        h.span
          .class("led-badge", incidents > 0 ? "is-incident" : "is-clean")
          .attr("id", "incident-badge")
          .children(h.span.class("led").attr("aria-hidden", "true"), incidentsText(incidents)),
      status === "FAILED" && h.span.class("led-badge", "is-incident").attr("id", "run-failed").children("RUN FAILED"),
      shown.waiting && report !== null && h.span.class("tally-busy").children("RE-TESTING…")
    )
}

const editorKey = (tape: ScenarioId, pr: Variant) => `${tape}-${pr}` as const

/** The desk's PR badge: the user's edit is never credited with the bundled PR's approval or its fix. */
export const prStateText = (pr: Variant, edited: boolean): string =>
  edited ? "YOUR EDIT" : pr === "fixed" ? "FIX APPLIED" : "APPROVED · LGTM ✓"

/** The desk's premise: the incident as reported, what the bundled fix does, or what the race tests for an edit. */
export const premiseText = (tape: ScenarioId, pr: Variant, edited: boolean): string => {
  const meta = scenarioMeta[tape]
  return edited ? meta.editedPremise : pr === "fixed" ? meta.fixedPremise : meta.premise
}

const trimTrailingNewline = (text: string): string => (text.endsWith("\n") ? text.slice(0, -1) : text)

const PrDesk = AppDef.fragment((h, model: AppModel, shown: Shown, playback: Playback | null) => {
  const { pr, tape } = searchOf(model.route)
  const meta = scenarioMeta[tape]
  const bundled = bundledSource[tape][pr]
  const edited = model.edits[tape][pr]
  const source = edited ?? bundled
  const diff =
    pr === "fixed" && edited === null
      ? lineDiff(trimTrailingNewline(bundledSource[tape].buggy), trimTrailingNewline(bundled))
      : plainLines(trimTrailingNewline(source))
  const event = playback?.event ?? null
  const active =
    event === null || event.line === null
      ? null
      : { line: event.line, lane: event.lane, tick: event.tick, fault: event.kind === "fault" }
  const firstFault = playback?.run.trace.find((step) => step.kind === "fault" && step.line !== null) ?? null
  const fault =
    firstFault !== null && firstFault.line !== null && (active === null || active.tick !== firstFault.tick)
      ? { line: firstFault.line, lane: firstFault.lane, tick: firstFault.tick }
      : null
  const editorProps = {
    file: meta.file,
    bundled,
    initialSource: source,
    requested: source,
    ran: shown.run?.source ?? null,
    failure: shown.failure,
    // The failure belongs to the source the page last asked for, once that race has settled.
    failedSource: shown.failure === null || shown.waiting ? null : source,
    running: shown.waiting,
    faultLine: firstFault?.line ?? null,
    faultTick: firstFault?.tick ?? null,
    activeLine: active?.line ?? null,
    activeLane: active?.lane ?? null,
    activeTick: active?.tick ?? null,
    hint: pr === "buggy" ? { open: model.hintOpen, text: meta.fix } : null,
  }
  const clean = shown.run !== null && shown.run.report.incidents === 0
  const onEmit = {
    RequestedRun: ({ source }: { readonly source: string }) => AppMessage.RequestedRunEditor({ source }),
    RequestedReset: () => AppMessage.RequestedResetEditor(),
    RequestedDone: () => AppMessage.ToggledEditLiveSwitch({ checked: false }),
    RequestedToggleHint: () => AppMessage.ClickedHintToggle(),
  }
  const key = editorKey(tape, pr)
  const playing = model.playing
  const incidents = shown.run?.report.incidents ?? null
  return h.section
    .class("desk")
    .attrs({ id: "pr-desk", "aria-label": "Pull request review desk", "data-variant": pr })
    .children(
      h.div.class("desk-head").children(
        h.p
          .class("pr-id")
          .children(
            h.span.class("pr-number").children(`PR #${meta.pr}`),
            h.span.class("pr-sep").attr("aria-hidden", "true").children(" · "),
            h.span.class("pr-file").children(prFile(tape, pr, edited !== null))
          ),
        h.div.class("desk-head-right").children(
          h.span
            .class("pr-state", edited !== null ? "is-edit" : pr === "fixed" ? "is-fixed" : "is-open")
            .attr("id", "pr-state")
            .children(prStateText(pr, edited !== null)),
          ExplainTrigger(h, {
            topic: "code",
            active: model.explainTopic === "code",
            label: "Explain this pull request and code pane",
          })
        )
      ),
      h.div.class("desk-title-row").children(
        h.h2.class("desk-title").children(meta.title),
        // A phone hides the bar's tally: the desk carries the incident count beside the title instead.
        incidents !== null &&
          h.span
            .class("led-badge", "desk-verdict", incidents > 0 ? "is-incident" : "is-clean")
            .attr("aria-hidden", "true")
            .children(h.span.class("led"), incidentsText(incidents))
      ),
      h.p
        .class("premise")
        .attr("id", "premise")
        .children(premiseText(tape, pr, edited !== null)),
      h.div.class("desk-body").children(
        Switch(h, {
          props: { checked: model.editing },
          onToggle: ({ checked }) => AppMessage.ToggledEditLiveSwitch({ checked }),
          view: (parts) =>
            h.label
              .class("switch-field")
              .children(
                h.span.class("switch-label").children("Edit Live"),
                parts
                  .root(h.button.class("switch").attrs({ id: "edit-live", type: "button" }))
                  .children(parts.thumb(h.span.class("switch-thumb")))
              ),
        }),
        model.editing
          ? h.keepAlive((s) => {
              // One editor per tape and PR, kept alive: a draft survives tape switches and Edit Live going off and on.
              switch (key) {
                case "checkout-buggy":
                  return LivePrEditor(s, { key: "checkout-buggy", props: editorProps, onEmit })
                case "checkout-fixed":
                  return LivePrEditor(s, { key: "checkout-fixed", props: editorProps, onEmit })
                case "search-buggy":
                  return LivePrEditor(s, { key: "search-buggy", props: editorProps, onEmit })
                case "search-fixed":
                  return LivePrEditor(s, { key: "search-fixed", props: editorProps, onEmit })
                case "cart-buggy":
                  return LivePrEditor(s, { key: "cart-buggy", props: editorProps, onEmit })
                case "cart-fixed":
                  return LivePrEditor(s, { key: "cart-fixed", props: editorProps, onEmit })
                case "auth-buggy":
                  return LivePrEditor(s, { key: "auth-buggy", props: editorProps, onEmit })
                case "auth-fixed":
                  return LivePrEditor(s, { key: "auth-fixed", props: editorProps, onEmit })
              }
            })
          : CodeReel(h, {
              props: {
                file: edited === null ? meta.file : `${meta.file} · your edit`,
                lines: diff.lines,
                active,
                fault,
                removed: diff.removed,
                // The fix just applied, at rest: its diff opens at its first changed code line with a hunk cue above.
                follow: !(pr === "fixed" && model.tick === null && !playing),
              },
            })
      ),
      // While Edit Live is on, the editor's own row is the desk's only actions: Done brings this row back.
      !model.editing &&
        h.div.class("desk-bottom").children(
          h.div.class("desk-actions").children(
            h.button
              .class("btn", "btn-replay", playing && "is-playing")
              .attrs({ id: "replay", type: "button" })
              .disabled(playback === null || playback.ticks === 0)
              .on("click", playing ? AppMessage.ClickedPause() : AppMessage.ClickedReplay())
              .children(playing ? "⏸ Pause" : pr === "fixed" && clean ? "▶ Replay Clean Run" : "▶ Replay Race"),
            pr === "buggy"
              ? h.button
                  .class("btn", "btn-fix")
                  .attrs({ id: "apply-fix", type: "button" })
                  .on("click", AppMessage.ClickedApplyFix())
                  .children(model.edits[tape].fixed !== null ? "Open Edited Fix" : "Apply Fix")
              : h.button
                  .class("btn", "btn-back")
                  .attrs({ id: "apply-fix", type: "button" })
                  .on("click", AppMessage.ClickedRebreakPr())
                  .children(model.edits[tape].buggy !== null ? "Open Edited PR" : "Back to Buggy PR")
          ),
          h.div.class("desk-foot").children(
            pr === "buggy"
              ? h.button
                  .class("hint-toggle")
                  .attrs({
                    id: "hint-toggle",
                    type: "button",
                    "aria-expanded": model.hintOpen ? "true" : "false",
                    "aria-controls": "fix-hint",
                  })
                  .on("click", AppMessage.ClickedHintToggle())
                  .children(model.hintOpen ? "Hide hint" : "Show hint")
              : h.p
                  .class("diff-legend")
                  .attr("id", "diff-legend")
                  .children(
                    h.span
                      .class("legend-add")
                      .children(h.span.class("legend-sign").attr("aria-hidden", "true").children("+"), " added"),
                    h.span
                      .class("legend-del")
                      .children(h.span.class("legend-sign").attr("aria-hidden", "true").children("−"), " removed")
                  ),
            pr === "buggy"
              ? h.button
                  .class("btn", "btn-fix", "mobile-fix-btn")
                  .attrs({ type: "button" })
                  .on("click", AppMessage.ClickedApplyFix())
                  .children(model.edits[tape].fixed !== null ? "Open Edited Fix" : "Apply Fix")
              : h.button
                  .class("btn", "btn-back", "mobile-fix-btn")
                  .attrs({ type: "button" })
                  .on("click", AppMessage.ClickedRebreakPr())
                  .children(model.edits[tape].buggy !== null ? "Open Edited PR" : "Back to Buggy PR")
          ),
          pr === "buggy" &&
            model.hintOpen &&
            h.p.class("desk-hint").attr("id", "fix-hint").children(h.strong.children("Hint: "), meta.fix)
        )
    )
})

const Console = AppDef.fragment((h, model: AppModel, queries: AppQueries) => {
  const { pr, tape } = searchOf(model.route)
  const shown = shownOf(queries, tape, pr, activeSourceOf(model, tape, pr))
  const playback = shown.run === null ? null : playbackOf(shown.run.report, selectionOf(model))
  const lanes = shown.run?.report.lanes ?? scenarioMeta[tape].lanes.map((label) => ({ label, arg: "" }))
  const explainCtx = { tape, pr, report: shown.run?.report ?? null, lanes }
  return Tabs(h, {
    key: "tapes",
    props: { value: tape, tabs: tapeTabs },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedTapeTab({ value }) },
    view: (tapes) =>
      tapes
        .root(
          h.div
            .class("console", model.explainGuide && "is-explaining")
            .attrs({ id: "console", "data-tape": tape, "data-pr": pr })
        )
        .children(
          h.header.class("bar").children(
            DemosLink(h, AppMessage.ClickedDemosLink()),
            h.div
              .class("brand")
              .children(
                h.span.class("brand-dot").attr("aria-hidden", "true"),
                h.h1.class("wordmark").children("forkrace"),
                h.span.class("brand-by").children("by ForkScript")
              ),
            h.nav.class("bar-tapes").children(
              tapes.list(h.div.class("tape-tabs").attr("aria-label", "Incident tapes")).children(
                scenarioIds.map((id) =>
                  tapes
                    .tab({ element: h.button.key(id).attr("data-tape", id), value: id })
                    .children(
                      h.span.class("tape-num").children(scenarioMeta[id].number),
                      h.span.class("tape-name").children(scenarioMeta[id].name)
                    )
                ),
                tapes.indicator(h.span.class("tape-indicator"))
              )
            ),
            h.div.class("bar-tally-wrap").children(
              Tally(h, shown),
              ExplainTrigger(h, {
                topic: "verdict",
                active: model.explainTopic === "verdict",
                label: "Explain the timings tally and incident verdict",
              })
            ),
            h.div.class("bar-tools").children(
              ExplainToggleButton(h, model.explainGuide),
              EngineDialog(h, {
                open: model.engineOpen,
                report: shown.run?.report ?? null,
                playback,
                failed: shown.failure !== null,
              })
            )
          ),
          h.p
            .class("premise-strip")
            .attr("id", "forkscript-premise")
            .children(
              h.strong.class("premise-name").children("ForkScript"),
              " runs ordinary ",
              h.code.children("async/await"),
              " across competing promise timings, catching races automatically."
            ),
          h.main
            .class("console-main")
            .attr("id", "main")
            .children(
              scenarioIds.map((id) =>
                tapes.panel({ element: h.div.class("tape").key(id), value: id })?.children(
                  id === tape && [
                    h.div.class("stage").children(
                      PrDesk(h, model, shown, playback),
                      MultiviewerWall(h, {
                        report: shown.run?.report ?? null,
                        // The bundled fix explains a clean page only when the bundled fixed PR ran, to the end.
                        bundledFix: shown.run !== null && shown.run.variant === "fixed" && !shown.run.edited,
                        edited: model.edits[tape][pr] !== null,
                        source: activeSourceOf(model, tape, pr),
                        playback,
                        waiting: shown.waiting,
                        failed: shown.failure !== null,
                        explainTopic: model.explainTopic,
                      })
                    ),
                    PacketBusDeck(h, {
                      playback,
                      lanes,
                      capped: shown.run?.report.capped ?? false,
                      edited: model.edits[tape][pr] !== null,
                      playing: model.playing,
                      waiting: shown.waiting,
                      failed: shown.failure !== null,
                      explainTopic: model.explainTopic,
                    }),
                  ]
                )
              )
            ),
          model.explainGuide && ExplainXrayOverlay(h, explainCtx),
          model.explainTopic !== null && ExplainPopoverLayer(h, model.explainTopic, explainCtx)
        ),
  })
})

export const webMcpStateOf = (model: AppModel, queries: AppQueries): ForkraceState => {
  const { pr, tape } = searchOf(model.route)
  const meta = scenarioMeta[tape]
  const source = activeSourceOf(model, tape, pr)
  const edited = model.edits[tape][pr] !== null
  const shown = shownOf(queries, tape, pr, source)
  const run = shown.run
  const report = run?.report ?? null
  const playback = report === null ? null : playbackOf(report, selectionOf(model))
  const lanes = report?.lanes ?? meta.lanes.map((label) => ({ label, arg: "" }))
  const cameras = report?.cameras ?? []
  const firstTimings = cameras.map((_, index) =>
    cameras.slice(0, index).reduce((total, camera) => total + camera.schedules.length, 0)
  )
  const event = playback?.event ?? null
  const card = model.explainTopic === null ? null : explainCardFor(model.explainTopic, { tape, pr, report, lanes })
  return {
    page: model.route._tag === "NotFound" ? "not-found" : "console",
    tape,
    pr,
    tapes: scenarioIds.map((id) => ({
      id,
      number: scenarioMeta[id].number,
      name: scenarioMeta[id].name,
      pr: scenarioMeta[id].pr,
      file: scenarioMeta[id].file,
      title: scenarioMeta[id].title,
    })),
    status: statusOf(shown),
    code: { file: meta.file, source, edited, editorOpen: model.editing },
    failure: shown.failure,
    timings:
      run === null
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
          },
    cameras: cameras.map((camera, index) => ({
      camera: index,
      verdict: camera.verdict,
      verdictLabel: camera.verdictLabel,
      summary: camera.summary,
      firstTiming: firstTimings[index] ?? 0,
      timings: camera.schedules.length,
    })),
    playback:
      playback === null
        ? null
        : {
            camera: playback.cameraIndex,
            schedule: playback.scheduleIndex,
            timing: (firstTimings[playback.cameraIndex] ?? 0) + playback.scheduleIndex,
            verdict: playback.camera.verdict,
            summary: playback.run.summary,
            tick: playback.tick,
            ticks: playback.ticks,
            playing: model.playing,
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
          },
    explain: {
      guide: model.explainGuide,
      topic: model.explainTopic,
      card:
        card === null
          ? null
          : { title: card.title, lookingAt: card.lookingAt, forkscript: card.forkscript, tryThis: card.tryThis },
    },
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

const NotFound = (h: H) =>
  h.main.class("not-found").children(
    h.p.class("nf-code").children("NO SIGNAL · 404"),
    h.h1.children("Nothing on this channel"),
    h.p.children("This page isn't one of the incident tapes."),
    // Printed under the routes' base, so it leads home behind a proxy's `/forkrace/` and at any depth below it.
    h.a
      .class("btn", "btn-signal")
      .attrs({ href: AppRoute.Lab.href(), id: "home-link" })
      .children("Back to the control room")
  )

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

export const AppNoDeps = AppDef.make({
  init: ($) => ({
    route: $.props.route,
    edits: { checkout: noEdits, search: noEdits, cart: noEdits, auth: noEdits },
    editing: false,
    runNonce: 0,
    bundledRetry: false,
    camera: null,
    schedule: 0,
    tick: null,
    playing: false,
    engineOpen: false,
    hintOpen: false,
    explainGuide: false,
    explainTopic: null,
  }),
  update: {
    ChangedRoute: ($, { route }) => {
      const before = searchOf($.model.route)
      const after = searchOf(route)
      return before.tape === after.tape && before.pr === after.pr
        ? $.evolve({ route })
        : $.evolve({
            route,
            ...resetSelection,
            hintOpen: false,
            bundledRetry: false,
            explainGuide: false,
            explainTopic: null,
          })
    },
    ClickedDemosLink: ($) => $.run(loadDemos),
    // Another tape opens on its PR as submitted: a fix applied on one tape never carries over to the next.
    SelectedTapeTab: ($, { value }) =>
      isScenario(value) && value !== searchOf($.model.route).tape
        ? $.run(...patchSearch($.model.route, { tape: value, pr: "buggy" }))
        : $.model,
    RequestedOpenEngineDialog: ($) =>
      $.evolve({ engineOpen: true, playing: false, explainGuide: false, explainTopic: null }),
    RequestedCloseEngineDialog: ($) => $.evolve({ engineOpen: false }),
    ToggledExplainGuide: ($) => {
      const next = !$.model.explainGuide
      return $.evolve({
        explainGuide: next,
        explainTopic: null,
        playing: next ? false : $.model.playing,
      })
    },
    ToggledExplainTopic: ($, { topic }) => {
      const next = $.model.explainTopic === topic ? null : topic
      return $.evolve({
        explainTopic: next,
        explainGuide: false,
        playing: next !== null ? false : $.model.playing,
      })
    },
    ClosedExplain: ($) => $.evolve({ explainGuide: false, explainTopic: null }),
    ToggledEditLiveSwitch: ($, { checked }) => $.evolve({ editing: checked }),
    ClickedApplyFix: ($) =>
      searchOf($.model.route).pr === "buggy"
        ? $.evolve({ hintOpen: false }).run(...patchSearch($.model.route, { pr: "fixed" }))
        : $.model,
    ClickedHintToggle: ($) => $.evolve({ hintOpen: (open) => !open }),
    ClickedRebreakPr: ($) =>
      searchOf($.model.route).pr === "fixed" ? $.run(...patchSearch($.model.route, { pr: "buggy" })) : $.model,
    ClickedReplay: ($) => {
      const playback = playbackFor($.model, $.queries)
      return playback === null || playback.ticks === 0
        ? $.model
        : $.evolve({ camera: playback.cameraIndex, schedule: playback.scheduleIndex, tick: 0, playing: true })
    },
    RequestedRunEditor: ($, { source }) => {
      const { pr, tape } = searchOf($.model.route)
      const edit = source === bundledSource[tape][pr] ? null : source
      return $.evolve({
        edits: (edits) => Record.set(edits, tape, Record.set(edits[tape], pr, edit)),
        runNonce: (nonce) => nonce + 1,
        bundledRetry: edit === null,
        ...resetSelection,
      })
    },
    RequestedResetEditor: ($) => {
      const { pr, tape } = searchOf($.model.route)
      return $.evolve({
        edits: (edits) => Record.set(edits, tape, Record.set(edits[tape], pr, null)),
        bundledRetry: false,
        ...resetSelection,
      })
    },
    ClickedCamera: ($, { index }) => {
      const playback = playbackFor($.model, $.queries)
      if (playback === null) return $.model
      return $.evolve({ ...resetSelection, camera: Math.max(0, Math.trunc(index)) })
    },
    ClickedScheduleVariant: ($, { index }) => {
      const playback = playbackFor($.model, $.queries)
      if (playback === null) return $.model
      return $.evolve({
        camera: playback.cameraIndex,
        schedule: Math.max(0, Math.trunc(index)),
        tick: null,
        playing: false,
      })
    },
    ClickedFirstStep: ($) => seek($, () => 0),
    ClickedPreviousStep: ($) => seek($, (playback) => playback.tick - 1),
    ClickedNextStep: ($) => seek($, (playback) => playback.tick + 1),
    ClickedLastStep: ($) => seek($, (playback) => playback.ticks),
    ClickedStepColumn: ($, { tick }) => seek($, () => tick),
    MovedScrubber: ($, { value }) => {
      const tick = Number(value)
      return value.trim() === "" || !Number.isFinite(tick) ? $.model : seek($, () => Math.round(tick))
    },
    ClickedPlay: ($) => {
      const playback = playbackFor($.model, $.queries)
      if (playback === null || playback.ticks === 0) return $.model
      return $.evolve({
        camera: playback.cameraIndex,
        schedule: playback.scheduleIndex,
        tick: playback.tick >= playback.ticks ? 0 : playback.tick,
        playing: true,
      })
    },
    ClickedPause: ($) => $.evolve({ playing: false }),
    Ticked: ($) => {
      const playback = playbackFor($.model, $.queries)
      if (!$.model.playing || playback === null) return $.evolve({ playing: false })
      const next = playback.tick + 1
      return next >= playback.ticks ? $.evolve({ tick: playback.ticks, playing: false }) : $.evolve({ tick: next })
    },
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    // While a replay plays, one step per beat: keyed on the step, so each step restarts the beat.
    model.playing &&
      Subscription.make("replay", model.tick ?? -1, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(`${STEP_MILLIS} millis`), AppMessage.Ticked()))
      ),
    // While the X-ray guide or an inline `?` popover is open, Escape closes it cleanly.
    (model.explainGuide || model.explainTopic !== null) &&
      Subscription.make("explain-escape", true, () =>
        Stream.callback<AppMessage>(
          Effect.fnUntraced(function* (queue) {
            if (typeof window === "undefined") return
            const onKeyDown = (event: KeyboardEvent) => {
              if (event.key === "Escape") {
                event.preventDefault()
                Queue.offerUnsafe(queue, AppMessage.ClosedExplain())
              }
            }
            yield* Effect.acquireRelease(
              Effect.sync(() => window.addEventListener("keydown", onKeyDown)),
              () => Effect.sync(() => window.removeEventListener("keydown", onKeyDown))
            )
          })
        )
      ),
  ],
  head: ({ model }) => [
    Head.title(
      model.route._tag === "NotFound"
        ? "Not found · forkrace"
        : `${scenarioMeta[searchOf(model.route).tape].name} · forkrace`
    ),
    HtmlHead.lang("en"),
  ],
  view: (h, model) =>
    h.div
      .class("page")
      .attr("id", "app-shell")
      .children(
        model.route._tag === "NotFound" ? NotFound(h) : Console(h, model, h.queries),
        ForkraceWebMcp(h, {
          key: "webmcp",
          props: webMcpStateOf(model, h.queries),
          onEmit: { RequestedMessage: ({ message }) => message },
        })
      ),
})

/** The console with its query. The entry modules provide the platform: the Router and the `RaceEngine`. */
export const App = AppNoDeps.pipe(Component.provide([Race.layer]))
