import { Router } from "@effect/ui"
import { Dialog, DialogEvents, Tabs, TabsEvents, ToggleGroup, ToggleGroupEvents } from "@effect/ui-kit"
import { HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { Effect, Option, Predicate } from "effect"

import { askLine } from "#components/workflow-source"
import { categoryOf, primaryOf, secondaryOf } from "#domain/catalog"

import { AuditSession, CloseSession, OpenSession, ReadSaveLink, SealNode, StepChoice } from "../src/app-commands.ts"
import { AppMessage } from "../src/app-message.ts"
import { AppNoDeps } from "../src/app.ts"
import { searchOfRoute } from "../src/routes.ts"
import { FlowVm } from "../src/services/flow-vm.ts"
import {
  required,
  initialOf,
  routeAt,
  settle,
  TestServices,
  expectDeskMounts,
  frameOf,
  stepAll,
  pushedRoute,
} from "./fixtures.ts"

const byClass = Locator.className

const { inside } = Locator

const choice = (id: string) => Locator.attr("data-choice", id)

const completeOpen = (s: HtmlScene.Steps<typeof AppNoDeps>) =>
  Effect.gen(function* opening() {
    const result = yield* settle(s, OpenSession)

    if (!Predicate.isTagged(result, "SucceededOpenSession")) {
      return yield* Effect.die(new Error("Expected the VM to open a live session"))
    }

    return result.session.sessionId
  })

const savedAfter = (choices: readonly string[]) =>
  Effect.gen(function* runSavedAfter() {
    const vm = yield* FlowVm
    const { root, sessionId } = yield* Effect.orDie(vm.openSession("tax-return", Option.none()))
    const steps = yield* stepAll(sessionId, root, choices)
    const token = yield* Effect.orDie(vm.seal(sessionId, required(steps.at(-1)).id))
    yield* Effect.orDie(vm.closeSession(sessionId))

    return token
  })

const openAt = (url: string, preview = true) =>
  Effect.gen(function* runOpenAt() {
    const route = routeAt(url)
    const search = searchOfRoute(route)
    const s = yield* HtmlScene.make(AppNoDeps, { route })
    expectDeskMounts(s, route)
    const initial = yield* initialOf(search.wf, preview && search.mode === "audit")
    s.loaded("initial", initial)
    const sessionId = yield* completeOpen(s)
    yield* settle(s, ReadSaveLink)

    if (preview) {
      s.expectNone()
    } else {
      s.expectExact(AuditSession.make({ sessionId }))
    }

    return { s, initial, sessionId }
  })

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })("App scene", (it) => {
  describe("Ledger Run", () => {
    it.effect("shows the paused flow.ask, its choices, the ledger, the source cursor and the paused locals", () =>
      Effect.gen(function* scenario() {
        const { initial, s } = yield* openAt("/")
        const line = askLine("tax-return", "filing-status")
        const frame = frameOf(initial.root)
        s.expect(byClass("wordmark"))
          .toHaveText("ForkFlow")
          .expect(byClass("brand-sub"))
          .toHaveText("Resumable TypeScript workflows")
          .expect(byClass("prompt-question"))
          .toHaveText("How will the household file?")
          .expect(byClass("prompt-eyebrow"))
          .toHaveText(`Step 1 · Paused at line ${line}`)
          .expect(byClass("choice-card"))
          .toHaveCount(2)
          .expect(byClass("trail"))
          .toBeAbsent()
          .expect(byClass("crumb"))
          .toHaveCount(0)
          .expect(byClass("kicker"))
          .toHaveText("Household federal return · $218,000 W-2 and 1099 income")
          .expect(inside(choice("joint"), byClass("impact")))
          .toHaveText("Wide brackets · +$1,200 credit")
          .expect(inside(choice("separate"), byClass("impact")))
          .toHaveText("Half brackets · no care credit")
          .expect(inside(byClass("source-folio"), byClass("status-pill")))
          .toHaveText(`PAUSED · LINE ${line}`)
          .expect(byClass("metric-intake"))
          .toHaveText("Ran 1× · never replayed")
          .expect(inside(byClass("metric-primary"), Locator.tag("dt")))
          .toHaveText("Baseline Tax Est.")
          .expect(byClass("metric-primary-value"))
          .toHaveText(primaryOf("tax-return", frame.metrics))
          .expect(byClass("metric-secondary-value"))
          .toHaveText(secondaryOf("tax-return", frame.metrics))
          .expect(Locator.attr("data-line", String(line)))
          .toHaveAttribute("data-cursor", "run")
          .expect(inside(byClass("source-folio"), byClass("cursor-flag-run")))
          .toHaveCount(1)
          .expect(byClass("source-file"))
          .toHaveText("taxReturn(flow)")
          .expect(byClass("source"))
          .toHaveAttribute("aria-label", "taxReturn TypeScript")
          .expect(inside(byClass("is-here"), byClass("tok-ask")))
          .toHaveText("flow.ask")
          .expect(byClass("inspect-code"))
          .toHaveAttribute("aria-haspopup", "dialog")
          .expect(inside(byClass("prompt"), byClass("fork-bridge")))
          .toHaveText("Fork & compare both paths")
          .expect(inside(byClass("strip"), byClass("fork-bridge")))
          .toBeAbsent()
          .expect(inside(byClass("workspace-sheet"), byClass("strip")))
          .toExist()
          .expect(inside(byClass("workspace-sheet"), byClass("run-folio")))
          .toExist()
          .expect(byClass("choice-bottom"))
          .toHaveCount(2)
          .expect(inside(choice("joint"), byClass("action-pill")))
          .toHaveText("File Joint →")
          .expect(inside(choice("separate"), byClass("action-pill")))
          .toHaveText("File Separate →")
          .expect(inside(choice("joint"), byClass("return-value")))
          .toHaveText('"joint"')
          .expect(inside(choice("separate"), byClass("return-value")))
          .toHaveText('"separate"')
          .expect(byClass("seal-btn"))
          .toBeDisabled(false)
          .expect(byClass("seal-btn"))
          .toHaveAttributes({ "aria-label": "Freeze to URL", "aria-haspopup": "dialog" })
          .expect(inside(byClass("url-tools"), byClass("seal-btn")))
          .toHaveText("Freeze to URL")
          .expect(inside(byClass("url-tools"), byClass("wake-btn")))
          .toHaveText("Restore URL")
          .expect(byClass("ledger-table"))
          .toHaveAttribute("aria-label", "Clearing Ledger")
          .expect(byClass("local-line"))
          .toHaveText(`Values at line ${line}`)
          .expect(byClass("notice"))
          .toBeAbsent()
          .expect(inside(byClass("locals"), byClass("local-row")))
          .toHaveCount(Object.keys(frame.locals).length)
          .expect(inside(byClass("ledger-table"), byClass("entry-kind")))
          .toHaveCount(frame.ledger.length)
        assert.isAbove(frame.ledger.length, 0)
      })
    )

    it.effect("a choice advances to the next pause and a crumb rewinds without running a command", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* openAt("/")
        s.click(choice("joint")).expectHas(StepChoice)
        yield* settle(s, StepChoice)
        const line = askLine("tax-return", "deduction")
        s.expect(byClass("prompt-question"))
          .toHaveText("Which deduction strategy?")
          .expect(byClass("crumb"))
          .toHaveCount(2)
          .expect(inside(byClass("metric-primary"), Locator.tag("dt")))
          .toHaveText("Est. Total Tax")
          .expect(inside(byClass("source-folio"), byClass("status-pill")))
          .toHaveText(`PAUSED · LINE ${line}`)
          .expect(byClass("prompt-eyebrow"))
          .toHaveText(`Step 2 · Paused at line ${line}`)
          .expect(inside(byClass("prompt"), byClass("fork-bridge")))
          .toHaveText("Fork & compare both paths")
          .expect(byClass("fork-bridge"))
          .toBeDisabled(false)
          .click(Locator.attr("data-node", "0"))
          .expectNone()
          .expect(Locator.attr("data-node", "0"))
          .toHaveAttribute("aria-current", "step")
          .expect(byClass("crumb"))
          .toHaveCount(2)
          .expect(inside(choice("joint"), byClass("kept")))
          .toHaveText("Kept")
          .expect(inside(choice("separate"), byClass("kept")))
          .toBeAbsent()
          .expect(byClass("prompt-question"))
          .toHaveText("How will the household file?")
          .expect(byClass("fork-bridge"))
          .toHaveText("Fork & compare both paths")
      })
    )

    it.effect("Inspect Code follows the active pause and remains available after the workflow returns", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* openAt("/?wf=spend-approval")
        const toggle = byClass("inspect-code")
        s.expect(toggle)
          .toHaveText("Inspect Code")
          .expect(toggle)
          .toHaveAttribute("aria-keyshortcuts", "C")
          .click(toggle)
          .expectNone()
          .expect(byClass("source-popup"))
          .toExist()
          .expect(inside(byClass("source-full"), byClass("cursor-flag-run")))
          .toHaveCount(1)
          .childEmit(Dialog, "source", DialogEvents.RequestedClose({ reason: "escape-key" }))
          .expect(byClass("source-popup"))
          .toBeAbsent()
          .click(choice("cancel"))
          .expectHas(StepChoice)
        yield* settle(s, StepChoice)
        s.expect(byClass("terminal"))
          .toExist()
          .expect(byClass("status-pill"))
          .toHaveText("RETURNED")
          .expect(byClass("local-line"))
          .toHaveText("Final facts")
          .click(toggle)
          .expectNone()
          .expect(byClass("source-full"))
          .toExist()
          .expect(byClass("cursor-flag-run"))
          .toBeAbsent()
      })
    )

    it.effect("Freeze to URL asks the VM for a FRKSEAL1 envelope and badges its size", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* openAt("/?wf=dunning-recovery")
        s.expect(byClass("seal-size")).toBeAbsent().click(byClass("seal-btn")).expectHas(SealNode)
        yield* settle(s, SealNode)
        s.expect(inside(byClass("seal-btn"), byClass("seal-size")))
          .toHaveText(/^\d+(?:\.\d)? KB$/u)
          .expect(byClass("seal-size"))
          .toHaveCount(1)
      })
    )

    it.effect("a Run that moves past the frozen step drops the badge; rewinding to it shows the badge again", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* openAt("/")
        s.click(byClass("seal-btn")).expectHas(SealNode)
        yield* settle(s, SealNode)
        s.expect(inside(byClass("seal-btn"), byClass("seal-size")))
          .toHaveText(/^\d+(?:\.\d)? KB$/u)
          .click(choice("joint"))
          .expectHas(StepChoice)
        yield* settle(s, StepChoice)
        s.expect(byClass("seal-size"))
          .toBeAbsent()
          .click(Locator.attr("data-node", "0"))
          .expect(inside(byClass("seal-btn"), byClass("seal-size")))
          .toHaveText(/^\d+(?:\.\d)? KB$/u)
      })
    )
  })

  describe("the run's fork", () => {
    for (const [step, choices, label] of [
      [2, ["joint"], "Fork & compare both paths"],
      [3, ["joint", "standard"], "Fork & compare two choices"],
    ] as const) {
      it.effect(
        `a restored Step ${step} offers its own fork under the choices, worded by its frame, not its trail`,
        () =>
          Effect.gen(function* scenario() {
            const token = yield* savedAfter(choices)
            const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt(`/?wf=tax-return&save=${token}`) })
            expectDeskMounts(s, routeAt(`/?wf=tax-return&save=${token}`))
            s.loaded("initial", yield* initialOf("tax-return", false, Option.some(token)))
            yield* settle(s, OpenSession)
            yield* settle(s, ReadSaveLink)

            s.expect(byClass("crumb"))
              .toHaveCount(1)
              .expect(byClass("prompt-eyebrow"))
              .toHaveText(new RegExp(`^Step ${step} · `, "u"))
              .expect(byClass("crumb"))
              .toHaveText(`Restored · Step ${step}`)
              .expect(inside(byClass("prompt"), byClass("fork-bridge")))
              .toHaveText(label)
              .expect(byClass("fork-bridge"))
              .toBeDisabled(false)
          })
      )
    }
  })

  describe("the fork bridge on a pause with three or more choices", () => {
    for (const wf of ["spend-approval", "dunning-recovery"] as const) {
      it.effect(`${wf} Step 1 offers to compare two of its choices, never "both paths"`, () =>
        Effect.gen(function* scenario() {
          const { initial, s } = yield* openAt(`/?wf=${wf}`)
          const frame = frameOf(initial.root)
          assert.strictEqual(frame.step, 1)
          assert.isAbove(frame.options.length, 2)
          s.expect(byClass("choice-card"))
            .toHaveCount(frame.options.length)
            .expect(byClass("fork-bridge"))
            .toHaveText("Fork & compare two choices")
            .expect(byClass("choices"))
            .toHaveAttribute("data-count", String(frame.options.length))
            .expect(inside(byClass("prompt"), Locator.text("both paths")))
            .toHaveCount(0)
            .expect(Locator.attr("aria-label", /both paths/u))
            .toHaveCount(0)
        })
      )
    }
  })

  describe("Fork & Compare", () => {
    it.effect("stepping one branch enables a rewind to the original fork without VM work", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* openAt("/?mode=split")
        s.expect(byClass("rewind-fork"))
          .toBeAbsent()
          .expect(byClass("fork-diagram"))
          .toHaveAttribute("data-diverged", "false")
          .click(inside(byClass("scenario-b"), choice("separate")))
          .expectHas(StepChoice)
        yield* settle(s, StepChoice)
        s.expect(inside(byClass("scenario-b"), byClass("prompt-question")))
          .toHaveText("Which deduction strategy?")
          .expect(inside(byClass("scenario-a"), byClass("prompt-question")))
          .toHaveText("How will the household file?")
          .expect(byClass("fork-diagram"))
          .toHaveAttribute("data-diverged", "true")
          .expect(byClass("rewind-fork"))
          .toBeDisabled(false)
          .click(byClass("rewind-fork"))
          .expectNone()
          .expect(inside(byClass("scenario-b"), byClass("prompt-question")))
          .toHaveText("How will the household file?")
          .expect(byClass("rewind-fork"))
          .toBeAbsent()
          .expect(byClass("auto-diverge"))
          .toBeDisabled(false)
          .expect(byClass("fork-diagram"))
          .toHaveAttribute("data-diverged", "false")
      })
    )

    it.effect("diverging the scenarios updates the figures, source cursors, branch ledger and freeze controls", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* openAt("/?mode=split")
        const line = askLine("tax-return", "deduction")
        s.expect(byClass("scenario"))
          .toHaveCount(2)
          .expect(byClass("metric-intake"))
          .toHaveText("Ran 1× · never replayed")
          .expect(byClass("metric-primary-value"))
          .toHaveText("$32,227")
          .expect(byClass("delta-primary"))
          .toHaveText("±$0")
          .expect(byClass("fork-diagram"))
          .toHaveAttribute("aria-label", "Intake 1× · Branch A · Branch B")
          .expect(inside(byClass("workspace-sheet"), byClass("split-folio")))
          .toExist()
          .expect(byClass("seal-btn"))
          .toHaveCount(2)
          .expect(byClass("freeze-a"))
          .toHaveText("Freeze A URL")
          .expect(byClass("freeze-b"))
          .toHaveText("Freeze B URL")
          .expect(byClass("delta-spine"))
          .toHaveAttribute("aria-label", "Live Delta")
          .expect(byClass("auto-diverge"))
          .toHaveText("Compare two choices")
          .click(byClass("auto-diverge"))
          .expectHas(StepChoice)
        yield* settle(s, StepChoice)
        yield* settle(s, StepChoice)
        s.expect(byClass("auto-diverge"))
          .toBeAbsent()
          .expect(byClass("rewind-fork"))
          .toBeDisabled(false)
          .expect(byClass("metric-intake"))
          .toHaveText("Ran 1× · never replayed")
          .expect(inside(byClass("status-a"), byClass("spine-choice")))
          .toHaveText("Married Filing Jointly")
          .expect(inside(byClass("status-b"), byClass("spine-choice")))
          .toHaveText("Married Filing Separately")
          .expect(byClass("delta-primary"))
          .toHaveText("+$4,238")
          .expect(byClass("delta-worse"))
          .toHaveCount(1)
          .expect(byClass("branch-ledger"))
          .toHaveCount(2)
          .expect(inside(byClass("dual-inspector"), byClass("locals")))
          .toHaveCount(2)
          .expect(Locator.attr("data-line", String(line)))
          .toHaveAttribute("data-cursor", "ab")
          .expect(byClass("cursor-flag-a"))
          .toHaveText("A")
          .expect(byClass("cursor-flag-b"))
          .toHaveText("B")
          .expect(byClass("scenario-a"))
          .toHaveAttribute("data-selected", "true")
          .childEmit(ToggleGroup, "scenario", ToggleGroupEvents.Toggled({ value: ["b"] }))
          .expect(byClass("scenario-b"))
          .toHaveAttribute("data-selected", "true")
          .expect(byClass("metric-primary-value"))
          .toHaveText("$36,465")
          .click(byClass("freeze-b"))
          .expectHas(SealNode)
        yield* settle(s, SealNode)
        s.expect(inside(byClass("freeze-b"), byClass("seal-size")))
          .toHaveText(/^\d+\.\d KB$/u)
          .expect(inside(byClass("freeze-a"), byClass("seal-size")))
          .toBeAbsent()
          .childEmit(ToggleGroup, "scenario", ToggleGroupEvents.Toggled({ value: ["a"] }))
          .expect(byClass("scenario-a"))
          .toHaveAttribute("data-selected", "true")
          .expect(byClass("metric-primary-value"))
          .toHaveText("$32,227")
          .expect(inside(byClass("freeze-b"), byClass("seal-size")))
          .toHaveCount(1)
      })
    )
  })

  describe("Verify Rules", () => {
    it.effect("Dunning Recovery's outcome bounds name the ARR it retains, as the strip, terminal and Compare do", () =>
      Effect.gen(function* scenario() {
        const { initial, s } = yield* openAt("/?wf=dunning-recovery&mode=audit")
        s.expect(byClass("bounds-label"))
          .toHaveText("Retained ARR")
          .expect(byClass("bounds-range"))
          .toHaveText("$0 – $24,000")
          .expect(inside(byClass("bounds"), Locator.text("recovered arr")))
          .toHaveCount(0)
          .expect(inside(byClass("bounds"), Locator.text("Recovered ARR")))
          .toHaveCount(0)
        assert.isAbove(required(initial.audit).paths.length, 0)
      })
    )

    it.effect("stamps every invariant proved, bounds the outcomes and filters the paths ledger", () =>
      Effect.gen(function* scenario() {
        const { initial, s } = yield* openAt("/?wf=spend-approval&mode=audit")
        const report = required(initial.audit)
        const risky = report.paths.filter((path) => categoryOf("spend-approval", path, report) === "risk").length
        const optimal = report.paths.filter((path) => categoryOf("spend-approval", path, report) === "optimal").length
        s.expect(byClass("stamp"))
          .toHaveCount(report.invariants.length)
          .expect(byClass("violated"))
          .toHaveCount(0)
          .expect(inside(byClass("audit-title"), byClass("eyebrow")))
          .toHaveText("Policy verification · Spend Approval")
          .expect(byClass("compare-btn"))
          .toHaveText("Compare Best vs. Worst")
          .expect(byClass("paths-count"))
          .toHaveText(`30 of 30`)
          .expect(byClass("inspect-btn"))
          .toHaveCount(30)
          .expect(byClass("compare-btn"))
          .toBeDisabled(false)
          .childEmit(ToggleGroup, "audit-filter", ToggleGroupEvents.Toggled({ value: ["risk"] }))
          .expect(byClass("paths-count"))
          .toHaveText(`${risky} of 30`)
          .childEmit(ToggleGroup, "audit-filter", ToggleGroupEvents.Toggled({ value: ["optimal"] }))
          .expect(byClass("paths-count"))
          .toHaveText(`${optimal} of 30`)
          .expect(Locator.and(byClass("stamp"), byClass("proved")))
          .toHaveCount(report.invariants.length)

          .expect(byClass("audit-headline"))
          .toHaveText("Every reachable path proved · 30 paths")
          .expect(inside(byClass("runs-proof"), Locator.tag("dd")))
          .toHaveText("1")
          .expect(byClass("bounds-range"))
          .toHaveText("$0 – $44,400")
        assert.isAbove(optimal, 0)
        assert.isAbove(risky, 0)
      })
    )
  })

  describe("Verify Rules before and without a report", () => {
    it.effect("while the audit explores, the page says so and never claims every path resumed", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* openAt("/?wf=spend-approval&mode=audit", false)
        s.expect(byClass("audit-pending"))
          .toHaveAttribute("role", "status")
          .expect(inside(byClass("audit-pending"), Locator.text("Exploring every reachable path…")))
          .toExist()
          .expect(byClass("audit-failed"))
          .toBeAbsent()
          .expect(byClass("audit-headline"))
          .toBeAbsent()
          .expect(Locator.text("Every reachable path proved"))
          .toHaveCount(0)
        yield* settle(s, AuditSession)

        s.expect(byClass("audit-headline")).toHaveText("Every reachable path proved · 30 paths")
      })
    )

    it.effect(
      "a failed audit says it couldn't verify the rules, as an alert with the VM's reason, and claims nothing",
      () =>
        Effect.gen(function* scenario() {
          const { s, sessionId } = yield* openAt("/?wf=dunning-recovery&mode=audit", false)
          s.resolve(AuditSession, AppMessage.FailedAuditSession({ sessionId, message: "the audit ran out of time" }))
            .expect(Locator.and(byClass("audit-pending"), byClass("audit-failed")))
            .toHaveAttribute("role", "alert")
            .expect(inside(byClass("audit-failed"), Locator.text("Couldn't verify policy rules")))
            .toExist()
            .expect(byClass("audit-failed-reason"))
            .toHaveText("Couldn't verify this workflow: the audit ran out of time")
            .expect(Locator.text("Preparing"))
            .toHaveCount(0)
            .expect(Locator.text("Exploring every reachable path"))
            .toHaveCount(0)
            .expect(byClass("audit-headline"))
            .toBeAbsent()
            .expect(Locator.text("Every reachable path proved"))
            .toHaveCount(0)

            .expect(byClass("notice"))
            .toBeAbsent()

            .expect(inside(byClass("audit-failed"), byClass("start-fresh")))
            .toHaveText("Start fresh")
            .expect(byClass("start-fresh"))
            .toHaveAttribute("href", "/?wf=dunning-recovery&mode=audit")
            .expect(Locator.text("reload"))
            .toHaveCount(0)
            .expect(Locator.text("Reload"))
            .toHaveCount(0)

            .click(byClass("start-fresh"))
            .expectHas(CloseSession.make({ sessionId }))
            .expectHas(OpenSession)
            .expectHas(Router.Push)
          assert.deepStrictEqual(pushedRoute(s), routeAt("/?wf=dunning-recovery&mode=audit"))
          s.resolve(Router.Push, "navigated")
          yield* settle(s, CloseSession)
          const audited = yield* completeOpen(s)
          s.expectExact(AuditSession.make({ sessionId: audited }))
          assert.notStrictEqual(audited, sessionId)
          yield* settle(s, AuditSession)
          s.expect(byClass("audit-failed")).toBeAbsent().expect(byClass("audit-headline")).toExist()
        })
    )
  })

  describe("masthead", () => {
    it.effect("the workflow Tabs and the mode group navigate; the URL's route then re-renders the page", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* openAt("/")
        s.childEmit(
          Tabs,
          "workflows",
          TabsEvents.Selected({ value: "dunning-recovery", activationDirection: "right" })
        ).expectExact(Router.Push)
        assert.deepStrictEqual(pushedRoute(s), routeAt("/?wf=dunning-recovery"))
        s.resolve(Router.Push, "navigated")
          .childEmit(ToggleGroup, "mode", ToggleGroupEvents.Toggled({ value: ["audit"] }))
          .expectExact(Router.Push)
        assert.deepStrictEqual(pushedRoute(s), routeAt("/?mode=audit"))
        s.resolve(Router.Push, "navigated")

          .childEmit(Tabs, "workflows", TabsEvents.Selected({ value: "tax-return", activationDirection: "none" }))
          .childEmit(ToggleGroup, "mode", ToggleGroupEvents.Toggled({ value: ["run"] }))
          .expectNone()
      })
    )

    it.effect("names the three modes plainly, none of them the fork's own label", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* openAt("/")
        s.expect(inside(byClass("mode-seg"), Locator.attr("data-mode", "run")))
          .toHaveText("Run")
          .expect(inside(byClass("mode-seg"), Locator.attr("data-mode", "split")))
          .toHaveText("Fork & Compare")
          .expect(inside(byClass("mode-seg"), Locator.attr("data-mode", "audit")))
          .toHaveText("Verify Rules")

          .expect(inside(byClass("mode-seg"), byClass("fork-bridge")))
          .toBeAbsent()
          .expect(byClass("fork-bridge"))
          .toHaveCount(1)
      })
    )

    it.effect(
      "All 10 Demos is a real link to the gallery, marked with a catalog grid; a plain click loads that document",
      () =>
        Effect.gen(function* scenario() {
          const { s } = yield* openAt("/")
          s.expect(Locator.attr("id", "demos-link"))
            .toHaveAttributes({ href: "/", "aria-label": "All 10 Demos" })
            .expect(Locator.attr("id", "demos-link"))
            .toHaveText("All 10 Demos10 Demos")
            .expect(inside(Locator.attr("id", "demos-link"), byClass("demos-grid")))
            .toHaveAttribute("aria-hidden", "true")

            .click(Locator.attr("id", "demos-link"))
            .expectExact(Router.Load.make({ href: "/" }))
            .resolve(Router.Load, "navigated")
        })
    )

    it.effect("a page that isn't in the ledger says so, with a way back", () =>
      Effect.gen(function* scenario() {
        const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
        expectDeskMounts(s, routeAt("/nowhere"))
        yield* settle(s, ReadSaveLink)
        s.expect(inside(byClass("missing-card"), Locator.tag("h1")))
          .toHaveText("This workflow page doesn't exist")
          .expect(byClass("strip"))
          .toBeAbsent()
          .expect(inside(byClass("missing-card"), Locator.attr("href", "/")))
          .toExist()
      })
    )

    it.effect('Run on the 404 leads back to the workflow page, though the model\'s mode is already "run"', () =>
      Effect.gen(function* scenario() {
        const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
        expectDeskMounts(s, routeAt("/nowhere"))
        yield* settle(s, ReadSaveLink)

        s.childEmit(ToggleGroup, "mode", ToggleGroupEvents.Toggled({ value: ["run"] })).expectExact(Router.Push)
        assert.deepStrictEqual(pushedRoute(s), routeAt("/"))
        s.resolve(Router.Push, "navigated")
      })
    )
  })
})
