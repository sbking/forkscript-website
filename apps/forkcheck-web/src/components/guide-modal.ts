import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect } from "effect"

import { GuideSection, handlerLines, quickstart, walkthroughOf } from "#domain/guide-content"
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
      resume(Effect.succeed(Messages.SelectedGuide({ section: null })))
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

const copyBlock = (h: H, { model }: Studio, target: keyof typeof quickstart) => {
  const commands = target === "commands"
  const feedback = model.copy?.target === target ? model.copy : null
  const copied = feedback?.success === true
  const label = commands ? "CLI commands" : "coding agent prompt"

  return h.section.class("quickstart-block").children(
    h.header.children(
      h.h3(commands ? "Run locally" : "Coding agent prompt"),
      h.span
        .class("copy-status")
        .attr("role", "status")
        .children(copied ? `Copied ${label}` : ""),
      h.button
        .class("tool", "quickstart-copy", copied && "copied")
        .attrs({ type: "button", "aria-label": `Copy ${label}` })
        .on("click", Messages.RequestedCopy({ target }))
        .children(glyph(h, copied ? "pass" : "copy"), copied ? "Copied" : "Copy")
    ),
    commands ? h.pre.children(h.code(quickstart.commands)) : h.p.class("agent-prompt").children(quickstart.prompt),
    h.footer.children(
      feedback?.success === false &&
        h.p
          .class("copy-error")
          .attr("role", "alert")
          .children("Clipboard unavailable. Select the text above to copy it."),
      commands
        ? h.p
            .class("quickstart-hint")
            .children(
              "Run each line separately with Node.js 22+. The first run finds a stale write by design. For the starter, replace ",
              h.code("model.ts"),
              " with ",
              h.code("example.forkcheck.ts"),
              "."
            )
        : h.nav
            .class("quickstart-links")
            .attr("aria-label", "ForkCheck agent documents and source")
            .children(
              h.a.attr("href", "/forkcheck/llms.txt").children("llms.txt"),
              h.a.attr("href", "/forkcheck/SKILL.md").children("SKILL.md"),
              h.a.attr("href", "https://github.com/sbking/forkcheck").children("GitHub"),
              h.a
                .attrs({ href: "https://effect.website", target: "_blank", rel: "noopener noreferrer" })
                .children("Effect UI"),
              h.a
                .attrs({
                  href: "https://x.com/sbkingio",
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .children("@sbkingio")
            )
    )
  )
}

const quickstartPanel = (h: H, studio: Studio) =>
  h.div
    .class("manual-body")
    .children(
      h.h2.id("guide-title").children("Use ForkCheck Locally & with Coding Agents"),
      h.div
        .class("manual-columns", "quickstart")
        .children(copyBlock(h, studio, "commands"), copyBlock(h, studio, "prompt"))
    )

const schedulePanel = (h: H, studio: Studio) => {
  const scenario = walkthroughOf(studio.search.model)
  const order = studio.model.options.strategy === "bfs" ? "breadth-first" : "depth-first"

  return h.div.class("manual-body").children(
    h.h2.id("guide-title").children("How ForkCheck Explores Schedules"),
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
}

export const GuideModal = (h: H, studio: Studio) =>
  h.dialog
    .class("manual")
    .attrs({ "aria-labelledby": "guide-title" })
    .onMount(ShowGuide())
    .children(
      h.header.class("manual-head").children(
        h.div
          .class("segments")
          .attrs({ role: "group", "aria-label": "Guide section" })
          .children(
            GuideSection.literals.map((section) =>
              h.button
                .key(section)
                .attrs({
                  type: "button",
                  "aria-pressed": studio.model.guide === section ? "true" : "false",
                  autofocus: studio.model.guide === section ? "" : undefined,
                })
                .on("click", Messages.SelectedGuide({ section }))
                .children(section === "schedule" ? "How it works" : "CLI & Agents")
            )
          ),
        h.button
          .class("icon-button")
          .attrs({ type: "button", "aria-label": "Close" })
          .on("click", Messages.SelectedGuide({ section: null }))
          .children(glyph(h, "close", 20))
      ),
      studio.model.guide === "quickstart" ? quickstartPanel(h, studio) : schedulePanel(h, studio)
    )
