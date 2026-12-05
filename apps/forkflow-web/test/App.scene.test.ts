/**
 * ForkFlow's folios as Scenes: the rendered view after each step, with every Command answered by its real work against
 * the inline ForkScript VM. Kit children (Tabs, ToggleGroups) speak through `childEmit`, as a Scene runs only the
 * page's own update.
 */
import { Command, Router } from "@effect/ui"
import { Tabs, TabsEvents, ToggleGroup, ToggleGroupEvents } from "@effect/ui-kit"
import { HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { Effect, Option } from "effect"

import { askLine } from "#components/WorkflowSource"
import { categoryOf, primaryOf, secondaryOf } from "#domain/Catalog"
import type { SessionId } from "#domain/Flow"

import { AppNoDeps, AuditSession, CloseSession, OpenSession, ReadSaveLink, SealNode, StepChoice } from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { searchOfRoute } from "../src/routes.ts"
import { FlowVm } from "../src/services/FlowVm.ts"
import { initialOf, routeAt, settle, TestServices, webMcpMountAt } from "./fixtures.ts"

const byClass = Locator.className
const inside = Locator.inside
const choice = (id: string) => Locator.attr("data-choice", id)

/** The route a pending `Router.Push` carries. */
const pushedRoute = (s: {
  readonly pending: ReadonlyArray<{ readonly command: { readonly name: string; readonly args: unknown } }>
}) => {
  const push = s.pending.find((entry) => entry.command.name === Command.nameOf(Router.Push))
  const args = push?.command.args
  return typeof args === "object" && args !== null && "route" in args ? args.route : undefined
}

/** The page at `url`, with its query loaded and its session opened by the real VM. */
const openAt = (url: string) =>
  Effect.gen(function* () {
    const route = routeAt(url)
    const search = searchOfRoute(route)
    const s = yield* HtmlScene.make(AppNoDeps, { route })
    s.expectMount(webMcpMountAt(route))
    const initial = yield* initialOf(search.wf, search.mode === "audit")
    s.loaded("initial", initial)
    yield* settle(s, OpenSession)
    yield* settle(s, ReadSaveLink)
    // Audit Policy audits the live session's own root once it opens.
    if (search.mode === "audit") yield* settle(s, AuditSession)
    return { s, initial }
  })

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })("App scene", (it) => {
  describe("Ledger Run", () => {
    it.effect("shows the paused flow.ask, its choices, the ledger, the source cursor and the paused locals", () =>
      Effect.gen(function* () {
        const { initial, s } = yield* openAt("/")
        const line = askLine("tax-return", "filing-status")
        assert.strictEqual(initial.root.view._tag, "Paused")
        const frame = initial.root.view._tag === "Paused" ? initial.root.view.frame : undefined
        s.expect(byClass("wordmark"))
          .toHaveText("ForkFlow")
          .expect(byClass("brand-sub"))
          .toHaveText("Branch, verify, and freeze TypeScript on ForkScript")
          .expect(byClass("prompt-question"))
          .toHaveText("How will the household file?")
          .expect(byClass("prompt-eyebrow"))
          .toHaveText(`Step 1 · Paused at line ${line}`)
          .expect(byClass("choice"))
          .toHaveCount(2)
          // An untouched first pause has nothing to rewind to: no trail yet, the workflow's context in its place.
          .expect(byClass("crumbs"))
          .toBeAbsent()
          .expect(byClass("crumb"))
          .toHaveCount(0)
          .expect(inside(byClass("folio-kicker"), byClass("lede-long")))
          .toHaveText("Household federal return · $218,000 W-2 and 1099 income")
          .expect(inside(byClass("folio-kicker"), byClass("lede-short")))
          .toHaveText("Household federal return · $218,000 W-2 & 1099")
          .expect(inside(choice("joint"), byClass("choice-impact")))
          .toHaveText("Wide brackets · +$1,200 credit")
          .expect(inside(choice("separate"), byClass("choice-impact")))
          .toHaveText("Half brackets · no care credit")
          .expect(inside(byClass("source-folio"), byClass("status-pill")))
          .toHaveText(`PAUSED · LINE ${line}`)
          // The strip reads money, not the paused line: the prompt and the source already show where it paused.
          .expect(byClass("metric-line"))
          .toBeAbsent()
          .expect(byClass("metric-intake"))
          .toHaveText("Ran 1× · never replayed")
          // Before any filing choice the figure is the household's base, and the strip says so.
          .expect(inside(byClass("metric-primary"), Locator.attr("data-settled", "false")))
          .toHaveText("Baseline Tax Est.")
          .expect(byClass("metric-primary-value"))
          .toHaveText(primaryOf("tax-return", frame!.metrics))
          .expect(byClass("metric-secondary-value"))
          .toHaveText(secondaryOf("tax-return", frame!.metrics))
          .expect(Locator.attr("data-line", String(line)))
          .toExist()
          .expect(inside(byClass("source-folio"), byClass("hot")))
          .toHaveCount(1)
          .expect(inside(byClass("source-folio"), byClass("hot-cont")))
          .toHaveCount(0)
          .expect(byClass("source-file"))
          .toHaveText("taxReturn(flow)")
          .expect(byClass("source-sub"))
          .toHaveText("Plain TypeScript · 5 pause points · no await or replay")
          // The phone's code peek shows the same paused call, whole (no dangling comma), and links to the full code.
          .expect(inside(byClass("code-peek"), byClass("tok-ask")))
          .toHaveText("flow.ask")
          .expect(inside(byClass("code-peek"), byClass("status-pill")))
          .toBeAbsent()
          .expect(inside(byClass("code-peek"), byClass("peek-line")))
          .toHaveCount(1)
          .expect(inside(byClass("code-peek"), byClass("peek-no")))
          .toHaveCount(1)
          .expect(inside(byClass("code-peek"), byClass("peek-more")))
          .toHaveAttribute("href", "#workflow-source")
          .expect(byClass("peek-more"))
          .toHaveText("Code & values ↓")
          .expect(Locator.attr("id", "workflow-source"))
          .toExist()
          // One whispered fork right under the choices, worded for Step 1's two paths; the strip has none in the Run.
          .expect(byClass("fork-btn"))
          .toHaveCount(1)
          .expect(inside(byClass("prompt"), byClass("fork-bridge")))
          .toHaveAttribute("data-step", "1")
          .expect(inside(byClass("fork-bridge"), byClass("label-long")))
          .toHaveText("Or fork and compare both paths")
          .expect(inside(byClass("fork-bridge"), byClass("label-short")))
          .toBeAbsent()
          .expect(byClass("fork-bridge"))
          .toHaveAttribute("aria-label", "Or fork and compare both paths")
          .expect(byClass("fork-bridge"))
          .toHaveAttribute("data-options", "2")
          .expect(inside(byClass("strip"), byClass("fork-btn")))
          .toBeAbsent()
          // The strip is the folio sheet's top band, framed with the folio it describes.
          .expect(inside(byClass("workspace-sheet"), byClass("strip")))
          .toExist()
          .expect(inside(byClass("workspace-sheet"), byClass("run-folio")))
          .toExist()
          // Each choice card reads as a button: its impact, then its action, and names what flow.ask returns for it.
          .expect(byClass("choice-cue"))
          .toHaveCount(2)
          .expect(inside(choice("joint"), byClass("choice-cue")))
          .toHaveText("File Joint →")
          .expect(inside(choice("separate"), byClass("choice-cue")))
          .toHaveText("File Separate →")
          .expect(inside(choice("joint"), byClass("choice-token")))
          .toHaveText('"joint"')
          .expect(inside(choice("separate"), byClass("choice-token")))
          .toHaveText('"separate"')
          .expect(byClass("seal-btn"))
          .toBeDisabled(false)
          .expect(byClass("seal-btn"))
          .toHaveAttributes({
            "aria-label": "Freeze to URL",
            title: "Freeze this exact paused step into a shareable URL",
          })
          .expect(inside(byClass("seal-btn"), byClass("label-long")))
          .toHaveText("Freeze to URL")
          .expect(byClass("wake-btn"))
          .toHaveText("Restore URL")
          // Freeze to URL is the outlined secondary; Restore URL the quieter borderless ghost beside it.
          .expect(Locator.and(byClass("seal-btn"), byClass("btn-outline")))
          .toExist()
          .expect(Locator.and(byClass("wake-btn"), byClass("btn-ghost")))
          .toExist()
          // The strip is the pair's one home at every width: nothing beside the paused step.
          .expect(inside(byClass("strip-actions"), byClass("seal-btn")))
          .toExist()
          .expect(inside(byClass("strip-actions"), byClass("wake-btn")))
          .toExist()
          .expect(byClass("run-utils"))
          .toBeAbsent()
          .expect(byClass("ledger"))
          .toHaveAttribute("aria-label", "Audit Ledger")
          .expect(byClass("locals"))
          .toHaveAttribute("aria-label", `Values at line ${line}`)
          .expect(byClass("notice"))
          .toBeAbsent()
          .expect(inside(byClass("locals"), byClass("local")))
          .toHaveCount(Object.keys(frame!.locals).length)
          // One kind cell per ledger row, and the header's.
          .expect(inside(byClass("ledger-table"), byClass("col-kind")))
          .toHaveCount(frame!.ledger.length + 1)
        assert.isAbove(frame!.ledger.length, 0)
      })
    )

    it.effect("a choice resumes the VM to the next flow.ask; a crumb rewinds without a Command", () =>
      Effect.gen(function* () {
        const { s } = yield* openAt("/")
        s.click(choice("joint")).expectHas(StepChoice)
        yield* settle(s, StepChoice)
        s.expect(byClass("prompt-question"))
          .toHaveText("Which deduction strategy?")
          .expect(byClass("crumb"))
          .toHaveCount(2)
          // Once a filing choice is made the figure is no longer the base.
          .expect(inside(byClass("metric-primary"), Locator.attr("data-settled", "false")))
          .toHaveText("Est. Total Tax")
          .expect(inside(byClass("source-folio"), byClass("status-pill")))
          .toHaveText(`PAUSED · LINE ${askLine("tax-return", "deduction")}`)
          .expect(byClass("prompt-eyebrow"))
          .toHaveText(`Step 2 · Paused at line ${askLine("tax-return", "deduction")}`)
          // Past the first step, the fork under the choices forks from this step, and says so.
          .expect(inside(byClass("prompt"), byClass("fork-bridge")))
          .toHaveText("⑂Or fork and compare Step 2→")
          .expect(byClass("fork-bridge"))
          .toHaveAttribute("data-step", "2")
          .expect(byClass("fork-btn"))
          .toBeDisabled(false)
          .expect(inside(byClass("strip"), byClass("fork-btn")))
          .toBeAbsent()
          .click(Locator.attr("data-node", "0"))
          .expectNone()
          .expect(Locator.attr("data-node", "0"))
          .toHaveAttribute("aria-current", "step")
          .expect(byClass("crumb"))
          .toHaveCount(2)
          .expect(byClass("choice-explored"))
          .toHaveCount(1)
          .expect(byClass("prompt-question"))
          .toHaveText("How will the household file?")
          // Rewound to Step 1 with Step 2 still on the trail, the fork follows the frame: Step 1's wording, never Step 2's.
          .expect(byClass("fork-bridge"))
          .toHaveAttribute("data-step", "1")
          .expect(inside(byClass("fork-bridge"), byClass("label-long")))
          .toHaveText("Or fork and compare both paths")
          .expect(inside(byClass("prompt"), Locator.text("Or fork and compare Step 2")))
          .toHaveCount(0)
      })
    )

    it.effect(
      "the source toggle shows while the run is paused, and disappears once it returns with the whole function shown",
      () =>
        Effect.gen(function* () {
          const { s } = yield* openAt("/?wf=spend-approval")
          const toggle = inside(byClass("source-foot"), byClass("btn-link"))
          s.expect(toggle)
            .toHaveText("Show full source")
            .expect(toggle)
            .toHaveAttribute("aria-pressed", "false")
            .click(toggle)
            .expectNone()
            .expect(toggle)
            .toHaveText("Focus on the paused line")
            .expect(toggle)
            .toHaveAttribute("aria-pressed", "true")
            .click(toggle)
            .expect(toggle)
            .toHaveText("Show full source")
            .click(choice("cancel"))
            .expectHas(StepChoice)
          yield* settle(s, StepChoice)
          // Returned: no cursor to focus on, the whole function already on screen, so no toggle that would do nothing.
          s.expect(inside(byClass("source-folio"), byClass("status-pill")))
            .toHaveText("RETURNED")
            .expect(byClass("source-range"))
            .toHaveText(/^\d+ lines$/)
            .expect(toggle)
            .toBeAbsent()
            .expect(inside(byClass("source-folio"), byClass("btn-link")))
            .toHaveCount(0)
        })
    )

    it.effect("Freeze to URL asks the VM for a FRKSEAL1 envelope and badges its size", () =>
      Effect.gen(function* () {
        const { s } = yield* openAt("/?wf=dunning-recovery")
        s.expect(byClass("size-badge")).toBeAbsent().click(byClass("seal-btn")).expectHas(SealNode)
        yield* settle(s, SealNode)
        s.expect(inside(byClass("seal-btn"), byClass("size-badge")))
          .toHaveText(/^\d+(\.\d)? KB$/)
          // The phone footer's Freeze to URL (hidden on a wide screen by `styles.css`) wears the same badge.
          .expect(inside(byClass("url-footer-seal"), byClass("size-badge")))
          .toHaveText(/^\d+(\.\d)? KB$/)
      })
    )

    it.effect("a Run that moves past the frozen step drops the badge; rewinding to it shows the badge again", () =>
      Effect.gen(function* () {
        const { s } = yield* openAt("/")
        s.click(byClass("seal-btn")).expectHas(SealNode)
        yield* settle(s, SealNode)
        s.expect(inside(byClass("seal-btn"), byClass("size-badge")))
          .toHaveText(/^\d+(\.\d)? KB$/)
          .click(choice("joint"))
          .expectHas(StepChoice)
        yield* settle(s, StepChoice)
        s.expect(byClass("size-badge"))
          .toBeAbsent()
          .click(Locator.attr("data-node", "0"))
          .expect(inside(byClass("seal-btn"), byClass("size-badge")))
          .toHaveText(/^\d+(\.\d)? KB$/)
      })
    )
  })

  describe("the run's fork", () => {
    /** A Tax Return pause reached by `choices`, sealed into a token for a `?save=` link of its own. */
    const savedAfter = (choices: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const vm = yield* FlowVm
        const { root, sessionId } = yield* Effect.orDie(vm.openSession("tax-return", Option.none()))
        let id = root.id
        for (const choice of choices) id = (yield* Effect.orDie(vm.step(sessionId, id, choice))).id
        const token = yield* Effect.orDie(vm.seal(sessionId, id))
        yield* Effect.orDie(vm.closeSession(sessionId))
        return token
      })

    // Step 2 (deduction) has two choices and forks into both; Step 3 (shelter) has three and compares two of them.
    for (const [step, choices, label] of [
      [2, ["joint"], "Or fork and compare Step 2"],
      [3, ["joint", "standard"], "Or compare two Step 3 choices"],
    ] as const) {
      it.effect(
        `a restored Step ${step} offers its own fork under the choices, worded by its frame, not its trail`,
        () =>
          Effect.gen(function* () {
            const token = yield* savedAfter(choices)
            const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt(`/?wf=tax-return&save=${token}`) })
            s.expectMount(webMcpMountAt(routeAt(`/?wf=tax-return&save=${token}`)))
            s.loaded("initial", yield* initialOf("tax-return", false, Option.some(token)))
            yield* settle(s, OpenSession)
            yield* settle(s, ReadSaveLink)
            // The restored pause is the trail's only step, and still forks.
            s.expect(byClass("crumb"))
              .toHaveCount(1)
              .expect(byClass("prompt-eyebrow"))
              .toHaveText(new RegExp(`^Step ${step} · `))
              .expect(byClass("fork-btn"))
              .toHaveCount(1)
              .expect(inside(byClass("prompt"), byClass("fork-bridge")))
              .toHaveAttribute("data-step", String(step))
              .expect(byClass("fork-bridge"))
              .toHaveText(`⑂${label}→`)
              .expect(byClass("fork-bridge"))
              .toHaveAttribute("aria-label", label)
              .expect(byClass("fork-bridge"))
              .toBeDisabled(false)
          })
      )
    }
  })

  describe("the fork bridge on a pause with three or more choices", () => {
    for (const wf of ["spend-approval", "dunning-recovery"] as const) {
      it.effect(`${wf} Step 1 offers to compare two of its choices, never "both paths"`, () =>
        Effect.gen(function* () {
          const { initial, s } = yield* openAt(`/?wf=${wf}`)
          const frame = initial.root.view._tag === "Paused" ? initial.root.view.frame : undefined
          assert.strictEqual(frame?.step, 1)
          assert.isAbove(frame!.options.length, 2)
          s.expect(byClass("choice"))
            .toHaveCount(frame!.options.length)
            .expect(byClass("fork-bridge"))
            .toHaveText("⑂Or fork and compare two choices→")
            .expect(byClass("fork-bridge"))
            .toHaveAttribute("aria-label", "Or fork and compare two choices")
            .expect(byClass("fork-bridge"))
            .toHaveAttribute("data-options", String(frame!.options.length))
            .expect(byClass("fork-bridge"))
            .toHaveAttribute("title", "Compare two of Step 1's choices")
            // Neither its visible words nor its accessible name promise "both paths" of a three-way pause.
            .expect(inside(byClass("prompt"), Locator.text("both paths")))
            .toHaveCount(0)
            .expect(Locator.attr("aria-label", /both paths/))
            .toHaveCount(0)
        })
      )
    }
  })

  describe("What-If Split", () => {
    it.effect(
      "Re-fork from A waits on a fresh split, wakes once a scenario steps, and waits again once re-forked",
      () =>
        Effect.gen(function* () {
          const { s } = yield* openAt("/?mode=split")
          const refork = inside(byClass("strip"), byClass("fork-btn"))
          s.expect(refork)
            .toHaveAttribute("aria-label", "Re-fork from A")
            .expect(refork)
            .toBeDisabled(true)
            .click(inside(byClass("scenario-b"), choice("separate")))
            .expectHas(StepChoice)
          yield* settle(s, StepChoice)
          s.expect(inside(byClass("scenario-b"), byClass("prompt-question")))
            .toHaveText("Which deduction strategy?")
            .expect(refork)
            .toBeDisabled(false)
            // Re-forking puts both scenarios back on A's paused step: nothing left to re-fork.
            .click(refork)
            .expectNone()
            .expect(inside(byClass("scenario-b"), byClass("prompt-question")))
            .toHaveText("How will the household file?")
            .expect(refork)
            .toBeDisabled(true)
        })
    )

    it.effect("forks at the first pause, diverges both scenarios and shows the delta spine and both cursors", () =>
      Effect.gen(function* () {
        const { s } = yield* openAt("/?mode=split")
        s.expect(byClass("scenario"))
          .toHaveCount(2)
          .expect(byClass("metric-intake"))
          .toHaveText("Ran 1× · never replayed")
          .expect(byClass("metric-primary-value"))
          .toHaveText("Same step · pick choices")
          // Re-fork from A sits in the strip, and again in the phone's footer under the active scenario (CSS shows one).
          .expect(byClass("fork-btn"))
          .toHaveCount(2)
          .expect(inside(byClass("strip"), byClass("fork-btn")))
          .toHaveText("⑂Re-fork from ARe-fork")
          .expect(inside(byClass("mobile-split-footer"), byClass("fork-btn")))
          .toHaveText("⑂Re-fork from ARe-fork")
          // A fresh split already sits on its fork: re-forking from A would change nothing, so it waits.
          .expect(inside(byClass("strip"), byClass("fork-btn")))
          .toBeDisabled(true)
          .expect(inside(byClass("mobile-split-footer"), byClass("fork-btn")))
          .toBeDisabled(true)
          .expect(inside(byClass("workspace-sheet"), byClass("split-folio")))
          .toExist()
          .expect(byClass("seal-lane"))
          .toHaveCount(2)
          .expect(inside(byClass("scenario-b"), byClass("seal-lane")))
          .toHaveText("Freeze B URL")
          .expect(byClass("spine-eyebrow"))
          .toHaveText("B vs A · live difference")
          .expect(byClass("diverge-btn"))
          .toHaveText("Compare two choices")
          // The cue under the workspace says what each side does while either is paused, never "Freeze either side".
          .expect(byClass("workspace-cue"))
          .toHaveText("Step either branch · Freeze a paused branch to a URL · Rewind to the fork to try another path")
          .expect(inside(byClass("workspace"), Locator.text("Freeze either side")))
          .toHaveCount(0)
          // In the split, Freeze names the scenario the A/B toggle shows.
          .expect(inside(byClass("seal-btn"), byClass("label-long")))
          .toHaveText("Freeze A URL")
          .click(byClass("diverge-btn"))
          .expectHas(StepChoice)
        yield* settle(s, StepChoice)
        yield* settle(s, StepChoice)
        s.expect(byClass("diverge-btn"))
          .toBeAbsent()
          // Both scenarios stepped off the fork: Re-fork from A now forks again from A's paused step.
          .expect(inside(byClass("strip"), byClass("fork-btn")))
          .toBeDisabled(false)
          .expect(byClass("metric-intake"))
          .toHaveText("Ran 1× · never replayed")
          // Each lane names the choice it diverged on, not a shared status line.
          .expect(inside(byClass("status-a"), byClass("spine-choice")))
          .toHaveText("Married Filing Jointly")
          .expect(inside(byClass("status-b"), byClass("spine-choice")))
          .toHaveText("Married Filing Separately")
          .expect(byClass("metric-primary-value"))
          .toHaveText(/^Δ [+−]\$[\d,]+$/)
          .expect(byClass("metric-line"))
          .toHaveText(`A L${askLine("tax-return", "deduction")} · B L${askLine("tax-return", "deduction")}`)
          .expect(inside(byClass("cursor-legend"), byClass("pill-a")))
          .toHaveText(`A · L${askLine("tax-return", "deduction")}`)
          .expect(inside(byClass("cursor-legend"), byClass("pill-b")))
          .toHaveText(`B · L${askLine("tax-return", "deduction")}`)
          .expect(byClass("fork-marker"))
          .toHaveCount(2)
          // In the split the source shows each cursor's letter in a gutter, never over the code.
          .expect(inside(byClass("inspector"), byClass("code-badge")))
          .toHaveCount(2)
          .expect(byClass("code-pills"))
          .toBeAbsent()
          .expect(byClass("split-folio"))
          .toHaveAttribute("data-scenario", "a")
          .childEmit(ToggleGroup, "scenario", ToggleGroupEvents.Toggled({ value: ["b"] }))
          .expect(byClass("split-folio"))
          .toHaveAttribute("data-scenario", "b")
          .expect(inside(byClass("seal-btn"), byClass("label-long")))
          .toHaveText("Freeze B URL")
          .expect(byClass("seal-btn"))
          .toHaveAttribute("data-lane", "b")
          .expect(byClass("spine-value"))
          .toHaveCount(2)
          // The phone footer under the active scenario names the same scenario.
          .expect(inside(byClass("url-footer-seal"), byClass("label-long")))
          .toHaveText("Freeze B URL")
          .expect(byClass("url-footer-seal"))
          .toHaveAttribute("data-lane", "b")
          // Freezing B badges Freeze B URL (in the strip and the phone footer) with B's snapshot; Freeze A URL never
          // wears it, as A sits on another node.
          .click(byClass("seal-btn"))
          .expectHas(SealNode)
        yield* settle(s, SealNode)
        s.expect(byClass("size-badge"))
          .toHaveCount(2)
          .expect(inside(byClass("seal-btn"), byClass("size-badge")))
          .toHaveText(/^\d+(\.\d)? KB$/)
          .expect(inside(byClass("url-footer-seal"), byClass("size-badge")))
          .toHaveText(/^\d+(\.\d)? KB$/)
          .childEmit(ToggleGroup, "scenario", ToggleGroupEvents.Toggled({ value: ["a"] }))
          .expect(inside(byClass("seal-btn"), byClass("label-long")))
          .toHaveText("Freeze A URL")
          .expect(inside(byClass("url-footer-seal"), byClass("label-long")))
          .toHaveText("Freeze A URL")
          .expect(byClass("size-badge"))
          .toBeAbsent()
          .childEmit(ToggleGroup, "scenario", ToggleGroupEvents.Toggled({ value: ["b"] }))
          .expect(byClass("size-badge"))
          .toHaveCount(2)
      })
    )
  })

  describe("Verify Rules", () => {
    it.effect("Dunning Recovery's outcome bounds name the ARR it retains, as the strip, terminal and Compare do", () =>
      Effect.gen(function* () {
        const { initial, s } = yield* openAt("/?wf=dunning-recovery&mode=audit")
        s.expect(byClass("bound-min"))
          .toHaveText("Min retained arr")
          .expect(byClass("bound-max"))
          .toHaveText("Max retained arr")
          .expect(inside(byClass("bounds"), Locator.text("recovered arr")))
          .toHaveCount(0)
          .expect(inside(byClass("bounds"), Locator.text("Recovered ARR")))
          .toHaveCount(0)
        assert.isAbove(initial.audit!.paths.length, 0)
      })
    )

    it.effect("stamps every invariant proved, bounds the outcomes and filters the paths ledger", () =>
      Effect.gen(function* () {
        const { initial, s } = yield* openAt("/?wf=spend-approval&mode=audit")
        const report = initial.audit!
        const risky = report.paths.filter((path) => categoryOf("spend-approval", path, report) === "risk").length
        const optimal = report.paths.filter((path) => categoryOf("spend-approval", path, report) === "optimal").length
        s.expect(byClass("stamp"))
          .toHaveCount(report.invariants.length)
          .expect(byClass("violated"))
          .toHaveCount(0)
          .expect(inside(byClass("audit-title"), byClass("eyebrow")))
          .toHaveText("Policy verification")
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
          // The strip reads the proof in Verify Rules: paths checked, invariants proved, the outcome range.
          .expect(byClass("metric-paths"))
          .toHaveText("30 / 30")
          .expect(byClass("metric-invariants"))
          .toHaveText(`${report.invariants.length} / ${report.invariants.length} Proved`)
          .expect(byClass("metric-primary-value"))
          .toHaveText("$0 – $44,400")
        assert.isAbove(optimal, 0)
        assert.isAbove(risky, 0)
      })
    )
  })

  describe("Verify Rules before and without a report", () => {
    /** The page at `url` with a query that carries no audit, its session open and its own audit asked of the VM. */
    const openUnaudited = (url: string) =>
      Effect.gen(function* () {
        const route = routeAt(url)
        const s = yield* HtmlScene.make(AppNoDeps, { route })
        s.expectMount(webMcpMountAt(route))
        s.loaded("initial", yield* initialOf(searchOfRoute(route).wf, false))
        yield* settle(s, OpenSession)
        yield* settle(s, ReadSaveLink)
        const audit = s.pending.find((entry) => entry.command.name === Command.nameOf(AuditSession))
        const args = audit?.command.args
        const sessionId = typeof args === "object" && args !== null && "sessionId" in args ? args.sessionId : undefined
        assert.isDefined(sessionId, "the live session's own audit is in flight")
        return { s, sessionId: sessionId as SessionId }
      })

    it.effect("while the audit explores, the page says so and never claims every path resumed", () =>
      Effect.gen(function* () {
        const { s } = yield* openUnaudited("/?wf=spend-approval&mode=audit")
        s.expect(byClass("audit-pending"))
          .toHaveAttribute("role", "status")
          .expect(inside(byClass("audit-pending"), Locator.text("Exploring every reachable path…")))
          .toExist()
          .expect(byClass("audit-failed"))
          .toBeAbsent()
          .expect(byClass("workspace-cue"))
          .toBeAbsent()
          .expect(Locator.text("Every reachable path verified"))
          .toHaveCount(0)
        yield* settle(s, AuditSession)
        // With the report on screen, the cue says what was proved and what to do with it.
        s.expect(byClass("workspace-cue")).toHaveText(
          "Every reachable path verified · Click Open in Run on any row · Compare Best vs. Worst"
        )
      })
    )

    it.effect(
      "a failed audit says it couldn't verify the rules, as an alert with the VM's reason, and claims nothing",
      () =>
        Effect.gen(function* () {
          const { s, sessionId } = yield* openUnaudited("/?wf=dunning-recovery&mode=audit")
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
            .expect(byClass("workspace-cue"))
            .toBeAbsent()
            .expect(Locator.text("Every reachable path verified"))
            .toHaveCount(0)
            // The panel carries the reason: the sheet doesn't repeat it as a notice.
            .expect(byClass("notice"))
            .toBeAbsent()
            // A way out that works: a fresh session of the same workflow and mode, never "reload", which keeps ?save=.
            .expect(inside(byClass("audit-failed"), byClass("start-fresh")))
            .toHaveText("Start fresh")
            .expect(byClass("start-fresh"))
            .toHaveAttribute("href", "/?wf=dunning-recovery&mode=audit")
            .expect(Locator.text("reload"))
            .toHaveCount(0)
            .expect(Locator.text("Reload"))
            .toHaveCount(0)
            // A plain click opens a brand-new session itself, never relying on a route the failed session already has.
            .click(byClass("start-fresh"))
            .expectHas(CloseSession.make({ sessionId }))
            .expectHas(OpenSession)
            .expectHas(Router.Push)
          assert.deepStrictEqual(pushedRoute(s), routeAt("/?wf=dunning-recovery&mode=audit"))
          s.resolve(Router.Push, "navigated")
          yield* settle(s, CloseSession)
          yield* settle(s, OpenSession)
          // The audit now in flight is a brand-new session's, never the one whose audit failed.
          const audit = s.pending.find((entry) => entry.command.name === Command.nameOf(AuditSession))?.command.args
          const audited =
            typeof audit === "object" && audit !== null && "sessionId" in audit ? audit.sessionId : undefined
          assert.isDefined(audited)
          assert.notStrictEqual(audited, sessionId)
          yield* settle(s, AuditSession)
          s.expect(byClass("audit-failed")).toBeAbsent().expect(byClass("workspace-cue")).toExist()
        })
    )
  })

  describe("masthead", () => {
    it.effect("the workflow Tabs and the mode group navigate; the URL's route then re-renders the page", () =>
      Effect.gen(function* () {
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
          // The tab already showing, and the mode already on, push nothing.
          .childEmit(Tabs, "workflows", TabsEvents.Selected({ value: "tax-return", activationDirection: "none" }))
          .childEmit(ToggleGroup, "mode", ToggleGroupEvents.Toggled({ value: ["run"] }))
          .expectNone()
      })
    )

    it.effect("names the three modes plainly, none of them the fork's own label", () =>
      Effect.gen(function* () {
        const { s } = yield* openAt("/")
        s.expect(inside(byClass("mode-seg"), Locator.attr("data-mode", "run")))
          .toHaveText("Run")
          .expect(inside(byClass("mode-seg"), Locator.attr("data-mode", "split")))
          .toHaveText("Fork & Compare")
          .expect(inside(byClass("mode-seg"), Locator.attr("data-mode", "audit")))
          .toHaveText("Verify Rules")
          // The run's own fork is a whispered line under the choices, worded apart from the Fork & Compare mode.
          .expect(inside(byClass("mode-seg"), byClass("fork-btn")))
          .toBeAbsent()
          .expect(byClass("fork-bridge"))
          .toHaveCount(1)
      })
    )

    it.effect(
      "All 10 Demos is a real link to the gallery, marked with a catalog grid; a plain click loads that document",
      () =>
        Effect.gen(function* () {
          const { s } = yield* openAt("/")
          s.expect(Locator.attr("id", "demos-link"))
            .toHaveAttributes({ href: "/", "aria-label": "All 10 Demos" })
            .expect(Locator.attr("id", "demos-link"))
            .toHaveText("All 10 Demos10 Demos")
            .expect(inside(Locator.attr("id", "demos-link"), byClass("demos-grid")))
            .toHaveAttribute("aria-hidden", "true")
            // It leaves the app: a full document load of the site's root, never a route of ForkFlow's own.
            .click(Locator.attr("id", "demos-link"))
            .expectExact(Router.Load.make({ href: "/" }))
            .resolve(Router.Load, "navigated")
        })
    )

    it.effect("a page that isn't in the ledger says so, with a way back", () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
        s.expectMount(webMcpMountAt(routeAt("/nowhere")))
        yield* settle(s, ReadSaveLink)
        s.expect(byClass("missing-title"))
          .toHaveText("This workflow page doesn't exist")
          .expect(byClass("strip"))
          .toBeAbsent()
          .expect(Locator.attr("href", "/"))
          .toExist()
      })
    )

    it.effect('Run on the 404 leads back to the workflow page, though the model\'s mode is already "run"', () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
        s.expectMount(webMcpMountAt(routeAt("/nowhere")))
        yield* settle(s, ReadSaveLink)
        // The 404's model keeps the default mode, "run": the button must still lead somewhere.
        s.childEmit(ToggleGroup, "mode", ToggleGroupEvents.Toggled({ value: ["run"] })).expectExact(Router.Push)
        assert.deepStrictEqual(pushedRoute(s), routeAt("/"))
        s.resolve(Router.Push, "navigated")
      })
    )
  })
})
