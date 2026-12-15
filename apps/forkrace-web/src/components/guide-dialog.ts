import { Dialog } from "@effect/ui-kit"
import { Function } from "effect"

import { guideItem, guideItems, guideLead } from "#domain/guide"

import { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { Icon } from "./icons.ts"
import type { H } from "./view.ts"

const guideIcon = { wall: "outcome", code: "code", timeline: "bus" } as const

export const GuideDialog = (h: H, model: AppModel) =>
  Dialog(h, {
    key: "guide",
    props: { open: model.guideOpen, modal: true },
    onEmit: {
      RequestedOpen: () => AppMessage.OpenedGuide({ topic: null }),
      RequestedClose: () => AppMessage.ClosedGuide(),
      Settled: Function.constUndefined,
    },
    view: (dialog) =>
      h.div.class("dialog-host", "guide-host").children(
        dialog
          .trigger(h.button.class("key", "guide-key").attrs({ id: "guide", type: "button", "aria-label": "? Guide" }))
          .children(h.span.class("help-mark").children("?"), h.span.class("wide-label").children(" Guide")),
        dialog.portal(h.div.class("dialog-portal"))?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog-popup", "guide-popup")).children(
              h.div
                .class("dialog-head")
                .children(
                  dialog.title(h.h2.class("dialog-title")).children("How ForkRace Works"),
                  dialog.close(h.button.class("key").attr("id", "close-guide")).children("Close")
                ),
              h.div.class("dialog-body").children(
                dialog.description(h.p.class("guide-lead")).children(guideLead),
                guideItems.map((item) =>
                  h.section
                    .key(item.id)
                    .class(
                      "guide-item",
                      model.guideTopic !== null && guideItem(model.guideTopic).id === item.id && "is-focused"
                    )
                    .children(
                      Icon(h, guideIcon[item.id]),
                      h.div.children(h.h3.children(item.title), h.p.children(item.text))
                    )
                )
              ),
              h.footer.class("dialog-foot").children(
                "Built on ForkScript, an independent, MIT-licensed fork of ",
                h.a
                  .attrs({
                    href: "https://github.com/anomalyco/psychoscript",
                    target: "_blank",
                    rel: "noopener noreferrer",
                  })
                  .children("PsychoScript"),
                "."
              )
            )
          )
        )
      ),
  })
