import { Router } from "@effect/ui"
import { Dialog, Tabs, ToggleGroup, ToggleGroupEvents } from "@effect/ui-kit"
import { HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it as test } from "@effect/vitest"
import { Effect, Layer, Predicate, Schema } from "effect"

import {
  browserSandboxConfirmed,
  browserSandboxUnavailable,
  engineChoiceNote,
  engineIndicatorText,
  excerptTabs,
  handlerExcerpts,
  memoryReadout,
  notExecuted,
  offersEngineChoice,
  parityText,
  runtimeReadout,
  runtimeHealthy,
  rustStatusOf,
  SANDBOX_IF_SUPPORTED,
  SANDBOX_UNAVAILABLE,
  tsSandboxHint,
  UNKNOWN_RUNNER_FAILED,
  UNREACHABLE_NO_SANDBOX,
  UNREACHABLE_SANDBOX_CRASHED,
  unreachableNote,
} from "#components/engine-dialog"
import { indentKey, LivePolicyEditor, LivePolicyEditorEvents, RestoreDraft } from "#components/live-policy-editor"
import type { LivePolicyEditorProps } from "#components/live-policy-editor"
import {
  elapsedReadout,
  protectedFacts,
  sandboxReadout,
  stateImpactReadout,
  stopBadge,
} from "#components/scenario-probe"
import { matrixFaultOf, cellCaption, forkNoteText, SelectedCellBar, steppedCase } from "#components/stress-matrix"
import {
  Gates,
  checkName,
  gateCaption,
  gateOf,
  gateText,
  marginWords,
  money,
  traceText,
  worstIndexOf,
} from "#components/view-format"
import { domainMeta, policyTemplates } from "#domain/domains"
import { explainCopyFor } from "#domain/guide-content"
import { highlightLines } from "#domain/highlight"
import { injectLoop } from "#domain/policy-ast"

import { ExplainTopicSchema, AppMessage } from "../src/app-message.ts"
import {
  Parity,
  liveDraftOf,
  parityOf,
  parityRequestOf,
  searchOf,
  shownOf,
  stressRequestOf,
  sweepRequestOf,
} from "../src/app-state.ts"
import { RerunStress, rerunStress } from "../src/app-update.ts"
import { App, AppNoDeps, autoTuneToneOf } from "../src/app.ts"
import {
  NO_WORKER_FOR_EDIT,
  RUNNER_FAILED_NO_WORKER,
  RUST_API_UNREACHABLE,
  SimFailed,
  WORKER_FAILED,
} from "../src/domain/sim.ts"
import type { Check, SimRun, StressReport } from "../src/domain/sim.ts"
import { AppRoute } from "../src/routes.ts"
import {
  BundledRuns,
  consoleAt,
  FinishedTransition,
  LeavePanel,
  PrecomputedEngine,
  requestFor,
  restoredModel,
} from "./fixtures.ts"

type ConsoleRoute = ReturnType<typeof consoleRoute>

const consoleRoute = (search: Record<string, string> = {}) => {
  const route = consoleAt(search)

  if (!Predicate.isTagged(route, "Console")) {
    throw new Error(`Not the console: ${JSON.stringify(search)}`)
  }

  return route
}

const rerunComplete = undefined

const pushSearch = (route: ConsoleRoute, patch: Partial<ConsoleRoute["search"]>) =>
  Router.patchSearch(AppRoute, route, patch, { history: "push" })

const shownIn = (s: Story.Steps<typeof AppNoDeps>) => shownOf(s.queries.stress, searchOf(s.model.route).domain)

const start = (search: Record<string, string> = {}) =>
  Effect.gen(function* startApp() {
    const runs = yield* BundledRuns
    const s = yield* Story.make(AppNoDeps, { route: consoleAt(search) })

    return { s, runs }
  })

const asVm = (run: SimRun, vmKind: SimRun["vmKind"], report?: (report: StressReport) => StressReport): SimRun => {
  if (run.report.mode !== "stress") {
    throw new Error("not a stress run")
  }

  return { ...run, vmKind, report: report === undefined ? run.report : report(run.report) }
}

const successfulRun = (run: SimRun) => ({ run, failure: null, waiting: false })

const noteOf = (shown: Parameters<typeof runtimeReadout>[0], worker: boolean | null) =>
  runtimeReadout(shown, rustStatusOf(shown, "rust"), worker).note

const failed = (reason: SimFailed["reason"], elapsedMs = 451, vmKind: SimFailed["vmKind"] = "browser-ts-worker") =>
  new SimFailed({
    reason,
    message: reason,
    line: null,
    vmKind,
    elapsedMs,
    timeoutMs: 450,
    rustAvailable: vmKind === "rust-native",
  })

const check = (overrides: Partial<Check>): Check => ({
  name: "margin",
  op: ">=",
  unit: "%",
  actual: 33.33,
  limit: 15,
  margin: 18.33,
  tolerance: 3,
  pass: true,
  ...overrides,
})

const tokens = (source: string) =>
  highlightLines(source)
    .flat()
    .filter((t) => t.text.trim() !== "")

const facts = (vmKind: SimFailed["vmKind"], reason: SimFailed["reason"] = "timeout") =>
  protectedFacts(true, vmKind, reason).map(({ fact }) => fact)

const timedOutOn = (vmKind: SimFailed["vmKind"]) =>
  gateCaption(gateOf({ run: null, failure: failed("timeout", 451, vmKind), waiting: false }))

test.layer(BundledRuns.layer)("App story", (it) => {
  describe("the stress pass", () => {
    it.effect("asks for the pricing buggy rule on the Rust VM, and shows the blocked gate once it lands", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        assert.deepStrictEqual(stressRequestOf(s.model), requestFor("pricing"))
        assert.isUndefined(sweepRequestOf(s.model))
        assert.isTrue(shownIn(s).waiting)
        assert.strictEqual(gateOf(shownIn(s))._tag, "Running")
        s.loaded("stress", runs.pricing)
        const gate = gateOf(shownIn(s))
        assert.strictEqual(gate._tag, "Blocked")
        assert.match(gateText(gate), /^COMMIT BLOCKED · \d\/50 VIOLATIONS$/u)
      })
    )

    it.effect("shows a confined run when the injected loop times out, and no matrix it didn't produce", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
        const source = injectLoop(policyTemplates.pricing.buggy)
        s.send(AppMessage.RequestedInjectLoopPolicy({ source }))
        assert.strictEqual(stressRequestOf(s.model)?.source, source)
        assert.isUndefined(sweepRequestOf(s.model))
        s.loadFailed(
          "stress",
          new SimFailed({
            reason: "timeout",
            message: "VM confined the policy: no result within the 450 ms budget (TimeoutExceeded).",
            line: null,
            vmKind: "rust-native",
            elapsedMs: 451.2,
            timeoutMs: 450,
            rustAvailable: true,
          })
        )
        const shown = shownIn(s)
        assert.strictEqual(gateText(gateOf(shown)), "SANDBOX STOPPED · TIME LIMIT")
        assert.isNull(shown.run)
        assert.strictEqual(shown.failure?.reason, "timeout")
      })
    )

    it.effect("never draws one domain's matrix under another while the new domain's run is pending", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
          .send(AppMessage.SelectedDomainTab({ value: "order-risk" }))
          .expectExact(pushSearch(consoleRoute(), { domain: "order-risk" }))
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.ChangedRoute({ route: consoleAt({ domain: "order-risk" }) }))
        s.keepPending("stress")
        assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })
        s.loaded("stress", runs.orderRisk)
        assert.strictEqual(shownIn(s).run, runs.orderRisk)
      })
    )
  })

  describe("the command header", () => {
    it.effect("records the domain and the VM engine in the URL, and ignores what isn't one", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
          .send(AppMessage.SelectedDomainTab({ value: "pricing" }))
          .expectNone()
          .send(AppMessage.SelectedDomainTab({ value: "crypto" }))
          .expectNone()
          .send(AppMessage.ToggledVmEngine({ value: [] }))
          .expectNone()
          .send(AppMessage.ToggledVmEngine({ value: ["ts"] }))
          .expectExact(pushSearch(consoleRoute(), { vm: "ts" }))
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.ChangedRoute({ route: consoleAt({ vm: "ts" }) }))
        assert.deepStrictEqual(stressRequestOf(s.model), requestFor("pricing", "stress", { engine: "ts" }))
        s.loaded("stress", runs.pricingTs)
        assert.strictEqual(gateOf(shownIn(s))._tag, "Blocked")
      })
    )
  })

  describe("the policy rule bay", () => {
    it.effect("runs the user's draft as the domain's source, and the template's own text as the template", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
        const edited = `${policyTemplates.pricing.buggy}\n// reviewed`
        s.send(AppMessage.RequestedRunPolicy({ source: edited }))
        assert.strictEqual(s.model.sources.pricing, edited)
        assert.strictEqual(stressRequestOf(s.model)?.source, edited)
        s.keepPending("stress")
        s.send(AppMessage.RequestedRunPolicy({ source: policyTemplates.pricing.buggy }))
        assert.isNull(s.model.sources.pricing)
        assert.strictEqual(shownIn(s).run, runs.pricing)
      })
    )

    it.effect("keeps the editor's live draft, so the phone's Auto-Tune grades exactly what the editor shows", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
        assert.strictEqual(liveDraftOf(s.model, "pricing"), policyTemplates.pricing.buggy)
        s.send(AppMessage.EditedPolicyDraft({ source: policyTemplates.pricing.fixed }))
        assert.strictEqual(s.model.drafts.pricing, policyTemplates.pricing.fixed)
        assert.isNull(s.model.sources.pricing)
        s.send(AppMessage.RequestedAutoTunePolicy({ source: liveDraftOf(s.model, "pricing") }))
        assert.strictEqual(stressRequestOf(s.model)?.source, policyTemplates.pricing.fixed)
        assert.strictEqual(sweepRequestOf(s.model)?.source, policyTemplates.pricing.fixed)
        s.keepPending("stress").keepPending("sweep")
        assert.isNull(s.model.drafts.pricing)
        assert.strictEqual(liveDraftOf(s.model, "pricing"), policyTemplates.pricing.fixed)
      })
    )

    it.effect("puts the active template back over a dirty draft, and tells the editor to show it", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing).send(
          AppMessage.EditedPolicyDraft({ source: `${policyTemplates.pricing.buggy}\n// draft` })
        )
        assert.strictEqual(s.model.resets.pricing, 0)
        s.send(AppMessage.PickedPolicyRule({ variant: "buggy" }))
        assert.isNull(s.model.drafts.pricing)
        assert.isNull(s.model.sources.pricing)
        assert.strictEqual(s.model.resets.pricing, 1)
        assert.strictEqual(s.model.resets["order-risk"], 0)
        assert.strictEqual(liveDraftOf(s.model, "pricing"), policyTemplates.pricing.buggy)
      })
    )

    it.effect("runs an unchanged template again on Restore template after a failed run, and only then", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
          .send(AppMessage.PickedPolicyRule({ variant: "buggy" }))
          .expectNone()
        s.send(AppMessage.RequestedRunPolicy({ source: policyTemplates.pricing.buggy }))
          .expectExact(rerunStress(requestFor("pricing")))
          .resolve(RerunStress, rerunComplete)
        s.loadFailed(
          "stress",
          new SimFailed({
            reason: "engine",
            message: `${WORKER_FAILED}The forksim worker failed: transient`,
            line: null,
            vmKind: "browser-ts-worker",
            elapsedMs: 0,
            timeoutMs: 450,
            rustAvailable: false,
            fallback: RUST_API_UNREACHABLE,
          })
        )
        assert.isNotNull(shownIn(s).failure)
        s.send(AppMessage.PickedPolicyRule({ variant: "buggy" }))
          .expectExact(rerunStress(requestFor("pricing")))
          .resolve(RerunStress, rerunComplete)
        assert.deepStrictEqual(stressRequestOf(s.model), requestFor("pricing"))
        s.loaded("stress", runs.pricing)
        assert.isNull(shownIn(s).failure)
        assert.strictEqual(gateOf(shownIn(s))._tag, "Blocked")
        s.send(AppMessage.RequestedRunPolicy({ source: policyTemplates.pricing.buggy }))
          .expectExact(rerunStress(requestFor("pricing")))
          .resolve(RerunStress, rerunComplete)
        s.loadFailed(
          "stress",
          new SimFailed({
            reason: "engine",
            message: `${WORKER_FAILED}The forksim worker failed: transient`,
            line: null,
            vmKind: "browser-ts-worker",
            elapsedMs: 0,
            timeoutMs: 450,
            rustAvailable: false,
            fallback: RUST_API_UNREACHABLE,
          })
        )
        s.send(AppMessage.PickedPolicyRule({ variant: "fixed" })).expectNone()
        s.loaded("stress", runs.pricingFixed)
        assert.strictEqual(gateText(gateOf(shownIn(s))), "COMMIT ALLOWED · 50/50 PASS")
      })
    )

    it.effect("switches to the fixed rule, dropping the edit and the sweep, and opens the gate", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
          .send(AppMessage.RequestedAutoTunePolicy({ source: policyTemplates.pricing.buggy }))
          .keepPending("sweep")
        assert.isTrue(s.model.sweeps.pricing)
        s.send(AppMessage.PickedPolicyRule({ variant: "fixed" }))
        assert.strictEqual(s.model.variants.pricing, "fixed")
        assert.isFalse(s.model.sweeps.pricing)
        assert.isNull(s.model.sources.pricing)
        s.loaded("stress", runs.pricingFixed)
        assert.strictEqual(gateText(gateOf(shownIn(s))), "COMMIT ALLOWED · 50/50 PASS")
      })
    )
  })

  describe("the auto-tune sweep", () => {
    it.effect("forks the sweep on request, applies the optimum it found, and re-runs the stress pass there", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing).send(AppMessage.ClickedApplyOptimal())
        assert.strictEqual(s.model.params.pricing, 35)
        s.send(AppMessage.RequestedAutoTunePolicy({ source: policyTemplates.pricing.buggy }))
        assert.deepStrictEqual(sweepRequestOf(s.model), requestFor("pricing", "autotune"))
        s.loaded("sweep", runs.pricingSweep).send(AppMessage.ClickedApplyOptimal())
        assert.strictEqual(s.model.params.pricing, 15)
        assert.deepStrictEqual(stressRequestOf(s.model), requestFor("pricing", "stress", { param: 15 }))
        s.loaded("stress", runs.pricingOptimal)
        assert.strictEqual(gateOf(shownIn(s))._tag, "Allowed")
      })
    )

    it.effect("keeps the case on screen selected when the optimum is applied, so the visitor sees it flip", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
        const { report } = runs.pricing

        if (report.mode !== "stress") {
          throw new Error("not a stress run")
        }

        const worst = worstIndexOf(report)
        assert.isNull(s.model.selected.pricing)
        s.send(AppMessage.RequestedAutoTunePolicy({ source: policyTemplates.pricing.buggy }))
          .loaded("sweep", runs.pricingSweep)
          .send(AppMessage.ClickedApplyOptimal())
        assert.strictEqual(s.model.selected.pricing, worst)
        s.loaded("stress", runs.pricingOptimal)

        const flipped =
          runs.pricingOptimal.report.mode === "stress"
            ? runs.pricingOptimal.report.scenarios.find((scenario) => scenario.index === worst)
            : undefined

        assert.isTrue(flipped?.pass)
        s.send(AppMessage.ClickedScenarioCell({ index: 3 })).send(AppMessage.ClickedCandidate({ value: 20 }))
        s.keepPending("stress")
        assert.strictEqual(s.model.selected.pricing, 3)
      })
    )

    it.effect("applies a clicked candidate, and ignores a value that isn't one", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing).send(AppMessage.ClickedCandidate({ value: 17 }))
        assert.strictEqual(s.model.params.pricing, 35)
        s.send(AppMessage.ClickedCandidate({ value: 15 })).loaded("stress", runs.pricingOptimal)
        assert.strictEqual(s.model.params.pricing, 15)
      })
    )
  })

  describe("the middle column's tabs", () => {
    it.effect("opens on the 50 cases, and the Auto-Tune tab starts the sweep instead of showing an empty one", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
        assert.strictEqual(s.model.panels.pricing, "scenarios")
        s.send(AppMessage.SelectedMatrixTab({ value: "elsewhere" }))
        assert.strictEqual(s.model.panels.pricing, "scenarios")
        s.send(AppMessage.SelectedMatrixTab({ value: "autotune" }))
        assert.strictEqual(s.model.panels.pricing, "autotune")
        assert.deepStrictEqual(sweepRequestOf(s.model), requestFor("pricing", "autotune"))
        s.loaded("sweep", runs.pricingSweep).send(AppMessage.SelectedMatrixTab({ value: "scenarios" }))
        assert.strictEqual(s.model.panels.pricing, "scenarios")
        assert.isTrue(s.model.sweeps.pricing)
      })
    )

    it.effect("grades the editor's live draft on the Auto-Tune tab, never the stale source", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing).send(AppMessage.ClickedScenarioCell({ index: 17 }))
        const broken = "export default function ("
        s.send(AppMessage.EditedPolicyDraft({ source: broken })).send(
          AppMessage.SelectedMatrixTab({ value: "autotune" })
        )
        assert.strictEqual(s.model.panels.pricing, "autotune")
        assert.strictEqual(s.model.sources.pricing, broken)
        assert.isNull(s.model.drafts.pricing)
        assert.strictEqual(sweepRequestOf(s.model)?.source, broken)
        assert.strictEqual(stressRequestOf(s.model)?.source, broken)
        s.keepPending("stress").keepPending("sweep")
      })
    )

    it.effect("keeps the selected case when the Auto-Tune tab opens on the source already running", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing).send(AppMessage.ClickedScenarioCell({ index: 17 }))
        s.send(AppMessage.EditedPolicyDraft({ source: policyTemplates.pricing.buggy })).send(
          AppMessage.SelectedMatrixTab({ value: "autotune" })
        )
        assert.deepStrictEqual(sweepRequestOf(s.model), requestFor("pricing", "autotune"))
        assert.isNull(s.model.sources.pricing)
        s.loaded("sweep", runs.pricingSweep).send(AppMessage.SelectedMatrixTab({ value: "scenarios" }))
        assert.strictEqual(s.model.selected.pricing, 17)
        assert.strictEqual(shownIn(s).run, runs.pricing)
      })
    )

    it.effect("grades a draft typed while the Auto-Tune tab is already open, when that tab is pressed again", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
          .send(AppMessage.SelectedMatrixTab({ value: "autotune" }))
          .loaded("sweep", runs.pricingSweep)
        assert.strictEqual(s.model.panels.pricing, "autotune")
        const broken = "export default function ("
        s.send(AppMessage.EditedPolicyDraft({ source: broken })).send(
          AppMessage.SelectedMatrixTab({ value: "autotune" })
        )
        assert.strictEqual(s.model.sources.pricing, broken)
        assert.strictEqual(sweepRequestOf(s.model)?.source, broken)
        assert.strictEqual(s.model.panels.pricing, "autotune")
        s.keepPending("stress").keepPending("sweep")
      })
    )

    it.effect("keeps the selected case when Auto-Tune or Run 50 Cases runs the rule already running", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
          .send(AppMessage.PickedPolicyRule({ variant: "fixed" }))
          .loaded("stress", runs.pricingFixed)
          .send(AppMessage.ClickedScenarioCell({ index: 17 }))
        s.send(AppMessage.RequestedAutoTunePolicy({ source: policyTemplates.pricing.fixed }))
        assert.strictEqual(s.model.selected.pricing, 17)
        assert.isTrue(s.model.sweeps.pricing)
        s.keepPending("sweep")
        s.send(AppMessage.RequestedRunPolicy({ source: policyTemplates.pricing.fixed }))
          .expectExact(rerunStress(requestFor("pricing", "stress", { variant: "fixed" })))
          .resolve(RerunStress, rerunComplete)
        assert.strictEqual(s.model.selected.pricing, 17)
        s.send(AppMessage.RequestedRunPolicy({ source: `${policyTemplates.pricing.fixed}\n// reviewed` }))
        assert.isNull(s.model.selected.pricing)
        s.keepPending("stress").keepPending("sweep")
      })
    )

    for (const [label, search, engine] of [
      ["the Rust VM", {}, "rust"],
      ["?vm=ts", { vm: "ts" }, "ts"],
    ] as const) {
      it.effect(
        `runs a cold, unchanged template's 50 cases again on Run 50 Cases, on ${label}, keeping the case on screen`,
        () =>
          Effect.gen(function* verify() {
            const { runs, s } = yield* start(search)
            s.loaded("stress", engine === "rust" ? runs.pricing : runs.pricingTs)
            const { report } = runs.pricing
            assert.isTrue(report.mode === "stress")

            if (report.mode !== "stress") {
              return
            }

            const worst = worstIndexOf(report)
            assert.strictEqual(`S${String(worst + 1).padStart(2, "0")}`, "S18")
            s.send(AppMessage.RequestedRunPolicy({ source: policyTemplates.pricing.buggy })).expectExact(
              rerunStress(requestFor("pricing", "stress", { engine }))
            )
            assert.deepStrictEqual(stressRequestOf(s.model), requestFor("pricing", "stress", { engine }))
            s.resolve(RerunStress, rerunComplete)
            assert.isNull(s.model.selected.pricing)
            s.send(AppMessage.ClickedScenarioCell({ index: worst }))
              .send(AppMessage.RequestedRunPolicy({ source: policyTemplates.pricing.buggy }))
              .expectExact(rerunStress(requestFor("pricing", "stress", { engine })))
              .resolve(RerunStress, rerunComplete)
            assert.strictEqual(s.model.selected.pricing, worst)
            s.send(
              AppMessage.RequestedRunPolicy({ source: `${policyTemplates.pricing.buggy}\n// reviewed` })
            ).expectNone()
            s.keepPending("stress")
          })
      )
    }

    it.effect(
      "runs the first Auto-Tune via key change, and invalidates to re-run when pressed again on an unchanged rule",
      () =>
        Effect.gen(function* verify() {
          const { runs, s } = yield* start()
          s.loaded("stress", runs.pricing)
            .send(AppMessage.RequestedAutoTunePolicy({ source: policyTemplates.pricing.buggy }))
            .expectNone()
            .loaded("sweep", runs.pricingSweep)
            .send(AppMessage.RequestedAutoTunePolicy({ source: policyTemplates.pricing.buggy }))
            .resolve(RerunStress, rerunComplete)
        })
    )

    it.effect("shows the sweep on Auto-Tune, and goes back to the 50 cases once the optimum is applied", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing).send(
          AppMessage.RequestedAutoTunePolicy({ source: policyTemplates.pricing.buggy })
        )
        assert.strictEqual(s.model.panels.pricing, "autotune")
        s.loaded("sweep", runs.pricingSweep).send(AppMessage.ClickedApplyOptimal())
        assert.strictEqual(s.model.params.pricing, 15)
        assert.strictEqual(s.model.panels.pricing, "scenarios")
        s.loaded("stress", runs.pricingOptimal)
        assert.strictEqual(gateOf(shownIn(s))._tag, "Allowed")
        s.send(AppMessage.SelectedMatrixTab({ value: "autotune" }))
          .send(AppMessage.RequestedInjectLoopPolicy({ source: injectLoop(policyTemplates.pricing.buggy) }))
          .keepPending("stress")
        assert.strictEqual(s.model.panels.pricing, "scenarios")
        assert.isFalse(s.model.sweeps.pricing)
      })
    )
  })

  describe("the scenario probe", () => {
    it.effect("never certifies two TypeScript runs as Rust ↔ TS parity", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        assert.strictEqual(runs.pricing.vmKind, "server-ts")
        s.loaded("stress", runs.pricing)
        assert.deepStrictEqual(parityOf(s.model, s.queries, "pricing"), Parity.Idle({ available: true }))
        s.send(AppMessage.ClickedVerifyParity())
        assert.deepStrictEqual(parityRequestOf(s.model), requestFor("pricing", "stress", { engine: "ts" }))
        s.loaded("parity", asVm(runs.pricingTs, "browser-ts-worker"))
        const parity = parityOf(s.model, s.queries, "pricing")
        assert.deepStrictEqual(
          parity,
          Parity.Unavailable({ message: "RUST VM UNAVAILABLE · COMPARISON NEEDS RUST + TS" })
        )
        assert.notMatch(parityText(parity), /✓|50\/50/u)
      })
    )

    it.effect("compares one Rust run with one TS run, scenario by scenario and telemetry apart", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", asVm(runs.pricing, "rust-native"))
          .send(AppMessage.ClickedVerifyParity())
          .loaded("parity", asVm(runs.pricingTs, "browser-ts-worker"))
        const parity = parityOf(s.model, s.queries, "pricing")
        assert.strictEqual(parity._tag, "Checked")

        if (!Predicate.isTagged(parity, "Checked")) {
          return
        }

        assert.strictEqual(parity.identical, 50)
        assert.strictEqual(parity.total, 50)
        assert.isTrue(parity.statsIdentical)
        assert.isTrue(parity.verdictIdentical)
        assert.strictEqual(parity.tsKind, "browser-ts-worker")
        assert.match(parityText(parity), /^RUST ↔ TS ✓ 50\/50 SCENARIOS · STATS\/VERDICT ✓ · /u)
      })
    )

    it.effect("reports a telemetry-only difference as such, with all 50 scenarios still matching", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", asVm(runs.pricing, "rust-native"))
          .send(AppMessage.ClickedVerifyParity())
          .loaded(
            "parity",
            asVm(runs.pricingTs, "browser-ts-worker", (report) => ({
              ...report,
              stats: { ...report.stats, ops: report.stats.ops + 1 },
            }))
          )
        const parity = parityOf(s.model, s.queries, "pricing")
        assert.strictEqual(parity._tag, "Checked")

        if (!Predicate.isTagged(parity, "Checked")) {
          return
        }

        assert.strictEqual(parity.identical, 50)
        assert.isFalse(parity.statsIdentical)
        assert.isTrue(parity.verdictIdentical)
        const text = parityText(parity)
        assert.match(text, /^RUST ↔ TS ✗ 50\/50 SCENARIOS · STATS\/VERDICT ✗ · TELEMETRY DIFFERS · /u)
        assert.notInclude(text, "49/50")
      })
    )

    it.effect("reports the active engine's own failure, never comparing a run that isn't on screen", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", asVm(runs.pricing, "rust-native"))
          .send(AppMessage.ClickedVerifyParity())
          .loaded("parity", asVm(runs.pricingTs, "browser-ts-worker"))
        assert.strictEqual(parityOf(s.model, s.queries, "pricing")._tag, "Checked")
        s.loadFailed(
          "stress",
          new SimFailed({
            reason: "timeout",
            message: "VM confined the policy",
            line: null,
            vmKind: "rust-native",
            elapsedMs: 451,
            timeoutMs: 450,
            rustAvailable: true,
          })
        )
        assert.isNotNull(shownIn(s).run)
        const parity = parityOf(s.model, s.queries, "pricing")
        assert.deepStrictEqual(parity, Parity.Unavailable({ message: "ACTIVE ENGINE FAILED: TIMEOUT" }))
        assert.strictEqual(parityText(parity), "PARITY · ACTIVE ENGINE FAILED: TIMEOUT")
        assert.notMatch(parityText(parity), /✓|50\/50/u)
      })
    )

    it.effect("reports the active engine's settled failure at once, while the other VM's run is still pending", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", asVm(runs.pricing, "rust-native"))
          .send(AppMessage.ClickedVerifyParity())
          .keepPending("parity")
        assert.isTrue(shownOf(s.queries.parity, "pricing").waiting)
        assert.deepStrictEqual(parityOf(s.model, s.queries, "pricing"), Parity.Running())
        s.loadFailed(
          "stress",
          new SimFailed({
            reason: "timeout",
            message: "VM confined the policy",
            line: null,
            vmKind: "rust-native",
            elapsedMs: 451,
            timeoutMs: 450,
            rustAvailable: true,
          })
        )
        assert.isFalse(shownIn(s).waiting)
        assert.isTrue(shownOf(s.queries.parity, "pricing").waiting)
        const parity = parityOf(s.model, s.queries, "pricing")
        assert.deepStrictEqual(parity, Parity.Unavailable({ message: "ACTIVE ENGINE FAILED: TIMEOUT" }))
        assert.strictEqual(parityText(parity), "PARITY · ACTIVE ENGINE FAILED: TIMEOUT")
      })
    )

    it.effect("counts a real scenario mismatch by scenario", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", asVm(runs.pricing, "browser-ts-worker"))
          .send(AppMessage.ClickedVerifyParity())
          .loaded(
            "parity",
            asVm(runs.pricingTs, "rust-native", (report) => ({
              ...report,
              scenarios: report.scenarios.map((scenario) =>
                scenario.index === 3 ? { ...scenario, objective: scenario.objective + 1 } : scenario
              ),
            }))
          )
        const parity = parityOf(s.model, s.queries, "pricing")
        assert.strictEqual(Predicate.isTagged(parity, "Checked") ? parity.identical : -1, 49)
        assert.strictEqual(Predicate.isTagged(parity, "Checked") ? parity.statsIdentical : false, true)
      })
    )

    it.effect("states the Rust heap cap only on a Rust run, and the output cap on a TS run", () =>
      Effect.gen(function* verify() {
        const runs = yield* BundledRuns
        assert.isNull(runs.pricingTs.maxHeapBytes)
        assert.match(
          memoryReadout({ run: runs.pricingTs, failure: null, waiting: false }),
          /^[\d.]+ KiB \/ 2\.0 MiB output cap$/u
        )
        const rust = { ...runs.pricing, vmKind: "rust-native" as const, maxHeapBytes: 16 * 1024 * 1024 }
        assert.match(
          memoryReadout({ run: rust, failure: null, waiting: false }),
          /^[\d.]+ KiB \/ 2\.0 MiB output · 16 MiB heap cap$/u
        )

        const failure = new SimFailed({
          reason: "timeout",
          message: "VM confined the policy",
          line: null,
          vmKind: "browser-ts-worker",
          elapsedMs: 451,
          timeoutMs: 450,
          rustAvailable: false,
        })

        assert.notInclude(memoryReadout({ run: null, failure, waiting: false }), "16")
      })
    )

    it.effect("tells a host with Rust, a host without it and an unreachable API apart in Inspect Engine", () =>
      Effect.gen(function* verify() {
        const runs = yield* BundledRuns
        const rust = { ...runs.pricing, vmKind: "rust-native" as const, rustAvailable: true, fallback: null }
        assert.strictEqual(rustStatusOf(successfulRun(rust), "rust"), "available")
        assert.isTrue(offersEngineChoice("available", "rust"))
        assert.strictEqual(runs.pricing.vmKind, "server-ts")
        assert.isFalse(runs.pricing.rustAvailable)
        assert.strictEqual(rustStatusOf(successfulRun(runs.pricing), "rust"), "missing")
        assert.isFalse(offersEngineChoice("missing", "rust"))
        const server = runtimeReadout(successfulRun(runs.pricing), "missing")
        assert.match(server.active, /^Active runtime: Server TypeScript VM · [\d.,]+ ms$/u)
        assert.strictEqual(
          server.note,
          "Initial templates ran on the server's TypeScript VM. Your edits run in an isolated browser sandbox when supported by this browser."
        )

        const edited = {
          ...runs.pricing,
          vmKind: "browser-ts-worker" as const,
          fallback: "Rust runner unavailable on server · ran the Browser TS Worker",
        }

        assert.strictEqual(rustStatusOf(successfulRun(edited), "rust"), "missing")
        assert.match(
          runtimeReadout(successfulRun(edited), "missing").active,
          /^Active runtime: Browser sandbox \(TypeScript VM\) · [\d.,]+ ms$/u
        )
        assert.strictEqual(runtimeReadout(successfulRun(edited), "missing").note, "Ran in an isolated browser sandbox.")
        const unreachable = { ...edited, fallback: "Rust API unreachable · ran the Browser TS Worker" }
        assert.strictEqual(rustStatusOf(successfulRun(unreachable), "rust"), "unreachable")
        assert.isFalse(offersEngineChoice("unreachable", "rust"))
        const fallback = runtimeReadout(successfulRun(unreachable), "unreachable")
        assert.match(fallback.active, /^Active runtime: Browser sandbox · [\d.,]+ ms$/u)
        assert.notInclude(fallback.active, "server API unreachable")
        assert.strictEqual(
          fallback.note,
          "No usable simulation report came back from the server, so this run executed locally in an isolated browser sandbox."
        )
        assert.notMatch(fallback.note, /Rust runner|unknown|worker/iu)
        const inline = { ...unreachable, vmKind: "browser-ts-inline" as const }
        assert.strictEqual(
          runtimeReadout(successfulRun(inline), "unreachable").note,
          "No usable simulation report came back from the server and background sandboxes are unavailable, so this bundled template ran in the browser page."
        )
        assert.match(
          runtimeReadout(successfulRun(inline), "unreachable").active,
          /^Active runtime: Browser page · [\d.,]+ ms$/u
        )
        assert.notMatch(unreachableNote("browser-ts-inline"), /isolated/u)
        assert.strictEqual(unreachableNote("server-ts"), "Ran on the server's TypeScript VM.")

        const brokenOffline = new SimFailed({
          reason: "compile",
          message: "Unexpected token",
          line: 1,
          vmKind: "browser-ts-worker",
          elapsedMs: 0,
          timeoutMs: 450,
          rustAvailable: false,
          fallback: "Rust API unreachable · ran the Browser TS Worker",
        })

        const offline = { run: null, failure: brokenOffline, waiting: false }
        assert.strictEqual(rustStatusOf(offline, "rust"), "unreachable")
        assert.deepInclude(runtimeReadout(offline, "unreachable"), {
          active: "Active runtime: Not executed",
          note: "Not executed · No usable simulation report came back from the server, so validation ran in an isolated browser sandbox.",
        })

        const compile = new SimFailed({
          reason: "compile",
          message: "Unexpected token",
          line: 1,
          vmKind: "browser-ts-worker",
          elapsedMs: 0,
          timeoutMs: 450,
          rustAvailable: false,
        })

        const notRun = runtimeReadout({ run: runs.pricing, failure: compile, waiting: false }, "missing")
        assert.strictEqual(notRun.active, "Active runtime: Not executed")
        assert.strictEqual(rustStatusOf(successfulRun(runs.pricingTs), "ts"), "missing")
        assert.isFalse(offersEngineChoice("missing", "ts"))
        const browserTs = { ...runs.pricingTs, vmKind: "browser-ts-worker" as const }
        assert.strictEqual(rustStatusOf(successfulRun(browserTs), "ts"), "unknown")
        assert.isTrue(offersEngineChoice("unknown", "ts"))
      })
    )

    it.effect("never promises a sandbox to an edit the browser refused once the server's API went quiet", () =>
      Effect.sync(() => {
        const refused = new SimFailed({
          reason: "engine",
          message: "Edited policies run only in an isolated browser sandbox, and this browser couldn't start one.",
          line: null,
          vmKind: "browser-ts-worker",
          elapsedMs: 0,
          timeoutMs: 450,
          rustAvailable: false,
          fallback: RUST_API_UNREACHABLE,
        })

        const shown = { run: null, failure: refused, waiting: false }
        assert.strictEqual(rustStatusOf(shown, "rust"), "unreachable")
        const readout = runtimeReadout(shown, "unreachable")
        assert.strictEqual(readout.active, "Active runtime: Not executed")
        assert.strictEqual(readout.note, UNREACHABLE_NO_SANDBOX)
        assert.strictEqual(
          readout.note,
          "No usable simulation report came back from the server, and this browser could not start an isolated sandbox for your edit."
        )
        assert.notInclude(readout.note, "Your edits run in an isolated browser sandbox.")
        assert.strictEqual(runtimeReadout(shown, "unknown").note, UNREACHABLE_NO_SANDBOX)

        const plain = new SimFailed({
          reason: "engine",
          message: refused.message,
          line: null,
          vmKind: "browser-ts-worker",
          elapsedMs: 0,
          timeoutMs: 450,
          rustAvailable: false,
        })

        assert.notInclude(
          runtimeReadout({ run: null, failure: plain, waiting: false }, "missing").note,
          "isolated browser sandbox"
        )
      })
    )

    it.effect("words the engine chooser's TS line from where the run really ran", () =>
      Effect.gen(function* verify() {
        const runs = yield* BundledRuns

        const ran = (vmKind: SimRun["vmKind"]) => ({
          run: { ...runs.pricingTs, vmKind },
          failure: null,
          waiting: false,
        })

        const inline = ran("browser-ts-inline")
        assert.include(engineChoiceNote(inline, true), SANDBOX_UNAVAILABLE)
        assert.notInclude(engineChoiceNote(inline, true), "isolated sandbox in this browser")
        assert.strictEqual(tsSandboxHint(inline, true), SANDBOX_UNAVAILABLE)
        assert.include(
          engineChoiceNote(ran("browser-ts-worker"), true),
          "TS Sandbox runs it in an isolated sandbox in this browser."
        )
        assert.strictEqual(tsSandboxHint(ran("browser-ts-worker"), true), "Run in an isolated sandbox in this browser")

        for (const kind of ["rust-native", "server-ts"] as const) {
          assert.include(engineChoiceNote(ran(kind), true), SANDBOX_IF_SUPPORTED, kind)
          assert.strictEqual(tsSandboxHint(ran(kind), true), SANDBOX_IF_SUPPORTED, kind)
        }

        const pending = { run: null, failure: null, waiting: true }
        assert.include(engineChoiceNote(pending, true), SANDBOX_IF_SUPPORTED)

        const confined = new SimFailed({
          reason: "timeout",
          message: "confined",
          line: null,
          vmKind: "browser-ts-worker",
          elapsedMs: 451,
          timeoutMs: 450,
          rustAvailable: false,
        })

        assert.include(
          engineChoiceNote({ run: null, failure: confined, waiting: false }, true),
          "TS Sandbox runs it in an isolated sandbox in this browser."
        )
      })
    )

    it.effect(
      "words TS Sandbox conditionally until the page knows, and as unavailable at once in a browser without Worker",
      () =>
        Effect.gen(function* verify() {
          const runs = yield* BundledRuns
          const cold = { run: runs.pricingTs, failure: null, waiting: false }
          assert.strictEqual(
            SANDBOX_IF_SUPPORTED,
            "TS Sandbox runs rules in an isolated browser sandbox when supported; otherwise bundled templates run in the browser page."
          )
          assert.include(engineChoiceNote(cold, null), SANDBOX_IF_SUPPORTED)
          assert.strictEqual(tsSandboxHint(cold, null), SANDBOX_IF_SUPPORTED)
          assert.isFalse(browserSandboxUnavailable(cold, null))
          assert.isTrue(browserSandboxUnavailable(cold, false))
          assert.include(engineChoiceNote(cold, false), SANDBOX_UNAVAILABLE)
          assert.strictEqual(tsSandboxHint(cold, false), SANDBOX_UNAVAILABLE)
          assert.notMatch(engineChoiceNote(cold, false), /when supported|runs it in an isolated sandbox/u)
          assert.isFalse(browserSandboxConfirmed(cold))
          assert.include(engineChoiceNote(cold, true), SANDBOX_IF_SUPPORTED)
          assert.strictEqual(tsSandboxHint(cold, true), SANDBOX_IF_SUPPORTED)
          assert.notMatch(engineChoiceNote(cold, true), /runs it in an isolated sandbox in this browser/u)

          const answered = {
            run: { ...runs.pricingTs, vmKind: "browser-ts-worker" as const },
            failure: null,
            waiting: false,
          }

          assert.isTrue(browserSandboxConfirmed(answered))
          assert.include(engineChoiceNote(answered, true), "TS Sandbox runs it in an isolated sandbox in this browser.")
          assert.strictEqual(tsSandboxHint(answered, true), "Run in an isolated sandbox in this browser")
          const server = { run: runs.pricing, failure: null, waiting: false }
          assert.include(
            runtimeReadout(server, "missing", false).note,
            "Background sandboxes are unavailable in this browser"
          )
          assert.notInclude(
            runtimeReadout(server, "missing", false).note,
            "Your edits run in an isolated browser sandbox"
          )
        })
    )

    it.effect(
      "words the cold default route's Runtime card by the chooser's rule: unavailable, conditional, then earned",
      () =>
        Effect.gen(function* verify() {
          const runs = yield* BundledRuns
          const cold = { run: runs.pricing, failure: null, waiting: false }
          assert.strictEqual(cold.run.vmKind, "server-ts")

          assert.strictEqual(
            noteOf(cold, false),
            "Initial templates ran on the server's TypeScript VM. Background sandboxes are unavailable in this browser, so edits cannot run here."
          )

          for (const worker of [null, true] as const) {
            const note = noteOf(cold, worker)
            assert.strictEqual(
              note,
              "Initial templates ran on the server's TypeScript VM. Your edits run in an isolated browser sandbox when supported by this browser.",
              String(worker)
            )
            assert.notMatch(note, /sandbox\.$/u)
          }

          const ranInPage = {
            run: { ...runs.pricing, vmKind: "browser-ts-inline" as const },
            failure: null,
            waiting: false,
          }

          assert.isTrue(browserSandboxUnavailable(ranInPage, true))

          const compile = new SimFailed({
            reason: "compile",
            message: "Unexpected token",
            line: 1,
            vmKind: "browser-ts-inline",
            elapsedMs: 0,
            timeoutMs: 450,
            rustAvailable: false,
          })

          assert.strictEqual(
            noteOf({ run: runs.pricing, failure: compile, waiting: false }, true),
            "Not executed · The rule was stopped before it started. Background sandboxes are unavailable in this browser, so edits cannot run here."
          )

          const answered = {
            run: { ...runs.pricing, vmKind: "browser-ts-worker" as const },
            failure: null,
            waiting: false,
          }

          assert.strictEqual(noteOf(answered, true), "Ran in an isolated browser sandbox.")
        })
    )

    it.effect("records whether this browser has Worker once the page is live, and forgets it on restore", () =>
      Effect.gen(function* verify() {
        const { s } = yield* start({ vm: "ts" })
        assert.isNull(s.model.workerSupported)
        s.keepPending("stress").send(AppMessage.DetectedWorkerSupport({ supported: false }))
        assert.isFalse(s.model.workerSupported)
        assert.deepStrictEqual(stressRequestOf(s.model), requestFor("pricing", "stress", { engine: "ts" }))
        s.send(AppMessage.DetectedWorkerSupport({ supported: true }))
        assert.isTrue(s.model.workerSupported)
        assert.isNull(restoredModel(s.model, { route: s.model.route }).workerSupported)
      })
    )

    it.effect("tells a browser sandbox that crashed after it answered apart from one that never started", () =>
      Effect.sync(() => {
        const crashed = new SimFailed({
          reason: "engine",
          message: `${WORKER_FAILED}The forksim worker failed: Out of memory`,
          line: null,
          vmKind: "browser-ts-worker",
          elapsedMs: 0,
          timeoutMs: 450,
          rustAvailable: false,
          fallback: RUST_API_UNREACHABLE,
        })

        const shown = { run: null, failure: crashed, waiting: false }
        assert.strictEqual(rustStatusOf(shown, "rust"), "unreachable")

        for (const status of ["unreachable", "unknown"] as const) {
          const { note } = runtimeReadout(shown, status)
          assert.strictEqual(note, `${UNREACHABLE_SANDBOX_CRASHED}Out of memory`)
          assert.strictEqual(
            note,
            "No usable simulation report came back from the server, and the browser sandbox crashed: Out of memory"
          )
          assert.notInclude(note, "could not start an isolated sandbox")
        }

        assert.isFalse(browserSandboxUnavailable(shown, true))
        assert.isFalse(notExecuted(crashed))
        assert.strictEqual(sandboxReadout(crashed), "Browser sandbox")
        assert.strictEqual(stateImpactReadout(crashed), "Unknown (sandbox crashed)")
        assert.strictEqual(elapsedReadout(crashed), "No report returned")
        assert.strictEqual(engineIndicatorText(shown), "Ran on: Browser sandbox · No report returned")
        const readout = runtimeReadout(shown, "unreachable")
        assert.strictEqual(readout.active, "Active runtime: Browser sandbox")
        assert.strictEqual(gateCaption(gateOf(shown)), "The browser sandbox crashed, so no report was returned.")
        assert.strictEqual(gateText(gateOf(shown)), "SANDBOX STOPPED · CRASHED")
        assert.strictEqual(matrixFaultOf(crashed, "buggy").headline, "The browser sandbox crashed")

        for (const text of [
          readout.active,
          readout.note,
          sandboxReadout(crashed),
          stateImpactReadout(crashed),
          elapsedReadout(crashed),
          engineIndicatorText(shown),
          gateCaption(gateOf(shown)),
          matrixFaultOf(crashed, "buggy").detail,
        ]) {
          assert.notMatch(text, /Execution did not start|Not executed/u, text)
        }

        const plain = new SimFailed({
          reason: "engine",
          message: crashed.message,
          line: null,
          vmKind: "browser-ts-worker",
          elapsedMs: 0,
          timeoutMs: 450,
          rustAvailable: false,
        })

        assert.strictEqual(
          runtimeReadout({ run: null, failure: plain, waiting: false }, "unknown").note,
          "The browser sandbox crashed: Out of memory"
        )

        const refused = new SimFailed({
          reason: "engine",
          message: NO_WORKER_FOR_EDIT,
          line: null,
          vmKind: "browser-ts-worker",
          elapsedMs: 0,
          timeoutMs: 450,
          rustAvailable: false,
          fallback: RUST_API_UNREACHABLE,
        })

        assert.strictEqual(
          runtimeReadout({ run: null, failure: refused, waiting: false }, "unreachable").note,
          UNREACHABLE_NO_SANDBOX
        )
        assert.isTrue(browserSandboxUnavailable({ run: null, failure: refused, waiting: false }, true))
        assert.isTrue(notExecuted(refused))
        assert.strictEqual(sandboxReadout(refused), "Not executed")
        assert.strictEqual(stateImpactReadout(refused), "Execution did not start")
        assert.strictEqual(engineIndicatorText({ run: null, failure: refused, waiting: false }), "Not executed")
        assert.strictEqual(
          gateText(gateOf({ run: null, failure: refused, waiting: false })),
          "COMMIT BLOCKED · VM FAULT"
        )
      })
    )

    it.effect(
      "tells a Rust runner that failed after it started apart from one that never ran, with or without a sandbox",
      () =>
        Effect.sync(() => {
          const server = new SimFailed({
            reason: "engine",
            message:
              "The Rust runner failed (MalformedOutput). The server runs edited policies only in the isolated Rust VM process, never in-process: switch the engine to TS Sandbox to run this edit in an isolated browser sandbox.",
            line: null,
            vmKind: "rust-native",
            elapsedMs: 0,
            timeoutMs: 450,
            rustAvailable: false,
            mayHaveExecuted: true,
          })

          const browser = new SimFailed({
            reason: "engine",
            message: RUNNER_FAILED_NO_WORKER,
            line: null,
            vmKind: "rust-native",
            elapsedMs: 0,
            timeoutMs: 450,
            rustAvailable: false,
            mayHaveExecuted: true,
          })

          for (const failure of [server, browser]) {
            const shown = { run: null, failure, waiting: false }
            const readout = runtimeReadout(shown, rustStatusOf(shown, "rust"), false)
            assert.isFalse(notExecuted(failure))
            assert.strictEqual(stateImpactReadout(failure), UNKNOWN_RUNNER_FAILED)
            assert.strictEqual(stateImpactReadout(failure), "Unknown (runner failed after start)")
            assert.strictEqual(elapsedReadout(failure), "No report returned")
            assert.strictEqual(sandboxReadout(failure), "Isolated process")
            assert.strictEqual(engineIndicatorText(shown), "Ran on: Rust Native · No report returned")
            assert.strictEqual(memoryReadout(shown), "No report / 2.0 MiB output cap")
            assert.strictEqual(
              gateCaption(gateOf(shown)),
              "The Rust runner failed after it started, so no report was returned."
            )
            assert.strictEqual(matrixFaultOf(failure, "buggy").headline, "The Rust runner failed after it started")

            for (const text of [
              readout.active,
              readout.note,
              sandboxReadout(failure),
              stateImpactReadout(failure),
              elapsedReadout(failure),
              engineIndicatorText(shown),
              gateCaption(gateOf(shown)),
              matrixFaultOf(failure, "buggy").detail,
            ]) {
              assert.notMatch(text, /Execution did not start|Not executed|was not run|did not run/u, text)
            }
          }

          const shown = { run: null, failure: browser, waiting: false }
          assert.isTrue(browserSandboxUnavailable(shown, true))
          assert.strictEqual(
            runtimeReadout(shown, "available").note,
            "The server's Rust runner started this edit, then failed without a report, and this browser couldn't start an isolated sandbox to run it again."
          )

          const refused = new SimFailed({
            reason: "engine",
            message: NO_WORKER_FOR_EDIT,
            line: null,
            vmKind: "browser-ts-worker",
            elapsedMs: 0,
            timeoutMs: 450,
            rustAvailable: false,
          })

          assert.isTrue(notExecuted(refused))
          assert.strictEqual(stateImpactReadout(refused), "Execution did not start")
        })
    )

    it.effect("never promises an isolated sandbox on ?vm=ts once the browser refused an edit for want of one", () =>
      Effect.gen(function* verify() {
        const { s } = yield* start({ vm: "ts" })
        assert.deepStrictEqual(stressRequestOf(s.model), requestFor("pricing", "stress", { engine: "ts" }))
        s.loadFailed(
          "stress",
          new SimFailed({
            reason: "engine",
            message: "Edited policies run only in an isolated browser sandbox, and this browser couldn't start one.",
            line: null,
            vmKind: "browser-ts-worker",
            elapsedMs: 0,
            timeoutMs: 450,
            rustAvailable: false,
          })
        )
        s.send(AppMessage.RequestedOpenEngineDialog())
        assert.isTrue(s.model.engineOpen)
        const shown = shownIn(s)
        assert.isTrue(browserSandboxUnavailable(shown, true))
        assert.isTrue(offersEngineChoice(rustStatusOf(shown, "ts"), "ts"))
        const note = engineChoiceNote(shown, true)
        const hint = tsSandboxHint(shown, true)

        for (const text of [note, hint]) {
          assert.include(text, SANDBOX_UNAVAILABLE)
          assert.notMatch(
            text,
            /runs it in an isolated sandbox in this browser|Run in an isolated sandbox in this browser/u
          )
        }

        assert.strictEqual(
          SANDBOX_UNAVAILABLE,
          "Background sandboxes are unavailable in this browser; bundled templates run in the browser page, and edited rules cannot run without one."
        )
      })
    )

    it.effect("tells a run that never started apart from one the VM confined, in the case panel's stop details", () =>
      Effect.sync(() => {
        for (const failure of [
          failed("compile", 0, "rust-native"),
          failed("compile", 0, "browser-ts-worker"),
          failed("engine", 0, "rust-native"),
        ]) {
          assert.strictEqual(sandboxReadout(failure), "Not executed", failure.reason)
          assert.strictEqual(stateImpactReadout(failure), "Execution did not start", failure.reason)
        }

        const crashed = failed("engine", 120, "rust-native")
        assert.strictEqual(sandboxReadout(crashed), "Isolated process")
        assert.strictEqual(stateImpactReadout(crashed), "Unavailable")
        assert.strictEqual(sandboxReadout(failed("timeout", 451, "rust-native")), "Isolated process")
        assert.strictEqual(stateImpactReadout(failed("timeout", 451, "rust-native")), "None (run aborted)")
        assert.strictEqual(sandboxReadout(failed("output", 80, "browser-ts-worker")), "Browser sandbox")
        assert.strictEqual(sandboxReadout(failed("timeout", 451, "browser-ts-inline")), "Browser page")
        assert.strictEqual(stateImpactReadout(failed("output", 80, "browser-ts-worker")), "None (run aborted)")
      })
    )
  })

  describe("readouts", () => {
    it("says how far past its limit a broken check went, unsigned, in the right direction", () => {
      assert.strictEqual(marginWords(check({})), "+18.3 pts headroom")
      assert.strictEqual(
        marginWords(check({ name: "invoice", unit: "$", actual: -1, limit: 0, margin: -1, pass: false })),
        "$1.00 below min"
      )
      assert.strictEqual(
        marginWords(check({ name: "drawdown", op: "<=", actual: 14.84, limit: 8, margin: -6.84, pass: false })),
        "6.8 pts over"
      )
      assert.strictEqual(
        marginWords(
          check({ name: "payout", op: "<=", unit: "$", actual: 34_440, limit: 30_000, margin: -4440, pass: false })
        ),
        "$4,440 over"
      )
      assert.strictEqual(money(42_000), "$42,000")
      assert.strictEqual(money(-1), "−$1.00")
      assert.strictEqual(checkName("falsePositive"), "false positives")
      assert.strictEqual(checkName("botBlock"), "bots blocked")
      assert.strictEqual(checkName("margin"), "margin")
      assert.strictEqual(traceText("falsePositive 0.50 <= 1.00 · PASS"), "false positives 0.50 ≤ 1.00 · PASS")
      assert.strictEqual(traceText("botBlock 97.00 >= 98.00 · FAIL"), "bots blocked 97.00 ≥ 98.00 · FAIL")
      assert.strictEqual(traceText("S18 · world forked after setup #1"), "S18 · forked after setup #1")
      assert.strictEqual(traceText("→ discount 30% → invoice -1.00 USD"), "→ discount 30% · invoice −1.00 USD")
      assert.strictEqual(traceText("→ leverage 2.00x · stop 1.50% · held"), "→ leverage 2.00x · stop 1.50% · held")
    })

    it("says what a matrix cell reads out, in each domain's own words", () => {
      assert.strictEqual(cellCaption(domainMeta.pricing), "Cells read margin, or the broken guardrail")
      assert.strictEqual(cellCaption(domainMeta["order-risk"]), "Cells read drawdown, or the broken guardrail")
      assert.strictEqual(cellCaption(domainMeta["rate-limiter"]), "Cells read false positives, or the broken guardrail")
      assert.strictEqual(cellCaption(domainMeta["cloud-sla"]), "Cells read payout, or the broken guardrail")
    })

    it("badges a stop in the gate's plain words, and quiets Auto-Tune while recovery or Apply owns the screen", () => {
      assert.strictEqual(stopBadge(failed("timeout")), "TIMED OUT")
      assert.strictEqual(stopBadge(failed("heap")), "STOPPED")
      assert.strictEqual(stopBadge(failed("output")), "STOPPED")
      assert.strictEqual(stopBadge(failed("compile")), "FAULT")
      const gate = (reason: SimFailed["reason"]) => gateOf({ run: null, failure: failed(reason), waiting: false })
      assert.strictEqual(autoTuneToneOf("scenarios", gate("timeout")), "quiet")
      assert.strictEqual(autoTuneToneOf("scenarios", gate("compile")), "quiet")
      assert.strictEqual(autoTuneToneOf("scenarios", Gates.Blocked({ violations: 7, total: 50 })), "hero")
      assert.strictEqual(autoTuneToneOf("autotune", Gates.Blocked({ violations: 7, total: 50 })), "quiet")
      assert.strictEqual(autoTuneToneOf("scenarios", Gates.Allowed({ total: 50 })), "tune")
      assert.strictEqual(autoTuneToneOf("scenarios", Gates.Running()), "hero")
    })

    it("opens Inspect Engine's code on the forking handler, with every excerpt a tab away", () => {
      const excerpts = handlerExcerpts()
      assert.deepStrictEqual(
        excerptTabs.map((tab) => tab.label),
        ["Handler", "Setup & forks", "Effect", "Telemetry"]
      )

      for (const item of excerpts) {
        for (const line of item.lines) {
          assert.isAtMost(line.length, 54, line)
        }
      }

      const [handler, setup, effect, telemetry] = excerptTabs.map((tab) => excerpts[tab.index])
      assert.isDefined(handler)
      assert.isDefined(setup)
      assert.isDefined(effect)
      assert.isDefined(telemetry)
      assert.strictEqual(handler.title, "Forking handler: choose, guard, trace")
      assert.include(handler.lines.join("\n"), "k.resume(option)")
      assert.include(handler.lines.join("\n"), "k.abort(label)")
      assert.include(setup.lines.join("\n"), "Sim.choose(")
      assert.include(setup.lines.join("\n"), "Fx.use(handler).run(body)")
      assert.include(effect.lines.join("\n"), "Fx.define<{")
      assert.include(telemetry.lines.join("\n"), "Fx.shared")
    })

    it("highlights multiline type members, object keyword keys, regexes in templates, and excludes labels/ternaries", () => {
      const typeTokens = tokens("type Cart = {\n  listPrice: number\n  unitCost?: number\n}")
      assert.deepStrictEqual(
        typeTokens.flatMap((t) => (t.text === "listPrice" || t.text === "unitCost" ? [t.kind] : [])),
        ["pr", "pr"]
      )
      const clauseTokens = tokens("return {\n  return: (value) => [value],\n  default: 1,\n  ordinary /* note */: 2\n}")
      assert.deepStrictEqual(
        clauseTokens.flatMap((t) => (t.text === "return" ? [t.kind] : [])),
        ["k", "pr"]
      )
      assert.strictEqual(clauseTokens.find((t) => t.text === "default")?.kind, "pr")
      assert.strictEqual(clauseTokens.find((t) => t.text === "ordinary")?.kind, "pr")

      const switchTokens = tokens("switch (x) {\n  default:\n    break\n}")
      assert.strictEqual(switchTokens.find((t) => t.text === "default")?.kind, "k")

      const labelTokens = tokens("function f() {\n  outer: for (;;) break outer\n}")
      assert.strictEqual(labelTokens.find((t) => t.text === "outer")?.kind, "")

      const typedReturnLabel = tokens("function policy(): number { outer: if (true) return 1; return 0 }")
      assert.strictEqual(typedReturnLabel.find((t) => t.text === "outer")?.kind, "")

      const objReturnLabel = tokens("function policy(): { a: number } { outer: { break outer } }")
      assert.strictEqual(objReturnLabel.find((t) => t.text === "a")?.kind, "pr")
      assert.strictEqual(objReturnLabel.find((t) => t.text === "outer")?.kind, "")

      const genericReturn = tokens("function policy(): Array<{ price: number }> { return [{ price: 1 }] }")
      assert.deepStrictEqual(
        genericReturn.flatMap((t) => (t.text === "price" ? [t.kind] : [])),
        ["pr", "pr"]
      )

      const unionReturn = tokens("function policy(): number | { a: number } { return { a: 1 } }")
      assert.deepStrictEqual(
        unionReturn.flatMap((t) => (t.text === "a" ? [t.kind] : [])),
        ["pr", "pr"]
      )

      const ternaryObj = tokens("const x = ok ? load() : cached ?? { price: 1 }")
      assert.strictEqual(ternaryObj.find((t) => t.text === "price")?.kind, "pr")

      const ternaryTokens = tokens("if (x) { ok ? a : b }")
      assert.strictEqual(ternaryTokens.find((t) => t.text === "ok")?.kind, "")
      assert.strictEqual(ternaryTokens.find((t) => t.text === "a")?.kind, "")

      const templateRegexLines = highlightLines(`const s = \`\${/[}]/.test(x)}\`\nconst good = 1`)
      const line2 = templateRegexLines[1]?.filter((t) => t.text.trim() !== "") ?? []
      assert.deepStrictEqual(
        line2.map((t) => [t.text, t.kind]),
        [
          ["const", "k"],
          ["good", ""],
          ["=", "o"],
          ["1", "n"],
        ]
      )
    })

    it("preserves tiny non-zero dollar deficits in money() and marginWords() without rounding them to $0.00", () => {
      assert.strictEqual(money(-0.00001), "−$0.00001")
      assert.strictEqual(
        marginWords({
          name: "credit",
          op: ">=",
          unit: "$",
          actual: -0.00001,
          limit: 0,
          margin: -0.00001,
          tolerance: 0,
          pass: false,
        }),
        "$0.00001 below min"
      )
    })

    it("preserves full-line selection across repeated Tab indents instead of erasing selected code", () => {
      const textarea = document.createElement("textarea")
      textarea.value = "alpha\nbeta\n"
      textarea.setSelectionRange(0, 6)
      indentKey(textarea, false)
      assert.strictEqual(textarea.value, "  alpha\nbeta\n")
      assert.strictEqual(textarea.selectionStart, 0)
      assert.strictEqual(textarea.selectionEnd, 8)
      indentKey(textarea, false)
      assert.strictEqual(textarea.value, "    alpha\nbeta\n")
      assert.strictEqual(textarea.selectionStart, 0)
      assert.strictEqual(textarea.selectionEnd, 10)
    })

    it("says what a stop protected, claiming a responsive page only for a run off the page's thread", () => {
      for (const vmKind of ["rust-native", "browser-ts-worker"] as const) {
        assert.deepStrictEqual(facts(vmKind), [
          "UI stayed responsive while the sandbox hit its limit",
          "The original cases stayed unchanged",
          "Your edit stayed intact so you can fix or restore",
        ])
      }

      for (const vmKind of ["browser-ts-inline", "server-ts"] as const) {
        assert.deepStrictEqual(facts(vmKind), [
          "The sandbox stopped at its time limit",
          "The original cases stayed unchanged",
          "Your edit stayed intact so you can fix or restore",
        ])
        assert.strictEqual(
          protectedFacts(false, vmKind)[0]?.detail,
          "The run hit its budget and stopped automatically."
        )
      }

      assert.strictEqual(facts("browser-ts-inline", "output")[0], "The sandbox stopped at its output size limit")
      assert.strictEqual(
        protectedFacts(false, "rust-native")[1]?.detail,
        "The run's forks were discarded whole, and nothing was merged."
      )
      assert.strictEqual(
        protectedFacts(false, "rust-native")[2]?.fact,
        "Your rule stayed intact so you can fix or restore"
      )

      for (const vmKind of ["rust-native", "server-ts", "browser-ts-worker", "browser-ts-inline"] as const) {
        assert.notInclude(facts(vmKind).join(" "), "Zero case state")
      }
    })

    it.effect("tells the phone's fork note with the run's time, as the desktop stat line has it", () =>
      Effect.gen(function* verify() {
        const runs = yield* BundledRuns
        const { report } = runs.pricing
        assert.isTrue(report.mode === "stress")

        if (report.mode !== "stress") {
          return
        }

        assert.strictEqual(forkNoteText(report, 48), "1 setup · 50 isolated forks · 48 ms")
        assert.strictEqual(forkNoteText(report, 4.25), "1 setup · 50 isolated forks · 4.3 ms")
        assert.strictEqual(forkNoteText(report, null), "1 setup · 50 isolated forks")
      })
    )

    it.effect(
      "steps the phone's case bar through the failing cases, wrapping, and through all 50 once every case passes",
      () =>
        Effect.gen(function* verify() {
          const runs = yield* BundledRuns
          const buggy = runs.pricing.report
          const fixed = runs.pricingFixed.report
          assert.isTrue(buggy.mode === "stress" && fixed.mode === "stress")

          if (buggy.mode !== "stress" || fixed.mode !== "stress") {
            return
          }

          const failing = buggy.scenarios.flatMap((scenario) => (scenario.pass ? [] : [scenario.index]))
          assert.isAbove(failing.length, 1)
          const worst = worstIndexOf(buggy)
          const visited = [worst]

          for (let at = steppedCase(buggy, worst, 1); at !== worst; at = steppedCase(buggy, at, 1)) {
            visited.push(at)
            assert.isAtMost(visited.length, failing.length, "› never loops without coming back")
          }

          assert.sameMembers(visited, failing)
          assert.strictEqual(steppedCase(buggy, steppedCase(buggy, worst, 1), -1), worst)
          const passing = buggy.scenarios.find((scenario) => scenario.pass)?.index ?? 0
          assert.include(failing, steppedCase(buggy, passing, 1))
          assert.include(failing, steppedCase(buggy, passing, -1))
          assert.strictEqual(fixed.violations, 0)
          assert.strictEqual(steppedCase(fixed, 0, -1), 49)
          assert.strictEqual(steppedCase(fixed, 49, 1), 0)
          assert.strictEqual(steppedCase(fixed, 17, 1), 18)
          assert.isDefined(SelectedCellBar)
        })
    )

    it.effect(
      "lights the Runtime card green only for a report from a server VM, amber for a browser fallback or a failure",
      () =>
        Effect.gen(function* verify() {
          const runs = yield* BundledRuns
          assert.isTrue(runtimeHealthy({ run: runs.pricing, failure: null, waiting: false }))
          assert.isTrue(
            runtimeHealthy({ run: { ...runs.pricing, vmKind: "rust-native" }, failure: null, waiting: false })
          )
          assert.isFalse(
            runtimeHealthy({
              run: { ...runs.pricing, vmKind: "browser-ts-worker", fallback: RUST_API_UNREACHABLE },
              failure: null,
              waiting: false,
            })
          )
          assert.isFalse(
            runtimeHealthy({ run: { ...runs.pricing, vmKind: "browser-ts-inline" }, failure: null, waiting: false })
          )
          assert.isFalse(runtimeHealthy({ run: null, failure: null, waiting: true }))

          const failure = new SimFailed({
            reason: "timeout",
            message: "timeout",
            line: null,
            vmKind: "server-ts",
            elapsedMs: 451,
            timeoutMs: 450,
            rustAvailable: false,
          })

          assert.isFalse(runtimeHealthy({ run: runs.pricing, failure, waiting: false }))
        })
    )

    it("words the gate by what happened: cases, not edge cases, and the limit that stopped a run", () => {
      assert.strictEqual(
        gateCaption(Gates.Blocked({ violations: 1, total: 50 })),
        "1 case breaks a rule. Merge gate closed."
      )
      assert.strictEqual(
        gateCaption(Gates.Blocked({ violations: 7, total: 50 })),
        "7 cases break a rule. Merge gate closed."
      )

      const caption = (reason: SimFailed["reason"]) =>
        gateCaption(gateOf({ run: null, failure: failed(reason), waiting: false }))

      assert.strictEqual(caption("timeout"), "Stopped at 450 ms. The page stayed responsive.")
      assert.strictEqual(caption("heap"), "Stopped at the memory limit. The page stayed responsive.")
      assert.strictEqual(caption("output"), "Stopped at the output size limit. The page stayed responsive.")

      assert.strictEqual(timedOutOn("rust-native"), "Stopped at 450 ms. The page stayed responsive.")
      assert.strictEqual(timedOutOn("browser-ts-worker"), "Stopped at 450 ms. The page stayed responsive.")
      assert.strictEqual(timedOutOn("browser-ts-inline"), "Stopped at 450 ms. No report was returned.")
      assert.strictEqual(timedOutOn("server-ts"), "Stopped at 450 ms. No report was returned.")
      assert.strictEqual(
        gateText(gateOf({ run: null, failure: failed("output"), waiting: false })),
        "SANDBOX STOPPED · OUTPUT LIMIT"
      )
      const fault = matrixFaultOf(failed("timeout"), "buggy")
      assert.strictEqual(fault.headline, "Run stopped at 450 ms")
      assert.strictEqual(fault.detail, "Edit the rule or restore the template to re-run.")
    })
  })

  describe("restore", () => {
    it.effect(
      "keeps the user's policies, rules and parameters, and drops the dialog, explain UI, parity check and selection",
      () =>
        Effect.gen(function* verify() {
          const { runs, s } = yield* start()
          s.loaded("stress", runs.pricing)
            .send(AppMessage.ClickedScenarioCell({ index: 17 }))
            .send(AppMessage.RequestedOpenEngineDialog())
            .send(AppMessage.ClickedVerifyParity())
            .keepPending("parity")
            .send(AppMessage.ClickedCandidate({ value: 15 }))
            .keepPending("stress")
            .send(AppMessage.SelectedEngineExcerpt({ value: "setup" }))
            .send(AppMessage.SelectedEngineExcerpt({ value: "nonsense" }))
          const { model } = s
          assert.strictEqual(model.engineExcerpt, "setup")
          assert.isTrue(model.engineOpen)
          assert.deepStrictEqual(restoredModel(model, { route: model.route }), {
            ...model,
            engineOpen: false,
            explainMode: false,
            activeExplain: null,
            parity: { pricing: false, "order-risk": false, "rate-limiter": false, "cloud-sla": false },
            selected: { pricing: null, "order-risk": null, "rate-limiter": null, "cloud-sla": null },
          })
        })
    )
  })

  describe("Wind Tunnel Guide", () => {
    it.effect("opens an overview, keeps the active topic stable and dismisses before engine inspection", () =>
      Effect.gen(function* verify() {
        const { runs, s } = yield* start()
        s.loaded("stress", runs.pricing)
        assert.isFalse(s.model.explainMode)
        assert.isNull(s.model.activeExplain)
        s.send(AppMessage.ToggledExplainMode())
        assert.isTrue(s.model.explainMode)
        assert.isNull(s.model.activeExplain)
        s.send(AppMessage.SelectedGuideTopic({ topic: "matrix" }))
        assert.isFalse(s.model.explainMode)
        assert.strictEqual(s.model.activeExplain, "matrix")
        s.send(AppMessage.SelectedGuideTopic({ topic: "matrix" }))
        assert.strictEqual(s.model.activeExplain, "matrix")
        s.send(AppMessage.SelectedGuideTopic({ topic: "probe" }))
        assert.strictEqual(s.model.activeExplain, "probe")
        s.send(AppMessage.RequestedOpenEngineDialog())
        assert.isTrue(s.model.engineOpen)
        assert.isNull(s.model.activeExplain)
        assert.isFalse(s.model.explainMode)
        s.send(AppMessage.RequestedCloseEngineDialog()).send(AppMessage.ToggledExplainMode())
        assert.isTrue(s.model.explainMode)
        assert.isFalse(restoredModel(s.model, { route: s.model.route }).explainMode)
        s.send(AppMessage.DismissedExplain())
        assert.isFalse(s.model.explainMode)
        assert.isNull(s.model.activeExplain)
      })
    )

    it("provides complete, domain-aware guidance for every topic and every domain intro", () => {
      const domains = ["pricing", "order-risk", "rate-limiter", "cloud-sla"] as const
      const topics = ExplainTopicSchema.literals

      for (const domain of domains) {
        assert.isAbove(domainMeta[domain].summary.length, 60, `${domain} summary`)
        assert.notInclude(domainMeta[domain].summary, "...")

        for (const panel of ["scenarios", "autotune"] as const) {
          for (const topic of topics) {
            const copy = explainCopyFor(topic, { domain, panel, paramValue: domainMeta[domain].defaultParam })
            assert.isAbove(copy.title.length, 4)
            assert.isAbove(copy.whatYouSee.length, 40)
            assert.isAbove(copy.forkScriptRole.length, 40)
            assert.isAbove(copy.tryThis.length, 30)
            assert.isAbove(copy.summary.length, 30)
          }
        }
      }
    })
  })

  it.prop(
    "selects a clicked cell inside the 50-cell matrix, and ignores any index outside it",
    { taps: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: -20, maximum: 80 }))) },
    ({ taps }) => {
      const s = Story.start(AppNoDeps, { route: consoleAt() }).keepPending("stress")
      let expected: number | null = null

      for (const index of taps) {
        s.send(AppMessage.ClickedScenarioCell({ index }))

        if (index >= 0 && index < 50) {
          expected = index
        }
      }

      assert.strictEqual(s.model.selected.pricing, expected)
      assert.isNull(s.model.selected["order-risk"])
    }
  )
})

const template = policyTemplates.pricing.buggy

const looped = injectLoop(template)

const editorProps = (overrides: Partial<LivePolicyEditorProps> = {}): LivePolicyEditorProps => ({
  file: "pricing.policy.ts",
  templates: policyTemplates.pricing,
  variant: "buggy",
  initialSource: template,
  ran: template,
  failure: null,
  running: false,
  sweeping: false,
  paramName: "maxDiscountPct",
  paramText: "35%",
  reset: 0,
  autoTune: "hero",
  ...overrides,
})

const confined = {
  message: "VM confined the policy: no result within the 450 ms budget (TimeoutExceeded).",
  line: null,
  reason: "timeout",
} as const

const broken = `${template}\nconst = `

const compileError = { message: "Unexpected token (35:6)", line: 35, reason: "compile" } as const

describe("LivePolicyEditor scene", () => {
  test.effect(
    "says a timed-out edit timed out in its badge alone: the stop is the matrix's and the case panel's to tell",
    () =>
      Effect.gen(function* verify() {
        const s = yield* HtmlScene.make(
          LivePolicyEditor,
          editorProps({ initialSource: looped, ran: looped, failure: confined })
        )

        s.expectMount(RestoreDraft({ source: looped }))
          .expect(byId("dirty-badge"))
          .toHaveText("Edited · timed out")
          .expect(byId("editor-error"))
          .toBeAbsent()
          .expect(byId("editor-restore"))
          .toBeAbsent()
          .expect(byId("policy-source"))
          .toHaveValue(looped)
      }).pipe(Effect.scoped)
  )

  test.effect("says a memory or output stop stopped the edit, in the gate's own words", () =>
    Effect.gen(function* verify() {
      const s = yield* HtmlScene.make(
        LivePolicyEditor,
        editorProps({ initialSource: looped, ran: looped, failure: { ...confined, reason: "heap" } })
      )

      s.expectMount(RestoreDraft({ source: looped }))
        .expect(byId("dirty-badge"))
        .toHaveText("Edited · stopped")
        .props((props) => ({ ...props, failure: { ...confined, reason: "output" } }))
        .expect(byId("dirty-badge"))
        .toHaveText("Edited · stopped")
    }).pipe(Effect.scoped)
  )

  test.effect("flips the template from the code's own bar, for a reader a screen below the switch", () =>
    Effect.gen(function* verify() {
      const s = yield* HtmlScene.make(LivePolicyEditor, editorProps())
      s.expectMount(RestoreDraft({ source: template }))
        .expect(byId("editor-switch"))
        .toHaveText("Switch to Fixed")
        .click(byId("editor-switch"))
        .emitted(LivePolicyEditorEvents.PickedRule({ variant: "fixed" }))
        .props((props) => ({
          ...props,
          variant: "fixed",
          initialSource: policyTemplates.pricing.fixed,
          ran: policyTemplates.pricing.fixed,
          reset: 1,
        }))
        .expectMount(RestoreDraft({ source: policyTemplates.pricing.fixed }))
        .expect(byId("editor-switch"))
        .toHaveText("Switch to Buggy")
    }).pipe(Effect.scoped)
  )

  test.effect("pins a compile error to its line, and RESTORE TEMPLATE puts the template back in one click", () =>
    Effect.gen(function* verify() {
      const s = yield* HtmlScene.make(
        LivePolicyEditor,
        editorProps({ initialSource: broken, ran: broken, failure: compileError })
      )

      s.expectMount(RestoreDraft({ source: broken }))
        .expect(byId("dirty-badge"))
        .toHaveText("Edited · error")
        .expect(byId("editor-error"))
        .toHaveText(/Line 35.*Unexpected token/u)
        .click(byId("editor-restore"))
        .emitted(LivePolicyEditorEvents.PickedRule({ variant: "buggy" }))
        .props((props) => ({ ...props, initialSource: template, ran: template, failure: null }))
        .expectMount(RestoreDraft({ source: template }))
        .expect(byId("policy-source"))
        .toHaveValue(template)
        .expect(byId("dirty-badge"))
        .toHaveText("Buggy template")
        .expect(byId("editor-error"))
        .toBeAbsent()
    }).pipe(Effect.scoped)
  )

  test.effect("tells a running, an active and a broken edit apart", () =>
    Effect.gen(function* verify() {
      const edited = `${template}\n// reviewed`

      const s = yield* HtmlScene.make(
        LivePolicyEditor,
        editorProps({ initialSource: edited, ran: edited, running: true })
      )

      s.expectMount(RestoreDraft({ source: edited }))
        .expect(byId("dirty-badge"))
        .toHaveText("Edited · running")
        .props((props) => ({ ...props, running: false }))
        .expect(byId("dirty-badge"))
        .toHaveText("Edited · active")
        .props((props) => ({
          ...props,
          failure: { message: "ExecutionFailure: TypeError", line: 3, reason: "runtime" },
        }))
        .expect(byId("dirty-badge"))
        .toHaveText("Edited · error")
        .expect(byId("editor-error"))
        .toHaveText(/Line 3.*TypeError/u)
        .type(byId("policy-source"), `${edited} `)
        .emitted(LivePolicyEditorEvents.EditedDraft({ source: `${edited} ` }))
        .expectMount(RestoreDraft({ source: `${edited} ` }))
        .expect(byId("dirty-badge"))
        .toHaveText("Edited · not run")
        .expect(byId("editor-error"))
        .toBeAbsent()
    }).pipe(Effect.scoped)
  )

  test.effect("shows the template the page restored from the matrix or the probe, in place of its own draft", () =>
    Effect.gen(function* verify() {
      const s = yield* HtmlScene.make(
        LivePolicyEditor,
        editorProps({ initialSource: looped, ran: looped, failure: confined })
      )

      s.expectMount(RestoreDraft({ source: looped }))
        .props((props) => ({ ...props, initialSource: template, ran: template, failure: null }))
        .expectMount(RestoreDraft({ source: template }))
        .expect(byId("policy-source"))
        .toHaveValue(template)
        .expect(byId("dirty-badge"))
        .toHaveText("Buggy template")
        .type(byId("policy-source"), `${template}\n// next`)
        .emitted(LivePolicyEditorEvents.EditedDraft({ source: `${template}\n// next` }))
        .expectMount(RestoreDraft({ source: `${template}\n// next` }))
        .expect(byId("policy-source"))
        .toHaveValue(`${template}\n// next`)
        .click(byId("run-scenarios"))
        .emitted(LivePolicyEditorEvents.RequestedRun({ source: `${template}\n// next` }))
    }).pipe(Effect.scoped)
  )

  test.effect("tells the page about every keystroke, and shows the template the page put back over a dirty draft", () =>
    Effect.gen(function* verify() {
      const s = yield* HtmlScene.make(LivePolicyEditor, editorProps())
      const draft = `${template}\n// mine`
      s.expectMount(RestoreDraft({ source: template }))
        .type(byId("policy-source"), draft)
        .emitted(LivePolicyEditorEvents.EditedDraft({ source: draft }))
        .expectMount(RestoreDraft({ source: draft }))
        .expect(byId("dirty-badge"))
        .toHaveText("Edited · not run")
        .props((props) => ({ ...props, reset: props.reset + 1 }))
        .expectMount(RestoreDraft({ source: template }))
        .expect(byId("policy-source"))
        .toHaveValue(template)
        .expect(byId("dirty-badge"))
        .toHaveText("Buggy template")
    }).pipe(Effect.scoped)
  )

  test.effect("lights neither Buggy nor Fixed while the draft is an edit, and either key puts its template back", () =>
    Effect.gen(function* verify() {
      const ruleKey = (variant: "buggy" | "fixed") =>
        Locator.inside(byId("rule-switch"), Locator.attr("data-variant", variant))

      const s = yield* HtmlScene.make(
        LivePolicyEditor,
        editorProps({ initialSource: looped, ran: looped, failure: confined })
      )

      s.expectMount(RestoreDraft({ source: looped }))
        .expect(byId("dirty-badge"))
        .toHaveText("Edited · timed out")
        .expect(ruleKey("buggy"))
        .toHaveAttribute("aria-pressed", "false")
        .expect(ruleKey("fixed"))
        .toHaveAttribute("aria-pressed", "false")
        .expect(ruleKey("buggy"))
        .toHaveAttribute("title", "Restore the buggy template")
        .childEmit(ToggleGroup, "rule", ToggleGroupEvents.Toggled({ value: ["buggy"] }))
        .emitted(LivePolicyEditorEvents.PickedRule({ variant: "buggy" }))
        .props((props) => ({ ...props, initialSource: template, ran: template, failure: null, reset: props.reset + 1 }))
        .expectMount(RestoreDraft({ source: template }))
        .expect(byId("policy-source"))
        .toHaveValue(template)
        .expect(byId("dirty-badge"))
        .toHaveText("Buggy template")
        .expect(ruleKey("buggy"))
        .toHaveAttribute("aria-pressed", "true")
        .expect(ruleKey("fixed"))
        .toHaveAttribute("aria-pressed", "false")
        .type(byId("policy-source"), `${template}\n// mine`)
        .emitted(LivePolicyEditorEvents.EditedDraft({ source: `${template}\n// mine` }))
        .expectMount(RestoreDraft({ source: `${template}\n// mine` }))
        .expect(byId("dirty-badge"))
        .toHaveText("Edited · not run")
        .expect(ruleKey("buggy"))
        .toHaveAttribute("aria-pressed", "false")
        .childEmit(ToggleGroup, "rule", ToggleGroupEvents.Toggled({ value: ["fixed"] }))
        .emitted(LivePolicyEditorEvents.PickedRule({ variant: "fixed" }))
    }).pipe(Effect.scoped)
  )

  test.effect("lights Run Auto-Tune only while it is the primary action", () =>
    Effect.gen(function* verify() {
      const s = yield* HtmlScene.make(LivePolicyEditor, editorProps())
      s.expectMount(RestoreDraft({ source: template }))
        .expect(Locator.className("key-hero"))
        .toHaveText("Run Auto-Tune")
        .expect(byId("editor-hint"))
        .toHaveText("Editable TypeScript · Tab indents · Esc exits editor")
        .props((props) => ({ ...props, autoTune: "tune" }))
        .expect(Locator.className("key-hero"))
        .toBeAbsent()
        .expect(Locator.className("key-tune"))
        .toHaveText("Run Auto-Tune")
        .props((props) => ({ ...props, autoTune: "quiet" }))
        .expect(Locator.className("key-tune"))
        .toBeAbsent()
        .expect(Locator.className("key-quiet"))
        .toHaveText("Run Auto-Tune")
    }).pipe(Effect.scoped)
  )

  test.effect("sizes the field to its longest line, so nothing is clipped", () =>
    Effect.gen(function* verify() {
      const longest = Math.max(...template.split("\n").map((line) => line.length))
      const s = yield* HtmlScene.make(LivePolicyEditor, editorProps())
      s.expectMount(RestoreDraft({ source: template }))
        .expect(Locator.className("editor-scroll"))
        .toHaveStyle({ "--cols": String(longest) })

      for (const domain of ["pricing", "order-risk", "rate-limiter", "cloud-sla"] as const) {
        for (const variant of ["buggy", "fixed"] as const) {
          for (const line of policyTemplates[domain][variant].split("\n")) {
            assert.isAtMost(line.length, 54, `${domain} ${variant}: ${line}`)
          }
        }
      }
    }).pipe(Effect.scoped)
  )
})

const byId = (id: string) => Locator.attr("id", id)

const domainTab = (domain: string) =>
  Locator.inside(Locator.className("domain-tabs"), Locator.attr("data-domain", domain))

const playHostAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush })
  )

const session = (flush: TestHost.Flush) =>
  Effect.gen(function* exerciseConsole() {
    const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
    yield* p.expect(byId("gate")).toHaveText(/^COMMIT BLOCKED · \d\/50 VIOLATIONS$/u)
    yield* p.click(Locator.attr("data-cell", "S02"))
    yield* p.expect(Locator.inside(byId("probe"), Locator.className("probe-id"))).toHaveText("S02")
    yield* p.type(byId("policy-source"), `${policyTemplates.pricing.buggy}\n// a note`)
    yield* p.expect(byId("dirty-badge")).toHaveText("Edited · not run")
    yield* p.click(domainTab("order-risk"))
    yield* p.mounted(LeavePanel, FinishedTransition.make({ value: "pricing" }))
    yield* p.expect(byId("dirty-badge")).toHaveText("Buggy template")
    const router = yield* Router.Router
    yield* router.back
    yield* p.expect(byId("dirty-badge")).toHaveText("Edited · not run")
    yield* router.forward
    yield* p.expect(byId("dirty-badge")).toHaveText("Buggy template")
    const log = p.root.log()

    return { log, timeline: TestHost.formatTimeline(log).replaceAll(/#\d+/gu, "#") }
  }).pipe(Effect.scoped, Effect.provide(playHostAt("/", { flush })))

test.layer(PrecomputedEngine)("App as a Play", (it) => {
  it.effect("logs the same timeline wherever the render runs", () =>
    Effect.gen(function* verify() {
      const { timeline } = yield* session("queued")
      assert.match(timeline, /\(dom click\)/u)

      for (const flush of ["first", "last", { seed: 1 }, { seed: 2 }] as const) {
        assert.strictEqual((yield* session(flush)).timeline, timeline, JSON.stringify(flush))
      }
    })
  )

  it.effect("replays every instance's messages from the log to the same Models, Commands and events", () =>
    Effect.gen(function* verify() {
      const { log } = yield* session("last")
      const mounted = log.filter((entry) => Predicate.isTagged(entry, "Mounted"))

      const pathsOf = (
        component: typeof App | typeof LivePolicyEditor | typeof Tabs | typeof ToggleGroup | typeof Dialog
      ) => mounted.flatMap((entry) => (Object.is(entry.component, component) ? [entry.path] : []))

      const replays = [
        ...pathsOf(App).map((path) => Story.fromLog(App, log, { path })),
        ...pathsOf(LivePolicyEditor).map((path) => Story.fromLog(LivePolicyEditor, log, { path })),
        ...pathsOf(Tabs).map((path) => Story.fromLog(Tabs, log, { path })),
        ...pathsOf(ToggleGroup).map((path) => Story.fromLog(ToggleGroup, log, { path })),
        ...pathsOf(Dialog).map((path) => Story.fromLog(Dialog, log, { path })),
      ]

      assert.sameMembers(
        replays.map((replay) => replay.path),
        mounted.map((entry) => entry.path)
      )
      assert.include(
        replays.map((replay) => replay.path),
        "/App"
      )
      assert.isAtLeast(pathsOf(LivePolicyEditor).length, 2)

      for (const replay of replays) {
        assert.isUndefined(replay.divergence, replay.path)
      }
    })
  )

  it.effect("opens a single Guide, changes topics, and controls sound independently", () =>
    Effect.gen(function* verify() {
      const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
      yield* p.expect(byId("open-guide")).toHaveText("Guide")
      yield* p.expect(byId("toggle-explain")).toBeAbsent()

      for (const topic of ExplainTopicSchema.literals) {
        yield* p.expect(byId(`explain-btn-${topic}`)).toBeAbsent()
      }

      yield* p.click(byId("open-guide"))
      yield* p.expect(Locator.className("dialog-title")).toHaveText("Wind Tunnel Guide")
      yield* p.click(Locator.attr("data-topic", "params"))
      yield* p.expect(Locator.attr("data-lesson", "params")).toHaveText(/Try this/u)
      yield* p.click(byId("close-guide"))
      yield* p.expect(byId("open-guide")).toHaveAttribute("aria-expanded", "false")
      yield* p.expect(byId("sound-toggle")).toHaveAttribute("aria-pressed", "true")
      yield* p.click(byId("sound-toggle"))
      yield* p.expect(byId("sound-toggle")).toHaveAttribute("aria-pressed", "false")
    }).pipe(Effect.scoped, Effect.provide(playHostAt("/")))
  )
})
