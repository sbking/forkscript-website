import type { Html } from "@effect/ui/html"

import { cardRules, cardText } from "#domain/cards"
import type { CardId, HandCard } from "#domain/turn"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import { CardArt } from "./card-art.ts"

type H = Html.H<AppMessage>

const filigree = (h: H) =>
  h.svg
    .class("filigree")
    .attrs({ viewBox: "0 0 156 226", preserveAspectRatio: "none", "aria-hidden": "true" })
    .children(
      ["", "translate(156 0) scale(-1 1)", "translate(0 226) scale(1 -1)", "translate(156 226) scale(-1 -1)"].map(
        (transform) =>
          h.g
            .key(`corner-${transform}`)
            .attrs({ transform })
            .children(
              h.path.attrs({
                d: "M5 114V18Q18 18 18 5H79M9 90V22Q22 22 22 9H55M9 35Q21 31 14 26Q9 23 9 29M36 9Q31 21 26 14Q23 9 29 9",
                fill: "none",
                stroke: "currentColor",
                "stroke-width": "0.85",
              }),
              h.path.attrs({ d: "M8 5L12 9L8 13L5 9ZM19 17L25 15L20 20L15 25Z", fill: "currentColor" })
            )
      )
    )

const face = (h: H, id: CardId, card?: HandCard, badge?: number) => {
  const rules = cardRules(id)
  const text = cardText(id, card)

  return h.span
    .class("tarot-face")
    .children(
      filigree(h),
      h.span.class("tarot-cost").attr("aria-hidden", "true").children(String(rules.cost)),
      h.span.class("tarot-name").children(rules.name),
      h.span.class("tarot-plate").children(CardArt(h, id)),
      h.span.class("tarot-ribbon").children(rules.type),
      h.span
        .class("tarot-text")
        .children(
          text.map((run) =>
            run.tone === "plain"
              ? h.span.key(run.text).children(run.text)
              : h.b.key(run.text).class(`num-${run.tone}`).children(run.text)
          )
        ),
      badge !== undefined && h.span.class("tarot-badge").attr("aria-hidden", "true").children(String(badge))
    )
}

export const CardFlight = (h: H, held: HandCard) =>
  h.div
    .class("tarot", "tarot-flight", `type-${cardRules(held.card).type.toLowerCase()}`)
    .attr("aria-hidden", "true")
    .children(face(h, held.card, held))

interface CardSettings {
  readonly hand: HandCard
  readonly live: boolean
  readonly fan: number
  readonly badge: number | undefined
}

export const TarotCard = (h: H, { hand, live, fan, badge }: CardSettings) => {
  const { card, uid, playable } = hand
  const rules = cardRules(card)

  const words = cardText(card, hand)
    .map((run) => run.text)
    .join("")

  const label = `${rules.name}, ${rules.type}, costs ${rules.cost} energy. ${words}`
  const ready = playable && live

  return h.button
    .key(uid)
    .class("tarot", "tarot-hand", `type-${rules.type.toLowerCase()}`, !playable && "unplayable", badge === 1 && "next")
    .attrs({
      type: "button",
      "data-card": card,
      "data-uid": uid,
      "aria-disabled": ready ? undefined : "true",
      "aria-label": label,
      "aria-describedby": "opening-readout",
    })
    .style({ "--fan": String(fan), "--drop": String(fan * fan) })
    .on("pointerenter", Messages.HoveredCard({ uid }))
    .on("pointerleave", Messages.LeftCard({ uid }))
    .on("focus", Messages.FocusedCard({ uid }))
    .on("blur", Messages.BlurredCard({ uid }))
    .on("click", Messages.RequestedPlayCard({ uid }))
    .children(face(h, card, hand, badge))
}
