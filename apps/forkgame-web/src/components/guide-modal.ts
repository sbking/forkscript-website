import { Dialog } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"
import { Function } from "effect"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import { PaintSwatch } from "./level-editor.ts"

const elements = [
  ["@", "Brass pawn"],
  ["G", "Emerald vault seal"],
  ["B", "Iron crate"],
  [">", "Ruby beam"],
  ["S", "Pressure plate"],
  ["D", "Vault door"],
  ["C", "Cracked flagstone"],
  ["X", "Pit"],
  ["patrol", "Clockwork sentinel"],
] as const

const commands = [
  ["G", "Ghost Trails", "preview futures"],
  ["F", "Show Path", "shortest route"],
  ["H", "Step Hint", "next best move"],
  ["L", "Seal Turn", "portable link"],
] as const

const controls = [
  ["Z", "Undo"],
  ["⇧Z", "Redo"],
  ["Space", "Wait"],
  ["R", "Restart"],
] as const

export const GuideModal = (h: Html.H<AppMessage>, open: boolean) =>
  Dialog(h, {
    key: "guide-modal",
    props: { open },
    onEmit: {
      RequestedOpen: Function.constUndefined,
      RequestedClose: () => Messages.ClosedGuide(),
      Settled: Function.constUndefined,
    },
    view: (dialog) =>
      h.div
        .class("seal-host")
        .children(
          dialog
            .portal(h.div)
            ?.children(
              dialog.backdrop(h.div.class("seal-backdrop")),
              dialog
                .viewport(h.div.class("seal-viewport"))
                .children(
                  dialog
                    .popup(h.div.class("seal-popup", "guide-popup"))
                    .children(
                      h.div.class("label", "modal-head").children(h.span("CHAMBER GUIDE")),
                      dialog.title(h.h2.class("seal-title")).children("Playing & branching timelines"),
                      h.h3("Board Elements"),
                      h.div
                        .class("guide-elements")
                        .children(
                          elements.map(([symbol, name]) =>
                            h.div
                              .key(symbol)
                              .children(
                                h.canvas.attr("aria-hidden", "true").onMount(PaintSwatch({ symbol })),
                                h.span(name)
                              )
                          )
                        ),
                      h.h3("Branching & Foresight"),
                      dialog
                        .description(h.p.class("seal-lede"))
                        .children("Every move stays live here — rewind and branch without losing earlier paths"),
                      h.div
                        .class("guide-commands")
                        .children(
                          commands.map(([key, title, detail]) =>
                            h.div.key(key).children(h.kbd(key), h.b(title), h.span(detail))
                          )
                        ),
                      h.h3("Controls"),
                      h.p
                        .class("seal-lede")
                        .children(
                          h.span
                            .class("for-keys")
                            .children("WASD or arrows to move · click an adjacent tile · click the pawn to wait"),
                          h.span
                            .class("for-touch")
                            .children("Tap a tile, swipe, or use the pad below · tap the pawn to wait")
                        ),
                      h.div
                        .class("guide-controls")
                        .children(controls.map(([key, title]) => h.span.key(key).children(h.kbd(key), title))),
                      h.div
                        .class("ed-actions")
                        .children(
                          h.button
                            .class("key", "primary")
                            .attrs({ type: "button", "aria-keyshortcuts": "I" })
                            .on("click", Messages.RequestedOpenCodeModal())
                            .children("Inspect Code (I)"),
                          dialog.close(h.button.class("key")).attr("type", "button").children("Close (Esc)")
                        )
                    )
                )
            )
        ),
  })
