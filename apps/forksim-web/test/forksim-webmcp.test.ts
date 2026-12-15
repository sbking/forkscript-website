import { Router } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpRealm, WebMcpToolInput } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Schema, Stream, SubscriptionRef } from "effect"

import { domainMeta, policyTemplates } from "#domain/domains"

import { AppMessage } from "../src/app-message.ts"
import type { ConsoleMessage } from "../src/app-message.ts"
import { stressRequestOf, sweepRequestOf } from "../src/app-state.ts"
import { AppNoDeps, webMcpSnapshotOf } from "../src/app.ts"
import { SimEngine } from "../src/services/sim-engine.ts"
import { forksimSnapshotOf, serveForksimWebMcp } from "../src/webmcp/forksim-webmcp.ts"
import { BundledRuns, consoleAt, PrecomputedEngine } from "./fixtures.ts"

const Gate = Schema.Struct({
  status: Schema.String,
  text: Schema.String,
  mergeAllowed: Schema.Boolean,
  passed: Schema.Int,
  violations: Schema.Int,
  total: Schema.Int,
})

const Brief = Schema.Struct({
  settled: Schema.Boolean,
  state: Schema.Struct({
    domain: Schema.String,
    running: Schema.Boolean,
    gate: Gate,
    parameter: Schema.Struct({ name: Schema.String, value: Schema.Finite }),
    failingCells: Schema.Array(Schema.Int),
    failure: Schema.NullOr(Schema.Struct({ reason: Schema.String, message: Schema.String })),
    selected: Schema.Int,
  }),
})

const FullState = Schema.Struct({
  domain: Schema.String,
  domains: Schema.Array(Schema.String),
  parameter: Schema.Struct({
    name: Schema.String,
    value: Schema.Finite,
    defaultValue: Schema.Finite,
    candidates: Schema.Array(Schema.Finite),
  }),
  policy: Schema.Struct({ template: Schema.String, edited: Schema.Boolean, source: Schema.String }),
  gate: Gate,
  failingCells: Schema.Array(Schema.Int),
  cells: Schema.Array(Schema.Struct({ index: Schema.Int, tone: Schema.String })),
  selectedCell: Schema.Struct({
    index: Schema.Int,
    scenario: Schema.NullOr(Schema.Struct({ index: Schema.Int, pass: Schema.Boolean })),
  }),
})

const SweepResult = Schema.Struct({
  applied: Schema.Boolean,
  autoTune: Schema.Struct({ running: Schema.Boolean, optimal: Schema.NullOr(Schema.Finite) }),
})

const CellResult = Schema.Struct({ selectedCell: Schema.Struct({ index: Schema.Int, id: Schema.String }) })

const ExplainResult = Schema.Struct({
  guideOpen: Schema.optionalKey(Schema.Boolean),
  guide: Schema.optionalKey(Schema.Array(Schema.Struct({ topic: Schema.String, summary: Schema.String }))),
  topic: Schema.optionalKey(Schema.String),
  whatYouSee: Schema.optionalKey(Schema.String),
  tryThis: Schema.optionalKey(Schema.String),
})

const openLab = Effect.gen(function* openLab() {
  const engine = yield* SimEngine
  const runs = yield* BundledRuns
  const s = Story.start(AppNoDeps, { route: consoleAt() })

  s.loaded("stress", runs.pricing)

  const views = yield* SubscriptionRef.make(webMcpSnapshotOf(s.model, s.queries))

  const loadStress = Effect.suspend(() => {
    const request = stressRequestOf(s.model)

    return request === undefined || !s.queries.stress.waiting
      ? Effect.void
      : engine.run(request).pipe(
          Effect.match({
            onFailure: (error) => {
              s.loadFailed("stress", error)
            },
            onSuccess: (run) => {
              s.loaded("stress", run)
            },
          })
        )
  })

  const loadSweep = Effect.suspend(() => {
    const request = sweepRequestOf(s.model)

    return request === undefined || !s.queries.sweep.waiting
      ? Effect.void
      : engine.run(request).pipe(
          Effect.match({
            onFailure: (error) => {
              s.loadFailed("sweep", error)
            },
            onSuccess: (run) => {
              s.loaded("sweep", run)
            },
          })
        )
  })

  const deliver = (message: ConsoleMessage) =>
    Effect.gen(function* deliverMessage() {
      s.send(message)

      if (AppMessage.guards.SelectedDomainTab(message)) {
        s.resolve(Router.PatchSearch, "navigated").send(
          AppMessage.ChangedRoute({ route: consoleAt({ domain: message.value }) })
        )
      }

      yield* loadStress
      yield* loadSweep
      yield* SubscriptionRef.set(views, webMcpSnapshotOf(s.model, s.queries))
    })

  const realm: WebMcpRealm = { document: {} }
  const changes = Stream.map(SubscriptionRef.changes(views), (snapshot) => ({ snapshot }))

  yield* serveForksimWebMcp(yield* SubscriptionRef.get(views), changes, deliver, realm)

  const inspector = webMcpInspector(realm)

  assert.isDefined(inspector)

  const call = (name: string, input: WebMcpToolInput = {}) => Effect.promise(() => inspector.callTool(name, input))

  const decoded =
    <A>(schema: Schema.Decoder<A>) =>
    (name: string, input: WebMcpToolInput = {}) =>
      Effect.gen(function* callDecoded() {
        const result = yield* call(name, input)

        assert.isUndefined(result.isError, JSON.stringify(result.content))

        return yield* Schema.decodeUnknownEffect(schema)(result.structuredContent)
      })

  return { s, runs, inspector, call, decoded }
})

layer(PrecomputedEngine)("forksim WebMCP", (it) => {
  describe("registration", () => {
    it.effect("lists the six forksim tools, with only the state reader marked read-only", () =>
      Effect.gen(function* listsSixTools() {
        const { inspector } = yield* openLab
        const tools = inspector.listTools()

        assert.deepStrictEqual(
          tools.map((tool) => tool.name),
          [
            "forksim_get_state",
            "forksim_select_domain",
            "forksim_set_param",
            "forksim_edit_policy_code",
            "forksim_run_autotune",
            "forksim_toggle_explain",
          ]
        )
        assert.deepStrictEqual(
          tools.flatMap((tool) => (tool.annotations?.readOnlyHint === true ? [tool.name] : [])),
          ["forksim_get_state"]
        )
      }).pipe(Effect.scoped)
    )

    it.effect("unregisters every tool when the mount's scope closes", () =>
      Effect.gen(function* unregistersOnClose() {
        const listed = yield* openLab.pipe(
          Effect.map(({ inspector }) => inspector),
          Effect.scoped
        )

        assert.deepStrictEqual(listed.listTools(), [])
      })
    )
  })

  describe("forksim_get_state", () => {
    it.effect("reads the pricing buggy rule's blocked gate, parameter, source and worst cell", () =>
      Effect.gen(function* readsPricingState() {
        const { decoded, runs } = yield* openLab
        const state = yield* decoded(FullState)("forksim_get_state")
        const { report } = runs.pricing

        assert.strictEqual(state.domain, "pricing")
        assert.deepStrictEqual(state.domains, ["pricing", "order-risk", "rate-limiter", "cloud-sla"])
        assert.strictEqual(state.parameter.name, "maxDiscountPct")
        assert.strictEqual(state.parameter.value, domainMeta.pricing.defaultParam)
        assert.deepStrictEqual(state.parameter.candidates, domainMeta.pricing.candidates)
        assert.strictEqual(state.policy.source, policyTemplates.pricing.buggy)
        assert.isFalse(state.policy.edited)
        assert.strictEqual(state.gate.status, "Blocked")
        assert.isFalse(state.gate.mergeAllowed)
        assert.strictEqual(state.gate.total, 50)
        assert.strictEqual(state.cells.length, 50)
        assert.strictEqual(report.mode === "stress" ? report.violations : -1, state.gate.violations)
        assert.strictEqual(state.gate.passed + state.gate.violations, 50)
        assert.strictEqual(state.failingCells.length, state.gate.violations)
        assert.include(state.failingCells, state.selectedCell.index)
        assert.isFalse(state.selectedCell.scenario?.pass)
      }).pipe(Effect.scoped)
    )
  })

  describe("forksim_select_domain", () => {
    it.effect("switches to order risk and waits for its 50 cases", () =>
      Effect.gen(function* switchesDomain() {
        const { decoded } = yield* openLab
        const result = yield* decoded(Brief)("forksim_select_domain", { domain: "order-risk" })

        assert.isTrue(result.settled)
        assert.strictEqual(result.state.domain, "order-risk")
        assert.strictEqual(result.state.parameter.name, "stopLossPct")
        assert.strictEqual(result.state.gate.total, 50)
      }).pipe(Effect.scoped)
    )

    it.effect("rejects a domain the lab doesn't have", () =>
      Effect.gen(function* rejectsUnknownDomain() {
        const { call } = yield* openLab
        const result = yield* call("forksim_select_domain", { domain: "crypto" })

        assert.isTrue(result.isError)
        assert.match(result.content[0]?.text ?? "", /Invalid input for forksim_select_domain/u)
      }).pipe(Effect.scoped)
    )
  })

  describe("forksim_set_param", () => {
    it.effect("tunes the discount cap by label and re-runs the 50 cases under it", () =>
      Effect.gen(function* tunesByLabel() {
        const { decoded, runs } = yield* openLab
        const result = yield* decoded(Brief)("forksim_set_param", { name: "Discount cap", value: 15 })
        const { report } = runs.pricingOptimal

        assert.isTrue(result.settled)
        assert.strictEqual(result.state.parameter.value, 15)
        assert.strictEqual(result.state.gate.violations, report.mode === "stress" ? report.violations : -1)
      }).pipe(Effect.scoped)
    )

    it.effect("refuses a value off the candidate list and a parameter another domain owns", () =>
      Effect.gen(function* refusesBadParams() {
        const { call } = yield* openLab
        const offList = yield* call("forksim_set_param", { value: 17 })
        const wrongName = yield* call("forksim_set_param", { name: "stopLossPct", value: 15 })
        const nothing = yield* call("forksim_set_param", {})

        assert.isTrue(offList.isError)
        assert.match(offList.content[0]?.text ?? "", /10, 15, 20, 25, 30, 35, 40/u)
        assert.isTrue(wrongName.isError)
        assert.match(wrongName.content[0]?.text ?? "", /maxDiscountPct/u)
        assert.isTrue(nothing.isError)
      }).pipe(Effect.scoped)
    )

    it.effect("resets to the default after a change", () =>
      Effect.gen(function* resetsParam() {
        const { decoded } = yield* openLab

        yield* decoded(Brief)("forksim_set_param", { value: 15 })

        const reset = yield* decoded(Brief)("forksim_set_param", { reset: true })

        assert.isTrue(reset.settled)
        assert.strictEqual(reset.state.parameter.value, domainMeta.pricing.defaultParam)
        assert.strictEqual(reset.state.gate.status, "Blocked")
      }).pipe(Effect.scoped)
    )
  })

  describe("forksim_edit_policy_code", () => {
    it.effect("restores the fixed template and opens the merge gate", () =>
      Effect.gen(function* restoresFixed() {
        const { decoded } = yield* openLab
        const result = yield* decoded(Brief)("forksim_edit_policy_code", { template: "fixed" })
        const state = yield* decoded(FullState)("forksim_get_state")

        assert.isTrue(result.settled)
        assert.strictEqual(result.state.gate.status, "Allowed")
        assert.isTrue(result.state.gate.mergeAllowed)
        assert.deepStrictEqual(result.state.failingCells, [])
        assert.strictEqual(state.policy.source, policyTemplates.pricing.fixed)
        assert.strictEqual(state.policy.template, "fixed")
      }).pipe(Effect.scoped)
    )

    it.effect("sends edited code to the engine and reports the fault it returns", () =>
      Effect.gen(function* reportsEditFault() {
        const { decoded } = yield* openLab
        const source = "export default function policy(cart: any) {\n  return {"
        const result = yield* decoded(Brief)("forksim_edit_policy_code", { source })
        const state = yield* decoded(FullState)("forksim_get_state")

        assert.isTrue(result.settled)
        assert.strictEqual(result.state.failure?.reason, "engine")
        assert.strictEqual(result.state.gate.status, "Fault")
        assert.strictEqual(state.policy.source, source)
        assert.isTrue(state.policy.edited)
      }).pipe(Effect.scoped)
    )

    it.effect("asks for exactly one of source or template", () =>
      Effect.gen(function* requiresSourceOrTemplate() {
        const { call } = yield* openLab
        const both = yield* call("forksim_edit_policy_code", { source: "x", template: "fixed" })
        const neither = yield* call("forksim_edit_policy_code", {})

        assert.isTrue(both.isError)
        assert.isTrue(neither.isError)
      }).pipe(Effect.scoped)
    )
  })

  describe("forksim_run_autotune", () => {
    it.effect("sweeps the candidates and applies the optimum", () =>
      Effect.gen(function* sweepsAndApplies() {
        const { decoded, runs } = yield* openLab

        const swept = yield* decoded(Schema.Struct({ ...Brief.fields, ...SweepResult.fields }))(
          "forksim_run_autotune",
          { applyOptimal: true }
        )

        const { report } = runs.pricingSweep
        const optimal = report.mode === "autotune" ? report.optimal : null

        assert.isTrue(swept.settled)
        assert.isTrue(swept.applied)
        assert.isFalse(swept.autoTune.running)
        assert.strictEqual(swept.autoTune.optimal, optimal)
        assert.strictEqual(swept.state.parameter.value, optimal)
      }).pipe(Effect.scoped)
    )

    it.effect("selects a scenario cell and returns its details", () =>
      Effect.gen(function* selectsCell() {
        const { decoded, call } = yield* openLab

        const picked = yield* decoded(Schema.Struct({ ...Brief.fields, ...CellResult.fields }))(
          "forksim_run_autotune",
          { cell: 7 }
        )

        const outOfRange = yield* call("forksim_run_autotune", { cell: 50 })

        assert.isTrue(picked.settled)
        assert.strictEqual(picked.state.selected, 7)
        assert.strictEqual(picked.selectedCell.index, 7)
        assert.isTrue(outOfRange.isError)
      }).pipe(Effect.scoped)
    )
  })

  describe("forksim_toggle_explain", () => {
    it.effect("opens the guide with a line per pane, then a topic tab with its lesson", () =>
      Effect.gen(function* teachesExplain() {
        const { decoded, s } = yield* openLab
        const guide = yield* decoded(ExplainResult)("forksim_toggle_explain")

        assert.isTrue(guide.guideOpen)
        assert.deepStrictEqual(
          guide.guide?.map((entry) => entry.topic),
          ["gate", "policy", "matrix", "params", "probe"]
        )
        assert.isTrue(s.model.explainMode)

        const topic = yield* decoded(ExplainResult)("forksim_toggle_explain", { topic: "params" })

        assert.strictEqual(topic.topic, "params")
        assert.isString(topic.whatYouSee)
        assert.isString(topic.tryThis)
        assert.strictEqual(s.model.activeExplain, "params")
        assert.isFalse(s.model.explainMode)

        yield* decoded(ExplainResult)("forksim_toggle_explain", { topic: "params", open: false })

        assert.isNull(s.model.activeExplain)
      }).pipe(Effect.scoped)
    )
  })

  describe("forksimSnapshotOf", () => {
    it.effect("drops a draft that matches the running source", () =>
      Effect.gen(function* dropsMatchingDraft() {
        const { runs } = yield* openLab
        const shown = { run: runs.pricing, failure: null, waiting: false }

        const view = {
          domain: "pricing",
          engine: "rust",
          variant: "buggy",
          sourceOverride: null,
          draft: policyTemplates.pricing.buggy,
          param: 35,
          panel: "scenarios",
          sweeping: false,
          shown,
          sweep: shown,
          selected: 3,
          explainMode: false,
          activeExplain: null,
        } as const

        assert.isNull(forksimSnapshotOf(view).draft)
        assert.strictEqual(forksimSnapshotOf({ ...view, draft: "edited" }).draft, "edited")
        assert.strictEqual(forksimSnapshotOf(view).scenario?.index, 3)
        assert.isNull(forksimSnapshotOf(view).sweep)
      }).pipe(Effect.scoped)
    )
  })
})
