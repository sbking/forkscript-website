/**
 * FIG. 04: TrueSkill on four players. A match ledger the user edits (flip a winner, toggle a close or decisive
 * margin, add a match) and four small-multiple densities: each player's posterior over skill tiers, solid, over the
 * dashed prior, with μ ± σ. Once there is a posterior the densities are the ranking itself: an ordered 2×2 list, best
 * first, each curve captioned with its rank.
 */
import { initialTrueSkill, MAX_MATCHES, players, TIERS, tierPrior, type TrueSkillState } from "#domain/Demos"
import type { EngineReport } from "#domain/Engine"

import { AppMessage, type ExplainTopic } from "../AppMessage.ts"
import { ExplainButton, scenarioQuestion } from "./Explain.ts"
import {
  CaptionHead,
  count,
  exhaustedNote,
  fixed,
  type H,
  pct,
  pendingNote,
  posteriorState,
  unavailableNote,
} from "./Plate.ts"

const W = 300
const HT = 104
const PAD = { left: 12, right: 12, top: 10, bottom: 20 }
const YMAX = 0.62

/** The ledger is the opening one, row for row, so Reset would change nothing. */
const isInitialLedger = (state: TrueSkillState): boolean =>
  state.matches.length === initialTrueSkill.matches.length &&
  state.matches.every((match, i) => {
    const initial = initialTrueSkill.matches[i]!
    return match.winner === initial.winner && match.loser === initial.loser && match.decisive === initial.decisive
  })

const xOf = (tier: number) => PAD.left + ((tier - 1) / (TIERS - 1)) * (W - PAD.left - PAD.right)
const yOf = (p: number) => PAD.top + (1 - Math.min(p, YMAX) / YMAX) * (HT - PAD.top - PAD.bottom)

/** A smooth path through the tier points (a cardinal spline), Tufte's density outline. */
const curve = (probs: ReadonlyArray<number>): string => {
  const points = probs.map((p, i) => [xOf(i + 1), yOf(p)] as const)
  let d = `M${fixed(points[0]![0], 1)} ${fixed(points[0]![1], 1)}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!
    const p1 = points[i]!
    const p2 = points[i + 1]!
    const p3 = points[Math.min(points.length - 1, i + 2)]!
    const c1x = p1[0] + (p2[0] - p0[0]) / 6
    const c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6
    const c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += `C${fixed(c1x, 1)} ${fixed(c1y, 1)} ${fixed(c2x, 1)} ${fixed(c2y, 1)} ${fixed(p2[0], 1)} ${fixed(p2[1], 1)}`
  }
  return d
}

export interface SkillSummary {
  readonly player: string
  readonly probs: ReadonlyArray<number>
  readonly mean: number
  readonly sd: number
}

/** Each player's marginal over tiers 1..TIERS, with its mean and standard deviation. */
export const skillSummaries = (report: EngineReport | null): Array<SkillSummary> =>
  players.map((player) => {
    const marginal = report?.marginals.find((entry) => entry.field === player)
    const probs = Array.from(
      { length: TIERS },
      (_, i) => marginal?.values.find((entry) => entry.value === i + 1)?.prob ?? 0
    )
    const mean = probs.reduce((acc, p, i) => acc + p * (i + 1), 0)
    const variance = probs.reduce((acc, p, i) => acc + p * (i + 1 - mean) ** 2, 0)
    return { player, probs, mean, sd: Math.sqrt(Math.max(0, variance)) }
  })

/** Whether `value` is one of the tiers the plate draws, an integer from 1 to `TIERS`. */
const isTier = (value: unknown): boolean =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= TIERS

/**
 * Whether the run's marginals hold a tier for every player: an edited model that returns a scalar, any shape other
 * than one tier per player, or a tier outside the 1..`TIERS` the plate draws (an `8`, a `2.5`, a string) has nothing
 * to rank, however many paths survived. Every outcome in the support counts, even one whose share rounds to 0.
 */
export const hasPlayerMarginals = (report: EngineReport): boolean =>
  players.every((player) =>
    report.marginals.some(
      (entry) => entry.field === player && entry.values.length > 0 && entry.values.every((value) => isTier(value.value))
    )
  )

/** What a custom model's run says when it returns no per-player tiers: its leading outcomes, in place of a ranking. */
export const customOutcomeNote = (report: EngineReport): string => {
  const top = report.posterior
    .slice(0, 3)
    .map((entry) => `${typeof entry.value === "string" ? entry.value : entry.key} ${pct(entry.prob)}`)
  const more = report.support > top.length ? ` and ${count(report.support - top.length)} more` : ""
  return (
    "This model returns no tier per player, so there is no skill ranking to draw. Its posterior: " +
    `${top.join(" · ")}${more}.`
  )
}

/**
 * One player's density. Without a posterior (`ready` false) it draws only the prior ghost and says so, rather than a
 * flat line at zero and a fabricated 0.00 ± 0.00. The dashed prior is the bundled model's (`prior` false for an
 * edit, whose own prior the plate can't know).
 */
const SmallMultiple = (h: H, summary: SkillSummary, ready: boolean, prior: boolean, rank?: number) => {
  const base = yOf(0)
  const post = curve(summary.probs)
  const stat = `μ ${summary.mean.toFixed(2)} ± ${summary.sd.toFixed(2)}`
  return h.figure
    .class("skill")
    .key(summary.player)
    .attr("data-player", summary.player)
    .children(
      h.svg
        .class("skill-svg")
        .attrs({
          viewBox: `0 0 ${W} ${HT}`,
          role: "img",
          "aria-label": ready
            ? `${summary.player}: skill ${summary.mean.toFixed(2)} ± ${summary.sd.toFixed(2)}`
            : `${summary.player}: prior only, no posterior yet`,
        })
        .children(
          h.path.class("skill-axis").attrs({ d: `M${PAD.left} ${base}H${W - PAD.right}` }),
          h.path.class("skill-ticks").attrs({
            d: Array.from({ length: TIERS }, (_, i) => `M${fixed(xOf(i + 1), 1)} ${base}v4`).join(""),
          }),
          Array.from({ length: TIERS }, (_, i) =>
            h.svgText
              .class("skill-tick")
              .key(`t${i}`)
              .attrs({ x: fixed(xOf(i + 1), 1), y: String(HT - 4), "text-anchor": "middle" })
              .children(String(i + 1))
          ),
          ready &&
            h.path
              .class("skill-area")
              .attrs({ d: `${post}L${fixed(xOf(TIERS), 1)} ${base}L${fixed(xOf(1), 1)} ${base}Z` }),
          prior && h.path.class("skill-prior").attrs({ d: curve(tierPrior) }),
          ready && h.path.class("skill-post").attrs({ d: post }),
          ready &&
            h.line.class("skill-mean").attrs({
              x1: fixed(xOf(summary.mean), 1),
              x2: fixed(xOf(summary.mean), 1),
              y1: String(PAD.top - 2),
              y2: String(base),
            })
        ),
      h.figcaption
        .class("skill-cap")
        .children(
          rank !== undefined && h.span.class("rank-num").children(`#${rank}`),
          rank !== undefined && " ",
          h.span.class("skill-name").children(summary.player),
          " ",
          h.span.class("skill-mu", !ready && "muted").children(ready ? stat : "μ —")
        )
    )
}

export const TrueSkillPlate = (
  h: H,
  options: {
    readonly state: TrueSkillState
    readonly report: EngineReport | null
    readonly failed: boolean
    /** Whether the run on screen is of the user's edited code: the note on match weights describes the bundled model. */
    readonly edited: boolean
    /** Active inline explain popover topic, if any. */
    readonly activeExplain?: ExplainTopic | null
  }
) => {
  const status = posteriorState(options.report, options.failed)
  // A surviving posterior with no per-player tiers (an edited model's own return shape) draws the priors alone.
  const custom = status === "ready" && options.report !== null && !hasPlayerMarginals(options.report)
  const ready = status === "ready" && !custom
  // The dashed prior and the note on match weights are the bundled model's: an edit is drawn with neither, and an
  // edit with no ranking to draw shows its status line alone rather than four cards of a prior it may not have.
  const prior = !options.edited
  const drawSkills = ready || !options.edited
  const summaries = skillSummaries(options.report)
  const ranked = [...summaries].sort((a, b) => b.mean - a.mean)
  return h.div.class("fig", "fig-trueskill").children(
    CaptionHead(h, "FIG. 04", "Player skill rankings", {
      topic: "primary",
      label: "Explain player skill curves",
      active: options.activeExplain === "primary",
    }),
    !options.edited &&
      h.p.class("scenario-lead").attr("id", "scenario-lead").children(scenarioQuestion("trueskill", "medical")),
    h.div
      .class("ledger")
      .attrs({ id: "ledger", role: "list", "aria-label": "Match ledger" })
      .children(
        options.state.matches.map((match, index) =>
          h.div
            .class("ledger-row")
            .key(`m${index}`)
            .attrs({ role: "listitem", "data-match": String(index) })
            .children(
              h.span.class("ledger-num").children(String(index + 1).padStart(2, "0")),
              " ",
              h.span
                .class("ledger-text")
                .children(
                  h.strong.children(players[match.winner] ?? "?"),
                  " beat ",
                  h.strong.children(players[match.loser] ?? "?")
                ),
              // A toggle: pressed is a decisive win, released a close one, and the label says which and that it flips.
              h.button
                .class("btn", "btn-small", "btn-margin", match.decisive ? "btn-decisive" : "btn-close")
                .attrs({
                  type: "button",
                  "data-margin": String(index),
                  "aria-pressed": match.decisive ? "true" : "false",
                  "aria-label": `Decisive margin in match ${index + 1}`,
                  title: `Margin: ${match.decisive ? "decisive" : "close"}. Click to toggle.`,
                })
                .on("click", AppMessage.ClickedMargin({ index }))
                .children(
                  h.span.class("margin-cue").attr("aria-hidden", "true").children("margin"),
                  " ",
                  match.decisive ? "decisive" : "close",
                  " ",
                  h.span.class("margin-toggle").attr("aria-hidden", "true").children("⇆")
                ),
              h.button
                .class("btn", "btn-small")
                .attrs({
                  type: "button",
                  "data-flip": String(index),
                  "aria-label": `Flip the winner of match ${index + 1}`,
                })
                .on("click", AppMessage.ClickedFlipWinner({ index }))
                .children("⇄ flip winner")
            )
        ),
        h.div.class("ledger-actions").children(
          h.button
            .class("btn", "btn-primary")
            .attrs({ id: "add-match", type: "button" })
            .disabled(options.state.matches.length >= MAX_MATCHES)
            .on("click", AppMessage.ClickedAddMatch())
            .children("Add Match"),
          h.button
            .class("btn")
            .attrs({ id: "reset-matches", type: "button" })
            .disabled(isInitialLedger(options.state))
            .on("click", AppMessage.ClickedResetMatches())
            .children("Reset"),
          ExplainButton(h, {
            topic: "evidence",
            label: "Explain the match ledger controls",
            active: options.activeExplain === "evidence",
          })
        )
      ),
    ready
      ? h.ol
          .class("skills", "skills-ranked")
          .attrs({ id: "ranking", "aria-label": "Players ranked by posterior mean skill" })
          .children(
            ranked.map((summary, index) =>
              h.li
                .key(summary.player)
                .attr("data-rank", String(index + 1))
                .children(SmallMultiple(h, summary, true, prior, index + 1))
            )
          )
      : drawSkills &&
          h.div
            .class("skills")
            .id("skills")
            .children(summaries.map((summary) => SmallMultiple(h, summary, false, prior))),
    custom && options.report !== null
      ? h.p
          .class("check-line")
          .attrs({ id: "trueskill-status", "data-posterior-state": "custom" })
          .children(customOutcomeNote(options.report))
      : !ready &&
          h.p
            .class(status === "pending" ? "check-line" : "plate-alert", status === "pending" && "is-pending")
            .attrs({ id: "trueskill-status", "data-posterior-state": status })
            .children(
              options.report !== null
                ? exhaustedNote(options.report)
                : status === "pending"
                  ? prior
                    ? `${pendingNote} The dashed curves are the prior.`
                    : pendingNote
                  : unavailableNote(status)
            ),
    !options.edited
      ? h.p
          .class("legend")
          .children(
            h.span.class("legend-post").children("posterior"),
            " ",
            h.span.class("legend-prior").children("prior"),
            " ",
            "Each match weighs skill pairings by how likely that win and margin are."
          )
      : ready &&
          h.p
            .class("legend")
            .children(
              h.span.class("legend-post").children("posterior"),
              " ",
              "Showing skill posteriors from your custom model."
            )
  )
}
