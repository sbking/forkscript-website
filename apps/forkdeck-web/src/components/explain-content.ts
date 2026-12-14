import type { Html } from "@effect/ui/html"
import { Schema } from "effect"

export const ExplainTopicSchema = Schema.Literals(["arena", "modes", "folio", "code"])

export type ExplainTopic = typeof ExplainTopicSchema.Type

export const ExplainContent = {
  arena: {
    title: "Tabletop, Enemy & Relics",
    short:
      "The striped part of the health bar shows how much damage your line will deal. Select a relic to read its rule.",
  },
  modes: {
    title: "Play Modes & Hand Controls",
    short:
      "Optimal Line assumes the top draw. Expectimax weighs every possible draw. Play by Hand keeps the solution hidden until you ask.",
  },
  folio: {
    title: "Solver Lines, Log & Piles",
    short:
      "The combat log records each hit. Click a timeline bead to return to a paused turn, then play a different card to branch.",
  },
  code: {
    title: "Inside playTurn()",
    short:
      "Press I to inspect the combat loop. ForkScript pauses at Turn.chooseCard() and Turn.drawCard() and gives the active handler a continuation.",
  },
} satisfies Record<ExplainTopic, { readonly title: string; readonly short: string }>

export const ExplainPanel = <M>(h: Html.H<M>, topic: ExplainTopic | null, close: M) =>
  h.section
    .class("explain-panel")
    .attrs({ "aria-label": "ForkDeck guide", "data-explain-popover": topic ?? "guide" })
    .children(
      (topic === null ? ExplainTopicSchema.literals : [topic]).map((key) =>
        h.p.key(key).children(h.strong(ExplainContent[key].title), " ", ExplainContent[key].short)
      ),
      h.button.attrs({ type: "button" }).on("click", close).children("Close")
    )
