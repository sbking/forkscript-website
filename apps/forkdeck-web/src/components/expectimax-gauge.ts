import type { Html } from "@effect/ui/html"

import { numberText, playName, resultText } from "#domain/analysis"
import type { Analysis } from "#domain/analysis"
import { cardName } from "#domain/cards"
import type { TableMode } from "#domain/table"
import { percent } from "#domain/timeline"
import type { TurnView } from "#domain/turn"

import type { AppMessage } from "../app-message.ts"

type H = Html.H<AppMessage>

const headings = {
  optimal: "Opening Analysis",
  expectimax: "Expectimax Odds",
  hand: "Hand Mode",
} satisfies Record<TableMode, string>

const coordinate = (radius: number, degrees: number) => {
  const radians = (degrees * Math.PI) / 180

  return `${(100 + radius * Math.cos(radians)).toFixed(3)} ${(100 + radius * Math.sin(radians)).toFixed(3)}`
}

const marks = Array.from({ length: 61 }, (_, n) => {
  const angle = 135 + 4.5 * n
  const major = n % 5 === 0

  return { angle, major, d: `M${coordinate(major ? 66 : 71, angle)}L${coordinate(77, angle)}` }
})

const dialPath = `M${coordinate(84, 135)}A84 84 0 1 1 ${coordinate(84, 405)}`

const Dial = (h: H, odds: number | undefined, partial: boolean) =>
  h.div.class("odds-dial").children(
    h.svg
      .class("dial-face")
      .attrs({ viewBox: "0 0 200 200", "aria-hidden": "true" })
      .children(
        h.path.class("dial-track").attrs({ d: dialPath }),
        h.path.class("dial-fill").attrs({
          d: dialPath,
          pathLength: "100",
          "stroke-dasharray": "100 100",
          "stroke-dashoffset": String(100 - (odds ?? 0) * 100),
        }),
        marks.map(({ angle, d, major }) =>
          h.path
            .key(String(angle))
            .class("graduation", major && "major")
            .attrs({ d })
        ),
        h.path.class("dial-engraving").attrs({
          d: "M76 166H86L92 160L100 168L108 160L114 166H124M78 173H91L100 181L109 173H122M100 156L104 160L100 164L96 160Z",
        }),
        h.path
          .class("dial-needle")
          .attrs({ d: "M100 4L94 19L100 27L106 19Z", transform: `rotate(${-135 + (odds ?? 0) * 270} 100 100)` })
      ),
    h.div
      .class("dial-readout")
      .children(
        h.strong.class("lethal-percent").children(partial && "≥", odds === undefined ? "—" : percent(odds)),
        h.span("Lethal")
      )
  )

const metric = (h: H, name: string, value: string, tip?: string) =>
  h.div.key(name).class("metric").attrs({ "data-metric": name, title: tip }).children(h.dt(name), h.dd(value))

const readout = (analysis: Analysis, view: TurnView) => {
  if (view.outcome !== null) {
    return resultText(view.outcome)
  }

  if (analysis.unavailable !== undefined) {
    return `${cardName(analysis.unavailable)} needs more energy`
  }

  const { opening } = analysis

  if (opening === undefined) {
    return analysis.pending ? "Solving…" : "Play a card or prove lethal."
  }

  const first = playName(opening.card)

  if (analysis.preview) {
    return `If you open with ${first}`
  }

  if (analysis.selected > 0) {
    return `Selected line: ${first}`
  }

  return `Best opening: ${first}`
}

const gaugeState = (odds: number | undefined) => {
  if (odds === undefined) {
    return "neutral"
  }

  if (odds === 1) {
    return "certain"
  }

  return odds === 0 ? "miss" : "weighted"
}

export const ExpectimaxGauge = (h: H, mode: TableMode, analysis: Analysis, view: TurnView) => {
  const { opening } = analysis
  const odds = opening?.lethal
  const alive = opening?.alive
  const partial = (opening?.unexplored ?? 0) > 0
  const name = readout(analysis, view)
  const worlds = analysis.preview ? opening?.worldsForked : analysis.report?.stats.worldsForked

  return h.section
    .class("gauge", gaugeState(odds))
    .attrs({
      "aria-label": headings[mode],
      "data-lethal": odds === undefined ? undefined : percent(odds),
      "data-enemy-hp": numberText(opening?.enemyHp),
      "data-opening": opening?.choice,
    })
    .children(
      h.h2.class("gauge-title").children(headings[mode]),
      h.div
        .class("gauge-body")
        .children(
          Dial(h, odds, partial),
          h.dl
            .class("metrics")
            .children(
              metric(h, "Survive", alive === undefined ? "—" : percent(alive)),
              metric(h, "Enemy HP", numberText(opening?.enemyHp)),
              metric(h, "Damage", numberText(opening?.damage)),
              metric(
                h,
                "Worlds Forked",
                numberText(worlds),
                analysis.preview
                  ? "New continuations explored for this opening. Other openings can reuse a solved position."
                  : "All continuations explored in this search."
              )
            )
        ),
      h.p
        .class("opening-readout")
        .attrs({ id: "opening-readout", role: "status", "aria-atomic": "true" })
        .children(
          name,
          h.span
            .class("sr")
            .children(
              odds === undefined
                ? ""
                : `. ${percent(odds)} lethal, ${numberText(opening?.enemyHp)} enemy HP, ${numberText(opening?.damage)} damage.`
            )
        )
    )
}
