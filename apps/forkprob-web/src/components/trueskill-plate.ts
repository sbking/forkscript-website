import { Array as Arr, Predicate } from "effect"

import { initialTrueSkill, MAX_MATCHES, players, TIERS, tierPrior } from "#domain/demos"
import type { TrueSkillState } from "#domain/demos"
import type { EngineReport, Json } from "#domain/engine"

import { AppMessage } from "../app-message.ts"
import { scenarioQuestion } from "./explain.ts"
import { Caption, count, exhaustedNote, fixed, pct, pendingNote, posteriorState, unavailableNote } from "./plate.ts"
import type { H } from "./plate.ts"

const W = 300

const HT = 104

const PAD = { left: 12, right: 12, top: 10, bottom: 20 }

const YMAX = 0.62

const isInitialLedger = (state: TrueSkillState): boolean =>
  state.matches.length === initialTrueSkill.matches.length &&
  state.matches.every((match, i) => {
    const initial = Arr.getUnsafe(initialTrueSkill.matches, i)

    return match.winner === initial.winner && match.loser === initial.loser && match.decisive === initial.decisive
  })

const xOf = (tier: number) => PAD.left + ((tier - 1) / (TIERS - 1)) * (W - PAD.left - PAD.right)

const yOf = (p: number) => PAD.top + (1 - Math.min(p, YMAX) / YMAX) * (HT - PAD.top - PAD.bottom)

const curve = (probs: readonly number[]): string => {
  const points = probs.map((p, i) => [xOf(i + 1), yOf(p)] as const)
  let d = `M${fixed(Arr.getUnsafe(points, 0)[0], 1)} ${fixed(Arr.getUnsafe(points, 0)[1], 1)}`

  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = Arr.getUnsafe(points, Math.max(0, i - 1))
    const p1 = Arr.getUnsafe(points, i)
    const p2 = Arr.getUnsafe(points, i + 1)
    const p3 = Arr.getUnsafe(points, Math.min(points.length - 1, i + 2))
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
  readonly probs: readonly number[]
  readonly mean: number
  readonly sd: number
}

export const skillSummaries = (report: EngineReport | null): SkillSummary[] =>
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

const isTier = (value: Json): boolean =>
  Predicate.isNumber(value) && Number.isInteger(value) && value >= 1 && value <= TIERS

export const hasPlayerMarginals = (report: EngineReport): boolean =>
  players.every((player) =>
    report.marginals.some(
      (entry) => entry.field === player && entry.values.length > 0 && entry.values.every((value) => isTier(value.value))
    )
  )

export const customOutcomeNote = (report: EngineReport): string => {
  const top = report.posterior
    .slice(0, 3)
    .map((entry) => `${Predicate.isString(entry.value) ? entry.value : entry.key} ${pct(entry.prob)}`)

  const more = report.support > top.length ? ` and ${count(report.support - top.length)} more` : ""

  return (
    "This model returns no tier per player, so there is no skill ranking to draw. Its posterior: " +
    `${top.join(" · ")}${more}.`
  )
}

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
    readonly edited: boolean
  }
) => {
  const status = posteriorState(options.report, options.failed)
  const custom = status === "ready" && options.report !== null && !hasPlayerMarginals(options.report)
  const ready = status === "ready" && !custom
  const prior = !options.edited
  const drawSkills = ready || !options.edited

  const statusNote =
    status === "pending" && prior ? `${pendingNote} The dashed curves are the prior.` : unavailableNote(status)

  const summaries = skillSummaries(options.report)
  const ranked = [...summaries].toSorted((a, b) => b.mean - a.mean)

  return h.div.class("fig", "fig-trueskill").children(
    Caption(h, "FIG. 04", "Player skill rankings"),
    !options.edited &&
      h.p.class("scenario-lead").attr("id", "scenario-lead").children(scenarioQuestion("trueskill", "medical")),
    h.div
      .class("ledger")
      .attrs({ id: "ledger", role: "list", "aria-label": "Match ledger" })
      .children(
        options.state.matches.map((match, index) =>
          h.div
            .class("ledger-row")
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
            .children("Reset")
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
            .children(options.report === null ? statusNote : exhaustedNote(options.report)),
    options.edited
      ? ready &&
          h.p
            .class("legend")
            .children(
              h.span.class("legend-post").children("posterior"),
              " ",
              "Showing skill posteriors from your custom model."
            )
      : h.p
          .class("legend")
          .children(
            h.span.class("legend-post").children("posterior"),
            " ",
            h.span.class("legend-prior").children("prior"),
            " ",
            "Each match weighs skill pairings by how likely that win and margin are."
          )
  )
}
