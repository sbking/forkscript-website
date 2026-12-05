import { UiSchema } from "@effect/ui"
import { Dialog } from "@effect/ui-kit"
import { Html, HtmlCommand } from "@effect/ui/html"
import { Schema } from "effect"

import { playTurnTypeScript } from "../guest/deck.guest.bundle.ts"
import { CodeText, lineAccent } from "./CodeHighlight.ts"

/** The landmarks the rules dialog's jump buttons scroll to: both `Turn` pauses and the `Fx.use` binding. */
export const PerformTarget = Schema.Literals(["chooseCard", "drawCard", "handlers"])
export type PerformTarget = typeof PerformTarget.Type

export const RulesDialogMessage = UiSchema.TaggedEnum({
  RequestedCloseDialog: {},
  RequestedJumpToPerform: { target: PerformTarget },
  SettledDialog: { open: Schema.Boolean },
  CompletedScrollToPerform: {},
})
export type RulesDialogMessage = typeof RulesDialogMessage.Type

export const RulesDialogEvents = UiSchema.TaggedEnum({ RequestedClose: {} })
export type RulesDialogEvents = typeof RulesDialogEvents.Type

export const RulesDialogProps = Schema.Struct({ open: Schema.Boolean })
export type RulesDialogProps = typeof RulesDialogProps.Type

const RulesDialogDef = Html.component({
  name: "RulesDialog",
  props: RulesDialogProps,
  model: Schema.Struct({
    /** Whether the visitor already picked a jump target during this open cycle, so `Settled` won't override it. */
    jumped: Schema.Boolean,
    /** Which jump button is currently highlighted in the callout bar. */
    activeTarget: PerformTarget,
  }),
  message: RulesDialogMessage,
  events: RulesDialogEvents,
  restore: false,
})

/** The engine's source lines, numbered from `const Turn = Fx.define<{ ... }>("Turn")`. */
export const rulesLines: ReadonlyArray<string> = playTurnTypeScript.split("\n")

/** How many times the engine's source names a thing: `undoMove(`, `Turn.chooseCard(`, `structuredClone(`. */
export const occurrences = (needle: string): number => playTurnTypeScript.split(needle).length - 1

/** The index of each landmark line in `rulesLines`, and the ref that names it on screen. */
export const performLines: { readonly [K in PerformTarget]: number } = {
  chooseCard: rulesLines.findIndex((line) => line.includes("Turn.chooseCard(")),
  drawCard: rulesLines.findIndex((line) => line.includes("Turn.drawCard(")),
  handlers: rulesLines.findIndex((line) => line.includes("Fx.use(")),
}
const targetLabels: { readonly [K in PerformTarget]: string } = {
  chooseCard: "Turn.chooseCard",
  drawCard: "Turn.drawCard",
  handlers: "Fx.use",
}
const performRefs = {
  chooseCard: Html.ref("RulesChooseCardLine", "span"),
  drawCard: Html.ref("RulesDrawCardLine", "span"),
  handlers: Html.ref("RulesHandlersLine", "span"),
} as const

const scrollTo = (target: PerformTarget) =>
  HtmlCommand.scrollIntoView(performRefs[target], () => RulesDialogMessage.CompletedScrollToPerform(), {
    block: "center",
    behavior: "auto",
  })

const refFor = (index: number) =>
  index === performLines.chooseCard
    ? performRefs.chooseCard
    : index === performLines.drawCard
      ? performRefs.drawCard
      : index === performLines.handlers
        ? performRefs.handlers
        : undefined

const turnPauseCount = occurrences("Turn.chooseCard(") + occurrences("Turn.drawCard(")

/**
 * The rules, as ForkScript runs them: `Turn`, `playTurn`, and `openTurn` exactly as written in `deck.guest.ts`,
 * syntax-highlighted, in a modal `@effect/ui-kit` Dialog. The counts at the top are read from that same source text.
 * Opening it scrolls to `Turn.chooseCard`, and the header's jump buttons scroll to either pause or `Fx.use`.
 */
export const RulesDialog = RulesDialogDef.make({
  init: () => ({ jumped: false, activeTarget: "chooseCard" }),
  update: {
    RequestedCloseDialog: ($) =>
      $.evolve({ jumped: false, activeTarget: "chooseCard" }).emit(RulesDialogEvents.RequestedClose()),
    RequestedJumpToPerform: ($, { target }) => $.evolve({ jumped: true, activeTarget: target }).run(scrollTo(target)),
    SettledDialog: ($, { open }) =>
      open
        ? $.model.jumped
          ? $.model
          : $.evolve({ activeTarget: "chooseCard" }).run(scrollTo("chooseCard"))
        : $.evolve({ jumped: false, activeTarget: "chooseCard" }),
    CompletedScrollToPerform: ($) => $.model,
  },
  view: (h, model) =>
    Dialog(h, {
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => RulesDialogMessage.RequestedCloseDialog(),
        Settled: ({ open }) => RulesDialogMessage.SettledDialog({ open }),
      },
      view: (dialog) =>
        h.div.class("rules-host").children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div.class("rules-backdrop")),
            dialog.viewport(h.div.class("rules-viewport")).children(
              dialog.popup(h.div.class("rules-popup")).children(
                h.header.class("rules-head").children(
                  dialog
                    .close(h.button.class("rules-x"))
                    .attrs({ type: "button", "aria-label": "Close the rules" })
                    .children(h.span.attr("aria-hidden", "true").children("×")),
                  h.div
                    .class("eyebrow")
                    .children(
                      h.code.class("ident").children("Turn"),
                      " · ",
                      h.code.class("ident").children("playTurn()"),
                      " · ",
                      h.code.class("ident").children("openTurn()")
                    ),
                  dialog.title(h.h2.class("rules-title")).children("The mutable combat engine"),
                  dialog
                    .description(h.p.class("rules-lede"))
                    .children(
                      h.code.class("ident").children("Turn"),
                      " declares the two pauses with ",
                      h.code.class("ident").children("Fx.define()"),
                      ". ",
                      h.code.class("ident").children("playTurn()"),
                      " spends energy, splices the hand, and deals damage directly in place; ",
                      h.code.class("ident").children("openTurn()"),
                      " attaches an ",
                      h.code.class("ident").children("Fx.handler"),
                      " via ",
                      h.code.class("ident").children("Fx.use()"),
                      " so ForkScript can branch and resume copies of any pause."
                    ),
                  h.dl
                    .class("rules-counts")
                    .children(
                      h.div.children(
                        h.dt.children(h.code.class("ident").children("undoMove()")),
                        h.dd.class("tabular").children(String(occurrences("undoMove(")))
                      ),
                      h.div.children(
                        h.dt.children(h.code.class("ident").children("structuredClone()")),
                        h.dd.class("tabular").children(String(occurrences("structuredClone(")))
                      ),
                      h.div.children(
                        h.dt.children(h.code.class("ident").children("Turn"), " pauses"),
                        h.dd.class("tabular").children(String(turnPauseCount))
                      ),
                      h.div.children(h.dt("lines"), h.dd.class("tabular").children(String(rulesLines.length)))
                    ),
                  h.div
                    .class("rules-callout")
                    .attr("aria-label", "Where ForkScript pauses and attaches its handler")
                    .children(
                      h.span.class("callout-label").children("Jump to"),
                      (["drawCard", "chooseCard", "handlers"] as const).map((target) =>
                        h.button
                          .key(`jump-${target}`)
                          .class("jump-btn", model.activeTarget === target && "on")
                          .attrs({
                            type: "button",
                            "data-target": target,
                            "aria-current": model.activeTarget === target ? "location" : undefined,
                          })
                          .on("click", RulesDialogMessage.RequestedJumpToPerform({ target }))
                          .children(
                            h.span.class("jump-line", "tabular").children(`L${performLines[target] + 1}`),
                            ` · ${targetLabels[target]}`
                          )
                      )
                    )
                ),
                h.pre
                  .class("rules-code")
                  .attr("tabindex", "0")
                  .attr("aria-label", "Turn effect and playTurn source")
                  .children(
                    h.code.children(
                      rulesLines.map((line, index) => {
                        const element = h.span.key(`line-${index}`).class("code-line", lineAccent(line) ?? false)
                        const ref = refFor(index)
                        return (ref === undefined ? element : element.ref(ref)).children(
                          h.span
                            .class("code-no")
                            .attr("aria-hidden", "true")
                            .children(String(index + 1)),
                          CodeText(h, line)
                        )
                      })
                    )
                  ),
                h.footer
                  .class("rules-foot")
                  .children(
                    h.span.class("legend-perform").children("Turn.* pause: yields to the solver"),
                    h.span.class("legend-mutate").children("in-place mutation (no undo code needed)"),
                    dialog.close(h.button.class("brass-btn")).attr("type", "button").children("Close")
                  )
              )
            )
          )
        ),
    }),
})
