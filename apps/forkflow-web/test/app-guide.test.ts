import { Router } from "@effect/ui"
import { Dialog, DialogEvents } from "@effect/ui-kit"
import { HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { assert, describe, it as test, layer } from "@effect/vitest"
import { Effect, Option } from "effect"

import { explainEntry, ExplainTopicSchema } from "#components/guide"
import { guideLead, guideSections } from "#components/guide-dialog"
import { WorkflowIds } from "#domain/flow"

import { AuditSession, CloseSession, OpenSession, ReadSaveLink, StepChoice } from "../src/app-commands.ts"
import { AppMessage } from "../src/app-message.ts"
import { App, AppNoDeps } from "../src/app.ts"
import { AppRoute, searchOfRoute } from "../src/routes.ts"
import { DeskKeys, shortcutFor } from "../src/services/desk-keys.ts"
import { FlowVm } from "../src/services/flow-vm.ts"
import { appAt, initialOf, routeAt, settle, TestServices, expectDeskMounts, required } from "./fixtures.ts"

const byClass = Locator.className

const { inside } = Locator

const guideToggle = byClass("guide-toggle")

const workflowTab = (id: string) => inside(byClass("workflow-tabs"), Locator.attr("data-workflow", id))

const modeItem = (mode: string) => inside(byClass("mode-seg"), Locator.attr("data-mode", mode))

const play = HtmlPlay.make(App, Router.props(AppRoute))

const warmExplain = Effect.gen(function* runWarmExplain() {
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
  test("every topic across every workflow includes all three sections without internal jargon", () => {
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
      for (const topic of ExplainTopicSchema.literals) {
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

test.layer(appAt("/", warmExplain), { buildPerTest: true })("Guide and workflow switching", (it) => {
  it.effect("one Guide dialog explains all four features and closes without changing the active mode", () =>
    Effect.gen(function* scenario() {
      const p = yield* play
      yield* p.expect(byClass("app")).toHaveAttribute("data-live", "true")
      yield* p.expect(guideToggle).toHaveAttribute("aria-keyshortcuts", "G ?")
      yield* p.expect(byClass("guide-popup")).toBeAbsent()

      for (const mode of ["run", "split", "audit"]) {
        if (mode !== "run") {
          yield* p.click(modeItem(mode))
        }

        yield* p.click(guideToggle)
        yield* p.expect(byClass("guide-popup")).toHaveCount(1)
        yield* p.expect(byClass("guide-section")).toHaveCount(4)
        const credit = inside(byClass("guide-popup"), Locator.attr("href", "https://effect.website"))
        yield* p.expect(credit).toHaveText("Built with Effect v4 & @effect/ui")
        yield* p.expect(credit).toHaveAttribute("rel", "noopener noreferrer")
        yield* p.expect(credit).toHaveAttribute("target", "_blank")
        yield* p.expect(inside(byClass("guide-popup"), byClass("dialog-lead"))).toHaveText(guideLead)
        const text = p.root.text()

        for (const section of guideSections) {
          assert.include(text, section.title)
          assert.include(text, section.body)
        }

        assert.notInclude(text, "FRKSEAL1")
        yield* p.click(Locator.attr("aria-label", "Close guide"))
        yield* p.expect(byClass("guide-popup")).toBeAbsent()
        yield* p.expect(modeItem(mode)).toHaveAttribute("aria-pressed", "true")
      }
    })
  )

  it.effect("switching workflows after a return resets the terminal, source and decision trail", () =>
    Effect.gen(function* scenario() {
      const p = yield* play

      yield* p.click(Locator.attr("data-choice", "joint"))
      yield* p.click(Locator.attr("data-choice", "standard"))
      yield* p.click(Locator.attr("data-choice", "max"))
      yield* p.click(Locator.attr("data-choice", "hold"))
      yield* p.expect(byClass("terminal")).toExist()
      yield* p.click(byClass("inspect-code"))
      yield* p.expect(byClass("source-popup")).toHaveCount(1)
      yield* p.click(Locator.attr("aria-label", "Close source"))

      yield* p.click(workflowTab("spend-approval"))
      yield* p.expect(byClass("app")).toHaveAttribute("data-workflow", "spend-approval")
      yield* p.expect(byClass("terminal")).toBeAbsent()
      yield* p.expect(byClass("crumb")).toHaveCount(0)
      yield* p.expect(byClass("prompt-question")).toHaveText("What scope goes to review?")
      yield* p.expect(byClass("source-popup")).toHaveCount(0)

      yield* p.click(workflowTab("tax-return"))
      yield* p.expect(byClass("app")).toHaveAttribute("data-workflow", "tax-return")
      yield* p.expect(byClass("terminal")).toBeAbsent()
      yield* p.expect(byClass("crumb")).toHaveCount(0)
      yield* p.expect(byClass("prompt-question")).toHaveText("How will the household file?")
    })
  )
})

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })("Guide shortcuts and state resets", (it) => {
  it.effect("both Guide shortcuts open the same dialog and its Escape event closes it", () =>
    Effect.gen(function* scenario() {
      const route = routeAt("/")
      const s = yield* HtmlScene.make(AppNoDeps, { route })
      expectDeskMounts(s, route)
      s.loaded("initial", yield* initialOf("tax-return", false))
      yield* settle(s, OpenSession)
      yield* settle(s, ReadSaveLink)

      for (const key of ["?", "g"]) {
        s.mounted(DeskKeys, required(shortcutFor(key)))
        s.expect(byClass("guide-popup")).toHaveCount(1)
        s.childEmit(Dialog, "guide", DialogEvents.RequestedClose({ reason: "escape-key" }))
        s.expect(byClass("guide-popup")).toBeAbsent()
      }
    })
  )

  it.effect("Guide replaces Source and switching workflows clears the selected topic and audit filter", () =>
    Effect.gen(function* scenario() {
      const route = routeAt("/?wf=tax-return&mode=audit")
      const search = searchOfRoute(route)
      const s = yield* Story.make(AppNoDeps, { route })
      s.loaded("initial", yield* initialOf(search.wf, true))
      yield* settle(s, OpenSession)
      yield* settle(s, ReadSaveLink)
      s.expectNone()

      s.send(AppMessage.ToggledAuditFilter({ value: ["risk"] })).send(AppMessage.ClickedSourceToggle())
      assert.isTrue(s.model.fullSource)
      s.send(AppMessage.OpenedGuide({ topic: "policy-verification" }))
      assert.strictEqual(s.model.auditFilter, "risk")
      assert.isFalse(s.model.fullSource)
      assert.isTrue(s.model.guideOpen)
      assert.strictEqual(s.model.guideTopic, "policy-verification")

      s.send(AppMessage.ChangedRoute({ route: routeAt("/?wf=spend-approval&mode=audit") }))
      assert.isNull(s.model.previewAudit)
      assert.strictEqual(s.model.workflowId, "spend-approval")
      assert.strictEqual(s.model.auditFilter, "all")
      assert.isFalse(s.model.fullSource)
      assert.isNull(s.model.guideTopic)
      assert.isFalse(s.model.guideOpen)

      yield* settle(s, CloseSession)
      yield* settle(s, OpenSession)
      yield* settle(s, AuditSession)
      assert.strictEqual(s.model.session?.workflowId, "spend-approval")
    })
  )

  it.effect("switching workflows from a mid-run step closes the old session and resets runId/trailEnd", () =>
    Effect.gen(function* scenario() {
      const route = routeAt("/")
      const s = yield* Story.make(AppNoDeps, { route })
      s.loaded("initial", yield* initialOf("tax-return", false))
      yield* settle(s, OpenSession)
      yield* settle(s, ReadSaveLink)
      s.send(AppMessage.PickedChoice({ lane: "run", choice: "joint" }))
      yield* settle(s, StepChoice)
      assert.strictEqual(s.model.runId, 1)
      assert.strictEqual(s.model.trailEnd, 1)

      s.send(AppMessage.ChangedRoute({ route: routeAt("/?wf=dunning-recovery") }))
      assert.isNull(s.model.previewAudit)
      assert.strictEqual(s.model.runId, 0)
      assert.strictEqual(s.model.trailEnd, 0)
      yield* settle(s, CloseSession)
      yield* settle(s, OpenSession)
      assert.strictEqual(s.model.session?.workflowId, "dunning-recovery")
    })
  )
})
