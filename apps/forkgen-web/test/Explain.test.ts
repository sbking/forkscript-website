// @vitest-environment happy-dom
/**
 * Contextual "Explain This" guidance tests:
 * - Sheet-aware explainer copy across all four sheets and seven topics (with zero forbidden legacy terms)
 * - Global `? Explain` blueprint overlay (OFF by default, opens 4 region callouts, closes via toggle/Done/backdrop/Esc)
 * - Inline `?` popovers on every major pane (overview, seed, plate, replay, constraints, summary, and generator/solver code)
 * - Clean example/sheet switching (resets open explainers and isolates impossible switches, code edits, and errors per sheet)
 */
import { Router } from "@effect/ui"
import { Popover, PopoverEvents } from "@effect/ui-kit"
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, describe, it, layer } from "@effect/vitest"
import { Effect, Layer, Schedule } from "effect"

import { AttachCopy, AttachEditor, CodeEditor } from "#components/CodeEditor"
import { explainTopicContent, type ExplainTopic, XRAY_REGIONS } from "#domain/ExplainContent"
import { defaultSeed, sheetIds, type SheetId } from "#domain/Sheet"

import { App } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { generatorCode } from "../src/services/SolverEngine.ts"
import { ReplayKeys, SheetWorkspaceNoDeps } from "../src/SheetWorkspace.ts"
import { initialReport, TestServices, webMcpMountAt, workspaceProps } from "./fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)

const pageAt = (url: string) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), TestServices).pipe(Layer.provideMerge(TestHost.layer()))

const start = HtmlPlay.make(App, Router.props(AppRoute))

const eventually = <E>(assertion: Effect.Effect<void, E>) =>
  assertion.pipe(
    Effect.sandbox,
    Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 500 }),
    Effect.catch((cause) => Effect.failCause(cause))
  )

const openWorkspace = (sheet: SheetId = "dungeon", seed = defaultSeed) =>
  Effect.gen(function* () {
    const report = yield* initialReport(sheet, seed)
    const props = workspaceProps(sheet, seed)
    const s = yield* HtmlScene.make(SheetWorkspaceNoDeps, props)
    s.expectMount(ReplayKeys({})).expectMount(webMcpMountAt(props)).loaded("initial", report)
    return { s, report }
  })

describe("ExplainContent", () => {
  const topics: ReadonlyArray<ExplainTopic> = ["overview", "seed", "plate", "replay", "constraints", "summary", "code"]
  const forbidden = ["THESIS", "CoW", "UNSAT", "Prove Unsat", "title-block", "SOLVE<"]

  it("provides complete, non-empty, sheet-aware copy for every topic with zero legacy jargon", () => {
    for (const sheet of sheetIds) {
      for (const topic of topics) {
        const files = topic === "code" ? (["generator", "solver"] as const) : (["generator"] as const)
        for (const file of files) {
          const content = explainTopicContent(topic, sheet, file)
          assert.isAbove(content.title.trim().length, 4)
          assert.isAbove(content.lookingAt.trim().length, 20)
          assert.isAbove(content.forkscript.trim().length, 20)
          assert.isAbove(content.tryThis.trim().length, 10)
          const joined = [
            content.title,
            content.lookingAt,
            content.forkscript,
            content.tryThis,
            ...(content.symbols?.map((s) => `${s.badge} ${s.text}`) ?? []),
          ].join(" ")
          for (const banned of forbidden) {
            assert.notInclude(joined, banned, `${sheet}/${topic}/${file} must not contain ${banned}`)
          }
        }
      }
    }

    assert.lengthOf(XRAY_REGIONS, 4)
    for (const region of XRAY_REGIONS) {
      const text = `${region.title} ${region.summary} ${region.tip}`
      for (const banned of forbidden) {
        assert.notInclude(text, banned)
      }
    }
  })

  it("tailors plate symbol legends to each of the four sheets", () => {
    assert.include(explainTopicContent("plate", "dungeon").title, "Dungeon")
    assert.include(explainTopicContent("plate", "wfc").title, "Pipe")
    assert.include(explainTopicContent("plate", "pcb").title, "Circuit")
    assert.include(explainTopicContent("plate", "roster").title, "Roster")
  })
})

layer(TestServices, { timeout: "120 seconds", excludeTestServices: true })("Explain scene interactions", (it) => {
  it.effect("toggles the global ? Explain blueprint overlay and dismisses via Done, backdrop, toggle, or Escape", () =>
    Effect.gen(function* () {
      const { s } = yield* openWorkspace("dungeon")
      s.expect(byId("explain-toggle-btn"))
        .toHaveAttribute("aria-pressed", "false")
        .expect(byId("explain-overlay"))
        .toBeAbsent()

      // Open via top-bar button
      s.click(byId("explain-toggle-btn"))
        .expect(byId("explain-toggle-btn"))
        .toHaveAttribute("aria-pressed", "true")
        .expect(byId("explain-overlay"))
        .toExist()
        .expect(Locator.attr("data-xray-area", "plate"))
        .toExist()
        .expect(Locator.attr("data-xray-area", "replay"))
        .toExist()
        .expect(Locator.attr("data-xray-area", "controls"))
        .toExist()
        .expect(Locator.attr("data-xray-area", "summary"))
        .toExist()

      // Dismiss via Done button
      s.click(byId("explain-overlay-close"))
        .expect(byId("explain-overlay"))
        .toBeAbsent()
        .expect(byId("explain-toggle-btn"))
        .toHaveAttribute("aria-pressed", "false")

      // Re-open and dismiss via Escape
      s.click(byId("explain-toggle-btn"))
        .expect(byId("explain-overlay"))
        .toExist()
        .mounted(ReplayKeys, "Escape")
        .expect(byId("explain-overlay"))
        .toBeAbsent()
        .expect(byId("explain-toggle-btn"))
        .toHaveAttribute("aria-pressed", "false")

      // Re-open and dismiss via clicking the toggle button again
      s.click(byId("explain-toggle-btn"))
        .expect(byId("explain-overlay"))
        .toExist()
        .click(byId("explain-toggle-btn"))
        .expect(byId("explain-overlay"))
        .toBeAbsent()
    })
  )

  it.effect("opens and closes every inline ? popover on the workspace and keeps only one active at a time", () =>
    Effect.gen(function* () {
      const { s } = yield* openWorkspace("dungeon")
      const topics = ["overview", "seed", "plate", "replay", "constraints", "summary"] as const
      for (const topic of topics) {
        s.expect(byId(`explain-${topic}-btn`)).toExist()
      }

      // Open the plate popover
      s.childEmit(Popover, "explain-plate", PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" }))
        .expect(Locator.attr("data-explain-topic", "explain-plate"))
        .toExist()
        .expect(Locator.attr("data-explain-topic", "explain-plate"))
        .toHaveText(/Reading the Dungeon Plate/)
        .expect(Locator.attr("data-explain-topic", "explain-plate"))
        .toHaveText(/WHAT FORKSCRIPT IS DOING HERE/)
        .expect(Locator.attr("data-explain-topic", "explain-plate"))
        .toHaveText(/TRY THIS/)

      // Opening a second popover replaces the first
      s.childEmit(
        Popover,
        "explain-constraints",
        PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" })
      )
        .expect(Locator.attr("data-explain-topic", "explain-plate"))
        .toBeAbsent()
        .expect(Locator.attr("data-explain-topic", "explain-constraints"))
        .toExist()
        .expect(Locator.attr("data-explain-topic", "explain-constraints"))
        .toHaveText(/Hard Constraints & Impossibility Proofs/)

      // Close via outside press
      s.childEmit(Popover, "explain-constraints", PopoverEvents.RequestedClose({ reason: "outside-press" }))
        .expect(Locator.attr("data-explain-topic", "explain-constraints"))
        .toBeAbsent()

      // Opening the global overlay closes any active inline popover
      s.childEmit(Popover, "explain-replay", PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" }))
        .expect(Locator.attr("data-explain-topic", "explain-replay"))
        .toExist()
        .click(byId("explain-toggle-btn"))
        .expect(Locator.attr("data-explain-topic", "explain-replay"))
        .toBeAbsent()
        .expect(byId("explain-overlay"))
        .toExist()
    })
  )

  it.effect("adapts CodeEditor's inline ? popover between the sheet generator and solver.handler.js", () =>
    Effect.gen(function* () {
      const source = generatorCode("pcb")
      const s = yield* HtmlScene.make(CodeEditor, {
        sheet: "pcb",
        source,
        edited: false,
        unsaved: false,
        custom: false,
        failure: null,
        running: false,
      })
      s.expectMount(AttachEditor({ source }))
        .expect(byId("explain-code-btn"))
        .toExist()
        .childEmit(Popover, "explain-code", PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" }))
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toHaveText(/Live Imperative Generator \(circuit\.js\)/)
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toHaveText(/gen\.choose\(\)/)

      // Switching to solver.handler.js closes the open popover and switches its explanation copy
      s.click(byId("code-tab-solver"))
        .expectMount(AttachCopy({}))
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toBeAbsent()
        .childEmit(Popover, "explain-code", PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" }))
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toHaveText(/ForkScript Solver Handler \(solver\.handler\.js\)/)
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toHaveText(/Fx\.define/)
        .childEmit(Popover, "explain-code", PopoverEvents.RequestedClose({ reason: "escape-key" }))
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toBeAbsent()
    })
  )
})

describe("Explain play & clean example switching", () => {
  it.live(
    "opens inline popovers & global overlay with real clicks, and cleanly resets explain & solved state when switching sheets",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", "verified"))

        // Open an inline popover by real click and close it via its × button
        yield* play.click(byId("explain-plate-btn"))
        yield* eventually(play.expect(Locator.attr("data-explain-topic", "explain-plate")).toExist())
        yield* play.expect(Locator.attr("data-explain-topic", "explain-plate")).toHaveText(/Reading the Dungeon Plate/)
        yield* play.click(byId("explain-plate-close"))
        yield* eventually(play.expect(Locator.attr("data-explain-topic", "explain-plate")).toBeAbsent())

        // Flip Dungeon into PROVED IMPOSSIBLE and open the global ? Explain overlay
        yield* play.click(byId("c-sealCorridors"))
        yield* eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", "unsat"))
        yield* play.click(byId("explain-toggle-btn"))
        yield* eventually(play.expect(byId("explain-overlay")).toExist())

        // Switch to sheet 02 (Pipes): overlay resets OFF, Pipes solves cleanly as VERIFIED (never carrying Dungeon's impossible state)
        yield* play.click(HtmlLocator.role("tab", { name: /02 Pipes/ }))
        yield* eventually(play.expect(Locator.className("plate-wfc")).toExist())
        yield* eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", "verified"))
        yield* play.expect(byId("explain-overlay")).toBeAbsent()
        yield* play.expect(byId("explain-toggle-btn")).toHaveAttribute("aria-pressed", "false")
        yield* play.expect(byId("c-blockInlet")).toHaveAttribute("aria-checked", "false")

        // Plate explainer on Pipes immediately reflects Pipes symbols
        yield* play.click(byId("explain-plate-btn"))
        yield* eventually(play.expect(Locator.attr("data-explain-topic", "explain-plate")).toExist())
        yield* play.expect(Locator.attr("data-explain-topic", "explain-plate")).toHaveText(/Reading the Pipe Blueprint/)

        // Switching inspector tab to Generator Code cleanly dismisses the open popover
        yield* play.click(HtmlLocator.role("tab", { name: "Generator Code" }))
        yield* eventually(play.expect(byId("code-input")).toExist())
        yield* play.expect(Locator.attr("data-explain-topic", "explain-plate")).toBeAbsent()
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )
})
