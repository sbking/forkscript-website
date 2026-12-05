// @vitest-environment happy-dom
/**
 * ForkFlow as it ships, played on `TestHost`: its own Commands and query, the real ui-kit Tabs, ToggleGroups and
 * Dialog, and a memory Router for Back and Forward. The VM is the real inline one, warmed with the calls each Play
 * makes (see `warmFlowVm`), since a settle doesn't wait for the VM's real-time slices.
 */
import { Router } from "@effect/ui"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schema } from "effect"

import { askLine } from "#components/WorkflowSource"
import { categoryOf, extremesOf, primaryOf } from "#domain/Catalog"
import { type AuditPath, SessionId, WorkflowIds } from "#domain/Flow"

import { App, AppModel, restoreFailed } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { FlowVm, type FlowVmApi } from "../src/services/FlowVm.ts"
import { appAt, appWith, warmFlowVm } from "./fixtures.ts"

const byClass = Locator.className
const inside = Locator.inside
const button = (name: string) => HtmlLocator.role("button", { name })
const choice = (id: string) => Locator.attr("data-choice", id)
const modeItem = (mode: string) => inside(byClass("mode-seg"), Locator.attr("data-mode", mode))
const workflowTab = (id: string) => inside(byClass("workflow-tabs"), Locator.attr("data-workflow", id))
const app = byClass("app")

const play = HtmlPlay.make(App, Router.props(AppRoute))

/** The warmed token of the Tax Return paused at its deduction, filed jointly. */
const sealedDeduction = Effect.gen(function* () {
  const vm = yield* FlowVm
  const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
  const joint = yield* vm.step(sessionId, root.id, "joint")
  return yield* vm.seal(sessionId, joint.id)
})

/**
 * What the run Play asks of the VM: the Tax Return's first pause, a joint filing and the seal there, a wake of that
 * seal and both deductions from it, and the Spend Approval's first pause.
 */
const warmRun = Effect.gen(function* () {
  const vm = yield* FlowVm
  yield* vm.initial("tax-return", false, Option.none())
  const token = yield* sealedDeduction
  const woken = yield* vm.wake(token, Option.some("tax-return"))
  yield* vm.step(woken.sessionId, woken.root.id, "standard")
  yield* vm.step(woken.sessionId, woken.root.id, "itemized")
  yield* vm.initial("spend-approval", false, Option.none())
  yield* vm.openSession("spend-approval", Option.none())
})

it.layer(appAt("/", warmRun), { buildPerTest: true, timeout: 180_000 })("App, as a Play", (it) => {
  it.effect("steps, rewinds, seals and wakes, forks a What-If, switches workflows, and goes Back and Forward", () =>
    Effect.gen(function* () {
      const p = yield* play
      const router = yield* Router.Router
      const token = yield* sealedDeduction
      yield* p.expect(app).toHaveAttribute("data-live", "true")
      yield* p.expect(byClass("prompt-question")).toHaveText("How will the household file?")
      yield* p.expect(byClass("metric-intake")).toHaveText("Ran 1× · never replayed")
      yield* p
        .expect(inside(byClass("source-folio"), byClass("status-pill")))
        .toHaveText(`PAUSED · LINE ${askLine("tax-return", "filing-status")}`)

      // A choice resumes the paused flow.ask; the crumb rewinds; the same choice again is a jump.
      yield* p.click(choice("joint"))
      yield* p.expect(byClass("prompt-question")).toHaveText("Which deduction strategy?")
      yield* p.expect(byClass("crumb")).toHaveCount(2)
      yield* p.click(Locator.attr("data-node", "0"))
      yield* p.expect(Locator.attr("data-node", "0")).toHaveAttribute("aria-current", "step")
      yield* p.expect(byClass("prompt-question")).toHaveText("How will the household file?")
      yield* p.expect(byClass("crumb")).toHaveCount(2)
      yield* p.expect(byClass("choice-explored")).toHaveCount(1)
      yield* p.click(choice("joint"))
      yield* p.expect(Locator.attr("data-node", "1")).toHaveAttribute("aria-current", "step")

      // Save Link freezes the deduction into FRKSEAL1, in the kit Dialog; the format stays inspectable there.
      yield* p.click(byClass("seal-btn"))
      yield* p.expect(byClass("seal-title")).toHaveText("Freeze & Restore State")
      yield* p.expect(byClass("seal-magic")).toHaveText("FRKSEAL1")
      yield* p
        .expect(byClass("seal-captured"))
        .toHaveText(`Step 2 · line ${askLine("tax-return", "deduction")} · flow.ask("deduction")`)
      yield* p.expect(byClass("size-badge")).toExist()

      // A typo stays in the paste box with the reason; the real token wakes a fresh session.
      yield* p.type(Locator.attr("id", "wake-text"), "FRKSEAL1-not-a-token")
      yield* p.click(button("Restore state"))
      yield* p.expect(byClass("seal-notice")).toHaveText(/^Couldn't restore: /)
      yield* p.expect(byClass("seal-popup")).toExist()
      yield* p.type(Locator.attr("id", "wake-text"), `#save=${token}&wf=tax-return`)
      yield* p.click(button("Restore state"))
      yield* p.expect(byClass("seal-popup")).toBeAbsent()
      yield* p.expect(byClass("notice")).toHaveText("Restored saved state at Step 2 · intake was not replayed")
      yield* p.expect(byClass("crumb")).toHaveText("Restored · Step 2")
      yield* p.expect(byClass("prompt-question")).toHaveText("Which deduction strategy?")
      yield* p.expect(byClass("metric-intake")).toHaveText("Ran 1× · never replayed")

      // Compare forks at the restored pause; Compare Both Choices resumes it twice.
      yield* p.click(modeItem("split"))
      assert.strictEqual(router.location().url, "/?mode=split")
      yield* p.expect(modeItem("split")).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(byClass("scenario")).toHaveCount(2)
      yield* p.click(byClass("diverge-btn"))
      yield* p.expect(byClass("metric-intake")).toHaveText("Ran 1× · never replayed")
      yield* p.expect(inside(byClass("status-a"), byClass("spine-choice"))).toHaveText("Standard Deduction")
      yield* p.expect(inside(byClass("status-b"), byClass("spine-choice"))).toHaveText("Itemized Deductions")
      yield* p.expect(byClass("diverge-btn")).toBeAbsent()
      yield* p
        .expect(inside(byClass("cursor-legend"), byClass("pill-a")))
        .toHaveText(`A · L${askLine("tax-return", "shelter")}`)
      yield* p.click(inside(byClass("scenario-seg"), Locator.attr("data-scenario", "b")))
      yield* p.expect(byClass("split-folio")).toHaveAttribute("data-scenario", "b")

      // The Spend Approval tab opens its own session in the same mode.
      yield* p.click(workflowTab("spend-approval"))
      assert.strictEqual(router.location().url, "/?wf=spend-approval&mode=split")
      yield* p.expect(app).toHaveAttribute("data-workflow", "spend-approval")
      yield* p.expect(app).toHaveAttribute("data-live", "true")
      yield* p.expect(HtmlLocator.role("tab", { name: /Spend Approval/ })).toHaveAttribute("aria-selected", "true")

      // Back restores the choices made there, and a fresh session forked at its first pause; none of the VM's state.
      yield* router.back
      yield* TestHost.settle
      assert.strictEqual(router.location().url, "/?mode=split")
      yield* p.expect(app).toHaveAttribute("data-workflow", "tax-return")
      yield* p.expect(app).toHaveAttribute("data-live", "true")
      yield* p.expect(byClass("split-folio")).toHaveAttribute("data-scenario", "b")
      yield* p.expect(byClass("diverge-btn")).toExist()
      yield* p.expect(byClass("scenario")).toHaveCount(2)

      yield* router.forward
      yield* TestHost.settle
      assert.strictEqual(router.location().url, "/?wf=spend-approval&mode=split")
      yield* p.expect(app).toHaveAttribute("data-workflow", "spend-approval")
      yield* p.expect(byClass("notice")).toBeAbsent()
    })
  )
})

// ---------------------------------------------------------------------------------------------------------------
// Audit Policy: the prover's stamps and paths, a path inspected in the Ledger, and the extremes compared
// ---------------------------------------------------------------------------------------------------------------

const auditedSpend = Effect.gen(function* () {
  const vm = yield* FlowVm
  const { audit } = yield* vm.initial("spend-approval", true, Option.none())
  const report = audit!
  const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
  // Audit Policy audits the live session's root as soon as it opens.
  yield* vm.audit(sessionId, root.id)
  return { report, root, sessionId }
})

const warmAudit = Effect.gen(function* () {
  const vm = yield* FlowVm
  const { report, root, sessionId } = yield* auditedSpend
  const extremes = extremesOf("spend-approval", report)!
  const choicesOf = (index: number) => report.paths[index]!.choices.map((step) => step.choice)
  yield* vm.walk(sessionId, root.id, [choicesOf(0)])
  yield* vm.walk(sessionId, root.id, [choicesOf(extremes.best.index), choicesOf(extremes.worst.index)])
  yield* vm.initial("spend-approval", false, Option.none())
})

it.layer(appAt("/?wf=spend-approval&mode=audit", warmAudit), { buildPerTest: true, timeout: 180_000 })(
  "App, auditing",
  (it) => {
    it.effect("proves the invariants, filters the paths, inspects one in the Ledger and compares the extremes", () =>
      Effect.gen(function* () {
        const p = yield* play
        const router = yield* Router.Router
        const { report } = yield* auditedSpend
        const total = report.paths.length
        const risky = report.paths.filter((path) => categoryOf("spend-approval", path, report) === "risk").length
        yield* p.expect(byClass("stamp")).toHaveCount(report.invariants.length)
        yield* p.expect(byClass("violated")).toHaveCount(0)
        yield* p.expect(byClass("stamp-mark")).toHaveCount(report.invariants.length)
        yield* p.expect(byClass("paths-count")).toHaveText(`${total} of ${total}`)
        // Every audited path has returned: its spend is committed (disbursed, or $0 once released), never pending.
        assert.include(p.root.text(), "Committed Spend")
        assert.notInclude(p.root.text(), "Pending Disbursement")

        yield* p.click(inside(byClass("filter-seg"), Locator.attr("data-filter", "risk")))
        yield* p.expect(byClass("paths-count")).toHaveText(`${risky} of ${total}`)
        yield* p.click(inside(byClass("filter-seg"), Locator.attr("data-filter", "all")))
        yield* p.expect(byClass("paths-count")).toHaveText(`${total} of ${total}`)

        // Inspect walks the path in the live VM and shows its end in the Ledger Run.
        yield* p.click(inside(Locator.attr("data-path", "0"), byClass("inspect-btn")))
        assert.strictEqual(router.location().url, "/?wf=spend-approval")
        yield* p.expect(byClass("terminal-headline")).toHaveText(report.paths[0]!.headline)
        yield* p.expect(byClass("crumb")).toHaveCount(report.paths[0]!.choices.length + 1)
        // The returned path's strip and Terminal both name its figure as settled.
        yield* p
          .expect(inside(byClass("metric-primary"), Locator.attr("data-settled", "true")))
          .toHaveText("Committed Spend")
        yield* p
          .expect(inside(byClass("terminal-figures"), Locator.attr("data-settled", "true")))
          .toHaveText("Committed Spend")
        assert.notInclude(p.root.text(), "Pending Disbursement")

        yield* router.back
        yield* TestHost.settle
        assert.strictEqual(router.location().url, "/?wf=spend-approval&mode=audit")
        yield* p.expect(byClass("compare-btn")).toExist()
        yield* p.click(byClass("compare-btn"))
        assert.strictEqual(router.location().url, "/?wf=spend-approval&mode=split")
        yield* p.expect(byClass("scenario")).toHaveCount(2)
        yield* p.expect(byClass("metric-intake")).toHaveText("Ran 1× · never replayed")
        // Both scenarios returned: each Terminal carries its figures, so no second KPI block repeats them.
        yield* p.expect(byClass("terminal")).toHaveCount(2)
        yield* p.expect(byClass("scenario-kpis")).toHaveCount(0)
        yield* p.expect(byClass("metric-line")).toHaveText("A done · B done")

        // Both scenarios returned: Freeze A URL is disabled, and says why, rather than open a dialog with nothing in it.
        yield* p.expect(byClass("seal-btn")).toBeDisabled(true)
        yield* p
          .expect(byClass("seal-btn"))
          .toHaveAttribute("title", "This branch has finished: rewind a step to freeze it")
        yield* p.expect(byClass("seal-popup")).toBeAbsent()
      })
    )
  }
)

// ---------------------------------------------------------------------------------------------------------------
// The same steps and page wherever the render falls
// ---------------------------------------------------------------------------------------------------------------

const warmSession = Effect.gen(function* () {
  const vm = yield* FlowVm
  yield* vm.initial("tax-return", false, Option.none())
  const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
  const joint = yield* vm.step(sessionId, root.id, "joint")
  yield* vm.step(sessionId, joint.id, "standard")
  yield* vm.step(sessionId, joint.id, "itemized")
  yield* vm.seal(sessionId, joint.id)
})

const session = (flush: TestHost.Flush, vm: Context.Context<FlowVm>) =>
  Effect.gen(function* () {
    const p = yield* play
    yield* p.click(choice("joint"))
    yield* p.expect(byClass("prompt-question")).toHaveText("Which deduction strategy?")
    yield* p.click(byClass("seal-btn"))
    yield* p.expect(byClass("seal-magic")).toHaveText("FRKSEAL1")
    yield* p.click(Locator.attr("aria-label", "Close save and restore dialog"))
    yield* p.click(byClass("fork-btn"))
    yield* p.expect(byClass("scenario")).toHaveCount(2)
    yield* p.click(byClass("diverge-btn"))
    yield* p.expect(byClass("diverge-btn")).toBeAbsent()
    yield* p.expect(byClass("metric-intake")).toHaveText("Ran 1× · never replayed")
    yield* p.click(modeItem("run"))
    yield* p.click(Locator.attr("data-node", "0"))
    yield* p.expect(Locator.attr("data-node", "0")).toHaveAttribute("aria-current", "step")
    const log = p.root.log()
    const steps = TestHost.formatTimeline(log)
      .split("\n")
      .filter((line) => /\(dom (click|keydown|input)\)/.test(line))
      .map((line) => line.replace(/#\d+\s*/, "").trim())
    return { steps, model: JSON.stringify(p.root.model()), text: p.root.text() }
  }).pipe(Effect.scoped, Effect.provide(appWith("/", Layer.succeedContext(vm), { flush })))

it.effect(
  "plays the same steps to the same page wherever the render runs",
  () =>
    Effect.gen(function* () {
      const vm = yield* Layer.build(warmFlowVm(warmSession))
      const reference = yield* session("queued", vm)
      assert.isAbove(reference.steps.length, 5)
      assert.match(reference.steps.join("\n"), /PickedChoice \(dom click\) -> forkflow\/StepChoice/)
      for (const flush of ["first", "last", { seed: 1 }, { seed: 2 }] as const) {
        const other = yield* session(flush, vm)
        assert.deepStrictEqual(other.steps, reference.steps, JSON.stringify(flush))
        assert.strictEqual(other.model, reference.model, JSON.stringify(flush))
        assert.strictEqual(other.text, reference.text, JSON.stringify(flush))
      }
    }),
  { timeout: 180_000 }
)

// ---------------------------------------------------------------------------------------------------------------
// A woken save, audited from its own pause
// ---------------------------------------------------------------------------------------------------------------

const outcomeText = (outcome: string) => outcome.replace(/-/g, " ").replace(/^\w/, (letter) => letter.toUpperCase())

it.effect(
  "a #save= woken mid-workflow audits from that pause, and Inspect in Ledger walks a reported path from it",
  () =>
    Effect.gen(function* () {
      const warmed: { token: string; row: AuditPath | undefined; paths: number; firstAsks: ReadonlyArray<string> } = {
        token: "",
        row: undefined,
        paths: 0,
        firstAsks: [],
      }
      const warm = Effect.gen(function* () {
        const vm = yield* FlowVm
        yield* vm.initial("tax-return", false, Option.none())
        yield* vm.initial("tax-return", true, Option.none())
        yield* vm.openSession("tax-return", Option.none())
        // Paused at "Which deduction strategy?", filed jointly: the #save= link the page opens with.
        const token = yield* sealedDeduction
        const woken = yield* vm.wake(token, Option.some("tax-return"))
        const report = yield* vm.audit(woken.sessionId, woken.root.id)
        const row = report.paths[report.maxIndex]!
        yield* vm.walk(woken.sessionId, woken.root.id, [row.choices.map((step) => step.choice)])
        warmed.token = token
        warmed.row = row
        warmed.paths = report.paths.length
        warmed.firstAsks = report.paths.map((path) => path.choices[0]?.askId ?? "")
      })
      const vm = yield* Layer.build(warmFlowVm(warm))
      const row = warmed.row!
      // Every reported path starts at the woken deduction, never at the filing status the workflow starts with.
      assert.isTrue(warmed.firstAsks.every((askId) => askId === "deduction"))
      yield* Effect.gen(function* () {
        const p = yield* play
        const router = yield* Router.Router
        yield* p.expect(byClass("notice")).toHaveText("Restored saved state at Step 2 · intake was not replayed")
        yield* p.expect(byClass("prompt-question")).toHaveText("Which deduction strategy?")
        yield* p.click(modeItem("audit"))
        assert.strictEqual(router.location().url, "/?mode=audit")
        yield* p.expect(byClass("paths-count")).toHaveText(`${warmed.paths} of ${warmed.paths}`)
        yield* p.expect(byClass("audit-lede")).toHaveText(/^Audited from the restored pause at Step 2: /)
        yield* p.expect(byClass("metric-paths")).toHaveText(`${warmed.paths} / ${warmed.paths}`)
        yield* p.click(inside(Locator.attr("data-path", String(row.index)), byClass("inspect-btn")))
        assert.strictEqual(router.location().url, "/")
        // The Ledger ends where the reported row said it would, stepping from the woken pause.
        yield* p.expect(byClass("terminal-headline")).toHaveText(row.headline)
        yield* p.expect(inside(byClass("terminal"), byClass("outcome-chip"))).toHaveText(outcomeText(row.outcome))
        yield* p.expect(byClass("metric-primary-value")).toHaveText(primaryOf("tax-return", row.metrics))
        yield* p.expect(byClass("crumb")).toHaveCount(row.choices.length + 1)
        yield* p.expect(Locator.attr("data-node", "0")).toHaveText("Restored · Step 2")
        yield* p.expect(byClass("notice")).toBeAbsent()
      }).pipe(
        Effect.scoped,
        Effect.provide(appWith("/", Layer.succeedContext(vm), { hash: `#save=${warmed.token}&wf=tax-return` }))
      )
    }),
  { timeout: 180_000 }
)

// ---------------------------------------------------------------------------------------------------------------
// Links that can't be restored: said out loud, with the fresh workflow open underneath
// ---------------------------------------------------------------------------------------------------------------

it.layer(
  appAt(
    "/",
    Effect.gen(function* () {
      const vm = yield* FlowVm
      yield* vm.initial("tax-return", false, Option.none())
      const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
      yield* vm.step(sessionId, root.id, "joint")
    }),
    { hash: "#save=garbage&wf=tax-return" }
  ),
  { buildPerTest: true, timeout: 180_000 }
)("App, opened from a malformed #save= link", (it) => {
  it.effect("shows the restore failure as an alert, clears the hash, and keeps the fresh workflow live", () =>
    Effect.gen(function* () {
      const p = yield* play
      yield* p.expect(app).toHaveAttribute("data-live", "true")
      yield* p.expect(Locator.and(byClass("notice"), byClass("tone-error"))).toHaveText(restoreFailed)
      yield* p.expect(Locator.and(byClass("notice"), byClass("tone-error"))).toHaveAttribute("role", "alert")
      yield* p.expect(byClass("prompt-question")).toHaveText("How will the household file?")
      yield* p.expect(byClass("crumb")).toHaveCount(0)
      // The page goes on working: a choice still resumes the fresh session.
      yield* p.click(choice("joint"))
      yield* p.expect(byClass("prompt-question")).toHaveText("Which deduction strategy?")
    })
  )
})

it.layer(
  appAt(
    "/?save=garbage",
    Effect.gen(function* () {
      const vm = yield* FlowVm
      yield* vm.initial("tax-return", false, Option.none())
      yield* vm.openSession("tax-return", Option.none())
      yield* vm.initial("spend-approval", false, Option.none())
      yield* vm.openSession("spend-approval", Option.none())
    })
  ),
  { buildPerTest: true, timeout: 180_000 }
)("App, opened from a malformed ?save= link", (it) => {
  it.effect("shows the restore failure as an alert above the fresh workflow, hydrated as the server rendered it", () =>
    Effect.gen(function* () {
      const p = yield* play
      yield* p.expect(app).toHaveAttribute("data-live", "true")
      yield* p.expect(Locator.and(byClass("notice"), byClass("tone-error"))).toHaveText(restoreFailed)
      yield* p.expect(byClass("prompt-question")).toHaveText("How will the household file?")
      // A workflow tab drops the broken `?save=`, and the alert with it.
      yield* p.click(workflowTab("spend-approval"))
      yield* p.expect(byClass("notice")).toBeAbsent()
    })
  )
})

// ---------------------------------------------------------------------------------------------------------------
// Session lifecycle: unmemoized ids, every session the page lets go of closed
// ---------------------------------------------------------------------------------------------------------------

it.effect(
  "each switch and each Back or Forward opens a session with a new id, and every one is closed by unmount",
  () =>
    Effect.gen(function* () {
      const warmed = yield* Layer.build(
        warmFlowVm(
          Effect.gen(function* () {
            const vm = yield* FlowVm
            for (const workflowId of WorkflowIds) {
              yield* vm.initial(workflowId, false, Option.none())
              yield* vm.openSession(workflowId, Option.none())
            }
          })
        )
      )
      const inner = Context.get(warmed, FlowVm)
      const opened: Array<SessionId> = []
      const closed: Array<SessionId> = []
      const counter = { next: 0 }
      // The warmed answers, each open under a fresh, increasing id, with every close recorded.
      const recording: FlowVmApi = {
        ...inner,
        openSession: (workflowId, token) =>
          Effect.map(inner.openSession(workflowId, token), (session) => {
            const sessionId = SessionId.make(`${session.sessionId}#${++counter.next}`)
            opened.push(sessionId)
            return { ...session, sessionId }
          }),
        closeSession: (sessionId) => Effect.sync(() => void closed.push(sessionId)),
      }
      const shown: Array<string> = []
      yield* Effect.gen(function* () {
        const p = yield* play
        const router = yield* Router.Router
        const liveIn = (workflowId: string) =>
          Effect.gen(function* () {
            yield* p.expect(app).toHaveAttribute("data-workflow", workflowId)
            yield* p.expect(app).toHaveAttribute("data-live", "true")
            shown.push(String(Schema.decodeUnknownSync(AppModel)(p.root.model()).session?.sessionId))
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
        // The fifth session is still on screen: nothing has closed it yet, right up to the Play's last moment.
        assert.lengthOf(opened, 5)
        assert.isFalse(closed.includes(opened[4]!), "the session on screen is open until the Play's Scope exits")
      }).pipe(Effect.scoped, Effect.provide(appWith("/", Layer.succeed(FlowVm, recording))))
      // The Play's Scope has exited: that, and only that, closed the fifth session.
      assert.isTrue(closed.includes(opened[4]!), "the Play's Scope exit closed the session on screen")
      // Five opens, five distinct ids in the order they were made, each the one on screen at its step.
      assert.lengthOf(opened, 5)
      assert.strictEqual(new Set(opened).size, 5)
      assert.deepStrictEqual(
        opened.map((id) => Number(id.split("#")[1])),
        [1, 2, 3, 4, 5]
      )
      assert.deepStrictEqual(shown, opened)
      // Every session the page let go of was closed, Back and Forward included, and nothing else was. That includes
      // the last one, still on screen until the Play unmounted: its lease closed it with the root's Scope.
      for (const sessionId of opened) assert.include(closed, sessionId)
      assert.include(closed, opened.at(-1)!)
      assert.isTrue(closed.every((sessionId) => opened.includes(sessionId)))
    }),
  { timeout: 180_000 }
)
