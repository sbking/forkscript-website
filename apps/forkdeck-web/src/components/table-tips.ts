import type { View } from "@effect/ui"
import { Tooltip } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"

import { StatusIcon } from "#components/card-art"
import type { StatusGlyph } from "#components/card-art"
import { StatusText } from "#domain/cards"
import type { TurnView } from "#domain/turn"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"

type H = Html.H<AppMessage>

const statusEntries = (
  owner: "enemy" | "hero",
  view: TurnView
): readonly {
  readonly glyph: StatusGlyph
  readonly name: string
  readonly value: number
  readonly tip: string
}[] => {
  if (owner === "hero") {
    const { hero } = view

    return [
      { glyph: "strength" as const, name: "Strength", value: hero.strength, tip: StatusText.strength },
      { glyph: "weak" as const, name: "Weak", value: hero.weak, tip: StatusText.weak },
      { glyph: "frail" as const, name: "Frail", value: hero.frail, tip: StatusText.frail },
    ].filter((entry) => entry.value > 0)
  }

  const { enemy } = view

  return [
    { glyph: "vulnerable" as const, name: "Vulnerable", value: enemy.vulnerable, tip: StatusText.vulnerable },
    { glyph: "weak" as const, name: "Weak", value: enemy.weak, tip: StatusText.weak },
    { glyph: "poison" as const, name: "Poison", value: enemy.poison, tip: StatusText.poison },
    { glyph: "thorns" as const, name: "Thorns", value: enemy.thorns, tip: StatusText.thorns },
    { glyph: "artifact" as const, name: "Artifact", value: enemy.artifact, tip: StatusText.artifact },
  ].filter((entry) => entry.value > 0)
}

export const Tip = <C extends View.Children<AppMessage>>(
  h: H,
  model: AppModel,
  options: {
    readonly key: string
    readonly label: string
    readonly text: string
    readonly className: string
    readonly children: C
    readonly side?: "top" | "bottom"
    readonly onClick?: AppMessage
  }
) =>
  Tooltip(h, {
    key: options.key,
    props: {
      open: model.tip === options.key,
      side: options.side ?? "top",
      sideOffset: 8,
      delay: 250,
      closeOnClick: false,
    },
    onEmit: {
      RequestedOpen: () => Messages.RequestedOpenTip({ tip: options.key }),
      RequestedClose: () => Messages.RequestedCloseTip({ tip: options.key }),
    },
    view: (tooltip) => {
      const trigger = tooltip.trigger(
        h.button.class(options.className).attrs({ type: "button", "aria-label": options.label })
      )

      return h.span
        .class("tip-anchor")
        .children(
          trigger.on("click", options.onClick ?? Messages.ToggledTip({ tip: options.key })).children(options.children),
          tooltip
            .positioner(h.div.class("tip-positioner"))
            .children(tooltip.popup(h.div.class("tip")).children(options.text))
        )
    },
  })

export const StatusPills = (h: H, model: AppModel, owner: "enemy" | "hero", view: TurnView) =>
  h.div.class("statuses", `statuses-${owner}`).children(
    statusEntries(owner, view).map((entry) =>
      Tip(h, model, {
        key: `${owner}-${entry.glyph}`,
        label: `${entry.name} ${entry.value}`,
        text: entry.tip,
        className: `pill pill-${entry.glyph}`,
        children: [StatusIcon(h, entry.glyph), h.span(entry.name), h.b.class("tabular").children(String(entry.value))],
      })
    )
  )
