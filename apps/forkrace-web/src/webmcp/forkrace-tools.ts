import { defineWebMcpTool, textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpEffectToolDefinition } from "@forkscript-website/forkscript-runtime/webmcp"
import { Data, Duration, Effect, Option, Schema, Stream, SubscriptionRef } from "effect"
import type { Predicate } from "effect"

import { ScenarioIdSchema, VariantSchema } from "#domain/scenario-catalog"
import type { ScenarioId, Variant } from "#domain/scenario-catalog"

import { AppMessage, ExplainTopicSchema } from "../app-message.ts"
import type { Message } from "../app-message.ts"
import type { ForkraceState, ForkracePlayback } from "./forkrace-state.ts"

export class ForkraceToolRejected extends Data.TaggedError("ForkraceToolRejected")<{ readonly message: string }> {}

export interface ForkracePlan {
  readonly messages: readonly Message[]
  readonly done: Predicate.Predicate<ForkraceState>
  readonly wait: Duration.Duration
}

export interface ForkracePort {
  readonly current: Effect.Effect<ForkraceState>
  readonly dispatch: (messages: readonly Message[]) => Effect.Effect<void>
  readonly settle: (done: ForkracePlan["done"], wait: Duration.Duration) => Effect.Effect<Option.Option<ForkraceState>>
}

export const forkracePort = (
  latest: SubscriptionRef.SubscriptionRef<ForkraceState>,
  offer: (message: Message) => void
): ForkracePort => ({
  current: SubscriptionRef.get(latest),
  dispatch: (messages) =>
    Effect.sync(() => {
      for (const message of messages) {
        offer(message)
      }
    }),
  settle: (done, wait) =>
    SubscriptionRef.changes(latest).pipe(
      Stream.filter(done),
      Stream.runHead,
      Effect.timeoutOption(wait),
      Effect.map(Option.flatten)
    ),
})

const raceWait = Duration.seconds(30)

const viewWait = Duration.seconds(3)

const nonnegative = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const TimelineActionSchema = Schema.Literals(["first", "previous", "next", "last", "play", "pause"])

type TimelineAction = typeof TimelineActionSchema.Type

const SelectTimingInputSchema = Schema.Struct({
  scheduleKey: Schema.optionalKey(Schema.NonEmptyString),
  timing: Schema.optionalKey(nonnegative),
  camera: Schema.optionalKey(nonnegative),
  schedule: Schema.optionalKey(nonnegative),
  tick: Schema.optionalKey(nonnegative),
  action: Schema.optionalKey(TimelineActionSchema),
})

type SelectTimingInput = typeof SelectTimingInputSchema.Type

const ToggleExplainInputSchema = Schema.Struct({
  topic: Schema.optionalKey(ExplainTopicSchema),
  open: Schema.optionalKey(Schema.Boolean),
})

const reject = (message: string) => Effect.fail(new ForkraceToolRejected({ message }))

const raceSettled = (state: ForkraceState) => state.status !== "EXPLORING" && !state.comparing

const enact = Effect.fn("ForkraceWebMcp.dispatch")(function* dispatchPlan(port: ForkracePort, plan: ForkracePlan) {
  yield* port.dispatch(plan.messages)
  const settled = yield* port.settle(plan.done, plan.wait)
  const state = yield* Option.match(settled, { onNone: () => port.current, onSome: Effect.succeed })

  return { applied: plan.messages.map((message) => message._tag), settled: Option.isSome(settled), state }
})

export const setPrVariantPlan = (state: ForkraceState, variant: Variant): ForkracePlan => {
  const change = variant === "fixed" ? AppMessage.ClickedApplyFix() : AppMessage.ClickedRebreakPr()

  return {
    messages: variant === state.pr && !state.comparing ? [] : [change],
    done: (next) => next.pr === variant && raceSettled(next),
    wait: raceWait,
  }
}

export const selectTapePlan = (state: ForkraceState, tape: ScenarioId): ForkracePlan => {
  if (tape === state.tape) {
    return setPrVariantPlan(state, "buggy")
  }

  return {
    messages: [AppMessage.SelectedTapeTab({ value: tape })],
    done: (next) => next.tape === tape && next.pr === "buggy" && raceSettled(next),
    wait: raceWait,
  }
}

export const editCodePlan = (state: ForkraceState, source: string): ForkracePlan => {
  const run = AppMessage.RequestedRunEditor({ source })

  return {
    messages: state.code.editorOpen ? [run] : [AppMessage.ToggledEditLiveSwitch({ checked: true }), run],
    done: (next) =>
      next.runNonce > state.runNonce && next.code.source === source && next.code.editorOpen && raceSettled(next),
    wait: raceWait,
  }
}

export const resetCodePlan = (state: ForkraceState): ForkracePlan => ({
  messages: state.code.edited ? [AppMessage.RequestedResetEditor()] : [],
  done: (next) => !next.code.edited && raceSettled(next),
  wait: raceWait,
})

export const toggleExplainPlan = (state: ForkraceState, input: typeof ToggleExplainInputSchema.Type): ForkracePlan => {
  const topic = input.topic ?? null
  const showing = state.explain.guide && state.explain.topic === topic
  const open = input.open ?? !showing
  const done = ({ explain }: ForkraceState) => explain.guide === open && explain.topic === (open ? topic : null)
  const message = open ? AppMessage.OpenedGuide({ topic }) : AppMessage.ClosedGuide()

  return { messages: done(state) ? [] : [message], done, wait: viewWait }
}

const actionMessages: Readonly<Record<TimelineAction, () => Message>> = {
  first: () => AppMessage.ClickedFirstStep(),
  previous: () => AppMessage.ClickedPreviousStep(),
  next: () => AppMessage.ClickedNextStep(),
  last: () => AppMessage.ClickedLastStep(),
  play: () => AppMessage.ClickedPlay(),
  pause: () => AppMessage.ClickedPause(),
}

const reached: Readonly<Record<TimelineAction, (base: number, next: ForkracePlayback) => boolean>> = {
  first: (_, next) => next.tick === 0 && !next.playing,
  previous: (base, next) => next.tick === Math.max(0, base - 1) && !next.playing,
  next: (base, next) => next.tick === Math.min(next.ticks, base + 1) && !next.playing,
  last: (_, next) => next.tick === next.ticks && !next.playing,
  play: (_, next) => next.playing || next.ticks === 0,
  pause: (_, next) => !next.playing,
}

const keyFor = (state: ForkraceState, before: ForkracePlayback, input: SelectTimingInput) => {
  const { timing, camera, schedule, scheduleKey } = input
  const local = camera !== undefined || schedule !== undefined

  if (scheduleKey !== undefined) {
    if (timing !== undefined || local) {
      return reject("Give a scheduleKey on its own, or use numeric timing inputs.")
    }

    return state.cameras.some((owner) => owner.scheduleKeys.includes(scheduleKey))
      ? Effect.succeed(scheduleKey)
      : reject("Unknown scheduleKey for this exploration.")
  }

  if (timing !== undefined) {
    if (local) {
      return reject("Give either timing or camera and schedule.")
    }

    const key = state.cameras.flatMap((owner) => owner.scheduleKeys)[timing]

    return key === undefined ? reject(`No timing ${timing}.`) : Effect.succeed(key)
  }

  if (!local) {
    return Effect.succeed(null)
  }

  const owner = state.cameras[camera ?? before.camera]

  if (owner === undefined) {
    return reject(`No camera ${camera}.`)
  }

  const key = owner.scheduleKeys[schedule ?? 0]

  return key === undefined ? reject(`No schedule ${schedule} on camera ${owner.camera}.`) : Effect.succeed(key)
}

export const selectTimingPlan = Effect.fn("ForkraceWebMcp.selectTiming")(function* selectTiming(
  state: ForkraceState,
  input: SelectTimingInput
) {
  const before = state.playback

  if (before === null) {
    return yield* reject("No timing is on screen yet. Wait for the exploration to finish.")
  }

  const scheduleKey = yield* keyFor(state, before, input)
  const { tick, action } = input
  const messages: Message[] = []

  if (scheduleKey !== null) {
    messages.push(AppMessage.SelectedSchedule({ scheduleKey }))
  }

  if (tick !== undefined) {
    messages.push(AppMessage.ClickedStepColumn({ tick }))
  }

  if (action !== undefined) {
    messages.push(actionMessages[action]())
  }

  if (messages.length === 0) {
    return yield* reject("Give scheduleKey, timing, camera, schedule, tick or action.")
  }

  const done = ({ playback }: ForkraceState) => {
    if (playback === null || playback.scheduleKey !== (scheduleKey ?? before.scheduleKey)) {
      return false
    }

    const anchor = scheduleKey === null ? before.tick : playback.anchorTick
    const base = Math.min(tick ?? anchor, playback.ticks)

    return action === undefined ? playback.tick === base && !playback.playing : reached[action](base, playback)
  }

  return { messages, done, wait: viewWait } satisfies ForkracePlan
})

type PlanFor = (state: ForkraceState) => Effect.Effect<ForkracePlan, ForkraceToolRejected>

const applyPlan = (port: ForkracePort, make: PlanFor, inspect = false) =>
  Effect.gen(function* applyTool() {
    let state = yield* port.current

    if (state.page !== "console") {
      return textResult("Open ForkRace before using this tool.", true)
    }

    if (inspect && state.comparing) {
      const restored = yield* enact(port, setPrVariantPlan(state, "buggy"))

      if (!restored.settled) {
        return textResult(restored)
      }

      ;({ state } = restored)
    }

    const plan = yield* make(state)

    return textResult(yield* enact(port, plan))
  }).pipe(Effect.catchTag("ForkraceToolRejected", (rejection) => Effect.succeed(textResult(rejection.message, true))))

export const forkraceTools = (port: ForkracePort): readonly WebMcpEffectToolDefinition[] => [
  defineWebMcpTool({
    name: "forkrace_get_state",
    title: "Read ForkRace",
    description:
      "Read the current scenario, TypeScript handler, outcomes, stable schedule keys, selected tick, source line and comparison.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    schema: Schema.Struct({}),
    execute: () => port.current.pipe(Effect.map((state) => textResult({ state }))),
  }),
  defineWebMcpTool({
    name: "forkrace_select_tape",
    title: "Select a scenario",
    description: "Open Checkout, Search, Cart or Auth on the broken handler and explore its interleavings.",
    schema: Schema.Struct({ tape: ScenarioIdSchema }),
    execute: ({ tape }) => applyPlan(port, (state) => Effect.succeed(selectTapePlan(state, tape))),
  }),
  defineWebMcpTool({
    name: "forkrace_set_pr_variant",
    title: "Select a handler",
    description: "Choose the buggy or fixed variant and wait for its real exploration.",
    schema: Schema.Struct({ variant: VariantSchema }),
    execute: ({ variant }) => applyPlan(port, (state) => Effect.succeed(setPrVariantPlan(state, variant))),
  }),
  defineWebMcpTool({
    name: "forkrace_edit_code",
    title: "Explore an edit",
    description:
      "Replace the active TypeScript file and run both concurrent calls. Get the existing source with forkrace_get_state.",
    schema: Schema.Struct({ source: Schema.NonEmptyString }),
    execute: ({ source }) => applyPlan(port, (state) => Effect.succeed(editCodePlan(state, source)), true),
  }),
  defineWebMcpTool({
    name: "forkrace_reset_code",
    title: "Restore the bundled handler",
    description: "Reset the explored edit on the current variant.",
    schema: Schema.Struct({}),
    execute: () => applyPlan(port, (state) => Effect.succeed(resetCodePlan(state)), true),
  }),
  defineWebMcpTool({
    name: "forkrace_select_timing",
    title: "Inspect a schedule",
    description:
      "Select a scheduleKey from state.cameras, or give a zero-based timing or camera and schedule. Optionally seek to a tick then step, play or pause.",
    schema: SelectTimingInputSchema,
    execute: (input) => applyPlan(port, (state) => selectTimingPlan(state, input), true),
  }),
  defineWebMcpTool({
    name: "forkrace_toggle_explain",
    title: "Show or close the guide",
    description: "Open the guide, optionally highlighting the section for a topic. Pass open false to close it.",
    schema: ToggleExplainInputSchema,
    execute: (input) => applyPlan(port, (state) => Effect.succeed(toggleExplainPlan(state, input))),
  }),
]
