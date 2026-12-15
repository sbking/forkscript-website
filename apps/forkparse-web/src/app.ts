import { Component, Head, Router } from "@effect/ui"
import { HtmlHead } from "@effect/ui/html"
import { Predicate } from "effect"

import { Atlas } from "#components/masthead"
import type { H } from "#components/plate-format"
import { specimenMeta } from "#domain/specimens"
import { Parses } from "#queries/parse-run"
import { AtlasAudio, AtlasInstrument } from "#services/atlas-audio"
import { forkparseSnapshotOf } from "#webmcp/forkparse-snapshot"
import { ForkparseWebMcp } from "#webmcp/forkparse-webmcp"

import { AppMessage } from "./app-message.ts"
import { AppDef, initialModel, searchOf, shownOf, statusOf, tabOf } from "./app-state.ts"
import type { AppModel, AppQueries } from "./app-state.ts"
import { update } from "./app-update.ts"
import { AppRoute } from "./routes.ts"

export const webMcpSnapshotOf = (model: AppModel, queries: AppQueries) => {
  const { plate, specimen } = searchOf(model.route)
  const shown = shownOf(queries, specimen)

  return forkparseSnapshotOf({
    specimen,
    plate: tabOf(plate),
    states: model.states,
    precedenceBase: model.precedenceBase,
    redosBase: model.redosBase,
    draft: model.drafts[specimen],
    run: shown.run,
    failure: shown.failure,
    waiting: shown.waiting,
    status: statusOf(shown),
    reading: model.reading,
    compare: model.compare,
    brackets: model.brackets,
    step: model.step,
    guideOpen: model.engineOpen,
  })
}

const NotFound = (h: H) =>
  h.main
    .class("not-found")
    .children(
      h.p.class("micro").children("ERROR 404 · NO SUCH PLATE"),
      h.h1.children("Nothing here"),
      h.p.children("This address does not match any plate in the atlas."),
      h.a.attrs({ href: AppRoute.Atlas.href(), id: "home-link" }).children("Return to ForkParse")
    )

export const soundOf = (model: AppModel, queries: AppQueries) => {
  const { specimen } = searchOf(model.route)
  const shown = shownOf(queries, specimen)
  const settled = model.edited && !shown.waiting && shown.failure === null && shown.run !== null

  return { muted: model.muted, specimen, settled: settled ? model.revision : null }
}

export const AppNoDeps = AppDef.make({
  init: ({ props }) => initialModel(props.route),
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: ({ model }) => [
    Head.title(
      Predicate.isTagged(model.route, "NotFound")
        ? "Not found · ForkParse"
        : `${specimenMeta[searchOf(model.route).specimen].tab.slice(3)} · ForkParse`
    ),
    HtmlHead.lang("en"),
  ],
  view: (h, model) => {
    const shell = h.div.class("page").attr("id", "app-shell")

    return Predicate.isTagged(model.route, "NotFound")
      ? shell.children(NotFound(h))
      : shell.onMount(ForkparseWebMcp({ snapshot: webMcpSnapshotOf(model, h.queries) })).children(
          h.div
            .class("atlas-host")
            .onMount(AtlasAudio(soundOf(model, h.queries)))
            .children(Atlas(h, model, h.queries))
        )
  },
})

export const App = AppNoDeps.pipe(Component.provide([Parses.layer, AtlasInstrument.layer]))
