import { assert, describe, it } from "@effect/vitest"
import { registerWebMcpToolsScoped, webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpInspector,
  WebMcpRealm,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Duration, Effect, Layer, Option, Queue, Schema, SubscriptionRef } from "effect"
import { AsyncResult } from "effect/reactivity"

import type { RaceRun } from "#domain/Race"
import { scenarioMeta } from "#domain/Scenarios"
import type { ScenarioId, Variant } from "#domain/Scenarios"

import type { AppModel } from "../src/App.ts"
import { webMcpStateOf } from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { bundledSource, RaceEngine } from "../src/services/RaceEngine.ts"
import { ForkraceStateSchema } from "../src/webmcp/forkrace-state.ts"
import type { ForkraceState } from "../src/webmcp/forkrace-state.ts"
import {
  editCodePlan,
  forkracePortWith,
  forkraceTools,
  resetCodePlan,
  selectTapePlan,
  selectTimingPlan,
  setPrVariantPlan,
  toggleExplainPlan,
} from "../src/webmcp/forkrace-tools.ts"
import { BundledRaces, labAt, race, requestFor } from "./fixtures.ts"

const noEdits = { buggy: null, fixed: null }

const modelAt = (tape: ScenarioId, pr: Variant, patch: Partial<AppModel> = {}): AppModel => ({
  route: labAt({ tape, pr }),
  edits: { checkout: noEdits, search: noEdits, cart: noEdits, auth: noEdits },
  editing: false,
  runNonce: 0,
  bundledRetry: false,
  camera: null,
  schedule: 0,
  tick: null,
  playing: false,
  engineOpen: false,
  hintOpen: false,
  explainGuide: false,
  explainTopic: null,
  ...patch,
})

const stateOf = (model: AppModel, run: RaceRun | null): ForkraceState =>
  webMcpStateOf(model, { race: run === null ? AsyncResult.initial(true) : AsyncResult.success(run) })

const ToolReplySchema = Schema.Struct({
  applied: Schema.Array(Schema.String),
  settled: Schema.Boolean,
  state: ForkraceStateSchema,
})

const StateReplySchema = Schema.Struct({ state: ForkraceStateSchema })

interface Harness {
  readonly inspector: WebMcpInspector
  readonly latest: SubscriptionRef.SubscriptionRef<ForkraceState>
  readonly sent: Queue.Queue<AppMessage>
}

const harness = (state: ForkraceState) =>
  Effect.gen(function* buildHarness() {
    const latest = yield* SubscriptionRef.make(state)
    const sent = yield* Queue.unbounded<AppMessage>()

    const port = yield* forkracePortWith(latest, (message) => {
      Queue.offerUnsafe(sent, message)
    })

    const realm: WebMcpRealm = { document: {} }

    yield* registerWebMcpToolsScoped(forkraceTools(port), realm)

    const inspector = webMcpInspector(realm)

    if (inspector === undefined) {
      return yield* Effect.die(new Error("The WebMCP inspector was not installed"))
    }

    const built: Harness = { inspector, latest, sent }

    return built
  })

const call = (inspector: WebMcpInspector, name: string, input: WebMcpToolInput = {}) =>
  Effect.promise((): Promise<WebMcpToolResult> => inspector.callTool(name, input))

const answerWith = (built: Harness, next: ForkraceState) =>
  Queue.take(built.sent).pipe(
    Effect.flatMap(() => SubscriptionRef.set(built.latest, next)),
    Effect.forkChild
  )

const textOf = (result: WebMcpToolResult): string => result.content.map((part) => part.text).join("\n")

it.layer(Layer.mergeAll(BundledRaces.layer, RaceEngine.layerInline), { timeout: 120_000, excludeTestServices: true })(
  "forkrace WebMCP",
  (layered) => {
    describe("the tool list", () => {
      layered.effect("registers the seven forkrace tools, and only forkrace_get_state is read-only", () =>
        Effect.scoped(
          Effect.gen(function* listsTools() {
            const { checkoutBuggy } = yield* BundledRaces
            const built = yield* harness(stateOf(modelAt("checkout", "buggy"), checkoutBuggy))
            const tools = built.inspector.listTools()

            assert.deepStrictEqual(
              tools.map((tool) => tool.name),
              [
                "forkrace_get_state",
                "forkrace_select_tape",
                "forkrace_set_pr_variant",
                "forkrace_edit_code",
                "forkrace_reset_code",
                "forkrace_select_timing",
                "forkrace_toggle_explain",
              ]
            )
            assert.deepStrictEqual(
              tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name),
              ["forkrace_get_state"]
            )
          })
        )
      )
    })

    describe("forkrace_get_state", () => {
      layered.effect(
        "reads the checkout tape as the viewer sees it, landing on the first incident at its last step",
        () =>
          Effect.scoped(
            Effect.gen(function* readsState() {
              const { checkoutBuggy } = yield* BundledRaces
              const built = yield* harness(stateOf(modelAt("checkout", "buggy"), checkoutBuggy))
              const reply = yield* call(built.inspector, "forkrace_get_state")
              const { state } = yield* Schema.decodeUnknownEffect(StateReplySchema)(reply.structuredContent)
              const { report } = checkoutBuggy

              assert.isUndefined(reply.isError)
              assert.strictEqual(state.page, "console")
              assert.strictEqual(state.tape, "checkout")
              assert.strictEqual(state.pr, "buggy")
              assert.strictEqual(state.status, "ON AIR")
              assert.strictEqual(state.code.source, bundledSource.checkout.buggy)
              assert.isFalse(state.code.edited)
              assert.strictEqual(state.timings?.tally, "ALL 6 TIMINGS")
              assert.strictEqual(state.timings?.incidents, report.incidents)
              assert.deepStrictEqual(
                state.tapes.map((tape) => tape.id),
                ["checkout", "search", "cart", "auth"]
              )
              assert.strictEqual(
                state.cameras.reduce((total, camera) => total + camera.timings, 0),
                report.explored
              )
              assert.strictEqual(state.playback?.verdict, "incident")
              assert.strictEqual(state.playback?.tick, state.playback?.ticks)
              assert.strictEqual(state.playback?.timing, state.cameras[state.playback?.camera ?? -1]?.firstTiming)
              assert.strictEqual(state.lesson.title, scenarioMeta.checkout.title)
              assert.strictEqual(state.lesson.fixHint, scenarioMeta.checkout.fix)
              assert.include(textOf(reply), '"tape":"checkout"')
            })
          )
      )

      layered.effect("reports a race still exploring, with no timings or playback yet", () =>
        Effect.scoped(
          Effect.gen(function* readsExploring() {
            const built = yield* harness(stateOf(modelAt("cart", "fixed"), null))
            const reply = yield* call(built.inspector, "forkrace_get_state")
            const { state } = yield* Schema.decodeUnknownEffect(StateReplySchema)(reply.structuredContent)

            assert.strictEqual(state.status, "EXPLORING")
            assert.isNull(state.timings)
            assert.isNull(state.playback)
            assert.deepStrictEqual(state.cameras, [])

            const timing = yield* call(built.inspector, "forkrace_select_timing", { action: "play" })

            assert.isTrue(timing.isError)
            assert.include(textOf(timing), "No timing is on air yet")
          })
        )
      )
    })

    describe("driving the console", () => {
      layered.effect("switches tape through the app and answers with the settled search race", () =>
        Effect.scoped(
          Effect.gen(function* switchesTape() {
            const { checkoutBuggy, searchBuggy } = yield* BundledRaces
            const built = yield* harness(stateOf(modelAt("checkout", "buggy"), checkoutBuggy))

            yield* answerWith(built, stateOf(modelAt("search", "buggy"), searchBuggy))

            const reply = yield* call(built.inspector, "forkrace_select_tape", { tape: "search" })
            const decoded = yield* Schema.decodeUnknownEffect(ToolReplySchema)(reply.structuredContent)

            assert.deepStrictEqual(decoded.applied, ["SelectedTapeTab"])
            assert.isTrue(decoded.settled)
            assert.strictEqual(decoded.state.tape, "search")
            assert.strictEqual(decoded.state.status, "ON AIR")
          })
        )
      )

      layered.effect("rejects an unknown tape with the Schema's reason and sends nothing", () =>
        Effect.scoped(
          Effect.gen(function* rejectsTape() {
            const { checkoutBuggy } = yield* BundledRaces
            const built = yield* harness(stateOf(modelAt("checkout", "buggy"), checkoutBuggy))
            const reply = yield* call(built.inspector, "forkrace_select_tape", { tape: "payroll" })

            assert.isTrue(reply.isError)
            assert.include(textOf(reply), "Invalid input")
            assert.include(textOf(reply), '"auth"')
            assert.strictEqual(yield* Queue.size(built.sent), 0)
          })
        )
      )

      layered.effect("edits the PR live: opens Edit Live, runs the source, and reports the edited race", () =>
        Effect.scoped(
          Effect.gen(function* editsCode() {
            const { checkoutBuggy } = yield* BundledRaces
            const source = bundledSource.checkout.fixed
            const edited = yield* race(requestFor("checkout", "buggy", source, 1))
            const before = stateOf(modelAt("checkout", "buggy"), checkoutBuggy)

            const after = stateOf(
              modelAt("checkout", "buggy", {
                editing: true,
                runNonce: 1,
                edits: { checkout: { buggy: source, fixed: null }, search: noEdits, cart: noEdits, auth: noEdits },
              }),
              edited
            )

            const built = yield* harness(before)

            assert.deepStrictEqual(editCodePlan(before, source).messages, [
              AppMessage.ToggledEditLiveSwitch({ checked: true }),
              AppMessage.RequestedRunEditor({ source }),
            ])

            yield* answerWith(built, after)

            const reply = yield* call(built.inspector, "forkrace_edit_code", { source })
            const decoded = yield* Schema.decodeUnknownEffect(ToolReplySchema)(reply.structuredContent)

            assert.deepStrictEqual(decoded.applied, ["ToggledEditLiveSwitch", "RequestedRunEditor"])
            assert.isTrue(decoded.settled)
            assert.isTrue(decoded.state.code.edited)
            assert.isTrue(decoded.state.code.editorOpen)
            assert.strictEqual(decoded.state.timings?.incidents, 0)
            assert.deepStrictEqual(resetCodePlan(decoded.state).messages, [AppMessage.RequestedResetEditor()])
            assert.deepStrictEqual(resetCodePlan(before).messages, [])
          })
        )
      )

      layered.effect("answers unsettled with the latest state when the app never reaches the goal", () =>
        Effect.scoped(
          Effect.gen(function* settlesLate() {
            const { checkoutBuggy } = yield* BundledRaces
            const state = stateOf(modelAt("checkout", "buggy"), checkoutBuggy)
            const latest = yield* SubscriptionRef.make(state)
            const port = yield* forkracePortWith(latest, () => {})
            const settled = yield* port.settle(() => false, Duration.millis(20))

            assert.isTrue(Option.isNone(settled))
          })
        )
      )
    })

    describe("plans", () => {
      layered.effect("moves between tapes and PR variants with the messages the buttons send", () =>
        Effect.gen(function* plansVariants() {
          const { checkoutBuggy, checkoutFixed } = yield* BundledRaces
          const buggy = stateOf(modelAt("checkout", "buggy"), checkoutBuggy)
          const fixed = stateOf(modelAt("checkout", "fixed"), checkoutFixed)

          assert.deepStrictEqual(setPrVariantPlan(buggy, "fixed").messages, [AppMessage.ClickedApplyFix()])
          assert.deepStrictEqual(setPrVariantPlan(fixed, "buggy").messages, [AppMessage.ClickedRebreakPr()])
          assert.deepStrictEqual(setPrVariantPlan(fixed, "fixed").messages, [])
          assert.deepStrictEqual(selectTapePlan(fixed, "checkout").messages, [AppMessage.ClickedRebreakPr()])
          assert.deepStrictEqual(selectTapePlan(buggy, "checkout").messages, [])
          assert.deepStrictEqual(selectTapePlan(buggy, "auth").messages, [
            AppMessage.SelectedTapeTab({ value: "auth" }),
          ])
          assert.isTrue(selectTapePlan(fixed, "checkout").done(buggy))
          assert.isFalse(selectTapePlan(buggy, "auth").done(buggy))
        })
      )

      layered.effect("puts a timing on air by its index across cameras, and steps the timeline", () =>
        Effect.gen(function* plansTimings() {
          const { checkoutBuggy } = yield* BundledRaces
          const state = stateOf(modelAt("checkout", "buggy"), checkoutBuggy)
          const last = state.cameras.at(-1)

          assert.isDefined(last)

          const timing = (last?.firstTiming ?? 0) + (last?.timings ?? 1) - 1
          const plan = yield* selectTimingPlan(state, { timing })

          assert.deepStrictEqual(plan.messages, [
            AppMessage.ClickedCamera({ index: last?.camera ?? -1 }),
            AppMessage.ClickedScheduleVariant({ index: (last?.timings ?? 1) - 1 }),
          ])

          const landed = stateOf(
            modelAt("checkout", "buggy", { camera: last?.camera ?? 0, schedule: (last?.timings ?? 1) - 1 }),
            checkoutBuggy
          )

          assert.isTrue(plan.done(landed))
          assert.strictEqual(landed.playback?.timing, timing)

          const stepped = yield* selectTimingPlan(state, { tick: 2, action: "next" })

          assert.deepStrictEqual(stepped.messages, [
            AppMessage.ClickedStepColumn({ tick: 2 }),
            AppMessage.ClickedNextStep(),
          ])
          assert.isTrue(stepped.done(stateOf(modelAt("checkout", "buggy", { tick: 3 }), checkoutBuggy)))
          assert.isFalse(stepped.done(stateOf(modelAt("checkout", "buggy", { tick: 2 }), checkoutBuggy)))

          const outOfRange = yield* Effect.flip(selectTimingPlan(state, { timing: 99 }))
          const mixed = yield* Effect.flip(selectTimingPlan(state, { timing: 0, camera: 0 }))
          const empty = yield* Effect.flip(selectTimingPlan(state, {}))

          assert.include(outOfRange.message, "No timing 99")
          assert.include(mixed.message, "not both")
          assert.include(empty.message, "Give `timing`")
        })
      )

      layered.effect("opens the X-ray guide or one inline popover, and closes them", () =>
        Effect.gen(function* plansExplain() {
          const { checkoutBuggy } = yield* BundledRaces
          const rest = stateOf(modelAt("checkout", "buggy"), checkoutBuggy)
          const popover = stateOf(modelAt("checkout", "buggy", { explainTopic: "code" }), checkoutBuggy)
          const guide = stateOf(modelAt("checkout", "buggy", { explainGuide: true }), checkoutBuggy)

          assert.deepStrictEqual(toggleExplainPlan(rest, {}).messages, [AppMessage.ToggledExplainGuide()])
          assert.deepStrictEqual(toggleExplainPlan(rest, { open: false }).messages, [])
          assert.deepStrictEqual(toggleExplainPlan(guide, {}).messages, [AppMessage.ClosedExplain()])
          assert.deepStrictEqual(toggleExplainPlan(popover, {}).messages, [AppMessage.ToggledExplainGuide()])
          assert.deepStrictEqual(toggleExplainPlan(popover, { open: false }).messages, [AppMessage.ClosedExplain()])
          assert.deepStrictEqual(toggleExplainPlan(rest, { topic: "code" }).messages, [
            AppMessage.ToggledExplainTopic({ topic: "code" }),
          ])
          assert.deepStrictEqual(toggleExplainPlan(popover, { topic: "code", open: true }).messages, [])
          assert.deepStrictEqual(toggleExplainPlan(popover, { topic: "code" }).messages, [
            AppMessage.ToggledExplainTopic({ topic: "code" }),
          ])
          assert.isTrue(toggleExplainPlan(rest, { topic: "code" }).done(popover))
          assert.isNull(rest.explain.card)
          assert.isNotEmpty(popover.explain.card?.lookingAt ?? "")
        })
      )
    })
  }
)
