import { textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpJsonSchema,
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Data, Duration, Effect, Option, Schema, Stream, SubscriptionRef } from "effect"
import type { Predicate } from "effect"

import { ScenarioId, scenarioIds, Variant } from "#domain/Scenarios"

import { AppMessage, ExplainTopic } from "../AppMessage.ts"
import { explainTopics } from "./forkrace-state.ts"
import type { ForkracePlayback, ForkraceState } from "./forkrace-state.ts"

export class ForkraceToolRejected extends Data.TaggedError("ForkraceToolRejected")<{ readonly message: string }> {}

export interface ForkracePort {
  readonly current: Effect.Effect<ForkraceState>
  readonly dispatch: (messages: readonly AppMessage[]) => Effect.Effect<void>
  readonly settle: (
    done: Predicate.Predicate<ForkraceState>,
    wait: Duration.Duration
  ) => Effect.Effect<Option.Option<ForkraceState>>
  readonly run: <A>(effect: Effect.Effect<A>) => Promise<A>
}

export interface ForkracePlan {
  readonly messages: readonly AppMessage[]
  readonly done: Predicate.Predicate<ForkraceState>
  readonly wait: Duration.Duration
}

export const forkracePort = (
  latest: SubscriptionRef.SubscriptionRef<ForkraceState>,
  offer: (message: AppMessage) => void,
  run: <A>(effect: Effect.Effect<A>) => Promise<A>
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
  run,
})

export const forkracePortWith = (
  latest: SubscriptionRef.SubscriptionRef<ForkraceState>,
  offer: (message: AppMessage) => void
): Effect.Effect<ForkracePort> =>
  Effect.context().pipe(Effect.map((context) => forkracePort(latest, offer, Effect.runPromiseWith(context))))

export const raceWait = Duration.seconds(30)

export const viewWait = Duration.seconds(3)

const NonNegativeIntSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const timelineActions = ["first", "previous", "next", "last", "play", "pause"] as const

export const TimelineActionSchema = Schema.Literals(timelineActions)

export type TimelineAction = typeof TimelineActionSchema.Type

export const GetStateInputSchema = Schema.Struct({})

export const SelectTapeInputSchema = Schema.Struct({ tape: ScenarioId })

export const SetPrVariantInputSchema = Schema.Struct({ variant: Variant })

export const EditCodeInputSchema = Schema.Struct({ source: Schema.NonEmptyString })

export const ResetCodeInputSchema = Schema.Struct({})

export const SelectTimingInputSchema = Schema.Struct({
  timing: Schema.optionalKey(NonNegativeIntSchema),
  camera: Schema.optionalKey(NonNegativeIntSchema),
  schedule: Schema.optionalKey(NonNegativeIntSchema),
  tick: Schema.optionalKey(NonNegativeIntSchema),
  action: Schema.optionalKey(TimelineActionSchema),
})

export type SelectTimingInput = typeof SelectTimingInputSchema.Type

export const ToggleExplainInputSchema = Schema.Struct({
  topic: Schema.optionalKey(ExplainTopic),
  open: Schema.optionalKey(Schema.Boolean),
})

export type ToggleExplainInput = typeof ToggleExplainInputSchema.Type

type ForkraceToolFailure = Schema.SchemaError | ForkraceToolRejected

const reject = (message: string) => Effect.fail(new ForkraceToolRejected({ message }))

const onConsole = (state: ForkraceState): Effect.Effect<ForkraceState, ForkraceToolRejected> =>
  state.page === "console"
    ? Effect.succeed(state)
    : reject("The console is not on screen: this page is the 404. Open the forkrace home page first.")

const raceSettled = (state: ForkraceState): boolean => state.status !== "EXPLORING"

const respond = (effect: Effect.Effect<WebMcpToolResult, ForkraceToolFailure>): Effect.Effect<WebMcpToolResult> =>
  effect.pipe(
    Effect.catchTags({
      SchemaError: (error) => Effect.succeed(textResult(`Invalid input: ${error.message}`, true)),
      ForkraceToolRejected: (error) => Effect.succeed(textResult(error.message, true)),
    })
  )

const enact = (port: ForkracePort, plan: ForkracePlan): Effect.Effect<WebMcpToolResult> =>
  Effect.gen(function* enactPlan() {
    yield* port.dispatch(plan.messages)
    const settled = yield* port.settle(plan.done, plan.wait)
    const state = yield* Option.match(settled, { onNone: () => port.current, onSome: Effect.succeed })

    return textResult({
      applied: plan.messages.map((message) => message._tag),
      settled: Option.isSome(settled),
      state,
    })
  })

const tapeMessages = (state: ForkraceState, tape: ScenarioId): readonly AppMessage[] => {
  if (tape !== state.tape) {
    return [AppMessage.SelectedTapeTab({ value: tape })]
  }

  return state.pr === "fixed" ? [AppMessage.ClickedRebreakPr()] : []
}

export const selectTapePlan = (state: ForkraceState, tape: ScenarioId): ForkracePlan => ({
  messages: tapeMessages(state, tape),
  done: (next) => next.tape === tape && next.pr === "buggy" && raceSettled(next),
  wait: raceWait,
})

const variantMessages = (state: ForkraceState, variant: Variant): readonly AppMessage[] => {
  if (variant === state.pr) {
    return []
  }

  return variant === "fixed" ? [AppMessage.ClickedApplyFix()] : [AppMessage.ClickedRebreakPr()]
}

export const setPrVariantPlan = (state: ForkraceState, variant: Variant): ForkracePlan => ({
  messages: variantMessages(state, variant),
  done: (next) => next.pr === variant && raceSettled(next),
  wait: raceWait,
})

export const editCodePlan = (state: ForkraceState, source: string): ForkracePlan => ({
  messages: state.code.editorOpen
    ? [AppMessage.RequestedRunEditor({ source })]
    : [AppMessage.ToggledEditLiveSwitch({ checked: true }), AppMessage.RequestedRunEditor({ source })],
  done: (next) => next.code.source === source && next.code.editorOpen && raceSettled(next),
  wait: raceWait,
})

export const resetCodePlan = (state: ForkraceState): ForkracePlan => ({
  messages: state.code.edited ? [AppMessage.RequestedResetEditor()] : [],
  done: (next) => !next.code.edited && raceSettled(next),
  wait: raceWait,
})

interface TimingTarget {
  readonly camera: number | null
  readonly schedule: number | null
}

const timingCount = (state: ForkraceState): number => state.cameras.reduce((total, camera) => total + camera.timings, 0)

const flatTimingTarget = (state: ForkraceState, timing: number): Effect.Effect<TimingTarget, ForkraceToolRejected> => {
  const owner = state.cameras.find(
    (camera) => timing >= camera.firstTiming && timing < camera.firstTiming + camera.timings
  )

  return owner === undefined
    ? reject(`No timing ${timing}: this race has timings 0 to ${timingCount(state) - 1}.`)
    : Effect.succeed({ camera: owner.camera, schedule: timing - owner.firstTiming })
}

const timingTarget = (
  state: ForkraceState,
  playback: ForkracePlayback,
  input: SelectTimingInput
): Effect.Effect<TimingTarget, ForkraceToolRejected> => {
  if (input.timing !== undefined) {
    return input.camera === undefined && input.schedule === undefined
      ? flatTimingTarget(state, input.timing)
      : reject("Give either `timing`, or `camera` and `schedule`, not both.")
  }

  const camera = input.camera ?? null

  if (camera !== null && camera >= state.cameras.length) {
    return reject(`No camera ${camera}: this race has cameras 0 to ${state.cameras.length - 1}.`)
  }

  const owner = state.cameras[camera ?? playback.camera]
  const holds = owner?.timings ?? 0

  if (input.schedule !== undefined && input.schedule >= holds) {
    return reject(`No schedule ${input.schedule} on camera ${camera ?? playback.camera}: it holds ${holds}.`)
  }

  return Effect.succeed({ camera, schedule: input.schedule ?? null })
}

const actionMessages: Readonly<Record<TimelineAction, () => AppMessage>> = {
  first: () => AppMessage.ClickedFirstStep(),
  previous: () => AppMessage.ClickedPreviousStep(),
  next: () => AppMessage.ClickedNextStep(),
  last: () => AppMessage.ClickedLastStep(),
  play: () => AppMessage.ClickedPlay(),
  pause: () => AppMessage.ClickedPause(),
}

const clampTick = (tick: number, ticks: number): number => Math.min(ticks, Math.max(0, tick))

const actionReached: Readonly<Record<TimelineAction, (base: number, next: ForkracePlayback) => boolean>> = {
  first: (_base, next) => next.tick === 0 && !next.playing,
  previous: (base, next) => next.tick === clampTick(base - 1, next.ticks) && !next.playing,
  next: (base, next) => next.tick === clampTick(base + 1, next.ticks) && !next.playing,
  last: (_base, next) => next.tick === next.ticks && !next.playing,
  play: (_base, next) => next.playing || next.ticks === 0,
  pause: (_base, next) => !next.playing,
}

const baseTick = (
  before: ForkracePlayback,
  target: TimingTarget,
  input: SelectTimingInput,
  next: ForkracePlayback
): number => {
  if (input.tick !== undefined) {
    return clampTick(input.tick, next.ticks)
  }

  return target.camera === null && target.schedule === null ? before.tick : next.ticks
}

const timelineReached = (
  before: ForkracePlayback,
  target: TimingTarget,
  input: SelectTimingInput,
  next: ForkracePlayback
): boolean => {
  const base = baseTick(before, target, input, next)

  return input.action === undefined ? next.tick === base && !next.playing : actionReached[input.action](base, next)
}

const timingMessages = (target: TimingTarget, input: SelectTimingInput): readonly AppMessage[] => [
  ...(target.camera === null ? [] : [AppMessage.ClickedCamera({ index: target.camera })]),
  ...(target.schedule === null ? [] : [AppMessage.ClickedScheduleVariant({ index: target.schedule })]),
  ...(input.tick === undefined ? [] : [AppMessage.ClickedStepColumn({ tick: input.tick })]),
  ...(input.action === undefined ? [] : [actionMessages[input.action]()]),
]

const asksForTiming = (input: SelectTimingInput): boolean =>
  input.timing !== undefined ||
  input.camera !== undefined ||
  input.schedule !== undefined ||
  input.tick !== undefined ||
  input.action !== undefined

export const selectTimingPlan = (
  state: ForkraceState,
  input: SelectTimingInput
): Effect.Effect<ForkracePlan, ForkraceToolRejected> => {
  const before = state.playback

  if (before === null) {
    return reject(`No timing is on air yet (status ${state.status}). Wait for the race to finish, then try again.`)
  }

  if (!asksForTiming(input)) {
    return reject("Give `timing`, `camera`, `schedule`, `tick` or `action`.")
  }

  return timingTarget(state, before, input).pipe(
    Effect.map((target): ForkracePlan => ({
      messages: timingMessages(target, input),
      done: ({ playback }) =>
        playback !== null &&
        (target.camera === null || playback.camera === target.camera) &&
        (target.schedule === null || playback.schedule === target.schedule) &&
        timelineReached(before, target, input, playback),
      wait: viewWait,
    }))
  )
}

const guidePlan = (state: ForkraceState, open: boolean): ForkracePlan => {
  const { guide, topic } = state.explain

  if (open) {
    return {
      messages: guide ? [] : [AppMessage.ToggledExplainGuide()],
      done: ({ explain }) => explain.guide && explain.topic === null,
      wait: viewWait,
    }
  }

  return {
    messages: guide || topic !== null ? [AppMessage.ClosedExplain()] : [],
    done: ({ explain }) => !explain.guide && explain.topic === null,
    wait: viewWait,
  }
}

export const toggleExplainPlan = (state: ForkraceState, input: ToggleExplainInput): ForkracePlan => {
  const { guide, topic } = state.explain

  if (input.topic === undefined) {
    return guidePlan(state, input.open ?? !guide)
  }

  const wanted = input.topic
  const open = input.open ?? topic !== wanted

  return {
    messages: open === (topic === wanted) ? [] : [AppMessage.ToggledExplainTopic({ topic: wanted })],
    done: ({ explain }) => (explain.topic === wanted) === open,
    wait: viewWait,
  }
}

const decodeGetState = Schema.decodeUnknownEffect(GetStateInputSchema)

const decodeSelectTape = Schema.decodeUnknownEffect(SelectTapeInputSchema)

const decodeSetPrVariant = Schema.decodeUnknownEffect(SetPrVariantInputSchema)

const decodeEditCode = Schema.decodeUnknownEffect(EditCodeInputSchema)

const decodeResetCode = Schema.decodeUnknownEffect(ResetCodeInputSchema)

const decodeSelectTiming = Schema.decodeUnknownEffect(SelectTimingInputSchema)

const decodeToggleExplain = Schema.decodeUnknownEffect(ToggleExplainInputSchema)

const planned = <A>(
  port: ForkracePort,
  decoded: Effect.Effect<A, Schema.SchemaError>,
  plan: (state: ForkraceState, input: A) => Effect.Effect<ForkracePlan, ForkraceToolRejected>
): Effect.Effect<WebMcpToolResult> =>
  respond(
    decoded.pipe(
      Effect.flatMap((input) =>
        port.current.pipe(
          Effect.flatMap(onConsole),
          Effect.flatMap((state) => plan(state, input))
        )
      ),
      Effect.flatMap((steps) => enact(port, steps))
    )
  )

export const getState = (port: ForkracePort, input: WebMcpToolInput): Effect.Effect<WebMcpToolResult> =>
  respond(
    decodeGetState(input).pipe(
      Effect.flatMap(() => port.current),
      Effect.map((state) => textResult({ state }))
    )
  )

const noInput: WebMcpJsonSchema = { type: "object", properties: {}, additionalProperties: false }

const tapeInput: WebMcpJsonSchema = {
  type: "object",
  properties: {
    tape: {
      type: "string",
      enum: scenarioIds,
      description:
        "The incident tape: checkout (double charge), search (stale results), cart (lost update), auth (token refresh).",
    },
  },
  required: ["tape"],
  additionalProperties: false,
}

const variantInput: WebMcpJsonSchema = {
  type: "object",
  properties: {
    variant: {
      type: "string",
      enum: ["buggy", "fixed"],
      description: "buggy: the PR as submitted and approved. fixed: the PR with its fix applied.",
    },
  },
  required: ["variant"],
  additionalProperties: false,
}

const codeInput: WebMcpJsonSchema = {
  type: "object",
  properties: {
    source: {
      type: "string",
      minLength: 1,
      description:
        "The whole TypeScript file for the PR on screen. Keep the exported handler's name and signature from forkrace_get_state's code.source.",
    },
  },
  required: ["source"],
  additionalProperties: false,
}

const timingInput: WebMcpJsonSchema = {
  type: "object",
  properties: {
    timing: {
      type: "integer",
      minimum: 0,
      description: "A timing across every camera, numbered from 0 in the order of state.cameras.",
    },
    camera: { type: "integer", minimum: 0, description: "A camera on the multiviewer wall, from state.cameras." },
    schedule: { type: "integer", minimum: 0, description: "A timing inside the camera, from 0." },
    tick: { type: "integer", minimum: 0, description: "The timeline step to show; 0 is before either call ran." },
    action: {
      type: "string",
      enum: timelineActions,
      description: "Steps the timeline scrubber, or plays and pauses the replay.",
    },
  },
  additionalProperties: false,
}

const explainInput: WebMcpJsonSchema = {
  type: "object",
  properties: {
    topic: {
      type: "string",
      enum: explainTopics,
      description:
        "Opens one inline ? popover: verdict (tally), code (PR desk), wall (multiviewer), controls (packet bus), timeline (steps). Omit to use the ? Explain X-ray guide.",
    },
    open: { type: "boolean", description: "true opens, false closes. Omit to toggle." },
  },
  additionalProperties: false,
}

export const forkraceTools = (port: ForkracePort): readonly WebMcpToolDefinition[] => [
  {
    name: "forkrace_get_state",
    title: "Read the forkrace console",
    description:
      "Reads what the viewer sees: the tape and PR on air, the live code, the race status, timings and incidents, the cameras, the timing and step on the timeline, the open explanation, and a lesson to teach from. Read it before changing anything, and again after.",
    inputSchema: noInput,
    annotations: { readOnlyHint: true },
    execute: (input) => port.run(getState(port, input)),
  },
  {
    name: "forkrace_select_tape",
    title: "Switch incident tape",
    description:
      "Switches to another incident tape, on its PR as submitted (buggy), and waits for its race to finish. Returns the new state.",
    inputSchema: tapeInput,
    annotations: { readOnlyHint: false, idempotentHint: true },
    execute: (input) =>
      port.run(
        planned(port, decodeSelectTape(input), (state, { tape }) => Effect.succeed(selectTapePlan(state, tape)))
      ),
  },
  {
    name: "forkrace_set_pr_variant",
    title: "Apply the fix or go back to the buggy PR",
    description:
      "Shows the PR as submitted (buggy) or with its fix applied (fixed), as Apply Fix and Back to Buggy PR do, and waits for that race to finish.",
    inputSchema: variantInput,
    annotations: { readOnlyHint: false, idempotentHint: true },
    execute: (input) =>
      port.run(
        planned(port, decodeSetPrVariant(input), (state, { variant }) =>
          Effect.succeed(setPrVariantPlan(state, variant))
        )
      ),
  },
  {
    name: "forkrace_edit_code",
    title: "Edit the PR live",
    description:
      "Opens Edit Live with this TypeScript as the PR on screen and runs every timing of it, as Run Timings does. Use it to patch the race or to break it on purpose; the result reports incidents, or the compile or runtime failure with its line.",
    inputSchema: codeInput,
    annotations: { readOnlyHint: false, destructiveHint: true },
    execute: (input) =>
      port.run(
        planned(port, decodeEditCode(input), (state, { source }) => Effect.succeed(editCodePlan(state, source)))
      ),
  },
  {
    name: "forkrace_reset_code",
    title: "Reset the live edit",
    description: "Drops the live edit of the PR on screen and runs the tape's bundled code again, as Reset does.",
    inputSchema: noInput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    execute: (input) =>
      port.run(planned(port, decodeResetCode(input), (state) => Effect.succeed(resetCodePlan(state)))),
  },
  {
    name: "forkrace_select_timing",
    title: "Pick a timing or step the timeline",
    description:
      "Puts a timing on the timeline, by its index across all cameras or by camera and schedule, moves to a step, or steps, plays and pauses the replay. The PR desk lights the line each step ran on.",
    inputSchema: timingInput,
    annotations: { readOnlyHint: false, idempotentHint: false },
    execute: (input) => port.run(planned(port, decodeSelectTiming(input), selectTimingPlan)),
  },
  {
    name: "forkrace_toggle_explain",
    title: "Open or close an explanation",
    description:
      "Opens or closes the ? Explain X-ray guide, or one inline ? popover beside the part of the console you are teaching. An open popover's text comes back in state.explain.card.",
    inputSchema: explainInput,
    annotations: { readOnlyHint: false, idempotentHint: false },
    execute: (input) =>
      port.run(
        planned(port, decodeToggleExplain(input), (state, request) => Effect.succeed(toggleExplainPlan(state, request)))
      ),
  },
]
