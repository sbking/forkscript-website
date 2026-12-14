import { UiSchema } from "@effect/ui"
import { Dialog, Tabs } from "@effect/ui-kit"
import { Html, HtmlCommand } from "@effect/ui/html"
import { Schema } from "effect"

import { deckGuestSource, handlersTypeScript, playTurnTypeScript } from "../guest/deck.guest.bundle.ts"
import { CodeText, lineAccent } from "./code-highlight.ts"

const targetSchema = Schema.Literals(["chooseCard", "drawCard", "handlers", "interactive", "expectimax"])

type Target = typeof targetSchema.Type

const tabSchema = Schema.Literals(["loop", "handlers"])

export const CodeMessage = UiSchema.TaggedEnum({
  RequestedCloseDialog: {},
  RequestedJumpToPerform: { target: targetSchema },
  SettledDialog: { open: Schema.Boolean },
  SelectedTab: { value: Schema.String },
  CompletedScrollToPerform: {},
})

const events = UiSchema.TaggedEnum({ RequestedClose: {} })

const drawer = Html.component({
  name: "CodeDrawer",
  props: Schema.Struct({ open: Schema.Boolean }),
  model: Schema.Struct({ tab: tabSchema, activeTarget: Schema.NullOr(targetSchema) }),
  message: CodeMessage,
  events,
  restore: false,
})

const tabs = [
  { value: "loop", label: "playTurn() — Unchanged Game Loop" },
  { value: "handlers", label: "Interactive vs. Expectimax Handlers" },
] as const

const targets = {
  chooseCard: { label: "Turn.chooseCard", match: "Turn.chooseCard(", ref: Html.ref("ChooseCardLine", "span") },
  drawCard: { label: "Turn.drawCard", match: "Turn.drawCard(", ref: Html.ref("DrawCardLine", "span") },
  handlers: { label: "Fx.use", match: "Fx.use(", ref: Html.ref("UseLine", "span") },
  interactive: { label: "driveSession", match: "async function driveSession(", ref: Html.ref("DriveLine", "span") },
  expectimax: { label: "solveExpectimax", match: "function solveExpectimax(", ref: Html.ref("SolveLine", "span") },
} as const

const loopTargets = ["drawCard", "chooseCard", "handlers"] as const

const handlerTargets = ["interactive", "expectimax"] as const

const source = deckGuestSource.split("\n")

const sourceNo = (needle: string) => source.findIndex((line) => line.includes(needle)) + 1

const numbered = (excerpt: string, needle: string) => {
  let no = sourceNo(needle)

  return excerpt.split("\n").map((text) => {
    if (text.startsWith("function solveExpectimax(")) {
      no = sourceNo("function solveExpectimax(")
    }

    const target = targetSchema.literals.find((key) => text.includes(targets[key].match))
    const line = { no, text, target }
    no += 1

    return line
  })
}

const loopLines = numbered(playTurnTypeScript, "const Turn = Fx.define")

const handlerLines = numbered(handlersTypeScript, "async function driveSession(")

const occurrences = (needle: string) => playTurnTypeScript.split(needle).length - 1

const counts = [
  `${occurrences("undoMove(")} undoMove()`,
  `${occurrences("structuredClone(")} structuredClone()`,
  `${occurrences("Turn.chooseCard(") + occurrences("Turn.drawCard(")} Turn pauses`,
]

const isTab = Schema.is(tabSchema)

type H = Html.H<typeof CodeMessage.Type>

const sourceLines = (h: H, loop: boolean, active: Target | null) =>
  h.pre
    .key(loop ? "game-loop" : "session-handlers")
    .class("rules-code")
    .attrs({ tabindex: "0", "aria-label": "deck.guest.ts", "data-excerpt": loop ? "loop" : "handlers" })
    .children(
      h.code.children(
        (loop ? loopLines : handlerLines).map(({ text, no, target }) => {
          const element = h.span
            .key(`source-${no}`)
            .class("code-line", lineAccent(text) ?? false, target === active && "target-line")

          const line = target === undefined ? element : element.ref(targets[target].ref)

          return line.children(
            h.span.class("code-no").attr("aria-hidden", "true").children(String(no)),
            CodeText(h, text)
          )
        })
      )
    )

const jumps = (h: H, loop: boolean, active: Target | null) =>
  h.div.class("jumps").children(
    h.code("deck.guest.ts"),
    (loop ? loopTargets : handlerTargets).map((key) =>
      h.button
        .key(key)
        .attrs({ type: "button", "data-target": key, "aria-current": active === key ? "location" : undefined })
        .on("click", CodeMessage.RequestedJumpToPerform({ target: key }))
        .children(targets[key].label)
    )
  )

export const CodeDrawer = drawer.make({
  init: () => ({ tab: "loop", activeTarget: null }),
  update: {
    RequestedCloseDialog: ($) => $.evolve({ tab: "loop", activeTarget: null }).emit(events.RequestedClose()),
    RequestedJumpToPerform: ($, { target }) =>
      $.evolve({ activeTarget: target }).run(
        HtmlCommand.scrollIntoView(targets[target].ref, () => CodeMessage.CompletedScrollToPerform(), {
          block: "center",
          behavior: "auto",
        })
      ),
    SelectedTab: ($, { value }) => (isTab(value) ? $.evolve({ tab: value, activeTarget: null }) : $.model),
    SettledDialog: ($, { open }) => {
      if (!open) {
        return $.evolve({ tab: "loop", activeTarget: null })
      }

      if ($.model.activeTarget !== null || $.model.tab !== "loop") {
        return $.model
      }

      return $.evolve({ activeTarget: "chooseCard" }).run(
        HtmlCommand.scrollIntoView(targets.chooseCard.ref, () => CodeMessage.CompletedScrollToPerform(), {
          block: "start",
          behavior: "auto",
        })
      )
    },
    CompletedScrollToPerform: ($) => $.model,
  },
  view: (h, model) =>
    Dialog(h, {
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => CodeMessage.SettledDialog({ open: true }),
        RequestedClose: () => CodeMessage.RequestedCloseDialog(),
        Settled: ({ open }) => CodeMessage.SettledDialog({ open }),
      },
      view: (dialog) =>
        h.div.class("rules-host").children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div.class("rules-backdrop")),
            dialog.viewport(h.div.class("rules-viewport")).children(
              dialog.popup(h.div.class("rules-popup")).children(
                h.header
                  .class("rules-head")
                  .children(
                    dialog
                      .close(h.button.class("rules-x"))
                      .attrs({ type: "button", "aria-label": "Close code drawer" })
                      .children("×"),
                    h.div.class("eyebrow").children("Turn · playTurn() · openTurn()"),
                    dialog.title(h.h2.class("rules-title")).children("Mutable combat loop, swappable handlers"),
                    dialog
                      .description(h.p.class("rules-lead"))
                      .children(
                        "playTurn() spends energy, mutates HP, and splices the hand in place. At Turn.chooseCard() and Turn.drawCard(), ForkScript suspends the running call stack so an interactive session can rewind any move and the Expectimax handler can fork every future in isolation."
                      ),
                    h.div.class("code-counts").children(counts.map((count) => h.code.key(count).children(count)))
                  ),
                Tabs(h, {
                  key: "code-tabs",
                  props: { value: model.tab, tabs: tabs.map(({ value }) => ({ value })) },
                  onEmit: { Selected: ({ value }) => CodeMessage.SelectedTab({ value }) },
                  view: (group) =>
                    group.root(h.div.class("code-tabs")).children(
                      group
                        .list(h.div.class("drawer-tabs").attr("aria-label", "Source excerpts"))
                        .children(
                          tabs.map(({ value, label }) =>
                            group
                              .tab({ element: h.button.key(value).attr("data-code-tab", value), value })
                              .children(label)
                          )
                        ),
                      tabs.map(({ value }) =>
                        group
                          .panel({ element: h.div.key(value).class("source-panel"), value })
                          ?.children(
                            jumps(h, value === "loop", model.activeTarget),
                            sourceLines(h, value === "loop", model.activeTarget)
                          )
                      )
                    ),
                }),
                h.footer
                  .class("rules-foot")
                  .children(
                    h.span.class("legend-perform").children("Turn.* pause yields to handler"),
                    h.span.class("legend-mutate").children("In-place mutation isolated per branch"),
                    dialog.close(h.button.class("action", "action-step")).attr("type", "button").children("Close")
                  )
              )
            )
          )
        ),
    }),
})
