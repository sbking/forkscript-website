import { textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpJsonSchema,
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Data, Duration, Effect, Option, Schema, Stream, SubscriptionRef } from "effect"
import type { Predicate } from "effect"

import { StoryIdSchema } from "#domain/seal-token"
import type { StoryId } from "#domain/seal-token"
import { StoryNodeIdSchema } from "#domain/story-types"

import { ExplainIdSchema, AppMessageSchema } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import { explainTopics, ForkStoryModeSchema, ForkStoryPresetSchema, storyIds, topicMode } from "./forkstory-state.ts"
import type { ForkStoryBranch, ForkStoryMode, ForkStoryPreset, ForkStoryState } from "./forkstory-state.ts"

export class ForkStoryToolRejected extends Data.TaggedError("ForkStoryToolRejected")<{ readonly message: string }> {}

export interface ForkStoryPort {
  readonly current: Effect.Effect<ForkStoryState>
  readonly dispatch: (messages: readonly AppMessage[]) => Effect.Effect<void>
  readonly settle: (
    done: Predicate.Predicate<ForkStoryState>,
    wait: Duration.Duration
  ) => Effect.Effect<Option.Option<ForkStoryState>>
  readonly run: <A>(effect: Effect.Effect<A>) => Promise<A>
}

export interface ForkStoryPlan {
  readonly messages: readonly AppMessage[]
  readonly done: Predicate.Predicate<ForkStoryState>
  readonly wait: Duration.Duration
  readonly followUp?: (settled: ForkStoryState) => Effect.Effect<ForkStoryPlan, ForkStoryToolRejected>
}

interface ForkStoryOutcome {
  readonly applied: readonly string[]
  readonly settled: boolean
  readonly state: ForkStoryState
}

export const forkstoryPort = (
  latest: SubscriptionRef.SubscriptionRef<ForkStoryState>,
  offer: (message: AppMessage) => void,
  run: <A>(effect: Effect.Effect<A>) => Promise<A>
): ForkStoryPort => ({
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

export const forkstoryPortWith = (
  latest: SubscriptionRef.SubscriptionRef<ForkStoryState>,
  offer: (message: AppMessage) => void
): Effect.Effect<ForkStoryPort> =>
  Effect.context().pipe(Effect.map((context) => forkstoryPort(latest, offer, Effect.runPromiseWith(context))))

export const storyWait = Duration.seconds(30)

export const viewWait = Duration.seconds(3)

const NonNegativeIntSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

export const GetStateInputSchema = Schema.Struct({})

export const SelectStoryInputSchema = Schema.Struct({ story: StoryIdSchema })

export const SetModeInputSchema = Schema.Struct({
  mode: ForkStoryModeSchema,
  draft: Schema.optionalKey(ForkStoryPresetSchema),
})

export type SetModeInput = typeof SetModeInputSchema.Type

export const ChooseInputSchema = Schema.Struct({
  choice: Schema.optionalKey(NonNegativeIntSchema),
  beat: Schema.optionalKey(NonNegativeIntSchema),
  node: Schema.optionalKey(NonNegativeIntSchema),
  reset: Schema.optionalKey(Schema.Boolean),
})

export type ChooseInput = typeof ChooseInputSchema.Type

export const EditStoryCodeInputSchema = Schema.Struct({ source: Schema.NonEmptyString })

export const ToggleExplainInputSchema = Schema.Struct({
  topic: Schema.optionalKey(ExplainIdSchema),
  open: Schema.optionalKey(Schema.Boolean),
})

export type ToggleExplainInput = typeof ToggleExplainInputSchema.Type

type ForkStoryToolFailure = Schema.SchemaError | ForkStoryToolRejected

const reject = (message: string) => Effect.fail(new ForkStoryToolRejected({ message }))

const onStory = (state: ForkStoryState): Effect.Effect<ForkStoryState, ForkStoryToolRejected> => {
  if (state.page !== "story") {
    return reject("No story is on screen: this page is the 404. Open the ForkStory home page first.")
  }

  return state.live ? Effect.succeed(state) : reject("ForkStory is still waking up in the browser. Try again shortly.")
}

const verifySettled = (state: ForkStoryState): boolean =>
  state.verify.status === "failed" || (state.verify.status === "verified" && state.verify.current)

const readSettled = (state: ForkStoryState): boolean => state.read.session === "ready" || state.read.session === "lost"

export const stageSettled = (state: ForkStoryState): boolean =>
  state.mode === "verify" ? verifySettled(state) : readSettled(state)

const modeTab = (mode: ForkStoryMode): string => (mode === "verify" ? "prove" : "read")

export const brief = (state: ForkStoryState) => ({
  ...state,
  code: {
    file: state.code.file,
    entry: state.code.entry,
    edited: state.code.edited,
    lines: state.code.source.split("\n").length,
  },
})

const respond = (effect: Effect.Effect<WebMcpToolResult, ForkStoryToolFailure>): Effect.Effect<WebMcpToolResult> =>
  Effect.match(effect, {
    onFailure: (failure) => textResult(failure.message, true),
    onSuccess: (result) => result,
  })

const settleOutcome = (
  port: ForkStoryPort,
  before: ForkStoryState,
  plan: ForkStoryPlan
): Effect.Effect<ForkStoryOutcome> =>
  Effect.gen(function* settlePlan() {
    if (plan.done(before)) {
      return { applied: [], settled: true, state: before }
    }

    yield* port.dispatch(plan.messages)
    const settled = yield* port.settle(plan.done, plan.wait)
    const state = yield* Option.match(settled, { onNone: () => port.current, onSome: Effect.succeed })

    return { applied: plan.messages.map((message) => message._tag), settled: Option.isSome(settled), state }
  })

const outcomeOf = (
  port: ForkStoryPort,
  before: ForkStoryState,
  plan: ForkStoryPlan
): Effect.Effect<ForkStoryOutcome, ForkStoryToolRejected> =>
  Effect.gen(function* phasedOutcome() {
    const first = yield* settleOutcome(port, before, plan)

    if (plan.followUp === undefined || !first.settled) {
      return first
    }

    const next = yield* plan.followUp(first.state)
    const rest = yield* outcomeOf(port, first.state, next)

    return { ...rest, applied: [...first.applied, ...rest.applied] }
  })

const enact = (
  port: ForkStoryPort,
  before: ForkStoryState,
  plan: ForkStoryPlan
): Effect.Effect<WebMcpToolResult, ForkStoryToolRejected> =>
  Effect.map(outcomeOf(port, before, plan), (outcome) => textResult({ ...outcome, state: brief(outcome.state) }))

export const selectStoryPlan = (state: ForkStoryState, story: StoryId): ForkStoryPlan => ({
  messages: story === state.story ? [] : [AppMessageSchema.SelectedStoryTab({ value: story })],
  done: (next) => next.story === story && stageSettled(next),
  wait: storyWait,
})

const draftPlan = (state: ForkStoryState, draft: ForkStoryPreset): ForkStoryPlan => ({
  messages: draft === state.draft ? [] : [AppMessageSchema.SelectedDraftPreset({ preset: draft })],
  done: (next) => next.mode === "verify" && next.draft === draft && verifySettled(next),
  wait: storyWait,
})

const modePlan = (state: ForkStoryState, mode: ForkStoryMode): ForkStoryPlan => ({
  messages: mode === state.mode ? [] : [AppMessageSchema.SelectedModeTab({ value: modeTab(mode) })],
  done: (next) => next.mode === mode && stageSettled(next),
  wait: storyWait,
})

export const setModePlan = (
  state: ForkStoryState,
  input: SetModeInput
): Effect.Effect<ForkStoryPlan, ForkStoryToolRejected> => {
  const { draft, mode } = input

  if (draft === undefined) {
    return Effect.succeed(modePlan(state, mode))
  }

  if (mode === "read") {
    return reject('Clean Draft and Broken Draft live in Verify mode. Call again with mode "verify" to pick one.')
  }

  if (state.mode === "verify") {
    return Effect.succeed(draftPlan(state, draft))
  }

  return Effect.succeed({
    ...modePlan(state, mode),
    followUp: (settled) => Effect.succeed(draftPlan(settled, draft)),
  })
}

const rootOf = (state: ForkStoryState): ForkStoryBranch | undefined =>
  state.read.branches.find((branch) => branch.parent === null)

const branchAt = (state: ForkStoryState, node: number): ForkStoryBranch | undefined =>
  state.read.branches.find((branch) => branch.node === node)

const wantedNode = (state: ForkStoryState, input: ChooseInput): number | null | undefined => {
  if (input.beat !== undefined) {
    return state.read.beat?.trail[input.beat]?.node
  }

  return input.reset === true ? rootOf(state)?.node : (input.node ?? state.read.beat?.node)
}

const targetOf = (state: ForkStoryState, input: ChooseInput): Effect.Effect<ForkStoryBranch, ForkStoryToolRejected> => {
  const node = wantedNode(state, input)
  const branch = node === undefined || node === null ? undefined : branchAt(state, node)

  if (branch !== undefined) {
    return Effect.succeed(branch)
  }

  if (input.beat !== undefined) {
    const last = (state.read.beat?.trail.length ?? 1) - 1

    return reject(
      `No beat ${input.beat} on the current path: it holds beats 0 to ${last}. Use \`node\` from read.branches for a beat on another branch.`
    )
  }

  return reject(`No node ${String(node)} in this session's timeline. Read read.branches for the nodes.`)
}

const choiceOn = (target: ForkStoryBranch, choice: number): Effect.Effect<number, ForkStoryToolRejected> => {
  if (target.kind === "ending") {
    return reject(`${target.at} is an ending. Fork from an earlier beat with \`beat\` or \`node\`, then choose.`)
  }

  return choice < target.choices.length
    ? Effect.succeed(choice)
    : reject(`No choice ${choice} at ${target.at}: it offers choices 0 to ${target.choices.length - 1}.`)
}

const restartPlan: ForkStoryPlan = {
  messages: [AppMessageSchema.ClickedRestartStory()],
  done: (next) => next.read.session === "ready" && next.read.beat?.beat === 0,
  wait: storyWait,
}

const movePlan = (
  target: ForkStoryBranch,
  choice: number | undefined
): Effect.Effect<ForkStoryPlan, ForkStoryToolRejected> => {
  const pick = target.active ? [] : [AppMessageSchema.PickedPassage({ id: StoryNodeIdSchema.make(target.node) })]

  if (choice === undefined) {
    return Effect.succeed({
      messages: pick,
      done: (next) => next.read.session === "ready" && next.read.beat?.node === target.node,
      wait: viewWait,
    })
  }

  return choiceOn(target, choice).pipe(
    Effect.map((index): ForkStoryPlan => ({
      messages: [...pick, AppMessageSchema.RequestedChoice({ choice: index })],
      done: (next) =>
        next.read.session === "ready" && next.read.beat?.parent === target.node && next.read.beat.choice === index,
      wait: storyWait,
    }))
  )
}

const moveCount = (input: ChooseInput): number =>
  [input.reset === true, input.beat !== undefined, input.node !== undefined].filter(Boolean).length

export const choosePlan = (
  state: ForkStoryState,
  input: ChooseInput
): Effect.Effect<ForkStoryPlan, ForkStoryToolRejected> => {
  if (state.mode !== "read") {
    return reject('Choices are made in Read mode. Call forkstory_set_mode with mode "read" first.')
  }

  if (moveCount(input) > 1) {
    return reject("Give at most one of `reset`, `beat` or `node`.")
  }

  if (moveCount(input) === 0 && input.choice === undefined) {
    return reject("Give `choice`, or fork with `beat` or `node`, or `reset`.")
  }

  if (state.read.session === "lost") {
    return input.reset === true && input.choice === undefined
      ? Effect.succeed(restartPlan)
      : reject("This story's session ended. Call forkstory_choose with reset: true to restart it.")
  }

  if (state.read.session !== "ready") {
    return reject(`The story session is ${state.read.session}. Wait a moment, read the state, and try again.`)
  }

  return targetOf(state, input).pipe(Effect.flatMap((target) => movePlan(target, input.choice)))
}

const replacePlan = (source: string): ForkStoryPlan => ({
  messages: [AppMessageSchema.ReplacedEditorSource({ source })],
  done: (next) => next.mode === "verify" && next.code.source === source && verifySettled(next),
  wait: storyWait,
})

export const editStoryCodePlan = (state: ForkStoryState, source: string): ForkStoryPlan => {
  if (state.mode === "verify") {
    return replacePlan(source)
  }

  return { ...modePlan(state, "verify"), followUp: () => Effect.succeed(replacePlan(source)) }
}

const guidePlan = (state: ForkStoryState, open: boolean): ForkStoryPlan => {
  const { guide, topic } = state.explain

  if (open) {
    return {
      messages: guide && topic === null ? [] : [AppMessageSchema.ToggledExplainAll()],
      done: ({ explain }) => explain.guide && explain.topic === null,
      wait: viewWait,
    }
  }

  return {
    messages: [AppMessageSchema.ClosedExplain()],
    done: ({ explain }) => !explain.guide && explain.topic === null,
    wait: viewWait,
  }
}

export const toggleExplainPlan = (
  state: ForkStoryState,
  input: ToggleExplainInput
): Effect.Effect<ForkStoryPlan, ForkStoryToolRejected> => {
  const { guide, topic } = state.explain

  if (input.topic === undefined) {
    return Effect.succeed(guidePlan(state, input.open ?? !(guide || topic !== null)))
  }

  const wanted = input.topic
  const open = input.open ?? topic !== wanted
  const home = topicMode[wanted]

  if (open && home !== state.mode) {
    return reject(
      `The ${wanted} explainer sits in ${home === "verify" ? "Verify" : "Read"} mode. Call forkstory_set_mode with mode "${home}" first.`
    )
  }

  return Effect.succeed({
    messages: open ? [AppMessageSchema.ToggledExplainPopover({ id: wanted })] : [AppMessageSchema.ClosedExplain()],
    done: ({ explain }) => (explain.topic === wanted) === open,
    wait: viewWait,
  })
}

const decodeGetState = Schema.decodeUnknownEffect(GetStateInputSchema)

const decodeSelectStory = Schema.decodeUnknownEffect(SelectStoryInputSchema)

const decodeSetMode = Schema.decodeUnknownEffect(SetModeInputSchema)

const decodeChoose = Schema.decodeUnknownEffect(ChooseInputSchema)

const decodeEditStoryCode = Schema.decodeUnknownEffect(EditStoryCodeInputSchema)

const decodeToggleExplain = Schema.decodeUnknownEffect(ToggleExplainInputSchema)

const planned = <A>(
  port: ForkStoryPort,
  decoded: Effect.Effect<A, Schema.SchemaError>,
  plan: (state: ForkStoryState, input: A) => Effect.Effect<ForkStoryPlan, ForkStoryToolRejected>
): Effect.Effect<WebMcpToolResult> =>
  respond(
    Effect.gen(function* planAndEnact() {
      const input = yield* decoded
      const state = yield* port.current.pipe(Effect.flatMap(onStory))
      const steps = yield* plan(state, input)

      return yield* enact(port, state, steps)
    })
  )

export const getState = (port: ForkStoryPort, input: WebMcpToolInput): Effect.Effect<WebMcpToolResult> =>
  respond(
    decodeGetState(input).pipe(
      Effect.flatMap(() => port.current),
      Effect.map((state) => textResult({ state }))
    )
  )

const noInput: WebMcpJsonSchema = { type: "object", properties: {}, additionalProperties: false }

const storyInput: WebMcpJsonSchema = {
  type: "object",
  properties: {
    story: {
      type: "string",
      enum: storyIds,
      description:
        "glass-ledger: I. The Glass Ledger, a midnight clearinghouse hub-loop heist. room-4b: II. Room 4B, a divergent 3-act psychological interrogation.",
    },
  },
  required: ["story"],
  additionalProperties: false,
}

const modeInput: WebMcpJsonSchema = {
  type: "object",
  properties: {
    mode: {
      type: "string",
      enum: ["read", "verify"],
      description: "read: play the story beat by beat. verify: Narrative QA that explores every path and ending.",
    },
    draft: {
      type: "string",
      enum: ["clean", "broken"],
      description:
        "Verify mode only. clean: the story as written. broken: the same story with one state bug that locks out its secret ending.",
    },
  },
  required: ["mode"],
  additionalProperties: false,
}

const chooseInput: WebMcpJsonSchema = {
  type: "object",
  properties: {
    choice: {
      type: "integer",
      minimum: 0,
      description:
        "The choice to take, by index into the beat's choices. Taken on the current beat, or on the beat you fork from.",
    },
    beat: {
      type: "integer",
      minimum: 0,
      description:
        "Fork from this beat on the current path (read.beat.trail; 0 is Beat I). Every earlier branch stays live.",
    },
    node: {
      type: "integer",
      minimum: 0,
      description: "Fork from any node in read.branches, including beats on other branches.",
    },
    reset: {
      type: "boolean",
      description: "true rewinds to Beat I (or restarts an ended session). Earlier branches stay in Timeline & Forks.",
    },
  },
  additionalProperties: false,
}

const codeInput: WebMcpJsonSchema = {
  type: "object",
  properties: {
    source: {
      type: "string",
      minLength: 1,
      description:
        "The whole TypeScript story file. Start from forkstory_get_state's code.source and keep the exported entry function's name and signature.",
    },
  },
  required: ["source"],
  additionalProperties: false,
}

const explainInput: WebMcpJsonSchema = {
  type: "object",
  properties: {
    topic: {
      type: "string",
      enum: explainTopics,
      description:
        "Highlights a Guide topic. Read mode: code, stage, state, branches. Verify mode: verify, editor. Omit to use the Guide.",
    },
    open: { type: "boolean", description: "true opens, false closes. Omit to toggle." },
  },
  additionalProperties: false,
}

export const forkstoryTools = (port: ForkStoryPort): readonly WebMcpToolDefinition[] => [
  {
    name: "forkstory_get_state",
    title: "Read the ForkStory page",
    description:
      "Reads what the viewer sees: the story and mode, the draft, the current beat with its prose, choices and live locals, every branch in Timeline & Forks, the Verify reachability summary (reachable and unreachable endings, paths explored), the live story TypeScript, and any open explanation. Read it before acting, and again after.",
    inputSchema: noInput,
    annotations: { readOnlyHint: true },
    execute: (input) => port.run(getState(port, input)),
  },
  {
    name: "forkstory_select_story",
    title: "Switch story",
    description:
      "Switches between I. The Glass Ledger (glass-ledger) and II. Room 4B (room-4b). Switching starts a fresh session and resets the draft, editor and branches. Waits for the new story to open or verify.",
    inputSchema: storyInput,
    annotations: { readOnlyHint: false, idempotentHint: true },
    execute: (input) =>
      port.run(
        planned(port, decodeSelectStory(input), (state, { story }) => Effect.succeed(selectStoryPlan(state, story)))
      ),
  },
  {
    name: "forkstory_set_mode",
    title: "Switch Read or Verify",
    description:
      "Switches between Read (play the story) and Verify (Narrative QA over every path). In Verify, draft picks Clean Draft or Broken Draft; Broken Draft carries one state bug and Verify catches its unreachable ending. Waits for the verification to finish.",
    inputSchema: modeInput,
    annotations: { readOnlyHint: false, idempotentHint: true },
    execute: (input) => port.run(planned(port, decodeSetMode(input), setModePlan)),
  },
  {
    name: "forkstory_choose",
    title: "Choose, fork or rewind",
    description:
      "In Read mode: takes a choice on the current beat, forks from an earlier beat (beat or node) into a parallel branch, optionally taking a choice there, or rewinds with reset. ForkScript resumes the paused continuation, so earlier branches stay live and comparable.",
    inputSchema: chooseInput,
    annotations: { readOnlyHint: false, idempotentHint: false },
    execute: (input) => port.run(planned(port, decodeChoose(input), choosePlan)),
  },
  {
    name: "forkstory_edit_story_code",
    title: "Edit the story live",
    description:
      "Puts this TypeScript in the Verify editor as the story, and runs Verify on it: every path explored, every ending checked. The result reports reachable and unreachable endings, softlocks, or the compile error with its line. Use forkstory_set_mode draft clean to go back to the story as written.",
    inputSchema: codeInput,
    annotations: { readOnlyHint: false, destructiveHint: true },
    execute: (input) =>
      port.run(
        planned(port, decodeEditStoryCode(input), (state, { source }) =>
          Effect.succeed(editStoryCodePlan(state, source))
        )
      ),
  },
  {
    name: "forkstory_toggle_explain",
    title: "Open or close an explanation",
    description:
      "Opens or closes the Guide, or a specific topic. The selected topic's words come back in state.explain.card.",
    inputSchema: explainInput,
    annotations: { readOnlyHint: false, idempotentHint: false },
    execute: (input) => port.run(planned(port, decodeToggleExplain(input), toggleExplainPlan)),
  },
]
