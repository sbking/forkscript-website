import { Component, Router } from "@effect/ui"
import { TooltipProvider } from "@effect/ui-kit"
import { HtmlHead, HtmlSubscription } from "@effect/ui/html"
import { Predicate } from "effect"
import { AsyncResult } from "effect/reactivity"

import { CodeDrawer } from "#components/code-drawer"
import { ExplainPanel } from "#components/explain-content"
import { InstrumentBay } from "#components/instrument-bay"
import { TableArena } from "#components/table-arena"
import { TopRail } from "#components/top-rail"
import { puzzleOf } from "#domain/puzzles"
import { silentScore } from "#domain/sound-score"
import { activeNode } from "#domain/timeline"
import { InitialPuzzleState } from "#queries/initial-puzzle-state"

import { analysisOf, tableSnapshot } from "./app-analysis.ts"
import { AppCommandLayers, OpenSession } from "./app-commands.ts"
import { keyMessage } from "./app-keys.ts"
import { Messages } from "./app-message.ts"
import { AppDef, firstRequest, root } from "./app-state.ts"
import { update } from "./app-update.ts"
import { AppRoutes, searchOfRoute } from "./routes.ts"
import { ForkDeckWebMcp } from "./webmcp/forkdeck-webmcp.ts"

const appView = AppDef.view((h, model) => {
  const result = h.queries.initial
  const initial = AsyncResult.isSuccess(result) && result.value.puzzleId === model.puzzleId ? result.value : undefined
  const puzzle = puzzleOf(model.puzzleId)
  const view = model.timeline === null ? initial?.root : activeNode(model.timeline).view
  const failed = AsyncResult.isFailure(result)
  const snapshot = tableSnapshot(model, initial, failed)
  const missing = Predicate.isTagged(model.route, "NotFound")
  const analysis = view === undefined ? undefined : analysisOf(model, initial, view)

  return TooltipProvider(h, {
    props: {},
    view: () =>
      h.div
        .class("app")
        .attrs({
          "data-route": missing ? "NotFound" : "Table",
          "data-mode": model.mode,
          "data-live": String(model.timeline !== null),
          "data-puzzle": model.puzzleId,
          "data-explain": model.explainAll ? "all" : (model.explainTopic ?? "off"),
        })
        .onMount(ForkDeckWebMcp({ snapshot }))
        .children(
          TopRail(h, model),
          missing &&
            h.div.class("missing").children(
              "That route isn't on the table — Exact Lethal is dealt below.",
              h.button
                .attrs({ type: "button" })
                .on("click", Messages.RequestedPuzzle({ puzzleId: "brass-warden" }))
                .children("Return to table")
            ),
          (model.explainAll || model.explainTopic !== null) &&
            ExplainPanel(h, model.explainTopic, Messages.ClosedExplain()),
          model.notice !== null && h.p.class("notice").attr("role", "alert").children(model.notice),
          h.main.class("stage").children(
            view !== undefined && analysis !== undefined
              ? [
                  TableArena(h, model, puzzle, view, analysis),
                  InstrumentBay(h, model, view, analysis, puzzle.blindDraw),
                ]
              : h.p
                  .class("notice")
                  .attr("role", "status")
                  .children(failed ? "ForkScript couldn't deal this puzzle." : "Dealing the turn…")
          ),
          CodeDrawer(h, {
            key: "inspect",
            props: { open: model.rulesOpen },
            onEmit: { RequestedClose: () => Messages.RequestedCloseRules() },
          })
        ),
  })
})

export const AppNoDeps = AppDef.make({
  init: ($) => {
    const search = searchOfRoute($.props.route)
    const opening = firstRequest

    return $.set({
      route: $.props.route,
      puzzleId: search.puzzle,
      mode: search.mode,
      objective: search.objective,
      timeline: null,
      trailEnd: root,
      requestSeq: firstRequest,
      opening,
      hovering: null,
      focused: null,
      stepping: false,
      steppingBySolver: false,
      assisted: {},
      solves: {},
      solving: null,
      proving: null,
      line: 0,
      plan: null,
      autoPlay: false,
      autoSeq: 0,
      tab: "lines",
      rulesOpen: false,
      tip: null,
      tipPinned: false,
      pile: "draw",
      solved: {},
      notice: null,
      playFx: null,
      fxSeq: 0,
      sound: true,
      sfx: silentScore,
      explainAll: false,
      explainTopic: null,
    }).run(OpenSession.make({ puzzleId: search.puzzle, request: opening }))
  },
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoutes, model.route, (route) => Messages.ChangedRoute({ route })),
    HtmlSubscription.onDocument("keydown", (event) => keyMessage(model, event), { preventDefault: true }),
  ],
  head: () => [HtmlHead.lang("en")],
  view: appView,
})

export const App = AppNoDeps.pipe(Component.provide([...AppCommandLayers, InitialPuzzleState.layer]))
