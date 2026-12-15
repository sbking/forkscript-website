import type { Html } from "@effect/ui/html"
import { Match } from "effect"

import type { EngineReport } from "#domain/engine"

import type { Message } from "../app-message.ts"

export type H = Html.H<Message>

export const pct = (p: number): string => {
  if (!(p > 0)) {
    return "0%"
  }

  if (p < 0.001) {
    return "<0.1%"
  }

  if (p > 0.9995 && p < 1 - 1e-9) {
    return ">99.9%"
  }

  return `${(p * 100).toFixed(p < 0.1 ? 2 : 1)}%`
}

export const bits = (h: number): string => `${h.toFixed(2)} bits`

export const count = (n: number): string => n.toLocaleString("en-US")

export const fixed = (n: number, digits: number): string => n.toFixed(digits)

export const survivingReadout = (report: EngineReport): string => {
  if (report.mode === "smc" && report.worlds === 0) {
    return `0 / ${count(report.smc?.particles ?? 0)} particles`
  }

  if (report.mode === "importance" && report.worlds === 0) {
    return `0 / ${count(report.importance?.samples ?? 0)} samples`
  }

  if (report.mode === "exact" && report.worlds === 0) {
    return "0 · exact proof"
  }

  return report.worlds > 0 && !(report.survivingMass > 0) ? pct(Number.MIN_VALUE) : pct(report.survivingMass)
}

export type PosteriorState = "pending" | "failed" | "exhausted" | "ready"

export const posteriorState = (report: EngineReport | null, failed = false): PosteriorState => {
  if (report === null) {
    return failed ? "failed" : "pending"
  }

  return report.worlds === 0 ? "exhausted" : "ready"
}

export const pendingNote = "Computing posterior…"

export const failedNote = "The model hit an error. Open Edit Model to see where."

export const unavailableNote = (status: PosteriorState): string => (status === "failed" ? failedNote : pendingNote)

export const exhaustionNote =
  "That may be sampler exhaustion rather than an impossible model. Switch to Exact to check whether any path survives."

export const exhaustedNote = (report: EngineReport): string =>
  Match.value(report.mode).pipe(
    Match.when(
      "exact",
      () =>
        "0 surviving probability (exact proof): this evidence is impossible under the model, so there is no " +
        "posterior."
    ),
    Match.when(
      "importance",
      () =>
        `0 / ${count(report.importance?.samples ?? 0)} samples matched the evidence: the sampler came up empty, ` +
        `so it can't estimate a posterior. ${exhaustionNote}`
    ),
    Match.when(
      "smc",
      () =>
        `0 / ${count(report.smc?.particles ?? 0)} particles survived: the filter came up empty, so it can't ` +
        `estimate a posterior. ${exhaustionNote}`
    ),
    Match.exhaustive
  )

export const emptyPosteriorNote = (report: EngineReport, edited = false): string | null => {
  if (report.posterior.length > 0 || report.worlds > 0) {
    return null
  }

  return Match.value(report.mode).pipe(
    Match.when("exact", () =>
      edited
        ? "0% surviving (exact proof): every path was ruled out by the model's observations. Edit the model, cycle " +
          "a tile, or reset."
        : "0% surviving (exact proof): no word in the model's dictionary matches these clues. Cycle a tile or reset."
    ),
    Match.when(
      "importance",
      () =>
        `0 / ${count(report.importance?.samples ?? 0)} samples ${edited ? "survived" : "fit the clues"}. ${
          exhaustionNote
        }`
    ),
    Match.when(
      "smc",
      () =>
        `0 / ${count(report.smc?.particles ?? 0)} particles survived${edited ? "" : " the clues"}. ${exhaustionNote}`
    ),
    Match.exhaustive
  )
}

export const Caption = (h: H, fig: string, title: string) =>
  h.h2.class("fig-caption").children(h.span.class("fig-num").children(fig), " — ", title)

export const RulerTicks = (
  h: H,
  options: {
    readonly axis: "x" | "y"
    readonly at: number
    readonly from: number
    readonly to: number
    readonly units: number
    readonly minor: number
    readonly outward: 1 | -1
  }
) => {
  const ticks: string[] = []
  const span = options.to - options.from
  const steps = options.units * options.minor

  for (let i = 0; i <= steps; i += 1) {
    const p = options.from + (span * i) / steps
    const len = (i % options.minor === 0 ? 7 : 3.5) * options.outward
    ticks.push(options.axis === "x" ? `M${p.toFixed(1)} ${options.at}v${len}` : `M${options.at} ${p.toFixed(1)}h${len}`)
  }

  return h.path.class("ruler").attrs({ d: ticks.join(""), "aria-hidden": "true" })
}
