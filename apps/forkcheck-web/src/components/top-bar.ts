import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

import { Cue } from "#domain/sound-patches"
import { scenarioNames, Variant } from "#domain/studio-state"
import { Preferences } from "#services/preferences"
import { SoundEngine } from "#services/sound-engine"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { Studio } from "../app-state.ts"
import { crest, glyph } from "./glyph.ts"

type H = Html.H<AppMessage>

export const AudioControl = Mount.makeStream(
  "AudioControl",
  {
    args: { enabled: Schema.Boolean, cue: Cue, seq: Schema.Int },
  },
  (_node: HTMLElement, initial, changes) =>
    Stream.unwrap(
      Effect.gen(function* audioControl() {
        const audio = yield* SoundEngine
        const preferences = yield* Preferences
        let enabled = yield* preferences.sound
        let { seq } = initial

        yield* audio.setEnabled(enabled)
        const restore = enabled === initial.enabled ? Stream.empty : Stream.make(Messages.LoadedSound({ enabled }))

        const follow = changes.pipe(
          Stream.drop(1),
          Stream.mapEffect((next) =>
            Effect.gen(function* updateSound() {
              if (enabled !== next.enabled) {
                ;({ enabled } = next)
                yield* preferences.store(enabled)
                yield* audio.setEnabled(enabled)
              }

              if (seq !== next.seq) {
                ;({ seq } = next)

                if (enabled) {
                  yield* audio.play(next.cue)
                }
              }
            })
          ),
          Stream.drain
        )

        return Stream.merge(restore, follow)
      })
    )
)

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
        .class("icon-button", "sound")
        .attrs({
          type: "button",
          "aria-label": "Toggle instrument sound",
          "aria-pressed": model.sound ? "true" : "false",
        })
        .on("click", Messages.ToggledSound())
        .onMount(AudioControl({ enabled: model.sound, ...model.audio }))
        .children(glyph(h, model.sound ? "sound" : "muted", 18)),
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
