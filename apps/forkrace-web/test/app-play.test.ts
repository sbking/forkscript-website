import { Router } from "@effect/ui"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"

import { AdoptRequested } from "#components/live-pr-editor"
import { bundledSource } from "#domain/bundled-source"
import { RegisterForkraceTools } from "#webmcp/forkrace-web-mcp"

import { AppMessage } from "../src/app-message.ts"
import { App, STEP_MILLIS } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { appAt } from "./fixtures.ts"
import { LeavePanel, leftPanel } from "./ui-fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)

const tapeTab = (tape: string) => Locator.inside(Locator.className("tape-tabs"), Locator.attr("data-tape", tape))

const play = HtmlPlay.make(App, Router.props(AppRoute))

layer(appAt("/"), { buildPerTest: true })("App as a Play", (it) => {
  it.effect("goes back and forward through the fix and the tapes, as the browser's buttons do", () =>
    Effect.gen(function* navigationHistory() {
      const p = yield* play
      const router = yield* Router.Router
      yield* p.expect(byId("schedule-tally")).toHaveText("6 timings")
      yield* p.click(byId("hint-toggle"))
      yield* p.expect(byId("fix-hint")).toExist()
      yield* p.click(byId("fixed"))
      yield* p.expect(byId("fixed")).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(byId("schedule-tally")).toHaveText("1 timing")
      yield* p.expect(byId("incident-badge")).toHaveText("0 failed")
      yield* p.click(tapeTab("auth"))
      yield* p.mounted(LeavePanel, leftPanel("checkout"))

      yield* p.expect(byId("broken")).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(byId("schedule-tally")).toHaveText(/^\d+ timings$/u)
      assert.strictEqual(router.location().url, "/?tape=auth&pr=buggy")
      yield* router.back
      yield* p.expect(tapeTab("checkout")).toHaveAttribute("aria-selected", "true")
      yield* p.expect(byId("fixed")).toHaveAttribute("aria-pressed", "true")
      yield* router.back
      yield* p.expect(byId("broken")).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(byId("incident-badge")).toHaveText("4 failed")

      yield* p.expect(byId("fix-hint")).toBeAbsent()
      assert.strictEqual(router.location().url, "/")
      yield* router.forward
      yield* p.expect(byId("fixed")).toHaveAttribute("aria-pressed", "true")
      yield* router.forward
      yield* p.expect(tapeTab("auth")).toHaveAttribute("aria-selected", "true")
      yield* p.expect(byId("broken")).toHaveAttribute("aria-pressed", "true")
      assert.strictEqual(router.location().url, "/?tape=auth&pr=buggy")
      assert.strictEqual(p.root.head().title, "Auth · ForkRace")
    })
  )

  it.effect("drives the console from the WebMCP tools' messages, and puts an agent's code in the open editor", () =>
    Effect.gen(function* webMcpBridge() {
      const p = yield* play
      const draft = `${bundledSource.checkout.buggy}\n// typed by the viewer`
      const agent = `${bundledSource.checkout.fixed}\n// patched by the agent`
      const field = HtmlLocator.role("textbox", { name: "Pull request TypeScript source" })
      yield* p.expect(byId("forkrace-webmcp")).toExist()
      yield* p.expect(byId("schedule-tally")).toHaveText("6 timings")
      yield* p.mounted(RegisterForkraceTools, AppMessage.ClickedApplyFix())
      yield* p.expect(byId("fixed")).toHaveAttribute("aria-pressed", "true")
      yield* p.mounted(RegisterForkraceTools, AppMessage.ClickedRebreakPr())
      yield* p.expect(byId("broken")).toHaveAttribute("aria-pressed", "true")
      yield* p.mounted(RegisterForkraceTools, AppMessage.ToggledEditLiveSwitch({ checked: true }))
      yield* p.type(byId("pr-source"), draft)
      yield* p.expect(byId("dirty-badge")).toHaveText("Unsaved")
      yield* p.mounted(RegisterForkraceTools, AppMessage.RequestedRunEditor({ source: agent }))
      yield* p.mounted(AdoptRequested, agent)
      yield* p.expect(field).toHaveValue(agent)
      yield* p.mounted(RegisterForkraceTools, AppMessage.RequestedResetEditor())
      yield* p.mounted(AdoptRequested, bundledSource.checkout.buggy)
      yield* p.expect(field).toHaveValue(bundledSource.checkout.buggy)
      yield* p.mounted(RegisterForkraceTools, AppMessage.OpenedGuide({ topic: "code" }))
      yield* p.expect(Locator.className("guide-popup")).toExist()
      yield* p.mounted(RegisterForkraceTools, AppMessage.ClosedGuide())
      yield* p.expect(Locator.className("guide-popup")).toBeAbsent()
      yield* p.mounted(RegisterForkraceTools, AppMessage.SelectedTapeTab({ value: "cart" }))
      yield* p.mounted(LeavePanel, leftPanel("checkout"))
      yield* p.expect(Locator.attr("id", "console")).toHaveAttribute("data-tape", "cart")
    })
  )

  it.effect("keeps each PR's draft alive across tapes and Edit Live going off and on", () =>
    Effect.gen(function* draftPersistence() {
      const p = yield* play
      const draft = `${bundledSource.checkout.buggy}\n// keep me`
      const field = HtmlLocator.role("textbox", { name: "Pull request TypeScript source" })
      yield* p.expect(byId("pr-code")).toExist()
      yield* p.click(byId("edit-live"))
      yield* p.expect(byId("pr-code")).toBeAbsent()

      yield* p.expect(byId("step-play")).toExist()
      yield* p.expect(byId("fixed")).toExist()
      yield* p.expect(byId("explore-schedules")).toHaveText("Up to date")
      yield* p.click(byId("editor-done"))
      yield* p.expect(byId("pr-source")).toBeAbsent()
      yield* p.expect(byId("step-play")).toHaveAttribute("aria-label", "Play")
      yield* p.click(byId("edit-live"))
      yield* p.type(byId("pr-source"), draft)
      yield* p.expect(byId("dirty-badge")).toHaveText("Unsaved")
      yield* p.click(byId("edit-live"))
      yield* p.expect(byId("pr-source")).toBeAbsent()
      yield* p.expect(byId("pr-code")).toExist()
      yield* p.click(byId("edit-live"))
      yield* p.expect(field).toHaveValue(draft)

      yield* p.click(tapeTab("cart"))
      yield* p.mounted(LeavePanel, leftPanel("checkout"))
      yield* p.expect(field).toHaveValue(bundledSource.cart.buggy)
      yield* p.expect(byId("dirty-badge")).toHaveText("Original")
      yield* p.click(tapeTab("checkout"))
      yield* p.mounted(LeavePanel, leftPanel("cart"))
      yield* p.expect(field).toHaveValue(draft)
    })
  )

  it.effect("synchronizes the inline diff with the comparison axis while retaining the VM tick", () =>
    Effect.gen(function* pairedCode() {
      const p = yield* play
      const tag = Locator.className("code-tag")
      yield* p.expect(byId("timecode")).toHaveText("t09 / 13")
      yield* p.click(byId("compare-fix"))
      yield* p.expect(Locator.inside(byId("pr-code-buggy"), tag)).toHaveText("B · t09")
      yield* p.expect(Locator.inside(byId("pr-code-fixed"), tag)).toHaveText("B · t02")
      yield* p.expect(Locator.className("vm-tick")).toBeAbsent()
      yield* p.click(byId("inspect-engine"))
      yield* p
        .expect(Locator.inside(Locator.className("engine-popup"), Locator.className("vm-tick")))
        .toHaveText("VM t03 · 1 setup read")
      yield* p.click(byId("close-engine"))
      yield* p.click(byId("broken"))
      yield* p.click(byId("edit-live"))
      const line = Locator.and(Locator.className("editor-hl-line"), Locator.className("is-fault"))
      yield* p.expect(line).toHaveAttribute("data-line", "9")
      yield* p.click(byId("step-next"))
      yield* p.expect(line).toBeAbsent()
      yield* p.expect(Locator.className("editor-step-pill")).toHaveText("A · t10")
      yield* p.expect(Locator.className("editor-fault-pill")).toBeAbsent()
      yield* p.click(byId("step-first"))
      yield* p.expect(Locator.className("editor-fault-pill")).toHaveText(/t09/u)
    })
  )

  it.effect("moves playback one recorded step per beat and stops advancing after pause", () =>
    Effect.gen(function* clockedPlayback() {
      const p = yield* play
      yield* p.expect(byId("timecode")).toHaveText("t09 / 13")
      yield* p.click(byId("step-first"))
      yield* p.click(byId("step-play"))
      yield* p.expect(byId("step-play")).toHaveAttribute("aria-label", "Pause")
      yield* p.expect(byId("timecode")).toHaveText("t00 / 13")
      yield* TestClock.adjust(`${STEP_MILLIS} millis`)
      yield* p.expect(byId("timecode")).toHaveText("t01 / 13")
      yield* p
        .expect(Locator.inside(byId("pr-code"), Locator.attr("aria-current", "step")))
        .toHaveAttribute("data-line", "7")
      yield* TestClock.adjust(`${STEP_MILLIS} millis`)
      yield* p.expect(byId("timecode")).toHaveText("t02 / 13")
      yield* p.click(byId("step-play"))
      yield* p.expect(byId("step-play")).toHaveAttribute("aria-label", "Play")
      yield* TestClock.adjust(`${STEP_MILLIS * 3} millis`)
      yield* p.expect(byId("timecode")).toHaveText("t02 / 13")
    })
  )

  it.effect("opens and closes the engine dialog from its trigger and its Close button", () =>
    Effect.gen(function* inspectEngine() {
      const p = yield* play
      const dialog = HtmlLocator.role("dialog", { name: "ForkScript engine" })
      yield* p.click(byId("inspect-engine"))
      yield* p.expect(dialog).toExist()
      yield* p.click(byId("close-engine"))
      yield* p.expect(dialog).toBeAbsent()
    })
  )

  it.effect("opens one guide and shows its lineage link", () =>
    Effect.gen(function* openGuide() {
      const p = yield* play
      yield* p.click(byId("guide"))
      yield* p.expect(HtmlLocator.role("dialog", { name: "How ForkRace Works" })).toExist()
      yield* p.expect(Locator.className("guide-item")).toHaveCount(3)
      yield* p.expect(Locator.attr("href", "https://github.com/anomalyco/psychoscript")).toHaveText("PsychoScript")
      yield* p.click(byId("close-guide"))
      yield* p.expect(Locator.className("guide-popup")).toBeAbsent()
    })
  )
  it.effect("compares both real Checkout channels and can leave through Fixed", () =>
    Effect.gen(function* compareAndFix() {
      const p = yield* play
      yield* p.click(byId("compare-fix"))
      yield* p.expect(Locator.className("compare-channel")).toHaveCount(2)
      yield* p
        .expect(Locator.inside(Locator.className("proof-broken"), Locator.className("outcome-summary")))
        .toHaveText("$196.00")
      yield* p
        .expect(Locator.inside(Locator.className("proof-clean"), Locator.className("outcome-summary")))
        .toHaveText("$98.00")
      yield* p.click(byId("fixed"))
      yield* p.expect(byId("compare-panel")).toBeAbsent()
      yield* p.expect(byId("schedule-tally")).toHaveText("1 timing")
      yield* p.expect(byId("incident-badge")).toHaveText("0 failed")
      const router = yield* Router.Router
      assert.strictEqual(router.location().url, "/?pr=fixed")
    })
  )
})
