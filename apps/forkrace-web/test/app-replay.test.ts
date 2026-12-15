import { Router } from "@effect/ui"
import { Dialog, Tabs } from "@effect/ui-kit"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Predicate } from "effect"

import { CodeReel } from "#components/code-reel"
import { LivePrEditor } from "#components/live-pr-editor"
import { bundledSource } from "#domain/bundled-source"
import { ForkraceWebMcp } from "#webmcp/forkrace-web-mcp"

import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { PrecomputedEngine, routerAt } from "./fixtures.ts"
import { LeavePanel, leftPanel } from "./ui-fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)

const tapeTab = (tape: string) => Locator.inside(Locator.className("tape-tabs"), Locator.attr("data-tape", tape))

const camera = (id: string) => Locator.attr("data-camera", id)

const session = (flush: TestHost.Flush) =>
  Effect.gen(function* captureSession() {
    const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
    yield* p.expect(byId("schedule-tally")).toHaveText("6 timings")
    yield* p.click(camera("CAM 01"))
    yield* p.expect(camera("CAM 01")).toHaveAttribute("aria-pressed", "true")
    yield* p.click(byId("step-first"))
    yield* p.expect(byId("timecode")).toHaveText(/t00 \/ 09/u)
    yield* p.click(byId("fixed"))
    yield* p.expect(Locator.className("proof")).toHaveText(/Invariant holds/u)
    yield* p.click(byId("edit-live"))
    yield* p.type(byId("pr-source"), `${bundledSource.checkout.fixed}\n// a note`)
    yield* p.expect(byId("dirty-badge")).toHaveText("Unsaved")
    yield* p.click(tapeTab("search"))
    yield* p.mounted(LeavePanel, leftPanel("checkout"))
    yield* p.expect(byId("dirty-badge")).toHaveText("Original")
    const router = yield* Router.Router
    yield* router.back
    yield* p.expect(byId("dirty-badge")).toHaveText("Unsaved")
    const log = p.root.log()

    const events = TestHost.formatTimeline(log).replaceAll(/#\d+/gu, "#").split("\n")

    return {
      log,
      timeline: events.filter((event) => !event.includes(" QueryChanged")).join("\n"),
      queries: events.filter((event) => event.includes(" QueryChanged")).join("\n"),
    }
  }).pipe(Effect.scoped, Effect.provide(routerAt("/", { flush })))

it.layer(PrecomputedEngine)("Session replay", (layered) => {
  layered.effect("preserves event order within both the view and query logs under different render schedules", () =>
    Effect.gen(function* verifyLogOrder() {
      const { timeline, queries } = yield* session("queued")
      assert.match(timeline, /\(dom click\)/u)

      for (const flush of ["first", "last", { seed: 1 }, { seed: 2 }] as const) {
        const result = yield* session(flush)
        assert.strictEqual(result.timeline, timeline, JSON.stringify(flush))
        assert.strictEqual(result.queries, queries, JSON.stringify(flush))
      }
    })
  )

  layered.effect("replays every instance's messages from the log to the same Models, Commands and events", () =>
    Effect.gen(function* verifyReplay() {
      const { log } = yield* session("last")
      const mounted = log.filter((entry) => Predicate.isTagged(entry, "Mounted"))

      const pathsOf = (component: (typeof mounted)[number]["component"] | typeof Dialog | typeof Tabs) =>
        mounted.filter((entry) => entry.component === component).map((entry) => entry.path)

      const replays = [
        ...pathsOf(App).map((path) => Story.fromLog(App, log, { path })),
        ...pathsOf(LivePrEditor).map((path) => Story.fromLog(LivePrEditor, log, { path })),
        ...pathsOf(CodeReel).map((path) => Story.fromLog(CodeReel, log, { path })),

        ...pathsOf(Tabs).map((path) => Story.fromLog(Tabs, log, { path })),
        ...pathsOf(Dialog).map((path) => Story.fromLog(Dialog, log, { path })),
        ...pathsOf(ForkraceWebMcp).map((path) => Story.fromLog(ForkraceWebMcp, log, { path })),
      ]

      assert.sameMembers(
        replays.map((replay) => replay.path),
        mounted.map((entry) => entry.path)
      )
      assert.include(
        replays.map((replay) => replay.path),
        "/App"
      )
      assert.isAbove(pathsOf(LivePrEditor).length, 0)
      assert.isAbove(pathsOf(CodeReel).length, 0)
      assert.lengthOf(pathsOf(ForkraceWebMcp), 1)

      for (const replay of replays) {
        assert.isUndefined(replay.divergence, replay.path)
      }
    })
  )
})
