import { Router } from "@effect/ui"
import { Popover, PopoverEvents } from "@effect/ui-kit"
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, describe, it as test, layer } from "@effect/vitest"
import { Effect, Layer } from "effect"

import { AttachCopy, AttachEditor, FollowLine, CodeEditor } from "#components/code-drawer"
import { PlateReadout } from "#components/plate-controls"
import { explainTopicContent, XRAY_REGIONS } from "#domain/explain-content"
import type { ExplainTopic } from "#domain/explain-content"
import { defaultSeed, sheetIds } from "#domain/sheet"
import type { SheetId } from "#domain/sheet"

import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { PlotterAudio } from "../src/services/plotter-audio.ts"
import { generatorCode } from "../src/services/solver-engine.ts"
import { ReplayKeys, SheetWorkspaceNoDeps } from "../src/sheet-workspace.ts"
import { eventually, initialReport, TestServices, webMcpMountAt, workspaceProps } from "./fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)

const pageAt = (url: string) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), TestServices).pipe(Layer.provideMerge(TestHost.layer()))

const start = HtmlPlay.make(App, Router.props(AppRoute))

const openWorkspace = (sheet: SheetId = "dungeon", seed = defaultSeed) =>
  Effect.gen(function* runOpenWorkspace() {
    const report = yield* initialReport(sheet, seed)
    const props = workspaceProps(sheet, seed)
    const s = yield* HtmlScene.make(SheetWorkspaceNoDeps, props)
    s.expectMount(ReplayKeys({}))
      .expectMount(PlotterAudio({ muted: false, status: "solving", trace: "", position: -1 }))
      .expectMount(webMcpMountAt(props))
      .loaded("initial", report)
      .expectMount(PlateReadout({}))

    return { s, report }
  })

describe("ExplainContent", () => {
  const topics: readonly ExplainTopic[] = ["overview", "seed", "plate", "replay", "constraints", "summary", "code"]
  const forbidden = ["THESIS", "CoW", "UNSAT", "Prove Unsat", "title-block", "SOLVE<"]

  test("provides complete, non-empty, sheet-aware copy for every topic with zero legacy jargon", () => {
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

  test("tailors plate symbol legends to each of the four sheets", () => {
    assert.include(explainTopicContent("plate", "dungeon").title, "Dungeon")
    assert.include(explainTopicContent("plate", "wfc").title, "Pipe")
    assert.include(explainTopicContent("plate", "pcb").title, "Circuit")
    assert.include(explainTopicContent("plate", "roster").title, "Roster")
  })
})

layer(TestServices, { timeout: "120 seconds", excludeTestServices: true })("Explain scene interactions", (it) => {
  it.effect("toggles the global ? Explain blueprint overlay and dismisses via Done, backdrop, toggle, or Escape", () =>
    Effect.gen(function* checkTogglesTheGlobalExplainBlueprintOverlay() {
      const { s } = yield* openWorkspace("dungeon")
      s.expect(byId("explain-toggle-btn"))
        .toHaveAttribute("aria-pressed", "false")
        .expect(byId("explain-overlay"))
        .toBeAbsent()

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

      s.click(byId("explain-overlay-close"))
        .expect(byId("explain-overlay"))
        .toBeAbsent()
        .expect(byId("explain-toggle-btn"))
        .toHaveAttribute("aria-pressed", "false")

      s.click(byId("explain-toggle-btn"))
        .expect(byId("explain-overlay"))
        .toExist()
        .mounted(ReplayKeys, "Escape")
        .expect(byId("explain-overlay"))
        .toBeAbsent()
        .expect(byId("explain-toggle-btn"))
        .toHaveAttribute("aria-pressed", "false")

      s.click(byId("explain-toggle-btn"))
        .expect(byId("explain-overlay"))
        .toExist()
        .click(byId("explain-toggle-btn"))
        .expect(byId("explain-overlay"))
        .toBeAbsent()
    })
  )

  it.effect("offers all six topics inside the keyboard guide and opens one at a time", () =>
    Effect.gen(function* checkOpensAndClosesEveryInlinePopover() {
      const { s } = yield* openWorkspace("dungeon")
      const topics = ["overview", "seed", "plate", "replay", "constraints", "summary"] as const

      s.expect(Locator.className("explain-btn")).toBeAbsent().mounted(ReplayKeys, "?")

      for (const topic of topics) {
        s.expect(Locator.inside(byId("explain-overlay"), byId(`explain-${topic}-btn`))).toExist()
      }

      s.childEmit(Popover, "explain-plate", PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" }))
        .expect(Locator.attr("data-explain-topic", "explain-plate"))
        .toExist()
        .expect(Locator.attr("data-explain-topic", "explain-plate"))
        .toHaveText(/Reading the Dungeon Plate/u)
        .expect(Locator.attr("data-explain-topic", "explain-plate"))
        .toHaveText(/WHAT FORKSCRIPT IS DOING HERE/u)
        .expect(Locator.attr("data-explain-topic", "explain-plate"))
        .toHaveText(/TRY THIS/u)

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
        .toHaveText(/Hard Constraints & Impossibility Proofs/u)

      s.childEmit(Popover, "explain-constraints", PopoverEvents.RequestedClose({ reason: "outside-press" }))
        .expect(Locator.attr("data-explain-topic", "explain-constraints"))
        .toBeAbsent()

      s.childEmit(Popover, "explain-replay", PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" }))
        .expect(Locator.attr("data-explain-topic", "explain-replay"))
        .toExist()
        .click(byId("explain-toggle-btn"))
        .expect(Locator.attr("data-explain-topic", "explain-replay"))
        .toBeAbsent()
        .expect(byId("explain-overlay"))
        .toBeAbsent()
    })
  )

  it.effect("adapts the Explain link between the sheet generator and solver.handler.js", () =>
    Effect.gen(function* checkAdaptsCodeEditorSInlinePopoverBetween() {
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

      s.expectMount(FollowLine({ file: "generator", line: null }))
        .expectMount(AttachCopy({}))
        .expectMount(AttachEditor({ source }))
        .expect(byId("explain-code-btn"))
        .toHaveText("Explain")
        .childEmit(Popover, "explain-code", PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" }))
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toHaveText(/Live Imperative Generator \(circuit\.js\)/u)
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toHaveText(/gen\.choose\(\)/u)

      s.click(byId("code-tab-solver"))
        .expectMount(AttachCopy({}))
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toBeAbsent()
        .childEmit(Popover, "explain-code", PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" }))
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toHaveText(/ForkScript Solver Handler \(solver\.handler\.js\)/u)
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toHaveText(/Fx\.define/u)
        .childEmit(Popover, "explain-code", PopoverEvents.RequestedClose({ reason: "escape-key" }))
        .expect(Locator.attr("data-explain-topic", "explain-code"))
        .toBeAbsent()
    })
  )
})

describe("Explain play & clean example switching", () => {
  test.live("opens guide topics with real clicks and resets the guide and solution when switching sheets", () =>
    Effect.gen(function* checkOpensInlinePopoversGlobalOverlayWith() {
      const play = yield* start
      yield* eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", "verified"))

      yield* play.click(byId("explain-toggle-btn"))
      yield* eventually(play.expect(byId("explain-plate-btn")).toExist())
      yield* play.click(byId("explain-plate-btn"))
      yield* eventually(play.expect(Locator.attr("data-explain-topic", "explain-plate")).toExist())
      yield* play.expect(Locator.attr("data-explain-topic", "explain-plate")).toHaveText(/Reading the Dungeon Plate/u)
      yield* play.click(byId("explain-plate-close"))
      yield* eventually(play.expect(Locator.attr("data-explain-topic", "explain-plate")).toBeAbsent())

      yield* play.click(byId("explain-overlay-close"))
      yield* play.click(byId("c-sealCorridors"))
      yield* eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", "unsat"))
      yield* play.click(byId("explain-toggle-btn"))
      yield* eventually(play.expect(byId("explain-overlay")).toExist())

      yield* play.click(HtmlLocator.role("tab", { name: /02 Pipes/u }))
      yield* eventually(play.expect(Locator.className("plate-wfc")).toExist())
      yield* eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", "verified"))
      yield* play.expect(byId("explain-overlay")).toBeAbsent()
      yield* play.expect(byId("explain-toggle-btn")).toHaveAttribute("aria-pressed", "false")
      yield* play.expect(byId("c-blockInlet")).toHaveAttribute("aria-checked", "false")

      yield* play.click(byId("explain-toggle-btn"))
      yield* eventually(play.expect(byId("explain-plate-btn")).toExist())
      yield* play.click(byId("explain-plate-btn"))
      yield* eventually(play.expect(Locator.attr("data-explain-topic", "explain-plate")).toExist())
      yield* play.expect(Locator.attr("data-explain-topic", "explain-plate")).toHaveText(/Reading the Pipe Blueprint/u)

      yield* play.click(byId("explain-overlay-close"))
      yield* play.click(HtmlLocator.role("tab", { name: "Code" }))
      yield* eventually(play.expect(byId("code-input")).toExist())
      yield* play.expect(Locator.attr("data-explain-topic", "explain-plate")).toBeAbsent()
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )
})
