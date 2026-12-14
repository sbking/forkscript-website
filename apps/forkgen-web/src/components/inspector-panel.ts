import { Switch, Tabs } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"

import { pointerAt } from "#domain/code-line-map"
import { backtrackLog, conflictCount, conflictGroups, lastStep, stepView } from "#domain/replay"
import type { BacktrackEntry } from "#domain/replay"
import { sheets } from "#domain/sheet"
import type { Constraints, SheetId } from "#domain/sheet"
import type { SolveStatus, SolveReport } from "#domain/solve"
import { generatorCode } from "#domain/solver-source"

import { SheetWorkspaceMessage } from "../sheet-workspace-message.ts"
import type { SheetWorkspaceModel } from "../sheet-workspace-state.ts"
import { SheetWorkspaceDef } from "../sheet-workspace-state.ts"
import { CodeEditor } from "./code-drawer.ts"
import type { CodeFailure } from "./code-drawer.ts"

type H = Html.H<typeof SheetWorkspaceMessage.Type>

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

const StatStrip = (h: H, report: SolveReport | null) => {
  const stats: readonly (readonly [string, string, string])[] = [
    ["forks", "Branches", report === null ? "—" : String(report.forks)],
    ["rewinds", "Rewinds", report === null ? "—" : String(report.backtracks)],

    ["undo", "Undo code", "0 lines"],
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

const isCurrentEntry = (entry: BacktrackEntry, current: number) => current === entry.step || current === entry.rewind

const rewinds = (count: number): string => `${count} ${count === 1 ? "rewind" : "rewinds"}`

export const reasonsHeading = (conflicts: number, backtracks: number) => {
  if (conflicts === 0) {
    return { title: "NO CONFLICTS RECORDED", count: backtracks === 0 ? "0 rewinds" : `0 of ${rewinds(backtracks)}` }
  }

  const count =
    conflicts > backtracks
      ? `${conflicts} ${conflicts === 1 ? "conflict" : "conflicts"} · ${rewinds(backtracks)}`
      : `${conflicts} of ${rewinds(backtracks)}`

  return { title: "DEAD-END CONFLICTS", count }
}

export const noConflictsMessage = (backtracks: number, status: SolveStatus): string => {
  if (backtracks > 0) {
    return `No explicit conflicts recorded — ${backtracks} empty-choice ${backtracks === 1 ? "rewind" : "rewinds"}.`
  }

  if (status === "solved") {
    return "Every first choice worked without rewinding."
  }

  return status === "budget_exhausted"
    ? "No conflicts recorded before the search budget was reached."
    : "No conflicts recorded — search ended with no valid options."
}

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

export const rewindStepsSummary = (count: number): string => `Inspect all ${count} rewind steps`

const RewindSteps = (h: H, model: SheetWorkspaceModel, report: SolveReport, entries: readonly BacktrackEntry[]) => {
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
          entries.map((entry) =>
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
          )
        )
    )
}

const HowItWorks = (h: H, report: SolveReport | null) =>
  h.details
    .class("disclosure")
    .attr("id", "how-it-works")
    .children(
      h.summary.class("disclosure-summary").children(Chevron(h), h.span("How automatic rewinding works")),
      h.div.class("disclosure-body").children(
        h.p.children(
          "Every generator mutates plain JavaScript arrays in a normal loop. Calling ",
          h.code.class("t-fork").children("gen.choose()"),
          " captures the live execution stack and isolates each branch's memory. When a rule calls ",
          h.code.class("t-fail").children("gen.fail()"),
          ", ForkScript aborts that branch and restores every board write automatically—requiring zero undo code in the generator."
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

export const Inspector = SheetWorkspaceDef.fragment(
  (h, model: SheetWorkspaceModel, report: SolveReport | null, failure: CodeFailure | null) => {
    const { props } = h
    const { sheet } = props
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
                    .children("Code")
                ),
              inspector.panel({ element: h.div.key("spec").class("panel", "panel-spec"), value: "spec" })?.children(
                h.section
                  .class("block")
                  .attr("aria-labelledby", "constraints-title")
                  .children(
                    h.div
                      .class("section-head")
                      .children(
                        h.h2.class("section-title").attr("id", "constraints-title").children(h.span("HARD CONSTRAINTS"))
                      ),
                    ConstraintSwitches(h, sheet, model.constraints)
                  ),
                h.section
                  .class("block")
                  .attr("aria-labelledby", "summary-title")
                  .children(
                    h.div
                      .class("section-head")
                      .children(
                        h.h2.class("section-title").attr("id", "summary-title").children(h.span("SEARCH SUMMARY"))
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
                h.keepAlive((s) =>
                  CodeEditor(s, {
                    key: "editor",
                    props: {
                      sheet,
                      source: props.draft,
                      edited: props.draft !== generatorCode(sheet),

                      unsaved: props.draft !== (props.code ?? generatorCode(sheet)),
                      custom: report?.custom === true,

                      failure: model.solving ? null : failure,
                      running: model.solving,
                      pointer:
                        report !== null &&
                        model.step !== null &&
                        !model.playing &&
                        !model.solving &&
                        failure === null &&
                        props.draft === (props.code ?? generatorCode(sheet))
                          ? pointerAt(stepView(report, model.step), props.draft)
                          : null,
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
