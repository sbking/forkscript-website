import type { Html } from "@effect/ui/html"

import { cardRules, cardText } from "#domain/Cards"
import type { CardId, HandCard } from "#domain/Turn"

import { CardArt } from "./Art.ts"

export interface TarotCardOptions<M> {
  /** The card in hand with the numbers the VM computed for it, or a bare card id (a pile, a line). */
  readonly card: HandCard | CardId
  /** Its place in the recommended order, if it has one. */
  readonly badge?: number | undefined
  /** Whether it is the recommended card to play next. */
  readonly next?: boolean
  /** Its offset from the middle of the fanned hand, for the fan's rotation. */
  readonly fan?: number
  /** What a click sends; without one the card is shown but not playable. */
  readonly onPlay?: M | undefined
  readonly onDeny?: M | undefined
  readonly size?: "hand" | "mini" | "flight"
}

/**
 * A parchment tarot card: cost medallion, name, engraving, type ribbon and rules text with the live numbers. A card in
 * hand is a button that plays it; one that can't be played now is announced as unavailable rather than hidden. A mini
 * card is an image of the card, with no control.
 */
export const TarotCard = <M>(h: Html.H<M>, options: TarotCardOptions<M>) => {
  const hand = typeof options.card === "string" ? undefined : options.card
  const id = typeof options.card === "string" ? options.card : options.card.card
  const rules = cardRules(id)
  const text = cardText(id, hand)
  const words = text.map((run) => run.text).join("")
  const playable = options.onPlay !== undefined
  const label = `${rules.name}, ${rules.type}, costs ${rules.cost} energy. ${words}${
    options.badge === undefined ? "" : ` Recommended play number ${options.badge}.`
  }`
  const classes = [
    "tarot",
    `tarot-${options.size ?? "hand"}`,
    `type-${rules.type.toLowerCase()}`,
    !playable && "unplayable",
    options.badge !== undefined && "badged",
    options.next === true && "next",
  ] as const
  const content = [
    h.span
      .class("tarot-face")
      .children(
        h.span.class("tarot-cost").attr("aria-hidden", "true").children(String(rules.cost)),
        h.span.class("tarot-name").children(rules.name),
        h.span.class("tarot-plate").children(CardArt(h, id)),
        h.span.class("tarot-ribbon").children(rules.type),
        h.span
          .class("tarot-text")
          .children(
            text.map((run, index) =>
              run.tone === "plain"
                ? h.span.key(`run-${index}`).children(run.text)
                : h.b.key(`run-${index}`).class(`num-${run.tone}`).children(run.text)
            )
          )
      ),
    options.badge !== undefined &&
      h.span.class("tarot-badge").attr("aria-hidden", "true").children(`#${options.badge}`),
  ]
  // A mini card (a pile, a preview) is a picture of a card, not a control. A flight ghost is decorative motion.
  if (options.size === "mini" || options.size === "flight") {
    return h.div
      .key(options.size === "flight" ? `flight-${id}` : id)
      .class(...classes)
      .attrs(
        options.size === "flight"
          ? { "aria-hidden": "true", "data-card": id }
          : { role: "img", "data-card": id, "aria-label": label }
      )
      .children(content)
  }
  const base = h.button
    .key(hand?.uid ?? id)
    .class(...classes)
    .attrs({
      type: "button",
      "data-card": id,
      "data-uid": hand?.uid,
      "aria-label": label,
      "aria-disabled": playable ? undefined : "true",
    })
    .style({ "--fan": String(options.fan ?? 0) })

  const click = options.onPlay ?? options.onDeny
  return click === undefined ? base.children(content) : base.on("click", click).children(content)
}
