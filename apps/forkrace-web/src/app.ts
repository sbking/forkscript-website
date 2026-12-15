import { Component, Head, Router, Subscription } from "@effect/ui"
import { Tabs } from "@effect/ui-kit"
import { HtmlHead } from "@effect/ui/html"
import { Effect, Predicate, Stream } from "effect"

import { CodeBench } from "#components/code-bench"
import { ComparePanel } from "#components/compare-panel"
import { DemosLink } from "#components/demos-link"
import { EngineDialog } from "#components/engine-dialog"
import { GuideDialog } from "#components/guide-dialog"
import { BrandMark, Icon } from "#components/icons"
import { OutcomeWall } from "#components/outcome-wall"
import { PacketBusDeck } from "#components/packet-bus-deck"
import type { H } from "#components/view"
import { comparisonOf } from "#domain/comparison"
import { playbackOf } from "#domain/playback"
import { scenarioIds, scenarioMeta } from "#domain/scenario-catalog"
import { Race } from "#queries/race"
import { Bench, BenchAudio } from "#services/bench-audio"
import { ForkraceWebMcp } from "#webmcp/forkrace-web-mcp"
import { webMcpStateOf } from "#webmcp/project-state"

import { AppMessage } from "./app-message.ts"
import { AppDef, fixedRequestOf, initialModel, premiseText, requestOf, shownOf } from "./app-state.ts"
import type { AppModel, AppQueries } from "./app-state.ts"
import { update } from "./app-update.ts"
import { AppRoute, searchOf } from "./routes.ts"

export const STEP_MILLIS = 650

const tabs = scenarioIds.map((value) => ({ value }))

const ModeSwitch = (h: H, model: AppModel) => {
  const { pr, tape } = searchOf(model.route)
  const { comparing, edits } = model

  return h.div
    .class("mode-switch")
    .attrs({ role: "group", "aria-label": "Handler mode" })
    .children(
      h.button
        .class("mode", "broken-mode")
        .attrs({ type: "button", id: "broken", "aria-pressed": !comparing && pr === "buggy" ? "true" : "false" })
        .on("click", AppMessage.ClickedRebreakPr())
        .children(
          h.span.class("status-light"),
          "Broken",
          edits[tape].buggy !== null && h.span.class("edit-dot").attr("title", "Saved edit").children("•")
        ),
      h.button
        .class("mode", "compare-mode")
        .attrs({ type: "button", id: "compare-fix", "aria-pressed": comparing ? "true" : "false" })
        .on("click", AppMessage.ClickedCompare())
        .children(Icon(h, "compare"), "Compare Fix"),
      h.button
        .class("mode", "fixed-mode")
        .attrs({ type: "button", id: "fixed", "aria-pressed": !comparing && pr === "fixed" ? "true" : "false" })
        .on("click", AppMessage.ClickedApplyFix())
        .children(
          h.span.class("status-light"),
          "Fixed",
          edits[tape].fixed !== null && h.span.class("edit-dot").attr("title", "Saved edit").children("•")
        )
    )
}

const Summary = (h: H, model: AppModel) => {
  const { pr, tape } = searchOf(model.route)
  const meta = scenarioMeta[tape]

  return h.div.class("case").children(
    h.div.class("case-heading").children(h.h1.children(meta.title), h.span.class("pr-id").children(`PR #${meta.pr}`)),
    h.p
      .class("premise")
      .id("premise")
      .children(model.comparing ? meta.premise : premiseText(tape, pr, model.edits[tape][pr] !== null)),
    ModeSwitch(h, model)
  )
}

const Workbench = AppDef.fragment((h, model: AppModel, queries: AppQueries) => {
  const { tape, pr } = searchOf(model.route)
  const shown = shownOf(queries.race, requestOf(model))
  const proof = shownOf(queries.fixed, fixedRequestOf(model))
  const report = shown.run?.report ?? null
  const playback = report === null ? null : playbackOf(report, model)

  const pair =
    model.comparing && report !== null && proof.run !== null
      ? comparisonOf(report, proof.run.report, model.scheduleKey)
      : null

  const verified = model.comparing ? proof.run?.report : report

  const proven =
    verified !== null &&
    verified !== undefined &&
    !verified.truncated &&
    !verified.capped &&
    verified.incidents === 0 &&
    (model.comparing || pr === "fixed" || shown.run?.edited === true)

  const safe = report !== null && !report.capped && !report.truncated && report.incidents === 0

  return Tabs(h, {
    key: "tapes",
    props: { value: tape, tabs },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedTapeTab({ value }) },
    view: (tapes) =>
      tapes
        .root(
          h.div
            .class("workbench")
            .attrs({ id: "console", "data-tape": tape, "data-pr": pr, "data-mode": model.comparing ? "compare" : pr })
        )
        .children(
          h.header.class("bar").children(
            DemosLink(h, AppMessage.ClickedDemosLink()),
            h.div
              .class("brand")
              .children(
                BrandMark(h),
                h.span.class("wordmark").children("ForkRace"),
                h.span.class("brand-by").children("ForkScript")
              ),
            h.nav
              .class("scenarios")
              .children(
                tapes
                  .list(h.div.class("tape-tabs").attr("aria-label", "Scenarios"))
                  .children(
                    scenarioIds.map((id) =>
                      tapes
                        .tab({ element: h.button.key(id).attr("data-tape", id), value: id })
                        .children(
                          h.span.class("tape-num").children(scenarioMeta[id].number),
                          " ",
                          h.span.class("tape-name").children(scenarioMeta[id].name)
                        )
                    )
                  )
              ),
            h.div.class("bar-tools").children(
              h.button
                .class("key", "sound-key")
                .attrs({ type: "button", id: "sound", "aria-pressed": model.muted ? "false" : "true" })
                .on("click", AppMessage.ToggledSound())
                .children(Icon(h, model.muted ? "muted" : "sound"), model.muted ? "Muted" : "Sound"),
              EngineDialog(h, model.engineOpen, report, pair?.broken ?? playback, pair),
              GuideDialog(h, model)
            )
          ),
          h.p
            .class("premise-strip")
            .id("forkscript-premise")
            .children(
              h.strong.children("ForkScript"),
              " explores every legal ",
              h.code.children("async/await"),
              " interleaving of two concurrent calls so race conditions surface before merge."
            ),
          h.main
            .id("main")
            .onMount(
              BenchAudio({
                muted: model.muted,
                schedule: `${tape}-${pr}-${playback?.scheduleKey ?? ""}`,
                tick: playback?.tick ?? -1,
                fault: playback?.event?.kind === "fault",
                proven,
              })
            )
            .children(
              scenarioIds.map((id) =>
                tapes
                  .panel({ element: h.div.class("scenario").key(id), value: id })
                  ?.children(
                    id === tape && [
                      Summary(h, model),
                      model.comparing
                        ? ComparePanel(h, shown, proof, pair)
                        : h.div
                            .class("stage")
                            .children(
                              CodeBench(h, model, shown, playback),
                              OutcomeWall(h, shown, playback),
                              report !== null &&
                                playback !== null &&
                                PacketBusDeck(h, report, playback, model.playing, safe)
                            ),
                    ]
                  )
              )
            )
        ),
  })
})

const NotFound = (h: H) =>
  h.main
    .class("not-found")
    .children(
      BrandMark(h),
      h.p.class("nf-code").children("404 · No Signal"),
      h.h1.children("Nothing on this channel"),
      h.p.children("That route does not match any ForkRace scenario."),
      h.a.class("key").attrs({ href: AppRoute.Lab.href(), id: "home-link" }).children("Return to ForkRace")
    )

export const AppNoDeps = AppDef.make({
  init: ($) => initialModel($.props.route),
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    model.playing &&
      Subscription.make("replay", model.tick ?? -1, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(`${STEP_MILLIS} millis`), AppMessage.Ticked()))
      ),
  ],
  head: ({ model }) => [
    Head.title(
      Predicate.isTagged(model.route, "NotFound")
        ? "Not Found · ForkRace"
        : `${scenarioMeta[searchOf(model.route).tape].name} · ForkRace`
    ),
    HtmlHead.lang("en"),
  ],
  view: (h, model) =>
    h.div
      .class("page")
      .id("app-shell")
      .children(
        Predicate.isTagged(model.route, "NotFound") ? NotFound(h) : Workbench(h, model, h.queries),
        ForkraceWebMcp(h, {
          key: "webmcp",
          props: webMcpStateOf(model, h.queries),
          onEmit: { RequestedMessage: ({ message }) => message },
        })
      ),
})

export const App = AppNoDeps.pipe(Component.provide([Race.layer, Bench.layer]))
