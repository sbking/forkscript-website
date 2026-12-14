import { Command, Component, Head, Router } from "@effect/ui"
import { Html, HtmlHead } from "@effect/ui/html"
import { Predicate, Record, Schema } from "effect"

import { defaultConstraints, sheets } from "#domain/sheet"
import type { Constraints, SheetId } from "#domain/sheet"
import { generatorCode } from "#domain/solver-source"
import { InitialSolve } from "#queries/initial-solve"

import { AppMessage } from "./app-message.ts"
import type { StudioRoute } from "./routes.ts"
import { AppRoute, studioOf, studioRoute } from "./routes.ts"
import {
  Brand,
  DemosLink,
  defaultViewPrefs,
  demosHref,
  SheetWorkspaceCommandLayers,
  SheetWorkspaceNoDeps,
  ViewPrefsSchema,
} from "./sheet-workspace.ts"
import { ForkgenWebMcpHub } from "./webmcp/forkgen-webmcp.ts"

const navigate = (route: StudioRoute) => Router.push(AppRoute, route).pipe(Command.asNoop)

export const AppPropsSchema = Schema.Struct({ route: AppRoute })

export type AppProps = typeof AppPropsSchema.Type

export const AppModelSchema = Schema.Struct({
  route: AppRoute,
  muted: Schema.Boolean,
  toggles: Schema.Record(Schema.String, Schema.Boolean),
  drafts: Schema.Record(Schema.String, Schema.String),
  ran: Schema.Record(Schema.String, Schema.String),

  view: ViewPrefsSchema,
})

export type AppModel = typeof AppModelSchema.Type

const AppDef = Html.component({
  name: "App",
  props: AppPropsSchema,
  model: AppModelSchema,
  message: AppMessage,
})

export const constraintsOf = (model: AppModel, sheet: SheetId): Constraints => {
  const prefix = `${sheet}:`

  const moved = Object.entries(model.toggles)
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, value]) => [key.slice(prefix.length), value] as const)

  return { ...defaultConstraints(sheet), ...Object.fromEntries(moved) }
}

export const draftOf = (model: AppModel, sheet: SheetId): string => model.drafts[sheet] ?? generatorCode(sheet)

const sheetOf = (model: AppModel): SheetId => studioOf(model.route).sheet

const update = {
  ToggledSoundWorkspace: AppDef.update("ToggledSoundWorkspace", ($) => $.evolve({ muted: !$.model.muted })),
  ChangedRoute: AppDef.update("ChangedRoute", ($, { route }) => $.evolve({ route })),
  ClickedHome: AppDef.update("ClickedHome", ($) =>
    $.set($.model).run(navigate(studioRoute({ sheet: "dungeon", seed: studioOf($.model.route).seed, tab: "spec" })))
  ),
  ClickedDemosLink: AppDef.update("ClickedDemosLink", ($) =>
    $.set($.model).run(Router.Load.make({ href: demosHref }).pipe(Command.asNoop))
  ),
  ToggledConstraintWorkspace: AppDef.update("ToggledConstraintWorkspace", ($, { checked, key }) =>
    $.evolve({ toggles: (toggles) => ({ ...toggles, [`${sheetOf($.model)}:${key}`]: checked }) })
  ),
  EditedCodeWorkspace: AppDef.update("EditedCodeWorkspace", ($, { source }) =>
    $.evolve({ drafts: (drafts) => ({ ...drafts, [sheetOf($.model)]: source }) })
  ),
  RanCodeWorkspace: AppDef.update("RanCodeWorkspace", ($, { source }) =>
    $.evolve({ ran: (ran) => ({ ...ran, [sheetOf($.model)]: source }) })
  ),
  ResetCodeWorkspace: AppDef.update("ResetCodeWorkspace", ($) =>
    $.evolve({ drafts: Record.remove(sheetOf($.model)), ran: Record.remove(sheetOf($.model)) })
  ),
  AdjustedViewWorkspace: AppDef.update("AdjustedViewWorkspace", ($, { view }) => $.evolve({ view })),

  LeftWorkspace: AppDef.update("LeftWorkspace", ($, { constraints, view }) => {
    const sheet = sheetOf($.model)
    const prefix = `${sheet}:`
    const others = Object.entries($.model.toggles).filter(([key]) => !key.startsWith(prefix))
    const own = Object.entries(constraints).map(([key, value]) => [`${prefix}${key}`, value] as const)

    return $.evolve({ toggles: () => Object.fromEntries([...others, ...own]), view: () => view })
  }),
}

type RootMessage = typeof AppMessage.Type

type H = Html.H<RootMessage>

const NotFound = (h: H) =>
  h.div
    .class("app", "is-missing")
    .attrs({ "data-route": "NotFound" })
    .children(
      h.header
        .class("topbar")
        .children(DemosLink(h, AppMessage.ClickedDemosLink()), Brand(h, AppMessage.ClickedHome())),
      h.main
        .class("desk", "missing")
        .children(
          h.section
            .class("plate-wrap", "not-found")
            .children(
              h.p.class("plate-stamp", "mono").children("SHEET 404 · DRAWING NOT FOUND"),
              h.h1("This drawing sheet is not in the cabinet."),
              h.button
                .class("btn", "primary")
                .attrs({ type: "button", id: "home" })
                .on("click", AppMessage.ClickedHome())
                .children("Open 01 · Lock-and-Key Dungeon")
            )
        )
    )

const appView = AppDef.view((h, model) => {
  if (Predicate.isTagged(model.route, "NotFound")) {
    return NotFound(h)
  }

  const view = studioOf(model.route)

  return SheetWorkspaceNoDeps(h, {
    key: `${view.sheet}:${view.seed}`,
    props: {
      sheet: view.sheet,
      seed: view.seed,
      tab: view.tab,
      initialConstraints: constraintsOf(model, view.sheet),
      draft: draftOf(model, view.sheet),
      code: model.ran[view.sheet] ?? null,
      initialView: model.view,
      muted: model.muted,
    },
    onEmit: {
      ToggledSound: () => AppMessage.ToggledSoundWorkspace(),
      ToggledConstraint: ({ checked, key }) => AppMessage.ToggledConstraintWorkspace({ key, checked }),
      EditedCode: ({ source }) => AppMessage.EditedCodeWorkspace({ source }),
      RanCode: ({ source }) => AppMessage.RanCodeWorkspace({ source }),
      ResetCode: () => AppMessage.ResetCodeWorkspace(),
      AdjustedView: ({ view: nextView }) => AppMessage.AdjustedViewWorkspace({ view: nextView }),
      Left: ({ constraints, view: nextView }) => AppMessage.LeftWorkspace({ constraints, view: nextView }),
    },
  })
})

const titleOf = (model: AppModel): string => {
  if (Predicate.isTagged(model.route, "NotFound")) {
    return "Not found · Forkgen"
  }

  const view = studioOf(model.route)

  return `${sheets[view.sheet].number} ${sheets[view.sheet].title} · seed ${view.seed} · Forkgen`
}

export const AppNoDeps = AppDef.make({
  init: ($) => ({ route: $.props.route, toggles: {}, drafts: {}, ran: {}, view: defaultViewPrefs, muted: false }),
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: ({ model }) => [HtmlHead.lang("en"), Head.title(titleOf(model))],
  view: appView,
})

export const AppCommandLayers = SheetWorkspaceCommandLayers

export const App = AppNoDeps.pipe(Component.provide([...AppCommandLayers, InitialSolve.layer, ForkgenWebMcpHub.layer]))
