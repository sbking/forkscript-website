import type { Html } from "@effect/ui/html"

import { scenarioNames, Variant } from "#domain/studio-state"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { Studio } from "../app-state.ts"
import { crest, glyph } from "./glyph.ts"

type H = Html.H<AppMessage>

const modelMenu = (h: H, { search }: Studio) =>
  h.div.class("model-menu").children(
    h.label.class("model-picker").children(
      h.select
        .id("model")
        .attrs({ "aria-label": "Model" })
        .value(search.model)
        .on("change", ({ value }) => Messages.SelectedModel({ id: value }))
        .children(scenarioNames.map(({ id, name }) => h.option.key(id).attr("value", id).children(name))),
      glyph(h, "down", 15)
    ),
    h.div
      .class("segments", "variants")
      .attrs({ role: "group", "aria-label": "Variant" })
      .children(
        Variant.literals.map((variant) =>
          h.button
            .key(variant)
            .attrs({
              type: "button",
              "aria-pressed": search.variant === variant ? "true" : "false",
              "data-variant": variant,
            })
            .on("click", Messages.SelectedVariant({ variant }))
            .children(variant === "buggy" ? "Buggy" : "Fixed")
        )
      )
  )

export const TopBar = (h: H, studio: Studio) => {
  const { model, search } = studio

  return h.header.class("top-bar").children(
    h.a
      .class("demos")
      .attr("href", "/")
      .children(
        glyph(h, "back", 15),
        h.span.class("wide").children("All Demos"),
        h.span.class("narrow").children("Demos")
      ),
    h.div.class("brand").children(crest(h), "ForkCheck"),
    h.span.class("tagline").children("ForkScript schedule oscilloscope for mutable TypeScript actors"),
    modelMenu(h, studio),
    h.nav.class("instruments").children(
      h.button
        .class("code-toggle", "tool")
        .attrs({ type: "button", "aria-pressed": search.code ? "true" : "false" })
        .on("click", Messages.SelectedView({ tab: search.tab, code: !search.code }))
        .children(glyph(h, "code"), "Code"),
      h.button
        .class("quickstart-toggle", "tool")
        .attrs({
          type: "button",
          "aria-haspopup": "dialog",
          "aria-expanded": model.guide === "quickstart" ? "true" : "false",
        })
        .on("click", Messages.SelectedGuide({ section: "quickstart" }))
        .children("CLI & Agents"),
      h.button
        .class("icon-button", "guide")
        .attrs({
          type: "button",
          "aria-label": "How ForkCheck works",
          "aria-haspopup": "dialog",
          "aria-expanded": model.guide === "schedule" ? "true" : "false",
          title: "How ForkCheck works · CLI & Agents",
        })
        .on("click", Messages.SelectedGuide({ section: "schedule" }))
        .children("?")
    )
  )
}

const tabs = ["Swimlane", "Tree", "Code"] as const

export const MobileTabs = (h: H, { search }: Studio) => {
  const active = search.code ? "code" : search.tab

  return h.nav
    .class("mobile-tabs")
    .attrs({ role: "tablist", "aria-label": "View" })
    .children(
      tabs.map((label) => {
        const name = label.toLowerCase()
        const tab = name === "tree" ? "tree" : "swimlane"

        return h.button
          .key(name)
          .class("tab")
          .attrs({ type: "button", role: "tab", "aria-selected": name === active ? "true" : "false", "data-tab": name })
          .on("click", Messages.SelectedView({ tab, code: name === "code" }))
          .children(label)
      })
    )
}
