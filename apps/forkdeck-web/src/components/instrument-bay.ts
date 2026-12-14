import { Tabs, ToggleGroup } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"

import type { Analysis } from "#domain/analysis"
import { cardName } from "#domain/cards"
import { modeLabels, objectiveLabels, PileNameSchema } from "#domain/table"
import { ObjectiveSchema } from "#domain/turn"
import type { TurnView } from "#domain/turn"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { AppDef } from "../app-state.ts"
import { CombatLog } from "./combat-log.ts"
import { ExpectimaxGauge } from "./expectimax-gauge.ts"
import { LineInspector } from "./line-inspector.ts"

type H = Html.H<AppMessage>

const modes = ["optimal", "expectimax", "hand"] as const

const keys = { optimal: "O", expectimax: "X", hand: "P" } as const

const modeControl = (h: H, model: AppModel) =>
  ToggleGroup(h, {
    key: "mode",
    props: { value: [model.mode], items: modes.map((value) => ({ value })) },
    onEmit: ({ value }) => Messages.ToggledModeGroup({ value }),
    view: (group) =>
      group.root(h.div.class("seg", "modes").attr("aria-label", "Mode")).children(
        modes.map((mode) =>
          group
            .item({
              element: h.button.key(mode).attrs({ "data-mode": mode, "aria-keyshortcuts": keys[mode] }),
              value: mode,
            })
            .children(modeLabels[mode])
        )
      ),
  })

const objectiveControl = (h: H, model: AppModel) =>
  ToggleGroup(h, {
    key: "objective",
    props: { value: [model.objective], items: ObjectiveSchema.literals.map((value) => ({ value })) },
    onEmit: ({ value }) => Messages.ToggledObjectiveGroup({ value }),
    view: (group) =>
      group
        .root(h.div.class("seg", "objectives").attr("aria-label", "Objective"))
        .children(
          ObjectiveSchema.literals.map((objective) =>
            group
              .item({ element: h.button.key(objective).attr("data-objective", objective), value: objective })
              .children(objectiveLabels[objective])
          )
        ),
  })

const piles = (h: H, model: AppModel, view: TurnView, blind: boolean) => {
  const cards = { draw: view.drawPile, discard: view.discard, exhaust: view.exhaust }
  const labels = { draw: "Draw", discard: "Discard", exhaust: "Exhaust" }
  const pile = cards[model.pile]

  return h.section.class("piles").children(
    h.div.class("pile-switch").children(
      PileNameSchema.literals.map((name) =>
        h.button
          .key(name)
          .class("pile", model.pile === name && "active")
          .attrs({ type: "button", "aria-pressed": model.pile === name ? "true" : "false", "data-pile": name })
          .on("click", Messages.ClickedPile({ pile: name }))
          .children(h.strong(String(cards[name].length)), labels[name])
      )
    ),
    pile.length === 0 && h.p.class("muted").children("This pile is empty."),
    pile.length > 0 &&
      h.p
        .class("pile-names")
        .children(blind && model.pile === "draw" ? `${pile.length} face down` : pile.map(cardName).join(" · "))
  )
}

const tabs = [
  { value: "lines", label: "Odds & Lines" },
  { value: "log", label: "Combat Log" },
  { value: "piles", label: "Piles" },
] as const

export const InstrumentBay = AppDef.fragment((h, model: AppModel, view: TurnView, analysis: Analysis, blind: boolean) =>
  h.aside
    .class("instrument-bay")
    .attr("aria-label", "Solver")
    .children(
      h.div.class("settings").children(modeControl(h, model), model.mode !== "hand" && objectiveControl(h, model)),
      ExpectimaxGauge(h, model.mode, analysis, view),
      Tabs(h, {
        props: { value: model.tab, tabs: tabs.map(({ value }) => ({ value })) },
        onEmit: { Selected: ({ value }) => Messages.SelectedFolioTab({ value }) },
        view: (group) =>
          group
            .root(h.div.class("instruments"))
            .children(
              group
                .list(h.div.class("bay-tabs").attr("aria-label", "Instruments"))
                .children(
                  tabs.map(({ value, label }) =>
                    group.tab({ element: h.button.key(value).attr("data-tab", value), value }).children(label)
                  )
                ),
              group
                .panel({ element: h.div.class("bay-panel"), value: "lines" })
                ?.children(LineInspector(h, view, analysis)),
              group
                .panel({ element: h.div.class("bay-panel"), value: "log" })
                ?.children(h.keepAlive((s) => CombatLog(s, { key: "log", props: { entries: view.log } }))),
              group.panel({ element: h.div.class("bay-panel"), value: "piles" })?.children(piles(h, model, view, blind))
            ),
      })
    )
)
