import { Component, Head, Router, Subscription } from "@effect/ui"
import { HtmlHead } from "@effect/ui/html"
import { Effect, Predicate, Stream } from "effect"

import { Desk } from "#components/desk"
import { modeLabels } from "#components/desk-facts"
import { ForkflowWebMcp } from "#components/forkflow-webmcp"
import { Workflows } from "#domain/catalog"
import type { SessionId } from "#domain/flow"

import { AppCommandLayers, OpenSession, ReadSaveLink } from "./app-commands.ts"
import { AppMessage } from "./app-message.ts"
import { AppDef, firstOpening, initialModelOf } from "./app-state.ts"
import type { AppModel } from "./app-state.ts"
import { update } from "./app-update.ts"
import { webMcpStateAt } from "./app-webmcp.ts"
import { InitialWorkflowState } from "./queries/initial-workflow-state.ts"
import { AppRoute, saveTokenOf, searchOfRoute } from "./routes.ts"
import { DeskAudio, DeskInstrument } from "./services/desk-audio.ts"
import { DeskKeys } from "./services/desk-keys.ts"
import { FlowVm } from "./services/flow-vm.ts"
import { SaveLinks } from "./services/save-links.ts"

const titleOf = (model: AppModel): string =>
  Predicate.isTagged(model.route, "NotFound")
    ? "Not found · ForkFlow"
    : `${Workflows[model.workflowId].title} · ${modeLabels[model.mode]} · ForkFlow`

const saveHashChanges = Subscription.make(
  "save-hash",
  Stream.unwrap(
    Effect.gen(function* runSaveHashChanges() {
      const links = yield* SaveLinks

      return links.watchHash
    })
  ).pipe(Stream.map((hash) => AppMessage.ChangedSaveHash({ hash })))
)

const sessionLease = (sessionId: SessionId) =>
  Subscription.make("session-lease", sessionId, () =>
    Stream.unwrap(
      Effect.gen(function* runSessionLease() {
        const vm = yield* FlowVm

        return Stream.never.pipe(Stream.ensuring(vm.closeSession(sessionId)))
      })
    )
  )

export const AppNoDeps = AppDef.make({
  init: ($) => {
    const search = searchOfRoute($.props.route)
    const opening = firstOpening($.props.route)

    return $.set(initialModelOf($.props.route)).run(
      ...(opening === null
        ? []
        : [OpenSession.make({ workflowId: search.wf, token: saveTokenOf($.props.route), request: opening })]),
      ReadSaveLink.make()
    )
  },
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    saveHashChanges,
    ...(model.session === null ? [] : [sessionLease(model.session.sessionId)]),
  ],
  head: ({ model }) => [HtmlHead.lang("en"), Head.title(titleOf(model))],
  view: (h, model) =>
    h.div
      .class("app")
      .attrs({
        "data-route": model.route._tag,
        "data-mode": model.mode,
        "data-workflow": model.workflowId,
        "data-live": model.session === null ? "false" : "true",
      })
      .onMount(ForkflowWebMcp({ state: webMcpStateAt(model, h.queries.initial) }))
      .children(
        h.div
          .class("desk-host")
          .onMount(
            DeskAudio({
              muted: model.muted,
              frozen: model.freezes,
              wakes: model.wakes,
              verified: model.liveAudit?.sessionId ?? null,
            })
          )
          .children(
            h.div
              .class("key-host")
              .onMount(DeskKeys({}))
              .children(Desk(h, model, h.queries.initial))
          )
      ),
})

export const App = AppNoDeps.pipe(
  Component.provide([...AppCommandLayers, InitialWorkflowState.layer, DeskInstrument.layer])
)
