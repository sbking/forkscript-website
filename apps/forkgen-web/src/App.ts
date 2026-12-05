/**
 * Forkgen: four procedural generators written as plain imperative code, solved by a ForkScript handler. Every
 * `g.choose` forks the generator mid-stack into copy-on-write worlds; every `g.fail` aborts its world, which rewinds
 * every write the generator made. The page draws each sheet as a blueprint plate, replays the search step by step,
 * maps where it fought (the conflict heatmap), and proves the impossible sheets impossible by exhausting every world.
 *
 * The root holds the route and what outlives one seed: each sheet's code drafts, and the constraint and view switches
 * the last workspace left (the ones it showed as it navigated away), which a new workspace starts from. Each route's sheet and seed is a `SheetWorkspace` keyed
 * `${sheet}:${seed}` that owns its own switches, plate and replay, so all of them are saved with the history entry and
 * come back together on Back and Forward without another solve.
 */
import { Command, Component, Head, Router } from "@effect/ui"
import { Html, HtmlHead } from "@effect/ui/html"
import { Record, Schema } from "effect"

import { type Constraints, defaultConstraints, type SheetId, sheets } from "#domain/Sheet"
import { InitialSolve } from "#queries/InitialSolve"

import { AppMessage } from "./AppMessage.ts"
import { AppRoute, studioOf, studioRoute } from "./routes.ts"
import { generatorCode } from "./services/SolverEngine.ts"
import {
  Brand,
  DemosLink,
  defaultViewPrefs,
  demosHref,
  SheetWorkspaceCommandLayers,
  SheetWorkspaceNoDeps,
  ViewPrefs,
} from "./SheetWorkspace.ts"
import { ForkgenWebMcpHub } from "./webmcp/forkgen-webmcp.ts"

const navigate = (route: AppRoute) => Router.push(AppRoute, route).pipe(Command.asNoop)

/** The root's props: the route the Router reads. */
export const AppProps = Schema.Struct({ route: AppRoute })
export type AppProps = typeof AppProps.Type

export const AppModel = Schema.Struct({
  route: AppRoute,
  /** The constraint switches the user last moved, by `sheet:key`: a new workspace starts from them. */
  toggles: Schema.Record(Schema.String, Schema.Boolean),
  /** Each sheet's edited generator, by sheet. */
  drafts: Schema.Record(Schema.String, Schema.String),
  /** The generator each sheet solves with once the user ran an edit, by sheet. */
  ran: Schema.Record(Schema.String, Schema.String),
  /** The view switches the last workspace left: the next one starts from them. */
  view: ViewPrefs,
})
export type AppModel = typeof AppModel.Type

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
})

/** The constraints a new workspace on `sheet` starts from: its defaults, with the switches the user last moved. */
export const constraintsOf = (model: AppModel, sheet: SheetId): Constraints => {
  const prefix = `${sheet}:`
  const moved = Object.entries(model.toggles)
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, value]) => [key.slice(prefix.length), value] as const)
  return { ...defaultConstraints(sheet), ...Object.fromEntries(moved) }
}

/** The code a sheet's Generator Code tab shows: the user's draft, or the sheet's own generator. */
export const draftOf = (model: AppModel, sheet: SheetId): string => model.drafts[sheet] ?? generatorCode(sheet)

/** The sheet the route shows: the workspace's events are about it. */
const sheetOf = (model: AppModel): SheetId => studioOf(model.route).sheet

const update = {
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
  // A workspace navigating away hands over the switches it shows, so the next seed starts from them, even after Back
  // brought back an older workspace whose switches differ from the ones last moved elsewhere.
  LeftWorkspace: AppDef.update("LeftWorkspace", ($, { constraints, view }) => {
    const sheet = sheetOf($.model)
    const prefix = `${sheet}:`
    const others = Object.entries($.model.toggles).filter(([key]) => !key.startsWith(prefix))
    const own = Object.entries(constraints).map(([key, value]) => [`${prefix}${key}`, value] as const)
    return $.evolve({ toggles: () => Object.fromEntries([...others, ...own]), view: () => view })
  }),
}

type H = Html.H<AppMessage>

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
              h.p.class("plate-stamp", "mono").children("SHEET 404 · NO SUCH DRAWING"),
              h.h1("This sheet isn't in the drawer."),
              h.button
                .class("btn", "primary")
                .attrs({ type: "button", id: "home" })
                .on("click", AppMessage.ClickedHome())
                .children("Open sheet 01 · Dungeon")
            )
        )
    )

const appView = AppDef.view((h, model) => {
  if (model.route._tag === "NotFound") return NotFound(h)
  const view = studioOf(model.route)
  return SheetWorkspaceNoDeps(h, {
    // One workspace per sheet and seed: a new seed mounts a fresh one, and Back mounts the saved one.
    key: `${view.sheet}:${view.seed}`,
    props: {
      sheet: view.sheet,
      seed: view.seed,
      tab: view.tab,
      initialConstraints: constraintsOf(model, view.sheet),
      draft: draftOf(model, view.sheet),
      code: model.ran[view.sheet] ?? null,
      initialView: model.view,
    },
    onEmit: {
      ToggledConstraint: ({ checked, key }) => AppMessage.ToggledConstraintWorkspace({ key, checked }),
      EditedCode: ({ source }) => AppMessage.EditedCodeWorkspace({ source }),
      RanCode: ({ source }) => AppMessage.RanCodeWorkspace({ source }),
      ResetCode: () => AppMessage.ResetCodeWorkspace(),
      AdjustedView: ({ view }) => AppMessage.AdjustedViewWorkspace({ view }),
      Left: ({ constraints, view }) => AppMessage.LeftWorkspace({ constraints, view }),
    },
  })
})

const titleOf = (model: AppModel): string => {
  if (model.route._tag === "NotFound") return "Not found · Forkgen"
  const view = studioOf(model.route)
  return `${sheets[view.sheet].number} ${sheets[view.sheet].title} · seed ${view.seed} · Forkgen`
}

export const AppNoDeps = AppDef.make({
  init: ($) => ({ route: $.props.route, toggles: {}, drafts: {}, ran: {}, view: defaultViewPrefs }),
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: ({ model }) => [HtmlHead.lang("en"), Head.title(titleOf(model))],
  view: appView,
})

/** Every Command Layer the App provides. */
export const AppCommandLayers = SheetWorkspaceCommandLayers

/** Forkgen with its Commands and query; the platform (the Router and the `SolverClient`) comes from the entry. */
export const App = AppNoDeps.pipe(Component.provide([...AppCommandLayers, InitialSolve.layer, ForkgenWebMcpHub.layer]))
