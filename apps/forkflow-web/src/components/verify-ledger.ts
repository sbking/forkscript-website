import { ToggleGroup } from "@effect/ui-kit"

import { categoryOf, choiceInfo, primaryOf, secondaryOf, Workflows } from "#domain/catalog"
import type { AuditPath, AuditReport } from "#domain/flow"

import { AppMessage } from "../app-message.ts"
import type { AppModel, AuditFilter } from "../app-state.ts"
import type { H } from "./desk-facts.ts"

const filters = [
  { value: "all", label: "All" },
  { value: "optimal", label: "Optimal / Approved" },
  { value: "risk", label: "Rejected / Risk" },
] as const

const Filter = (h: H, filter: AuditFilter) =>
  ToggleGroup(h, {
    key: "audit-filter",
    props: { value: [filter], items: filters.map(({ value }) => ({ value })) },
    onEmit: ({ value }) => AppMessage.ToggledAuditFilter({ value }),
    view: (group) =>
      group
        .root(h.div.class("seg", "filter").attr("aria-label", "Reachable paths"))
        .children(
          filters.map(({ value, label }) =>
            group.item({ element: h.button.key(value).attr("data-filter", value), value }).children(label)
          )
        ),
  })

const outcomeLabel = (outcome: string) => outcome.charAt(0).toUpperCase() + outcome.slice(1).replaceAll("-", " ")

const PathRow = (h: H, model: AppModel, report: AuditReport, path: AuditPath) => {
  const { workflowId } = report
  const category = categoryOf(workflowId, path, report)
  const info = Workflows[workflowId]

  let prefix = ""

  return h.tr
    .key(`path-${path.index}`)
    .class(`cat-${category}`)
    .attr("data-path", String(path.index))
    .children(
      h.td.class("col-no").children(String(path.index + 1).padStart(2, "0")),
      h.td.class("col-steps").children(
        path.choices.map(({ askId, choice }) => {
          prefix += `/${askId}=${choice}`

          return h.span.key(prefix).class("path-choice").children(choiceInfo(askId, choice).short)
        })
      ),
      h.td.class("col-outcome").children(h.span.class("outcome").children(outcomeLabel(path.outcome))),
      h.td
        .class("col-amount")
        .attr("data-label", info.settledPrimaryLabel)
        .children(primaryOf(workflowId, path.metrics)),
      h.td.class("col-amount").attr("data-label", info.secondaryLabel).children(secondaryOf(workflowId, path.metrics)),
      h.td.class("col-action").children(
        h.button
          .class("inspect-btn")
          .attrs({ type: "button", disabled: model.session === null || model.walking ? "" : undefined })
          .on("click", AppMessage.ClickedInspectPath({ index: path.index }))
          .children("Open in Run")
      )
    )
}

export const PathsLedger = (h: H, model: AppModel, report: AuditReport) => {
  const { workflowId, paths } = report
  const info = Workflows[workflowId]

  const selected = paths.filter(
    (path) => model.auditFilter === "all" || categoryOf(workflowId, path, report) === model.auditFilter
  )

  return h.section.class("paths-ledger").children(
    h.header
      .class("folio-head")
      .children(
        h.h3.children("Reachable paths ledger"),
        h.span.class("paths-count").attr("role", "status").children(`${selected.length} of ${paths.length}`),
        Filter(h, model.auditFilter)
      ),
    h.table
      .class("paths-table")
      .attr("aria-label", "Reachable paths ledger")
      .children(
        h.thead.children(
          h.tr.children(
            h.th("#"),
            h.th("Decisions"),
            h.th("Outcome"),
            h.th.class("col-amount").children(info.settledPrimaryLabel),
            h.th.class("col-amount").children(info.secondaryLabel),
            h.th.class("col-action").children(h.span.class("sr-only").children("Inspect"))
          )
        ),
        h.tbody.children(selected.map((path) => PathRow(h, model, report, path)))
      ),
    selected.length === 0 && h.p.class("empty-results").children("No paths match this filter.")
  )
}
