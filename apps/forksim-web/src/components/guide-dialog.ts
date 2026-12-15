import { Dialog, Tabs } from "@effect/ui-kit"
import { Schema } from "effect"
import { constUndefined } from "effect/Function"

import { domainMeta } from "#domain/domains"
import { explainCopyFor } from "#domain/guide-content"

import { AppMessage, ExplainTopicSchema } from "../app-message.ts"
import { domainOf, panelOf } from "../app-state.ts"
import type { AppModel } from "../app-state.ts"
import type { H } from "./view-format.ts"

const topics = ExplainTopicSchema.literals.map((value) => ({ value }))

const isTopic = Schema.is(ExplainTopicSchema)

const GuideTopics = (h: H, model: AppModel) => {
  const domain = domainOf(model)
  const context = { domain, panel: panelOf(model, domain), paramValue: model.params[domain] }

  return Tabs(h, {
    key: "guide-topics",
    props: { value: model.activeExplain ?? "gate", tabs: topics, activateOnFocus: true },
    onEmit: { Selected: ({ value }) => (isTopic(value) ? AppMessage.SelectedGuideTopic({ topic: value }) : undefined) },
    view: (tabs) =>
      tabs.root(h.div.class("guide-content")).children(
        tabs
          .list(h.div.class("guide-tabs").attr("aria-label", "Guide topics"))
          .children(
            topics.map(({ value }) =>
              tabs
                .tab({ element: h.button.key(value).attr("data-topic", value), value })
                .children(explainCopyFor(value, context).label)
            )
          ),
        topics.map(({ value }) => {
          const copy = explainCopyFor(value, context)

          return tabs
            .panel({ element: h.section.key(value).class("lesson").attr("data-lesson", value), value })
            ?.children(
              h.h3.children(copy.title),
              h.p.children(copy.whatYouSee),
              h.h4.children("Inside the simulation"),
              h.p.children(copy.forkScriptRole),
              h.div.class("experiment").children(h.h4.children("Try this"), h.p.children(copy.tryThis))
            )
        })
      ),
  })
}

export const GuideDialog = (h: H, model: AppModel) =>
  Dialog(h, {
    key: "guide",
    props: { open: model.explainMode || model.activeExplain !== null, modal: true },
    onEmit: {
      RequestedOpen: () => AppMessage.ToggledExplainMode(),
      RequestedClose: () => AppMessage.DismissedExplain(),
      Settled: constUndefined,
    },
    view: (dialog) =>
      h.span
        .class("dialog-host")
        .children(
          dialog
            .trigger(h.button.class("key", "key-ghost").attrs({ id: "open-guide", type: "button" }))
            .children("Guide"),
          dialog
            .portal(h.div.class("dialog-portal"))
            ?.children(
              dialog.backdrop(h.div.class("dialog-backdrop")),
              dialog
                .viewport(h.div.class("dialog-viewport"))
                .children(
                  dialog
                    .popup(h.div.class("dialog-popup", "guide-dialog"))
                    .children(
                      h.div
                        .class("dialog-head")
                        .children(
                          dialog.title(h.h2.class("dialog-title")).children("Wind Tunnel Guide"),
                          dialog.close(h.button.class("key", "key-ghost").attr("id", "close-guide")).children("Close")
                        ),
                      dialog.description(h.p.class("guide-domain")).children(domainMeta[domainOf(model)].title),
                      GuideTopics(h, model)
                    )
                )
            )
        ),
  })
