import type { Html } from "@effect/ui/html"

import type { Analysis } from "#domain/analysis"
import { FxTiming } from "#domain/fx-sound"
import type { PlayFx } from "#domain/play-fx"
import { orderBadges } from "#domain/timeline"
import type { TurnView } from "#domain/turn"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { CardFlight, TarotCard } from "./tarot-card.ts"

type H = Html.H<AppMessage>

const flight = (h: H, fx: PlayFx | null) => {
  if (fx === null || fx.card === null) {
    return null
  }

  const fan = fx.index - (fx.handSize - 1) / 2
  const row = Math.floor(fx.index / 3)
  const columns = Math.min(fx.handSize - row * 3, 3)

  return h.div
    .key(`flight-${fx.seq}`)
    .class("flight")
    .attrs({ "aria-hidden": "true", "data-card": fx.card.card, "data-size": String(fx.handSize) })
    .style({
      "--fan": String(fan),
      "--drop": String(fan ** 2),
      "--column": String((fx.index % 3) - (columns - 1) / 2),
      "--row": String(fx.handSize > 3 ? row - 0.5 : 0),
      "--contact": `${FxTiming.strikeMs}ms`,
    })
    .children(CardFlight(h, fx.card))
}

export const HandFan = (h: H, model: AppModel, view: TurnView, analysis: Analysis) => {
  const { hand } = view
  const center = (hand.length - 1) / 2
  const badges = orderBadges(hand, analysis.steps)
  const live = model.timeline !== null && !model.stepping

  return h.section
    .class("hand")
    .attrs({ "aria-label": "Your hand", "data-count": String(hand.length) })
    .children(
      h.div.class("fan").children(
        hand.map((card, index) =>
          TarotCard(h, {
            hand: card,
            live,
            fan: index - center,
            badge: analysis.preview ? undefined : badges.get(card.uid),
          })
        ),
        hand.length === 0 && h.p.class("empty-hand").children("Your hand is empty.")
      ),
      flight(h, model.playFx)
    )
}

const icons = {
  undo: "M9 5L3 11L9 17M3 11H14C23 11 23 21 14 21",
  reset: "M4 11A8 8 0 1 1 6 18M4 4V11H11",
  step: "M5 5L15 12L5 19ZM19 5V19",
  play: "M6 4L19 12L6 20Z",
  pause: "M7 5V19M17 5V19",
  end: "M3 5L12 12L3 19M13 5L22 12L13 19",
  prove: "M3 12L10 19L21 5",
} as const

const action = (h: H, id: keyof typeof icons, label: string, message: AppMessage, disabled: boolean, key: string) =>
  h.button
    .key(label)
    .class("action", `action-${id}`)
    .attrs({
      type: "button",
      disabled: disabled ? "" : undefined,
      "aria-keyshortcuts": key,
      title: `${label} (${key})`,
    })
    .on("click", message)
    .children(
      h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
        h.path.attrs({
          d: icons[id],
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
      ),
      label
    )

export const HandControls = (h: H, model: AppModel, view: TurnView, analysis: Analysis) => {
  const canRewind = model.timeline !== null && model.timeline.activeId > 0
  const busy = model.stepping || model.timeline === null || view.phase !== "choose"
  const waiting = busy || (analysis.report === undefined && model.plan === null)
  const hand = model.mode === "hand"

  return h.div
    .class("hand-controls")
    .children(
      h.div
        .class("rewind-actions")
        .children(
          action(h, "undo", "Undo", Messages.RequestedUndo(), !canRewind, "Z"),
          action(h, "reset", "Reset", Messages.RequestedResetTurn(), !canRewind, "R")
        ),
      h.div
        .class("solve-actions")
        .children(
          hand && action(h, "prove", "Prove Lethal", Messages.RequestedProveLethal(), busy, "L"),
          !hand && action(h, "step", "Step Next", Messages.RequestedStepNext(), waiting || model.autoPlay, "N"),
          !hand &&
            action(
              h,
              model.autoPlay ? "pause" : "play",
              model.autoPlay ? "Pause" : "Auto-Play",
              Messages.ToggledAutoPlay(),
              !model.autoPlay && waiting,
              "A"
            )
        ),
      action(h, "end", "End Turn", Messages.RequestedEndTurn(), busy, "E")
    )
}
