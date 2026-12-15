import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect } from "effect"

import { handlerLines, walkthroughOf } from "#domain/guide-content"
import { highlightLines } from "#domain/highlight"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { Studio } from "../app-state.ts"
import { renderTokens } from "./code-view.ts"
import { glyph } from "./glyph.ts"
import { telemetry } from "./stat-badges.ts"

type H = Html.H<AppMessage>

const ShowGuide = Mount.make("ShowGuide", {}, (dialog: HTMLDialogElement) =>
  Effect.callback<AppMessage>((resume) => {
    const close = () => {
      resume(Effect.succeed(Messages.ToggledGuide()))
    }

    dialog.addEventListener("close", close, { once: true })
    dialog.showModal()

    return Effect.sync(() => {
      dialog.removeEventListener("close", close)
      dialog.close()
    })
  })
)

const measures = (h: H, { run }: Studio) => {
  if (run === null) {
    return h.div()
  }

  const { metrics } = run.result

  const counters = [
    ["continuationsCaptured", metrics.continuationsCaptured],
    ["continuationsResumed", metrics.continuationsResumed],
    ["worldsForked", metrics.worldsForked],
    ["scheduleForks", metrics.scheduleForks],
    ["choiceForks", metrics.choiceForks],
    ["maxDepthReached", metrics.maxDepthReached],
  ] as const

  return h.div
    .class("measures")
    .children(
      h.p.class("meter").children(telemetry(run.result)),
      h.dl.children(counters.map(([name, value]) => h.div.key(name).children(h.dt(name), h.dd(String(value)))))
    )
}

const searchHandler = (h: H, { trace, model }: Studio) => {
  const lines = handlerLines(model.options.strategy, trace.event)

  const code = highlightLines(lines.map(({ text }) => text).join("\n")).map((tokens, offset) => ({
    tokens,
    active: lines[offset]?.active === true,
    id: `clause-${offset}`,
  }))

  return h.pre.class("handler").children(
    code.map(({ tokens, active, id }) =>
      h.span
        .key(id)
        .class("clause", active && "active")
        .children(renderTokens(h, tokens))
    )
  )
}

export const GuideModal = (h: H, studio: Studio) => {
  const scenario = walkthroughOf(studio.search.model)
  const order = studio.model.options.strategy === "bfs" ? "breadth-first" : "depth-first"

  return h.dialog
    .class("manual")
    .attrs({ "aria-labelledby": "guide-title" })
    .onMount(ShowGuide())
    .children(
      h.header.class("manual-head").children(
        h.h2.id("guide-title").children("How ForkCheck Explores Schedules"),
        h.button
          .class("icon-button")
          .attrs({ type: "button", "aria-label": "Close" })
          .on("click", Messages.ToggledGuide())
          .children(glyph(h, "close", 20))
      ),
      h.div.class("manual-body").children(
        h.p.class("lead").children(
          "ForkCheck runs plain mutable TypeScript inside the ForkScript VM, an independent, MIT-licensed fork of ",
          h.a
            .attrs({
              href: "https://github.com/anomalyco/psychoscript",
              target: "_blank",
              rel: "noopener noreferrer",
            })
            .children("PsychoScript"),
          `. At each actor yield, fault gate, or async boundary, an algebraic effect handler captures the live continuation and forks isolated copy-on-write heap snapshots to search schedules in ${order} order.`
        ),
        h.div
          .class("manual-columns")
          .children(
            h.div
              .class("walkthrough")
              .children(
                h.h3(studio.edited ? "Edited locally" : scenario.name),
                !studio.edited && h.p(scenario.setup),
                !studio.edited && h.p.class("bug").children(scenario.bug),
                !studio.edited && h.p(scenario.whyMissed),
                !studio.edited && h.p.class("fix").children(scenario.fix),
                measures(h, studio)
              ),
            searchHandler(h, studio)
          )
      )
    )
}
