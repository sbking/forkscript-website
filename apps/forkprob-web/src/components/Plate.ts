import type { Html } from "@effect/ui/html"

/**
 * The monograph's shared drawing vocabulary: number formats, plate captions, and the precision ruler ticks along a
 * plate's axes.
 */
import type { EngineReport } from "#domain/Engine"

import type { AppMessage, ExplainTopic } from "../AppMessage.ts"
import { ExplainButton } from "./Explain.ts"

export type H = Html.H<AppMessage>

/** A probability as a percentage with one decimal, or a bound when it rounds away. */
export const pct = (p: number): string => {
  if (!(p > 0)) return "0%"
  if (p < 0.001) return "<0.1%"
  // A sum of shares that should be 1 lands a rounding error short of it: that is 100%, not ">99.9%".
  if (p > 0.9995 && p < 1 - 1e-9) return ">99.9%"
  return `${(p * 100).toFixed(p < 0.1 ? 2 : 1)}%`
}

export const bits = (h: number): string => `${h.toFixed(2)} bits`

export const count = (n: number): string => n.toLocaleString("en-US")

export const fixed = (n: number, digits: number): string => n.toFixed(digits)

/**
 * The SURVIVING PROBABILITY readout. The exact solver's zero is a proof that no path survives; a sampler's zero only
 * says none of its draws did, so it names the draws instead of claiming a probability.
 */
export const survivingReadout = (report: EngineReport): string => {
  if (report.mode === "smc" && report.worlds === 0) return `0 / ${count(report.smc?.particles ?? 0)} particles`
  if (report.mode === "importance" && report.worlds === 0) {
    return `0 / ${count(report.importance?.samples ?? 0)} samples`
  }
  // Only the exact solver with no surviving path proves zero: a path whose prior underflowed to 0 still survived.
  if (report.mode === "exact" && report.worlds === 0) return "0 · exact proof"
  return report.worlds > 0 && !(report.survivingMass > 0) ? pct(Number.MIN_VALUE) : pct(report.survivingMass)
}

/**
 * Where a figure's posterior stands: `pending` while the first run for this demo is on its way, `failed` when that
 * run failed and there is no earlier one to show, `exhausted` when no path survived the evidence, else `ready`. A
 * figure that isn't `ready` draws its controls and its prior, never a posterior of zeros.
 */
export type PosteriorState = "pending" | "failed" | "exhausted" | "ready"

export const posteriorState = (report: EngineReport | null, failed = false): PosteriorState =>
  report === null ? (failed ? "failed" : "pending") : report.worlds === 0 ? "exhausted" : "ready"

/** The pending line a figure shows in place of its posterior. */
export const pendingNote = "Computing posterior…"

/** The line a figure shows in place of its posterior when the run failed and no earlier run is on screen. */
export const failedNote = "The model hit an error. Open Edit Model to see where."

/** What a figure says in place of its posterior while it has no report: pending, or failed. */
export const unavailableNote = (status: PosteriorState): string => (status === "failed" ? failedNote : pendingNote)

/** Why a sampler's zero is not a proof: the same words wherever a sampler comes up empty. */
export const exhaustionNote =
  "That may be sampler exhaustion rather than an impossible model. Switch to Exact to check whether any path survives."

/** What a figure says in place of its posterior when no path survived, under the solver that ran. */
export const exhaustedNote = (report: EngineReport): string => {
  switch (report.mode) {
    case "exact":
      return (
        "0 surviving probability (exact proof): this evidence is impossible under the model, so there is no " +
        "posterior."
      )
    case "importance":
      return (
        `0 / ${count(report.importance?.samples ?? 0)} samples matched the evidence: the sampler came up empty, ` +
        `so it can't estimate a posterior. ${exhaustionNote}`
      )
    case "smc":
      return (
        `0 / ${count(report.smc?.particles ?? 0)} particles survived: the filter came up empty, so it can't ` +
        `estimate a posterior. ${exhaustionNote}`
      )
  }
}

/**
 * What an empty posterior means under the solver that produced it, or `null` when it isn't empty. Only the bundled
 * Wordle model's observations are the clues: an edited model's zero is ruled out by its own observations.
 */
export const emptyPosteriorNote = (report: EngineReport, edited = false): string | null => {
  if (report.posterior.length > 0 || report.worlds > 0) return null
  switch (report.mode) {
    case "exact":
      return edited
        ? "0% surviving (exact proof): every path was ruled out by the model's observations. Edit the model, cycle " +
            "a tile, or reset."
        : "0% surviving (exact proof): no word in the model's dictionary matches these clues. Cycle a tile or reset."
    case "importance":
      return (
        `0 / ${count(report.importance?.samples ?? 0)} samples ${edited ? "survived" : "fit the clues"}. ` +
        exhaustionNote
      )
    case "smc":
      return (
        `0 / ${count(report.smc?.particles ?? 0)} particles survived${edited ? "" : " the clues"}. ` + exhaustionNote
      )
  }
}

/** A plate's figure caption: `FIG. 01 — WORDLE · SURVIVING CANDIDATES`. */
export const Caption = (h: H, fig: string, title: string) =>
  h.h2.class("fig-caption").children(h.span.class("fig-num").children(fig), " — ", title.toUpperCase())

/** A plate's figure caption paired with an optional inline `?` explainer trigger, keeping `h2.fig-caption` pure. */
export const CaptionHead = (
  h: H,
  fig: string,
  title: string,
  explain?: { readonly topic: ExplainTopic; readonly label: string; readonly active: boolean }
) =>
  explain === undefined
    ? Caption(h, fig, title)
    : h.div
        .class("fig-head")
        .children(
          Caption(h, fig, title),
          ExplainButton(h, { topic: explain.topic, label: explain.label, active: explain.active })
        )

/** Ruler ticks along an SVG axis: a long tick at each unit, short ticks between. */
export const RulerTicks = (
  h: H,
  options: {
    readonly axis: "x" | "y"
    /** Where the axis line sits, across it. */
    readonly at: number
    readonly from: number
    readonly to: number
    readonly units: number
    /** Minor ticks per unit. */
    readonly minor: number
    readonly outward: 1 | -1
  }
) => {
  const ticks: Array<string> = []
  const span = options.to - options.from
  const steps = options.units * options.minor
  for (let i = 0; i <= steps; i++) {
    const p = options.from + (span * i) / steps
    const len = (i % options.minor === 0 ? 7 : 3.5) * options.outward
    ticks.push(options.axis === "x" ? `M${p.toFixed(1)} ${options.at}v${len}` : `M${options.at} ${p.toFixed(1)}h${len}`)
  }
  return h.path.class("ruler").attrs({ d: ticks.join(""), "aria-hidden": "true" })
}
