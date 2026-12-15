import type { DomainMeta } from "#domain/domains"
import type { AutotuneReport, Candidate, SimFailed } from "#domain/sim"

import { AppMessage } from "../app-message.ts"
import { candidateTone, paramText } from "./stress-matrix.ts"
import { count, ms } from "./view-format.ts"
import type { H } from "./view-format.ts"

const ObjectiveText = (h: H, text: string) => {
  const space = text.indexOf(" ")

  return space === -1 ? text : [text.slice(0, space), h.span.class("candidate-unit").children(text.slice(space))]
}

const ROW = 46

const DIAGRAM_W = 124

const ROOT_W = 48

interface SweepOptions {
  readonly meta: DomainMeta
  readonly current: number
  readonly report: AutotuneReport | null
  readonly waiting: boolean
  readonly failure: SimFailed | null
  readonly elapsedMs: number | null
}

const sweepReadout = ({ meta, report, waiting, failure, elapsedMs }: SweepOptions) => {
  if (failure !== null) {
    return {
      state: "failed",
      status: failure.reason === "compile" ? "Rule doesn't compile" : "Sweep stopped",
      setup: "—",
      stats: "No report returned",
    } as const
  }

  if (waiting || report === null) {
    return {
      state: "running",
      status: `Running ${meta.candidates.length} × 50 cases…`,
      setup: "…",
      stats: "Running sweep…",
    } as const
  }

  const setup = count(report.stats.setupRuns)
  const duration = elapsedMs === null ? "" : ` · ${ms(elapsedMs)} ms`

  return {
    state: "done",
    status: report.optimal === null ? "No value passes all 50" : `Optimal · ${paramText(meta, report.optimal)}`,
    setup: `#${setup}`,
    stats: `${setup} setup · ${count(report.candidates.length)} values × 50 cases${duration}`,
  } as const
}

const applyLabel = (meta: DomainMeta, optimal: number | null, applied: boolean) => {
  if (optimal === null) {
    return "Apply optimal"
  }

  const action = applied ? "Optimal applied" : "Apply optimal"

  return `${action} (${paramText(meta, optimal)})`
}

export const AutoTunePanel = (h: H, options: SweepOptions) => {
  const { meta, report } = options
  const { candidates } = meta
  const height = candidates.length * ROW
  const rootY = height / 2
  const resultOf = (value: number) => report?.candidates.find((candidate) => candidate.value === value)
  const optimal = report?.optimal ?? null
  const first = candidates[0] ?? 0
  const last = candidates.at(-1) ?? 0
  const { failure } = options
  const failed = failure !== null

  const readout = sweepReadout(options)
  const applied = optimal !== null && optimal === options.current
  const pending = failed ? "Stopped" : "Testing…"

  const toneOfCandidate = (value: number) => {
    const result = resultOf(value)

    return candidateTone(result, optimal)
  }

  return h.section
    .class("sweep")
    .attrs({
      id: "sweep",
      "aria-labelledby": "sweep-title",
      "data-state": readout.state,
    })
    .children(
      h.header.class("sweep-head").children(
        h.h3
          .class("sweep-title")
          .attr("id", "sweep-title")
          .children(`${meta.paramLabel} sweep (${paramText(meta, first)} to ${paramText(meta, last)})`),
        h.span
          .class("sweep-status", optimal !== null && !options.waiting && "is-optimal")
          .attrs({
            id: "sweep-status",
            role: "status",
            "aria-live": "polite",
          })
          .children(readout.status)
      ),
      h.p
        .class("sweep-lede")
        .children(
          `Each setting runs the same 50 cases. Auto-Tune maximizes ${meta.metricLabel.toLowerCase()} among the settings that pass them all.`
        ),
      failure !== null &&
        h.p.class("sweep-failure").attrs({ id: "sweep-failure", role: "alert" }).children(failure.message),
      h.div.class("sweep-body").children(
        h.svg
          .class("sweep-diagram")
          .attrs({
            viewBox: `0 0 ${DIAGRAM_W} ${height}`,
            width: String(DIAGRAM_W),
            height: String(height),
            preserveAspectRatio: "none",
            role: "img",
            "aria-label": `Setup runs once, then the program forks into ${candidates.length} values`,
          })
          .children(
            candidates.map((value, i) => {
              const y = i * ROW + ROW / 2

              return h.path
                .class("branch", `branch-${toneOfCandidate(value)}`, value === options.current && "is-active")
                .key(`b${value}`)
                .attrs({
                  d: `M${ROOT_W} ${rootY} C ${ROOT_W + 26} ${rootY}, ${ROOT_W + 30} ${y}, ${DIAGRAM_W} ${y}`,
                })
            })
          ),
        h.div
          .class("init-node")
          .attr("aria-hidden", "true")
          .children(
            h.span.class("init-text").children("Setup"),
            h.span.class("init-sub").attr("data-readout", "init-setup").children(readout.setup)
          ),
        h.ol
          .class("candidates")
          .attrs({ "aria-label": `${meta.paramLabel} values` })
          .children(
            candidates.map((value) => {
              const result = resultOf(value)
              const tone = toneOfCandidate(value)
              const pass = result === undefined ? 0 : 50 - result.violations

              return h.li.key(`c${value}`).children(
                h.button
                  .class("candidate", `candidate-${tone}`, value === options.current && "is-current")
                  .attrs({
                    type: "button",
                    "data-candidate": String(value),
                    "aria-pressed": value === options.current ? "true" : "false",
                    title:
                      value === options.current
                        ? `${meta.paramLabel} ${paramText(meta, value)} (active)`
                        : `Run all 50 cases with ${meta.paramLabel.toLowerCase()} ${paramText(meta, value)}`,
                  })
                  .on("click", AppMessage.ClickedCandidate({ value }))
                  .children(
                    h.span.class("candidate-value").children(paramText(meta, value)),
                    result !== undefined &&
                      h.span
                        .class("candidate-bar")
                        .attr("aria-hidden", "true")
                        .children(h.i.style({ width: `${2 * pass}%` })),
                    h.span.class("candidate-viol").children(result === undefined ? pending : `${pass}/50 pass`),
                    tone === "optimal"
                      ? h.span.class("candidate-badge").children("Optimal")
                      : h.span
                          .class("candidate-badge", "candidate-badge-current")
                          .children(value === options.current ? "Current" : ""),
                    h.span
                      .class("candidate-obj")
                      .children(result === undefined ? "" : ObjectiveText(h, meta.formatCandidate(result.objective)))
                  )
              )
            })
          )
      ),
      h.div.class("sweep-foot").children(
        h.button
          .class("key", "key-apply", applied && "is-applied")
          .attrs({ id: "apply-optimal", type: "button" })
          .disabled(optimal === null || applied || options.waiting)
          .on("click", AppMessage.ClickedApplyOptimal())
          .children(applyLabel(meta, optimal, applied)),
        h.span.class("sweep-stats").attrs({ id: "sweep-stats" }).children(readout.stats)
      ),
      !failed && !options.waiting && report !== null && TradeoffCard(h, meta, options.current, report)
    )
}

const TradeoffSide = (h: H, meta: DomainMeta, role: string, key: string, candidate: Candidate) =>
  h.div
    .class("tradeoff-side", candidate.pass ? "is-pass" : "is-fail")
    .attrs({ "data-side": key })
    .children(
      h.span.class("tradeoff-role").children(`${role} (${paramText(meta, candidate.value)})`),
      h.strong
        .class("tradeoff-verdict")
        .children(
          candidate.pass
            ? "50/50 pass"
            : `${candidate.violations} ${candidate.violations === 1 ? "violation" : "violations"}`
        ),
      h.span.class("tradeoff-objective").children(meta.formatCandidate(candidate.objective))
    )

const objectiveDelta = (meta: DomainMeta, delta: number): string => {
  const abs = Math.abs(delta)
  const formatted = meta.formatCandidate(abs).replace(/^\+/u, "")

  if (abs > 0 && abs < 0.5 && formatted.startsWith("$0 ")) {
    const suffix = formatted.slice("$0".length)

    return `${meta.formatMetric(abs)}${suffix}`
  }

  return formatted
}

const TradeoffCard = (h: H, meta: DomainMeta, current: number, report: AutotuneReport) => {
  const of = (value: number | null) => (value === null ? undefined : report.candidates.find((c) => c.value === value))
  const optimal = of(report.optimal)

  const [fewest] = report.candidates.toSorted((a, b) => a.violations - b.violations)

  const now = of(current)

  const target =
    optimal ?? (fewest !== undefined && now !== undefined && fewest.violations < now.violations ? fewest : undefined)

  const baseline = meta.defaultParam === optimal?.value ? undefined : of(meta.defaultParam)
  const reference = current === optimal?.value ? baseline : now

  const note = (): string => {
    if (optimal === undefined) {
      const best = fewest === undefined ? "" : ` (the fewest violations any value gets is ${fewest.violations})`

      return `No ${meta.paramLabel.toLowerCase()} passes all 50 cases${best}, so tuning can't fix this rule. Load the Fixed rule, or edit it.`
    }

    if (target === undefined) {
      return ""
    }

    const value = paramText(meta, target.value)

    if (reference === undefined) {
      return `${value} is the default and already the best value that passes every case.`
    }

    const delta = optimal.objective - reference.objective

    const change = delta < 0 ? "gives up" : "gains"
    const moved = delta === 0 ? "" : ` and ${change} ${objectiveDelta(meta, delta)}`

    return reference.pass
      ? `${value} also passes every case${moved}.`
      : `${value} clears all ${reference.violations} ${reference.violations === 1 ? "violation" : "violations"}${moved}.`
  }

  return h.section
    .class("tradeoff")
    .attrs({ id: "tradeoff", "aria-labelledby": "tradeoff-title" })
    .children(
      h.h4.class("tradeoff-title").attr("id", "tradeoff-title").children("Tradeoff"),
      h.div
        .class("tradeoff-sides", (reference === undefined || target === undefined) && "is-single")
        .children(
          reference !== undefined &&
            TradeoffSide(h, meta, current === reference.value ? "Current" : "Default", "reference", reference),
          reference !== undefined &&
            target !== undefined &&
            h.span.class("tradeoff-arrow").attr("aria-hidden", "true").children("→"),
          target !== undefined &&
            TradeoffSide(h, meta, optimal === undefined ? "Fewest violations" : "Optimal", "target", target)
        ),
      h.p.class("tradeoff-note").attr("id", "tradeoff-note").children(note())
    )
}
