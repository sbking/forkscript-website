import { Predicate } from "effect"

import { extremesOf, invariantInfo, plural, primaryOf, Workflows } from "#domain/catalog"
import type { AuditReport, InvariantResult } from "#domain/flow"
import type { Session } from "#domain/timeline"

import { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { taxDisclaimer } from "./decision.ts"
import type { H } from "./desk-facts.ts"
import { InspectCode } from "./source-inspector.ts"
import { PathsLedger } from "./verify-ledger.ts"

const complete = (report: AuditReport) =>
  !report.stats.interrupted && report.stats.reachablePaths > 0 && report.paths.length === report.stats.reachablePaths

const proved = (report: AuditReport, rule: InvariantResult) =>
  complete(report) && rule.checked === report.paths.length && rule.violations === 0

const Stamp = (h: H, report: AuditReport, rule: InvariantResult) => {
  const info = invariantInfo(rule.id)
  const pass = proved(report, rule)
  const status = rule.violations === 0 ? "INCOMPLETE" : `VIOLATED · ${rule.violations}`

  return h.li
    .key(rule.id)
    .class("stamp", pass ? "proved" : "violated")
    .children(
      h.div.class("stamp-mark").children(pass ? "PROVED · 0 VIOLATIONS" : status),
      h.h3.class("stamp-label").children(info.label),
      h.code.class("stamp-statement").children(info.statement),
      h.span.class("stamp-checked").children(`${plural(rule.checked, "path")} checked`)
    )
}

const SearchMetrics = (h: H, report: AuditReport) => {
  const { stats, workflowId, paths } = report
  const min = paths[report.minIndex]
  const max = paths[report.maxIndex]

  const metrics = [
    ["Paths", stats.reachablePaths],
    ["Decisions", stats.decisionsExplored],
    ["Resumes", stats.resumes],
    ["Aborts", stats.aborted],
    ["Intake runs", report.intakeRuns],
    ["Duration", `${report.durationMs.toFixed(1)} ms`],
  ] as const

  return h.div.class("verification-stats").children(
    h.section
      .class("bounds")
      .children(
        h.h3.children("Outcome Bounds"),
        h.p
          .class("bounds-range")
          .children(
            min ? primaryOf(workflowId, min.metrics) : "—",
            h.span.children(" – "),
            max ? primaryOf(workflowId, max.metrics) : "—"
          ),
        h.p.class("bounds-label").children(Workflows[workflowId].boundsLabel)
      ),
    h.section.class("search-metrics").children(
      h.h3.children("Search Metrics"),
      h.dl.children(
        metrics.map(([label, value]) =>
          h.div
            .key(label)
            .class(label === "Intake runs" && "runs-proof")
            .children(h.dt.children(label), h.dd.children(String(value)))
        )
      )
    )
  )
}

export const Verification = (h: H, model: AppModel, session: Session | undefined, report: AuditReport) => {
  const { workflowId, stats, invariants } = report
  const root = session?.nodes[0]

  const from =
    session?.woken === true && root !== undefined && Predicate.isTagged(root.view, "Paused")
      ? `Restored · Step ${root.view.frame.step}`
      : Workflows[workflowId].title

  const violations = invariants.reduce((sum, rule) => sum + rule.violations, 0)
  const verified = invariants.length > 0 && invariants.every((rule) => proved(report, rule))

  const verdict = verified
    ? `Every reachable path proved · ${plural(stats.reachablePaths, "path")}`
    : "Verification incomplete"

  const headline = violations > 0 ? `${plural(violations, "violation")} found` : verdict

  return h.div.class("audit-folio").children(
    h.header.class("audit-head").children(
      h.div
        .class("audit-title")
        .children(
          h.p.class("eyebrow").children(`Policy verification · ${from}`),
          h.h2.class("audit-headline").children(headline),
          workflowId === "tax-return" &&
            h.p.class("tax-footnote").attr("data-disclaimer", "tax-return-audit").children(taxDisclaimer)
        ),
      InspectCode(h),
      h.button
        .class("btn", "btn-primary", "compare-btn")
        .attrs({
          type: "button",
          disabled:
            model.session === null || model.walking || extremesOf(workflowId, report) === undefined ? "" : undefined,
        })
        .on("click", AppMessage.ClickedCompareExtremes())
        .children("Compare Best vs. Worst")
    ),
    h.ul
      .class("stamps")
      .attr("aria-label", "Policy invariants")
      .children(invariants.map((rule) => Stamp(h, report, rule))),
    SearchMetrics(h, report),
    PathsLedger(h, model, report)
  )
}
