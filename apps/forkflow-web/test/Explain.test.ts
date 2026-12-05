// @vitest-environment happy-dom
/**
 * Contextual "Explain This" guidance & clean workflow switching:
 * - Global `? Explain` toggle starts OFF, illuminates non-overlapping callout cards across Run, Fork & Compare,
 *   and Verify Rules, and dismisses cleanly via clicking again or pressing Escape.
 * - Inline `?` buttons open anchored popovers with "What you're looking at", "What ForkScript is doing here",
 *   and "Try this" prose (with zero internal wire-format jargon), switch cleanly between topics, and close cleanly.
 * - Switching workflows cleanly resets solved/completed steps, audit filters, full-source expansion, selected scenario,
 *   open popovers, and frozen snapshots instead of carrying them into the next workflow.
 */
import { Router } from "@effect/ui"
import { HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { assert, describe, it, layer } from "@effect/vitest"
import { Effect, Option } from "effect"

import { explainEntry, ExplainTopic } from "#components/Explain"
import { WorkflowIds } from "#domain/Flow"

import { App, AppNoDeps, AuditSession, CloseSession, OpenSession, ReadSaveLink, StepChoice } from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { AppRoute, searchOfRoute } from "../src/routes.ts"
import { FlowVm } from "../src/services/FlowVm.ts"
import { appAt, initialOf, routeAt, settle, TestServices, webMcpMountAt } from "./fixtures.ts"

const byClass = Locator.className
const inside = Locator.inside
const explainToggle = Locator.attr("data-explain-toggle", "")
const explainBtn = (topic: ExplainTopic) => Locator.attr("data-explain", topic)
const workflowTab = (id: string) => inside(byClass("workflow-tabs"), Locator.attr("data-workflow", id))
const modeItem = (mode: string) => inside(byClass("mode-seg"), Locator.attr("data-mode", mode))

const play = HtmlPlay.make(App, Router.props(AppRoute))

const warmExplain = Effect.gen(function* () {
  const vm = yield* FlowVm
  yield* vm.initial("tax-return", false, Option.none())
  const tax = yield* vm.openSession("tax-return", Option.none())
  const joint = yield* vm.step(tax.sessionId, tax.root.id, "joint")
  const std = yield* vm.step(tax.sessionId, joint.id, "standard")
  const max = yield* vm.step(tax.sessionId, std.id, "max")
  yield* vm.step(tax.sessionId, max.id, "hold")
  yield* vm.audit(tax.sessionId, tax.root.id)
  yield* vm.initial("spend-approval", false, Option.none())
  const spend = yield* vm.openSession("spend-approval", Option.none())
  yield* vm.audit(spend.sessionId, spend.root.id)
  yield* vm.initial("spend-approval", true, Option.none())
})

describe("Explain copy hygiene", () => {
  it("every topic across every workflow includes all three sections without internal jargon", () => {
    const forbidden = [
      "FRKSEAL1",
      "Effect v4",
      "@effect/ui",
      "SSR",
      "Web Worker",
      "k.abort()",
      "CoW",
      "effscript",
      "wf.ask",
    ]
    for (const wf of WorkflowIds) {
      for (const topic of ExplainTopic.literals) {
        const entry = explainEntry(topic, wf)
        assert.isAbove(entry.title.length, 3)
        assert.isAbove(entry.short.length, 20)
        assert.isAbove(entry.what.length, 20)
        assert.isAbove(entry.forkscript.length, 20)
        assert.isAbove(entry.tryThis.length, 15)
        const combined = `${entry.badge} ${entry.title} ${entry.short} ${entry.what} ${entry.forkscript} ${entry.tryThis}`
        for (const term of forbidden) {
          assert.notInclude(combined, term, `${wf}/${topic} should not mention ${term}`)
        }
      }
    }
  })
})

it.layer(appAt("/", warmExplain), { buildPerTest: true, timeout: 180_000 })("Explain UX & clean switching", (it) => {
  it.effect("global ? Explain toggles non-overlapping callouts across modes and inline ? popovers open and close", () =>
    Effect.gen(function* () {
      const p = yield* play
      yield* p.expect(byClass("app")).toHaveAttribute("data-live", "true")
      // Starts OFF by default.
      yield* p.expect(explainToggle).toHaveAttribute("aria-pressed", "false")
      yield* p.expect(byClass("explain-banner")).toBeAbsent()
      yield* p.expect(byClass("explain-callout")).toHaveCount(0)
      yield* p.expect(byClass("explain-popup")).toHaveCount(0)

      // Inline `?` popover opens with all three structured sections and closes cleanly.
      yield* p.click(explainBtn("workflow-source"))
      yield* p.expect(byClass("explain-popup")).toHaveCount(1)
      yield* p.expect(byClass("explain-popup")).toHaveAttribute("data-explain-topic", "workflow-source")
      const popupText = p.root.text()
      assert.include(popupText, "What you're looking at")
      assert.include(popupText, "What ForkScript is doing here")
      assert.include(popupText, "Try this")
      assert.notInclude(popupText, "FRKSEAL1")

      // Switching directly to another inline `?` replaces the active popover.
      yield* p.click(explainBtn("decision-prompt"))
      yield* p.expect(byClass("explain-popup")).toHaveCount(1)
      yield* p.expect(byClass("explain-popup")).toHaveAttribute("data-explain-topic", "decision-prompt")

      // Close button dismisses the popover.
      yield* p.click(byClass("explain-popup-close"))
      yield* p.expect(byClass("explain-popup")).toHaveCount(0)

      // Global `? Explain` illuminates Run callouts.
      yield* p.click(explainToggle)
      yield* p.expect(explainToggle).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(byClass("explain-banner")).toExist()
      yield* p.expect(byClass("explain-callout")).toHaveCount(4)

      // Clicking "Details ?" inside a callout opens that topic's full popover.
      yield* p.click(Locator.attr("data-explain-more", "audit-ledger"))
      yield* p.expect(byClass("explain-popup")).toHaveCount(1)
      yield* p.expect(byClass("explain-popup")).toHaveAttribute("data-explain-topic", "audit-ledger")

      // Switching to Fork & Compare closes the Run popover and illuminates Compare callouts.
      yield* p.click(modeItem("split"))
      yield* p.expect(byClass("explain-popup")).toHaveCount(0)
      yield* p.expect(byClass("explain-callout")).toHaveCount(3)

      // Switching to Verify Rules illuminates Audit callouts.
      yield* p.click(modeItem("audit"))
      yield* p.expect(byClass("explain-callout")).toHaveCount(3)

      // Clicking `? Explain` again turns guide mode OFF cleanly.
      yield* p.click(explainToggle)
      yield* p.expect(explainToggle).toHaveAttribute("aria-pressed", "false")
      yield* p.expect(byClass("explain-banner")).toBeAbsent()
      yield* p.expect(byClass("explain-callout")).toHaveCount(0)
    })
  )

  it.effect(
    "switching workflows cleanly resets completed state, expanded source, scenario, filter, and open popover",
    () =>
      Effect.gen(function* () {
        const p = yield* play
        // Complete the entire Tax Return workflow so it reaches a Terminal state, and toggle full source + open a popover.
        yield* p.click(Locator.attr("data-choice", "joint"))
        yield* p.click(Locator.attr("data-choice", "standard"))
        yield* p.click(Locator.attr("data-choice", "max"))
        yield* p.click(Locator.attr("data-choice", "hold"))
        yield* p.expect(byClass("terminal")).toExist()
        yield* p.click(explainBtn("workflow-source"))
        yield* p.expect(byClass("explain-popup")).toHaveCount(1)

        // Switch to Spend Approval: completed Terminal, trail crumbs, and open popover must NOT carry over.
        yield* p.click(workflowTab("spend-approval"))
        yield* p.expect(byClass("app")).toHaveAttribute("data-workflow", "spend-approval")
        yield* p.expect(byClass("terminal")).toBeAbsent()
        yield* p.expect(byClass("crumb")).toHaveCount(0)
        yield* p.expect(byClass("prompt-question")).toHaveText("What scope goes to review?")
        yield* p.expect(byClass("explain-popup")).toHaveCount(0)

        // Switch back to Tax Return: starts completely fresh at Step 1, not in the previous completed state.
        yield* p.click(workflowTab("tax-return"))
        yield* p.expect(byClass("app")).toHaveAttribute("data-workflow", "tax-return")
        yield* p.expect(byClass("terminal")).toBeAbsent()
        yield* p.expect(byClass("crumb")).toHaveCount(0)
        yield* p.expect(byClass("prompt-question")).toHaveText("How will the household file?")
      })
  )
})

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })(
  "Explain Escape & state resets (Scene)",
  (it) => {
    it.effect("Escape dismisses global ? Explain mode via document shortcut", () =>
      Effect.gen(function* () {
        const route = routeAt("/")
        const s = yield* HtmlScene.make(AppNoDeps, { route })
        s.expectMount(webMcpMountAt(route))
        s.loaded("initial", yield* initialOf("tax-return", false))
        yield* settle(s, OpenSession)
        yield* settle(s, ReadSaveLink)

        s.click(explainToggle)
          .expect(explainToggle)
          .toHaveAttribute("aria-pressed", "true")
          .expect(byClass("explain-banner"))
          .toExist()
          .expect(byClass("explain-callout"))
          .toHaveCount(4)

        s.fireDocument("keydown", { key: "Escape" })
          .expect(explainToggle)
          .toHaveAttribute("aria-pressed", "false")
          .expect(byClass("explain-banner"))
          .toBeAbsent()
          .expect(byClass("explain-callout"))
          .toHaveCount(0)
      })
    )

    it.effect("switching workflows resets auditFilter, fullSource, explainTopic, and runId/trailEnd", () =>
      Effect.gen(function* () {
        const route = routeAt("/?wf=tax-return&mode=audit")
        const search = searchOfRoute(route)
        const s = yield* Story.make(AppNoDeps, { route })
        s.loaded("initial", yield* initialOf(search.wf, true))
        yield* settle(s, OpenSession)
        yield* settle(s, ReadSaveLink)
        yield* settle(s, AuditSession)

        // Dirty per-workflow UI state (filter, fullSource, open popover).
        s.send(AppMessage.ToggledAuditFilter({ value: ["risk"] }))
          .send(AppMessage.ClickedSourceToggle())
          .send(AppMessage.OpenedExplain({ topic: "policy-verification" }))
        assert.strictEqual(s.model.auditFilter, "risk")
        assert.isTrue(s.model.fullSource)
        assert.strictEqual(s.model.explainTopic, "policy-verification")

        // Switch workflows via route change: all per-workflow state resets cleanly.
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?wf=spend-approval&mode=audit") })).loaded(
          "initial",
          yield* initialOf("spend-approval", true)
        )
        assert.strictEqual(s.model.workflowId, "spend-approval")
        assert.strictEqual(s.model.auditFilter, "all")
        assert.isFalse(s.model.fullSource)
        assert.isNull(s.model.explainTopic)

        yield* settle(s, CloseSession)
        yield* settle(s, OpenSession)
        yield* settle(s, AuditSession)
        assert.strictEqual(s.model.session?.workflowId, "spend-approval")
      })
    )

    it.effect("switching workflows from a mid-run step closes the old session and resets runId/trailEnd", () =>
      Effect.gen(function* () {
        const route = routeAt("/")
        const s = yield* Story.make(AppNoDeps, { route })
        s.loaded("initial", yield* initialOf("tax-return", false))
        yield* settle(s, OpenSession)
        yield* settle(s, ReadSaveLink)
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "joint" }))
        yield* settle(s, StepChoice)
        assert.strictEqual(s.model.runId, 1)
        assert.strictEqual(s.model.trailEnd, 1)

        s.send(AppMessage.ChangedRoute({ route: routeAt("/?wf=dunning-recovery") })).loaded(
          "initial",
          yield* initialOf("dunning-recovery", false)
        )
        assert.strictEqual(s.model.runId, 0)
        assert.strictEqual(s.model.trailEnd, 0)
        yield* settle(s, CloseSession)
        yield* settle(s, OpenSession)
        assert.strictEqual(s.model.session?.workflowId, "dunning-recovery")
      })
    )
  }
)
