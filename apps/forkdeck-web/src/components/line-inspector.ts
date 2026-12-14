import type { Html } from "@effect/ui/html"

import { moveName, resultText } from "#domain/analysis"
import type { Analysis } from "#domain/analysis"
import { cardName, cardRules } from "#domain/cards"
import { percent } from "#domain/timeline"
import type { DrawBranch, OptimalReport, SolveLine, SolveStep, TurnView } from "#domain/turn"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import { CardArt } from "./card-art.ts"

type H = Html.H<AppMessage>

const stepKey = (step: SolveStep) => `${step.kind}-${step.choice}`

const treeRow = (h: H, branch: DrawBranch) => {
  const draw = branch.steps.find((step) => step.kind === "draw")
  const follow = branch.steps.slice(branch.steps.findIndex((step) => step.kind === "draw") + 1)
  const { outcome } = branch

  return h.li
    .key(`draw-${draw?.choice}`)
    .class("draw-branch", outcome?.result === "lethal" && "lethal")
    .children(
      h.div
        .class("world-row")
        .children(
          h.span.class("world-weight").children(percent(branch.probability)),
          h.strong.class("world-draw").children(branch.draws.map(cardName).join(", ")),
          h.span.class("world-outcome").children(outcome === null ? "Unexplored" : resultText(outcome))
        ),
      h.p.class("follow-up").children(follow.map(moveName).join(" → "))
    )
}

const drawTree = (h: H, analysis: Analysis, branches: readonly DrawBranch[]) => {
  const prefix = analysis.steps.map(moveName).join(" → ")

  return h.section
    .class("draw-tree")
    .children(
      h.h3.class("section-caption").children("Face-Down Draw Worlds"),
      analysis.steps.length > 1 && h.p.class("draw-prefix").children(prefix),
      h.ol.class("worlds").children(branches.map((branch) => treeRow(h, branch)))
    )
}

const lineKey = (line: SolveLine) => line.steps.map(stepKey).join("~")

const optimalLines = (h: H, report: OptimalReport, selected: number) =>
  h.ol.class("line-choices").children(
    report.lines.map((line, index) =>
      h.li.key(lineKey(line)).children(
        h.button
          .class("line-choice", selected === index && "selected")
          .attrs({ type: "button", "aria-pressed": selected === index ? "true" : "false" })
          .on("click", Messages.PickedLine({ index }))
          .children(
            h.span.class("line-caption").children(h.strong(`Line ${index + 1}`), h.span(resultText(line.outcome))),
            h.span.class("line-moves").children(line.steps.map(moveName).join(" → "))
          )
      )
    )
  )

const moveRow = (h: H, step: SolveStep, order: number) => {
  const { card } = step
  const rules = card === null ? undefined : cardRules(card)

  return h.li
    .key(stepKey(step))
    .class("move")
    .children(
      h.span.class("order-pin").children(String(order + 1)),
      h.span.class("move-plate").children(card === null ? "◇" : CardArt(h, card)),
      h.strong.class("move-name").children(moveName(step)),
      h.span.class("move-detail").children(rules === undefined ? "" : `${rules.cost} energy`)
    )
}

const outcomeLog = (h: H, view: TurnView, title: string) =>
  h.div
    .class("outcome")
    .attr("role", "status")
    .children(
      h.h3(title),
      h.p(view.log.at(-1)?.text ?? ""),
      h.p.class("line-moves").children(view.played.map(cardName).join(" → "))
    )

export const LineInspector = (h: H, view: TurnView, analysis: Analysis) => {
  const { opening, report } = analysis

  if (view.outcome !== null) {
    return outcomeLog(h, view, resultText(view.outcome))
  }

  if (analysis.unavailable !== undefined) {
    return h.p.class("muted").children("Choose a playable card to inspect its line.")
  }

  if (opening === undefined || report === undefined) {
    return h.p
      .class("muted")
      .children(
        analysis.pending ? "Forking the remaining plays…" : "Select Prove Lethal to see the best line from here."
      )
  }

  if (report.stats.truncated || opening.unexplored > 0) {
    return h.p.class("muted").children("Search incomplete. The odds are lower bounds.")
  }

  if (opening.branches.some((branch) => branch.draws.length > 0)) {
    return drawTree(h, analysis, opening.branches)
  }

  if (report.mode === "optimal" && !analysis.preview) {
    return h.div
      .class("ranked-lines")
      .children(
        report.assumedDraws && h.p.class("assumption").children("Assumes the top card. Expectimax weighs every draw."),
        optimalLines(h, report, analysis.selected)
      )
  }

  return h.div
    .class("line-plan")
    .children(
      h.h3.class("section-caption").children(analysis.preview ? "Best follow-up" : "Optimal Line"),
      h.ol.class("move-list").children(analysis.steps.map((step, index) => moveRow(h, step, index)))
    )
}
