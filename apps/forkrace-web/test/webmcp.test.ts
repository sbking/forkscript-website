import { assert, describe, it } from "@effect/vitest"
import {
  registerWebMcpToolsScoped,
  webMcpInspector,
  WebMcpInputError,
} from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpInspector,
  WebMcpRealm,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Duration, Effect, Function, Layer, Option, Queue, Schema, SubscriptionRef } from "effect"
import { AsyncResult } from "effect/reactivity"

import { bundledSource } from "#domain/bundled-source"
import type { RaceRun } from "#domain/race"
import { scenarioMeta } from "#domain/scenario-catalog"
import type { ScenarioId, Variant } from "#domain/scenario-catalog"
import { webMcpStateOf } from "#webmcp/project-state"

import type { Message } from "../src/app-message.ts"
import { AppMessage } from "../src/app-message.ts"
import type { AppModel } from "../src/app-state.ts"
import { initialModel } from "../src/app-state.ts"
import { RaceEngine } from "../src/services/race-engine.ts"
import { ForkraceStateSchema } from "../src/webmcp/forkrace-state.ts"
import type { ForkraceState } from "../src/webmcp/forkrace-state.ts"
import {
  editCodePlan,
  forkracePort,
  forkraceTools,
  resetCodePlan,
  selectTapePlan,
  selectTimingPlan,
  setPrVariantPlan,
  toggleExplainPlan,
} from "../src/webmcp/forkrace-tools.ts"
import { BundledRaces, labAt, race, requestFor, required } from "./fixtures.ts"

const noEdits = { buggy: null, fixed: null }

const modelAt = (tape: ScenarioId, pr: Variant, patch: Partial<AppModel> = {}): AppModel => ({
  ...initialModel(labAt({ tape, pr })),
  ...patch,
})

const stateOf = (model: AppModel, run: RaceRun | null): ForkraceState =>
  webMcpStateOf(model, {
    fixed: AsyncResult.initial(false),
    race: run === null ? AsyncResult.initial(true) : AsyncResult.success(run),
  })

const ToolReplySchema = Schema.Struct({
  applied: Schema.Array(Schema.String),
  settled: Schema.Boolean,
  state: ForkraceStateSchema,
})

const StateReplySchema = Schema.Struct({ state: ForkraceStateSchema })

interface Harness {
  readonly inspector: WebMcpInspector
  readonly latest: SubscriptionRef.SubscriptionRef<ForkraceState>
  readonly sent: Queue.Queue<Message>
}

const harness = (state: ForkraceState) =>
  Effect.gen(function* buildHarness() {
    const latest = yield* SubscriptionRef.make(state)
    const sent = yield* Queue.unbounded<Message>()

    const port = forkracePort(latest, (message) => {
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

it.layer(Layer.mergeAll(BundledRaces.layer, RaceEngine.layerInline), { excludeTestServices: true })(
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
        "reads the checkout tape as the viewer sees it, landing on the first incident at its first fault",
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
              assert.strictEqual(state.timings?.tally, "6 timings")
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
              assert.strictEqual(state.playback?.tick, 9)
              assert.strictEqual(state.playback?.step?.line, 9)
              assert.strictEqual(state.playback?.anchorTick, 9)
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
            assert.include(textOf(timing), "No timing is on screen yet")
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
            const rejection = yield* Schema.decodeUnknownEffect(WebMcpInputError)(reply.structuredContent)
            assert.deepStrictEqual(rejection.issues[0]?.path, ["tape"])
            assert.include(rejection.issues[0]?.message ?? "", "auth")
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
            const port = forkracePort(latest, Function.constUndefined)
            const settled = yield* port.settle(() => false, Duration.zero)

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

      layered.effect("maps legacy indices and stable keys to one schedule message", () =>
        Effect.gen(function* plansTimings() {
          const { checkoutBuggy } = yield* BundledRaces
          const state = stateOf(modelAt("checkout", "buggy"), checkoutBuggy)
          const last = required(state.cameras.at(-1))
          const scheduleKey = required(last.scheduleKeys.at(-1))
          const schedule = last.timings - 1
          const timing = last.firstTiming + schedule
          const landed = stateOf(modelAt("checkout", "buggy", { cameraId: last.cameraId, scheduleKey }), checkoutBuggy)

          for (const input of [{ scheduleKey }, { timing }, { camera: last.camera, schedule }, { schedule }]) {
            const plan = yield* selectTimingPlan(state, input)
            assert.deepStrictEqual(plan.messages, [AppMessage.SelectedSchedule({ scheduleKey })])
            assert.isTrue(plan.done(landed))
            assert.isFalse(plan.done(state))
          }

          assert.strictEqual(landed.playback?.timing, timing)
          assert.strictEqual(landed.playback?.scheduleKey, scheduleKey)
          const invalid = yield* Effect.flip(selectTimingPlan(state, { scheduleKey: "unknown" }))
          assert.include(invalid.message, "Unknown scheduleKey")
          const ambiguous = yield* Effect.flip(selectTimingPlan(state, { scheduleKey, timing }))
          assert.include(ambiguous.message, "on its own")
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
          assert.include(mixed.message, "either timing")
          assert.include(empty.message, "Give scheduleKey")
        })
      )

      layered.effect("uses a single guide for direct requests and legacy topic names", () =>
        Effect.gen(function* plansGuide() {
          const { checkoutBuggy } = yield* BundledRaces
          const state = (patch: Partial<AppModel>) => stateOf(modelAt("checkout", "buggy", patch), checkoutBuggy)
          const rest = state({})
          const guide = state({ guideOpen: true })
          const code = state({ guideOpen: true, guideTopic: "code" })
          assert.deepStrictEqual(toggleExplainPlan(rest, {}).messages, [AppMessage.OpenedGuide({ topic: null })])
          assert.deepStrictEqual(toggleExplainPlan(rest, { open: false }).messages, [])
          assert.deepStrictEqual(toggleExplainPlan(guide, {}).messages, [AppMessage.ClosedGuide()])
          assert.deepStrictEqual(toggleExplainPlan(rest, { topic: "code" }).messages, [
            AppMessage.OpenedGuide({ topic: "code" }),
          ])
          assert.deepStrictEqual(toggleExplainPlan(code, { topic: "code", open: true }).messages, [])
          assert.deepStrictEqual(toggleExplainPlan(code, { topic: "code" }).messages, [AppMessage.ClosedGuide()])
          assert.isTrue(toggleExplainPlan(rest, { topic: "code" }).done(code))
          assert.isNull(rest.explain.card)
          assert.isNotEmpty(code.explain.card?.lookingAt ?? "")
        })
      )

      layered.effect("dispatches a stable schedule key through the registered tool and returns the settled tick", () =>
        Effect.scoped(
          Effect.gen(function* callsTiming() {
            const { checkoutBuggy } = yield* BundledRaces
            const state = stateOf(modelAt("checkout", "buggy"), checkoutBuggy)
            const built = yield* harness(state)
            const owner = required(state.cameras[0])
            const scheduleKey = required(owner.scheduleKeys[0])
            const next = stateOf(modelAt("checkout", "buggy", { scheduleKey, tick: 2 }), checkoutBuggy)
            yield* answerWith(built, next)
            const reply = yield* call(built.inspector, "forkrace_select_timing", { scheduleKey, tick: 2 })
            const decoded = yield* Schema.decodeUnknownEffect(ToolReplySchema)(reply.structuredContent)
            assert.isTrue(decoded.settled)
            assert.strictEqual(decoded.state.playback?.tick, 2)
            assert.strictEqual(decoded.state.playback?.scheduleKey, scheduleKey)
            assert.deepStrictEqual(decoded.applied, ["SelectedSchedule", "ClickedStepColumn"])
          })
        )
      )
      layered.effect("reports both real comparison anchors without defaulting to the fixed final tick", () =>
        Effect.gen(function* projectsComparison() {
          const { checkoutBuggy, checkoutFixed } = yield* BundledRaces

          const state = webMcpStateOf(modelAt("checkout", "buggy", { comparing: true }), {
            race: AsyncResult.success(checkoutBuggy),
            fixed: AsyncResult.success(checkoutFixed),
          })

          assert.strictEqual(state.comparison?.brokenTick, 9)
          assert.strictEqual(state.comparison?.fixedTick, 3)
          assert.strictEqual(state.comparison?.fixedGuard, "ignoreClick(#2)")
          assert.strictEqual(state.comparison?.fixedIncidents, 0)
          assert.strictEqual(state.playback?.step?.line, 9)
        })
      )
    })
  }
)
