import { Component, Router } from "@effect/ui"
import { HtmlHead, HtmlSubscription } from "@effect/ui/html"

import { CodeView } from "#components/code-view"
import { DecisionTreeView } from "#components/decision-tree-view"
import { GuideModal } from "#components/guide-modal"
import { StateDock } from "#components/state-dock"
import { SwimlaneView } from "#components/swimlane-view"
import { MobileTabs, TopBar } from "#components/top-bar"
import { VerdictStrip } from "#components/verdict-strip"
import { InitialCheck } from "#queries/initial-check"
import { ForkCheckWebMcp, snapshotOf } from "#webmcp/forkcheck-webmcp"

import { commandLayers } from "./app-commands.ts"
import { Messages } from "./app-message.ts"
import { AppDef, readStudio, start } from "./app-state.ts"
import { update } from "./app-update.ts"
import { AppRoute } from "./routes.ts"

const view = AppDef.view((h, model) => {
  const studio = readStudio(model, h.queries.initial)
  const { search, trace } = studio
  const tab = search.code ? "code" : search.tab

  return h.div
    .class("studio")
    .attrs({
      "data-tab": tab,
      "data-variant": search.variant,
      "data-model": search.model,
      "data-busy": String(studio.busy),
      "data-step": String(trace.index + 1),
      "data-terminal": trace.spine?.terminal.kind ?? "none",
    })
    .onMount(ForkCheckWebMcp({ state: snapshotOf(studio) }))
    .children(
      TopBar(h, studio),
      VerdictStrip(h, studio),
      MobileTabs(h, studio),
      h.main
        .class("stage")
        .children(SwimlaneView(h, studio), search.code ? CodeView(h, studio) : DecisionTreeView(h, studio)),
      StateDock(h, studio),
      model.guide !== null && GuideModal(h, studio),
      model.notice !== null && h.div.class("notice").attr("role", "alert").children(model.notice)
    )
})

export const AppNoDeps = AppDef.make({
  init: ($) => start($.props.route),
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => Messages.ChangedRoute({ route })),
    HtmlSubscription.onDocument(
      "keydown",
      (event) => {
        const blocked =
          model.guide !== null ||
          event.modal ||
          event.editable ||
          event.composing ||
          event.defaultPrevented ||
          event.ctrl ||
          event.alt ||
          event.meta

        const arrow = event.key === "ArrowRight" || event.key === "ArrowLeft"

        return arrow && !blocked ? Messages.MovedStep({ delta: event.key === "ArrowRight" ? 1 : -1 }) : undefined
      },
      { preventDefault: true }
    ),
  ],
  head: () => [HtmlHead.lang("en")],
  view,
})

export const App = AppNoDeps.pipe(Component.provide([...commandLayers, InitialCheck.layer]))
