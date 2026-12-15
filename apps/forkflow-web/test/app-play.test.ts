import { Router } from "@effect/ui"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, it as test } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schema } from "effect"

import { restoreFailed } from "#components/desk"
import { askLine } from "#components/workflow-source"
import { categoryOf, extremesOf, primaryOf } from "#domain/catalog"
import { SessionIdSchema, WorkflowIds } from "#domain/flow"
import type { SessionId } from "#domain/flow"

import { AppModelSchema } from "../src/app-state.ts"
import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { FlowVm } from "../src/services/flow-vm.ts"
import type { FlowVmApi } from "../src/services/flow-vm.ts"
import { required, appAt, appWith, warmFlowVm } from "./fixtures.ts"

const byClass = Locator.className

const { inside } = Locator

const choice = (id: string) => Locator.attr("data-choice", id)

const modeItem = (mode: string) => inside(byClass("mode-seg"), Locator.attr("data-mode", mode))

const workflowTab = (id: string) => inside(byClass("workflow-tabs"), Locator.attr("data-workflow", id))

const app = byClass("app")

const play = HtmlPlay.make(App, Router.props(AppRoute))

const sealedDeduction = Effect.gen(function* runSealedDeduction() {
  const vm = yield* FlowVm
  const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
  const joint = yield* vm.step(sessionId, root.id, "joint")

  return yield* vm.seal(sessionId, joint.id)
})

const warmRun = Effect.gen(function* runWarmRun() {
  const vm = yield* FlowVm
  yield* vm.initial("tax-return", false, Option.none())
  const token = yield* sealedDeduction
  const woken = yield* vm.wake(token, Option.some("tax-return"))
  yield* vm.step(woken.sessionId, woken.root.id, "standard")
  yield* vm.step(woken.sessionId, woken.root.id, "itemized")
  yield* vm.initial("spend-approval", false, Option.none())
  yield* vm.openSession("spend-approval", Option.none())
})

test.layer(appAt("/", warmRun), { buildPerTest: true })("App, as a Play", (it) => {
  it.effect("steps, rewinds, seals and wakes, forks a What-If, switches workflows, and goes Back and Forward", () =>
    Effect.gen(function* scenario() {
      const p = yield* play
      const router = yield* Router.Router
      const token = yield* sealedDeduction
      yield* p.expect(app).toHaveAttribute("data-live", "true")
      yield* p.expect(byClass("prompt-question")).toHaveText("How will the household file?")
      yield* p.expect(byClass("metric-intake")).toHaveText("Ran 1× · never replayed")
      yield* p
        .expect(inside(byClass("source-folio"), byClass("status-pill")))
        .toHaveText(`PAUSED · LINE ${askLine("tax-return", "filing-status")}`)

      yield* p.click(choice("joint"))
      yield* p.expect(byClass("prompt-question")).toHaveText("Which deduction strategy?")
      yield* p.expect(byClass("crumb")).toHaveCount(2)
      yield* p.click(Locator.attr("data-node", "0"))
      yield* p.expect(Locator.attr("data-node", "0")).toHaveAttribute("aria-current", "step")
      yield* p.expect(byClass("prompt-question")).toHaveText("How will the household file?")
      yield* p.expect(byClass("crumb")).toHaveCount(2)
      yield* p.expect(Locator.attr("data-kept", "true")).toHaveCount(1)
      yield* p.click(choice("joint"))
      yield* p.expect(Locator.attr("data-node", "1")).toHaveAttribute("aria-current", "step")

      yield* p.click(byClass("seal-btn"))
      yield* p.expect(byClass("seal-title")).toHaveText("Freeze & Restore URL")
      yield* p.expect(byClass("seal-magic")).toHaveText("Encrypted ForkScript continuation")
      yield* p
        .expect(byClass("seal-captured"))
        .toHaveText(`Step 2 · line ${askLine("tax-return", "deduction")} · flow.ask("deduction")`)
      yield* p.expect(byClass("seal-size")).toExist()

      yield* p.type(Locator.attr("id", "wake-text"), "FRKSEAL1-not-a-token")
      yield* p.click(byClass("restore-submit"))
      yield* p.expect(byClass("seal-notice")).toHaveText(/^Couldn't restore: /u)
      yield* p.expect(byClass("seal-popup")).toExist()
      yield* p.type(Locator.attr("id", "wake-text"), `#save=${token}&wf=tax-return`)
      yield* p.click(byClass("restore-submit"))
      yield* p.expect(byClass("seal-popup")).toBeAbsent()
      yield* p.expect(byClass("notice")).toHaveText("Restored saved state at Step 2 · intake was not replayed")
      yield* p.expect(byClass("crumb")).toHaveText("Restored · Step 2")
      yield* p.expect(byClass("prompt-question")).toHaveText("Which deduction strategy?")
      yield* p.expect(byClass("metric-intake")).toHaveText("Ran 1× · never replayed")

      yield* p.click(modeItem("split"))
      assert.strictEqual(router.location().url, "/?mode=split")
      yield* p.expect(modeItem("split")).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(byClass("scenario")).toHaveCount(2)
      yield* p.click(byClass("auto-diverge"))
      yield* p.expect(byClass("metric-intake")).toHaveText("Ran 1× · never replayed")
      yield* p.expect(inside(byClass("status-a"), byClass("spine-choice"))).toHaveText("Standard Deduction")
      yield* p.expect(inside(byClass("status-b"), byClass("spine-choice"))).toHaveText("Itemized Deductions")
      yield* p.expect(byClass("auto-diverge")).toBeAbsent()
      const shelter = Locator.attr("data-line", String(askLine("tax-return", "shelter")))
      yield* p.expect(inside(shelter, byClass("cursor-flag-a"))).toHaveText("A")
      yield* p.expect(inside(shelter, byClass("cursor-flag-b"))).toHaveText("B")
      yield* p.click(inside(byClass("scenario-switch"), Locator.attr("data-scenario", "b")))
      yield* p.expect(byClass("scenario-b")).toHaveAttribute("data-selected", "true")

      yield* p.click(workflowTab("spend-approval"))
      assert.strictEqual(router.location().url, "/?wf=spend-approval&mode=split")
      yield* p.expect(app).toHaveAttribute("data-workflow", "spend-approval")
      yield* p.expect(app).toHaveAttribute("data-live", "true")
      yield* p.expect(HtmlLocator.role("tab", { name: /Spend Approval/u })).toHaveAttribute("aria-selected", "true")

      yield* router.back
      yield* TestHost.settle
      assert.strictEqual(router.location().url, "/?mode=split")
      yield* p.expect(app).toHaveAttribute("data-workflow", "tax-return")
      yield* p.expect(app).toHaveAttribute("data-live", "true")
      yield* p.expect(byClass("scenario-a")).toHaveAttribute("data-selected", "true")
      yield* p.expect(byClass("auto-diverge")).toExist()
      yield* p.expect(byClass("scenario")).toHaveCount(2)

      yield* router.forward
      yield* TestHost.settle
      assert.strictEqual(router.location().url, "/?wf=spend-approval&mode=split")
      yield* p.expect(app).toHaveAttribute("data-workflow", "spend-approval")
      yield* p.expect(byClass("notice")).toBeAbsent()
    })
  )
})

const auditedSpend = Effect.gen(function* runAuditedSpend() {
  const vm = yield* FlowVm
  const { audit } = yield* vm.initial("spend-approval", true, Option.none())
  const report = required(audit)
  const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())

  yield* vm.audit(sessionId, root.id)

  return { report, root, sessionId }
})

const warmAudit = Effect.gen(function* runWarmAudit() {
  const vm = yield* FlowVm
  const { report, root, sessionId } = yield* auditedSpend
  const extremes = required(extremesOf("spend-approval", report))
  const choicesOf = (index: number) => required(report.paths[index]).choices.map((step) => step.choice)
  yield* vm.walk(sessionId, root.id, [choicesOf(0)])
  yield* vm.walk(sessionId, root.id, [choicesOf(extremes.best.index), choicesOf(extremes.worst.index)])
  yield* vm.initial("spend-approval", false, Option.none())
})

test.layer(appAt("/?wf=spend-approval&mode=audit", warmAudit), { buildPerTest: true })("App, auditing", (it) => {
  it.effect("proves the invariants, filters the paths, inspects one in the Ledger and compares the extremes", () =>
    Effect.gen(function* scenario() {
      const p = yield* play
      const router = yield* Router.Router
      const { report } = yield* auditedSpend
      const total = report.paths.length
      const risky = report.paths.filter((path) => categoryOf("spend-approval", path, report) === "risk").length
      yield* p.expect(byClass("stamp")).toHaveCount(report.invariants.length)
      yield* p.expect(byClass("violated")).toHaveCount(0)
      yield* p.expect(byClass("stamp-mark")).toHaveCount(report.invariants.length)
      yield* p.expect(byClass("paths-count")).toHaveText(`${total} of ${total}`)

      yield* p.expect(inside(byClass("metric-primary"), Locator.tag("dt"))).toHaveText("Pending Disbursement")
      yield* p.expect(inside(byClass("paths-table"), Locator.text("Committed Spend"))).toHaveCount(1)

      yield* p.click(inside(byClass("filter"), Locator.attr("data-filter", "risk")))
      yield* p.expect(byClass("paths-count")).toHaveText(`${risky} of ${total}`)
      yield* p.click(inside(byClass("filter"), Locator.attr("data-filter", "all")))
      yield* p.expect(byClass("paths-count")).toHaveText(`${total} of ${total}`)

      yield* p.click(inside(Locator.attr("data-path", "0"), byClass("inspect-btn")))
      assert.strictEqual(router.location().url, "/?wf=spend-approval")
      yield* p.expect(byClass("terminal-title")).toHaveText(required(report.paths[0]).headline)
      yield* p.expect(byClass("crumb")).toHaveCount(required(report.paths[0]).choices.length + 1)

      yield* p.expect(inside(byClass("metric-primary"), Locator.tag("dt"))).toHaveText("Committed Spend")
      yield* p
        .expect(byClass("metric-primary-value"))
        .toHaveText(primaryOf("spend-approval", required(report.paths[0]).metrics))
      assert.notInclude(p.root.text(), "Pending Disbursement")

      yield* router.back
      yield* TestHost.settle
      assert.strictEqual(router.location().url, "/?wf=spend-approval&mode=audit")
      yield* p.expect(byClass("compare-btn")).toExist()
      yield* p.click(byClass("compare-btn"))
      assert.strictEqual(router.location().url, "/?wf=spend-approval&mode=split")
      yield* p.expect(byClass("scenario")).toHaveCount(2)
      yield* p.expect(byClass("metric-intake")).toHaveText("Ran 1× · never replayed")

      yield* p.expect(byClass("terminal")).toHaveCount(2)
      yield* p.expect(byClass("scenario-line")).toHaveCount(2)
      yield* p.expect(byClass("seal-btn")).toHaveCount(2)

      for (const lane of ["a", "b"]) {
        yield* p.expect(inside(byClass(`scenario-${lane}`), byClass("scenario-line"))).toHaveText("Returned")
        yield* p.expect(byClass(`freeze-${lane}`)).toBeDisabled(true)
        yield* p.expect(byClass(`freeze-${lane}`)).toHaveAttribute("title", "Rewind a step to freeze a paused workflow")
      }

      yield* p.expect(byClass("seal-popup")).toBeAbsent()
    })
  )
})

const warmSession = Effect.gen(function* runWarmSession() {
  const vm = yield* FlowVm
  yield* vm.initial("tax-return", false, Option.none())
  const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
  const joint = yield* vm.step(sessionId, root.id, "joint")
  yield* vm.step(sessionId, joint.id, "standard")
  yield* vm.step(sessionId, joint.id, "itemized")
  yield* vm.seal(sessionId, joint.id)
})

const playSession = (flush: TestHost.Flush, vm: Context.Context<FlowVm>) =>
  Effect.gen(function* runSession() {
    const p = yield* play
    yield* p.click(choice("joint"))
    yield* p.expect(byClass("prompt-question")).toHaveText("Which deduction strategy?")
    yield* p.click(byClass("seal-btn"))
    yield* p.expect(byClass("seal-magic")).toHaveText("Encrypted ForkScript continuation")
    yield* p.click(Locator.attr("aria-label", "Close save and restore dialog"))
    yield* p.click(byClass("fork-bridge"))
    yield* p.expect(byClass("scenario")).toHaveCount(2)
    yield* p.click(byClass("auto-diverge"))
    yield* p.expect(byClass("auto-diverge")).toBeAbsent()
    yield* p.expect(byClass("metric-intake")).toHaveText("Ran 1× · never replayed")
    yield* p.click(modeItem("run"))
    yield* p.click(Locator.attr("data-node", "0"))
    yield* p.expect(Locator.attr("data-node", "0")).toHaveAttribute("aria-current", "step")
    const log = p.root.log()

    const steps = TestHost.formatTimeline(log)
      .split("\n")
      .filter((line) => /\(dom (?:click|keydown|input)\)/u.test(line))
      .map((line) => line.replace(/#\d+\s*/u, "").trim())

    return { steps, model: JSON.stringify(p.root.model()), text: p.root.text() }
  }).pipe(Effect.scoped, Effect.provide(appWith("/", Layer.succeedContext(vm), { flush })))

test.effect("plays the same steps to the same page wherever the render runs", () =>
  Effect.gen(function* scenario() {
    const vm = yield* Layer.build(warmFlowVm(warmSession))
    const reference = yield* playSession("queued", vm)
    assert.isAbove(reference.steps.length, 5)
    assert.match(reference.steps.join("\n"), /PickedChoice \(dom click\) -> forkflow\/StepChoice/u)

    for (const flush of ["first", "last", { seed: 1 }, { seed: 2 }] as const) {
      const other = yield* playSession(flush, vm)
      assert.deepStrictEqual(other.steps, reference.steps, JSON.stringify(flush))
      assert.strictEqual(other.model, reference.model, JSON.stringify(flush))
      assert.strictEqual(other.text, reference.text, JSON.stringify(flush))
    }
  })
)

const restoredAudit = Effect.gen(function* restoredAuditScenario() {
  const vm = yield* FlowVm
  const token = yield* sealedDeduction
  const woken = yield* vm.wake(token, Option.some("tax-return"))
  const report = yield* vm.audit(woken.sessionId, woken.root.id)
  const row = required(report.paths[report.maxIndex])

  return { token, woken, report, row }
})

const warmRestoredAudit = Effect.gen(function* warmRestored() {
  const vm = yield* FlowVm
  yield* vm.initial("tax-return", false, Option.none())
  yield* vm.initial("tax-return", true, Option.none())
  yield* vm.openSession("tax-return", Option.none())
  const { woken, row } = yield* restoredAudit
  yield* vm.walk(woken.sessionId, woken.root.id, [row.choices.map((step) => step.choice)])
})

test.effect("a #save= woken mid-workflow audits from that pause, and Open in Run walks a reported path from it", () =>
  Effect.gen(function* scenario() {
    const vm = yield* Layer.build(warmFlowVm(warmRestoredAudit))
    const { token, report, row } = yield* restoredAudit.pipe(Effect.provide(vm))

    assert.isTrue(report.paths.every((path) => path.choices[0]?.askId === "deduction"))
    yield* Effect.gen(function* inspectPath() {
      const p = yield* play
      const router = yield* Router.Router
      yield* p.expect(byClass("notice")).toHaveText("Restored saved state at Step 2 · intake was not replayed")
      yield* p.expect(byClass("prompt-question")).toHaveText("Which deduction strategy?")
      yield* p.click(modeItem("audit"))
      assert.strictEqual(router.location().url, "/?mode=audit")
      yield* p.expect(byClass("paths-count")).toHaveText(`${report.paths.length} of ${report.paths.length}`)
      yield* p
        .expect(inside(byClass("audit-title"), byClass("eyebrow")))
        .toHaveText("Policy verification · Restored · Step 2")
      yield* p.expect(inside(byClass("runs-proof"), Locator.tag("dd"))).toHaveText("1")
      yield* p.click(inside(Locator.attr("data-path", String(row.index)), byClass("inspect-btn")))
      assert.strictEqual(router.location().url, "/")

      yield* p.expect(byClass("terminal-title")).toHaveText(row.headline)
      yield* p.expect(byClass("terminal-status")).toHaveText(row.metrics.status)
      yield* p.expect(byClass("metric-primary-value")).toHaveText(primaryOf("tax-return", row.metrics))
      yield* p.expect(byClass("crumb")).toHaveCount(row.choices.length + 1)
      yield* p.expect(Locator.attr("data-node", "0")).toHaveText("Restored · Step 2")
      yield* p.expect(byClass("notice")).toBeAbsent()
    }).pipe(
      Effect.scoped,
      Effect.provide(appWith("/", Layer.succeedContext(vm), { hash: `#save=${token}&wf=tax-return` }))
    )
  })
)

test.layer(
  appAt(
    "/",
    Effect.gen(function* scenario() {
      const vm = yield* FlowVm
      yield* vm.initial("tax-return", false, Option.none())
      const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
      yield* vm.step(sessionId, root.id, "joint")
    }),
    { hash: "#save=garbage&wf=tax-return" }
  ),
  { buildPerTest: true }
)("App, opened from a malformed #save= link", (it) => {
  it.effect("shows the restore failure as an alert, clears the hash, and keeps the fresh workflow live", () =>
    Effect.gen(function* scenario() {
      const p = yield* play
      yield* p.expect(app).toHaveAttribute("data-live", "true")
      yield* p.expect(Locator.and(byClass("notice"), byClass("tone-error"))).toHaveText(restoreFailed)
      yield* p.expect(Locator.and(byClass("notice"), byClass("tone-error"))).toHaveAttribute("role", "alert")
      yield* p.expect(byClass("prompt-question")).toHaveText("How will the household file?")
      yield* p.expect(byClass("crumb")).toHaveCount(0)

      yield* p.click(choice("joint"))
      yield* p.expect(byClass("prompt-question")).toHaveText("Which deduction strategy?")
    })
  )
})

test.layer(
  appAt(
    "/?save=garbage",
    Effect.gen(function* scenario() {
      const vm = yield* FlowVm
      yield* vm.initial("tax-return", false, Option.none())
      yield* vm.openSession("tax-return", Option.none())
      yield* vm.initial("spend-approval", false, Option.none())
      yield* vm.openSession("spend-approval", Option.none())
    })
  ),
  { buildPerTest: true }
)("App, opened from a malformed ?save= link", (it) => {
  it.effect("shows the restore failure as an alert above the fresh workflow, hydrated as the server rendered it", () =>
    Effect.gen(function* scenario() {
      const p = yield* play
      yield* p.expect(app).toHaveAttribute("data-live", "true")
      yield* p.expect(Locator.and(byClass("notice"), byClass("tone-error"))).toHaveText(restoreFailed)
      yield* p.expect(byClass("prompt-question")).toHaveText("How will the household file?")

      yield* p.click(workflowTab("spend-approval"))
      yield* p.expect(byClass("notice")).toBeAbsent()
    })
  )
})

test.effect(
  "each switch and each Back or Forward opens a session with a new id, and every one is closed by unmount",
  () =>
    Effect.gen(function* scenario() {
      const warmed = yield* Layer.build(
        warmFlowVm(
          Effect.gen(function* runWarmed() {
            const vm = yield* FlowVm

            for (const workflowId of WorkflowIds) {
              yield* vm.initial(workflowId, false, Option.none())
              yield* vm.openSession(workflowId, Option.none())
            }
          })
        )
      )

      const inner = Context.get(warmed, FlowVm)
      const opened: SessionId[] = []
      const closed: SessionId[] = []

      const recording: FlowVmApi = {
        ...inner,
        openSession: (workflowId, token) =>
          Effect.map(inner.openSession(workflowId, token), (session) => {
            const sessionId = SessionIdSchema.make(`${session.sessionId}#${opened.length + 1}`)
            opened.push(sessionId)

            return { ...session, sessionId }
          }),
        closeSession: (sessionId) =>
          Effect.sync(() => {
            closed.push(sessionId)
          }),
      }

      const shown: string[] = []
      yield* Effect.gen(function* navigateSessions() {
        const p = yield* play
        const router = yield* Router.Router

        const liveIn = (workflowId: string) =>
          Effect.gen(function* runLiveIn() {
            yield* p.expect(app).toHaveAttribute("data-workflow", workflowId)
            yield* p.expect(app).toHaveAttribute("data-live", "true")
            const model = yield* Schema.decodeUnknownEffect(AppModelSchema)(p.root.model())
            shown.push(required(model.session).sessionId)
          })

        yield* liveIn("tax-return")
        yield* p.click(workflowTab("spend-approval"))
        yield* liveIn("spend-approval")
        yield* p.click(workflowTab("dunning-recovery"))
        yield* liveIn("dunning-recovery")
        yield* router.back
        yield* TestHost.settle
        yield* liveIn("spend-approval")
        yield* router.forward
        yield* TestHost.settle
        yield* liveIn("dunning-recovery")

        assert.lengthOf(opened, 5)
        assert.isFalse(
          closed.includes(required(opened[4])),
          "the session on screen is open until the Play's Scope exits"
        )
      }).pipe(Effect.scoped, Effect.provide(appWith("/", Layer.succeed(FlowVm, recording))))

      assert.isTrue(closed.includes(required(opened[4])), "the Play's Scope exit closed the session on screen")

      assert.lengthOf(opened, 5)
      assert.strictEqual(new Set(opened).size, 5)
      assert.deepStrictEqual(
        opened.map((id) => Number(id.split("#")[1])),
        [1, 2, 3, 4, 5]
      )
      assert.deepStrictEqual(shown, opened)

      for (const sessionId of opened) {
        assert.include(closed, sessionId)
      }

      assert.include(closed, required(opened.at(-1)))
      assert.isTrue(closed.every((sessionId) => opened.includes(sessionId)))
    })
)
