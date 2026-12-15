import type { DomainMeta } from "#domain/domains"
import { crashDetail, isReplyLost, isWorkerCrash, mayHaveExecuted } from "#domain/sim"
import type {
  AutotuneReport,
  Candidate,
  Check,
  RuleVariant,
  ScenarioResult,
  SimFailed,
  StressReport,
} from "#domain/sim"

import { AppMessage } from "../app-message.ts"
import { cellValue, checkValue, count, ms, readoutCheck, toneOf } from "./view-format.ts"
import type { H, Shown } from "./view-format.ts"

export interface MatrixFault {
  readonly headline: string
  readonly detail: string
  readonly variant: RuleVariant
}

const RERUN = "Edit the rule or restore the template to re-run."

export const matrixFaultOf = (failure: SimFailed, variant: RuleVariant): MatrixFault => {
  const fault = (headline: string, detail: string = RERUN) => ({ headline, detail, variant })

  if (isWorkerCrash(failure)) {
    return fault(
      "The browser sandbox crashed",
      `It took the run, then stopped without a report (${crashDetail(failure)}). Run again, or restore the template.`
    )
  }

  if (isReplyLost(failure)) {
    return fault("The server's reply was lost", failure.message)
  }

  if (mayHaveExecuted(failure)) {
    return fault("The Rust runner failed after it started", failure.message)
  }

  if (failure.reason === "timeout") {
    return fault(`Run stopped at ${count(failure.timeoutMs)} ms`)
  }

  if (failure.reason === "heap") {
    return fault("Run stopped at the memory limit")
  }

  if (failure.reason === "output") {
    return fault("Run stopped at the output size limit")
  }

  const message = /[.!?]$/u.test(failure.message) ? failure.message : `${failure.message}.`

  const title = {
    compile: "The rule doesn't compile",
    engine: "The engine couldn't run the rule",
    runtime: "The rule failed and returned no report",
  }

  return fault(title[failure.reason], `${message} Fix the rule or restore the template to run all 50 cases again.`)
}

export const RestoreTemplateKey = (h: H, id: string, variant: RuleVariant) =>
  h.button
    .class("key", "key-restore", "key-recover")
    .attrs({ id, type: "button", title: `Put the ${variant} template back and run it` })
    .on("click", AppMessage.PickedPolicyRule({ variant }))
    .children("Restore template")

const toneLabel = { fail: "violation", near: "pass, near limit", pass: "pass" }

const verdict = { fail: "FAIL", near: "NEAR LIMIT", pass: "PASS" }

export const scenarioValue = (scenario: ScenarioResult, format: (check: Check) => string): string => {
  if (scenario.error !== null) {
    return "THROW"
  }

  const check = readoutCheck(scenario)

  return check === undefined ? "n/a" : format(check)
}

export const StressMatrix = (
  h: H,
  options: {
    readonly report: StressReport | null
    readonly selected: number
    readonly stale: boolean
    readonly fault: MatrixFault | null
  }
) => {
  const { report } = options
  const { fault } = options

  if (report === null) {
    return h.div
      .class("matrix", "matrix-empty")
      .attrs({ id: "matrix", "data-fault": String(fault !== null) })
      .children(
        Array.from({ length: 50 }, (_, i) =>
          h.div
            .class("cell", "cell-idle")
            .key(`idle${i}`)
            .children(
              h.span.class("cell-id").children(`S${String(i + 1).padStart(2, "0")}`),
              h.span.class("cell-value").children("··")
            )
        ),
        fault !== null &&
          h.div
            .class("matrix-overlay")
            .attrs({ id: "matrix-fault", role: "note" })
            .children(
              h.strong.class("matrix-overlay-title").children(fault.headline),
              h.span.class("matrix-overlay-detail").children(fault.detail),
              RestoreTemplateKey(h, "matrix-restore", fault.variant)
            )
      )
  }

  return h.div
    .class("matrix")
    .attrs({
      id: "matrix",
      role: "group",
      "aria-label": `50 cases, ${report.violations} violations`,
      "data-stale": String(options.stale),
    })
    .children(
      report.scenarios.map((scenario) => {
        const tone = toneOf(scenario)
        const selected = scenario.index === options.selected

        return h.button
          .class("cell", `cell-${tone}`, selected && "is-selected")
          .key(scenario.id)
          .attrs({
            type: "button",
            "data-cell": scenario.id,
            "data-tone": tone,
            "aria-pressed": selected ? "true" : "false",
            "aria-label": `${scenario.id} ${scenario.label}: ${toneLabel[tone]}`,
            title: `${scenario.id} · ${scenario.label}`,
          })
          .on("click", AppMessage.ClickedScenarioCell({ index: scenario.index }))
          .children(
            h.span.class("cell-id").children(scenario.id),
            h.span.class("cell-value").children(scenarioValue(scenario, cellValue))
          )
      })
    )
}

export const cellCaption = (meta: DomainMeta): string => `Cells read ${meta.cellNoun}, or the broken guardrail`

export const Manifold = (h: H, report: StressReport) =>
  h.svg
    .class("manifold")
    .attrs({
      viewBox: "0 0 500 84",
      preserveAspectRatio: "xMidYMid meet",
      role: "img",
      "aria-label": `Setup #${report.stats.setupRuns} branches into ${report.stats.worldsForked} isolated forks`,
    })
    .children(
      h.path.class("bus-link").attrs({ d: "M191 17H235m-6 -5 6 5-6 5" }),
      h.rect.attrs({ x: "91", y: "2", rx: "4", width: "96", height: "30", fill: "#1b1e24" }),
      h.svgText
        .class("setup-label")
        .attrs({ x: "139", y: "22", "text-anchor": "middle" })
        .children(`Setup #${report.stats.setupRuns}`),
      h.rect.attrs({ x: "240", y: "2", rx: "4", width: "169", height: "30", fill: "#1b1e24" }),
      h.svgText
        .class("fanout-label")
        .attrs({ x: "324.5", y: "22", "text-anchor": "middle" })
        .children(`${report.stats.worldsForked} Isolated Forks`),
      h.path.class("bus-link").attrs({ d: "M139 35V38Q139 43 145 43H318Q324 43 324 38V35M250 43V49" }),
      Array.from({ length: 10 }, (_, index) => {
        const x = index * 50 + 25

        return h.g
          .key(`lane-${index}`)
          .children(
            h.path.class("bus-branch").attrs({ d: `M250 49C250 59 ${x} 51 ${x} 70V74` }),
            h.circle.class("port").attrs({ cx: String(x), cy: "75", r: "3" })
          )
      }),
      h.circle.class("hub").attrs({ cx: "250", cy: "49", r: "4" })
    )

export const distributionOf = (report: StressReport) => {
  const near = report.scenarios.filter((s) => s.near && s.pass).length
  const fail = report.violations
  const pass = report.scenarios.length - near - fail

  return [
    { kind: "pass", label: "pass", amount: pass },
    { kind: "near", label: "near limit", amount: near },
    { kind: "fail", label: fail === 1 ? "violation" : "violations", amount: fail },
  ].map((part) => ({ ...part, percent: (100 * part.amount) / report.scenarios.length }))
}

export const MatrixLegend = (h: H, report: StressReport, meta: DomainMeta) => {
  const parts = distributionOf(report)

  return h.div
    .class("legend")
    .attr("id", "legend")
    .children(
      h.div.class("legend-labels").children(
        h.span.class("scale-label").children("Safe envelope"),
        h.span
          .class("legend-metric")
          .attr("id", "legend-metric")
          .children(`${meta.metricLabel}: `, h.strong.children(meta.formatMetric(report.objective)))
      ),
      h.div
        .class("distribution")
        .attr("aria-hidden", "true")
        .children(
          parts.map((part) =>
            h.span
              .key(part.kind)
              .class(`band-${part.kind}`)
              .style({ width: `${part.percent}%` })
          )
        ),
      h.div.class("legend-counts").children(
        parts.map((part) =>
          h.span
            .key(part.kind)
            .class("legend-item", `tone-${part.kind}`)
            .children(h.i.attr("aria-hidden", "true"), h.strong.children(String(part.amount)), ` ${part.label}`)
        )
      )
    )
}

export const paramText = (meta: DomainMeta, value: number) => `${value}${meta.paramUnit}`

export const candidateTone = (result: Candidate | undefined, optimal: number | null) => {
  if (result === undefined) {
    return "idle"
  }

  if (result.value === optimal) {
    return "optimal"
  }

  return result.pass ? "pass" : "fail"
}

export const ParamStrip = (h: H, meta: DomainMeta, current: number, sweep: AutotuneReport | null, stopped: boolean) =>
  h.div
    .class("param-strip", stopped && "is-stopped")
    .attrs({
      id: "param-strip",
      role: "group",
      "aria-labelledby": "param-strip-label",
      "data-stopped": String(stopped),
      "data-long-unit": String(meta.paramUnit.length > 1),
    })
    .children(
      h.span
        .class("param-strip-head")
        .children(
          h.span.class("param-strip-label").attr("id", "param-strip-label").children(meta.paramLabel),
          h.span.class("param-current").children(paramText(meta, current))
        ),
      h.div.class("param-pills").children(
        meta.candidates.map((value) => {
          const result = sweep?.candidates.find((candidate) => candidate.value === value)
          const tone = candidateTone(result, sweep?.optimal ?? null)

          return h.button
            .class("pill", `pill-${tone}`, value === current && "is-current")
            .key(`p${value}`)
            .attrs({
              type: "button",
              "data-candidate": String(value),
              "aria-pressed": value === current ? "true" : "false",
              title:
                value === current
                  ? `${meta.paramLabel} ${paramText(meta, value)} (active)`
                  : `Run all 50 cases with ${meta.paramLabel.toLowerCase()} ${paramText(meta, value)}`,
            })
            .disabled(stopped)
            .on("click", AppMessage.ClickedCandidate({ value }))
            .children(
              h.i.attr("aria-hidden", "true"),
              String(value),
              h.span.class("pill-unit").children(meta.paramUnit)
            )
        })
      )
    )

export const forkNoteText = (report: StressReport, elapsedMs: number | null): string =>
  `${count(report.stats.setupRuns)} setup · ${count(report.stats.worldsForked)} isolated forks${
    elapsedMs === null ? "" : ` · ${ms(elapsedMs)} ms`
  }`

export const RunStats = (h: H, shown: Shown) => {
  const { run } = shown

  const text = () => {
    if (shown.waiting) {
      return "Simulating…"
    }

    if (shown.failure !== null) {
      return "No report returned."
    }

    if (run?.report.mode !== "stress") {
      return ""
    }

    const vm = run.vmKind === "rust-native" ? "Rust VM" : "TS VM"

    return `${forkNoteText(run.report, run.elapsedMs)} · ${vm}`
  }

  return h.p.class("run-stats").attr("id", "run-stats").children(text())
}

export const PassingOnBuggyNote = (h: H, meta: DomainMeta, current: number) =>
  h.p
    .class("legend-note")
    .attr("id", "buggy-pass-note")
    .children(
      `Passing via the ${paramText(meta, current)} ${meta.paramLabel.toLowerCase()} on the Buggy rule. `,
      h.button
        .class("inline-link")
        .attrs({ id: "switch-to-fixed", type: "button", title: "Load the fixed rule and run it" })
        .on("click", AppMessage.PickedPolicyRule({ variant: "fixed" }))
        .children("Switch to Fixed"),
      ` ${meta.fixedGain}`
    )

export const verdictText = (scenario: ScenarioResult): string => verdict[toneOf(scenario)]

export const steppedCase = (report: StressReport, current: number, step: 1 | -1): number => {
  const failing = report.scenarios.flatMap((scenario) => (scenario.pass ? [] : [scenario.index]))

  const list = (failing.length > 0 ? failing : report.scenarios.map((scenario) => scenario.index)).toSorted(
    (a, b) => a - b
  )

  if (list.length === 0) {
    return current
  }

  const at = list.indexOf(current)

  if (at !== -1) {
    return list[(at + step + list.length) % list.length] ?? current
  }

  const after = list.find((index) => index > current)
  const before = list.findLast((index) => index < current)

  return step === 1 ? (after ?? list[0] ?? current) : (before ?? list.at(-1) ?? current)
}

export const SelectedCellBar = (h: H, report: StressReport, scenario: ScenarioResult) => {
  const tone = toneOf(scenario)
  const value = scenarioValue(scenario, checkValue)
  const noun = report.violations > 0 ? "failing case" : "case"

  const stepKey = (step: 1 | -1) =>
    h.button
      .class("cell-readout-step")
      .key(step === 1 ? "next" : "prev")
      .attrs({
        id: step === 1 ? "cell-next" : "cell-prev",
        type: "button",
        "aria-label": `${step === 1 ? "Next" : "Previous"} ${noun}`,
        title: `${step === 1 ? "Next" : "Previous"} ${noun}`,
      })
      .on("click", AppMessage.ClickedScenarioCell({ index: steppedCase(report, scenario.index, step) }))
      .children(step === 1 ? "›" : "‹")

  return h.div
    .class("cell-readout")
    .attrs({ id: "cell-readout", "data-tone": tone })
    .children(
      h.span
        .class("cell-readout-text")
        .attrs({ role: "status", "aria-live": "polite" })
        .children(
          h.strong.class("cell-readout-id").children(scenario.id),
          ` · ${value} · `,
          h.span.class("cell-readout-verdict").children(verdictText(scenario))
        ),
      h.span
        .class("cell-readout-steps")
        .attrs({ role: "group", "aria-label": `Step through ${noun}s` })
        .children(stepKey(-1), stepKey(1)),
      h.a.class("cell-readout-link").attrs({ href: "#bay-probe" }).children("Inspect ↓")
    )
}
