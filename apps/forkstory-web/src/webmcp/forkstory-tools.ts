import { textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpJsonSchema,
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Data, Duration, Effect, Option, Schema, Stream, SubscriptionRef } from "effect"
import type { Predicate } from "effect"

import { ExplainId } from "#components/Explain"
import { StoryNodeId } from "#domain/GlassLedger"
import { StoryId } from "#domain/SealToken"

import { AppMessage } from "../AppMessage.ts"
import { explainTopics, ForkstoryModeSchema, ForkstoryPresetSchema, storyIds, topicMode } from "./forkstory-state.ts"
import type { ForkstoryBranch, ForkstoryMode, ForkstoryPreset, ForkstoryState } from "./forkstory-state.ts"

export class ForkstoryToolRejected extends Data.TaggedError("ForkstoryToolRejected")<{ readonly message: string }> {}

export interface ForkstoryPort {
  readonly current: Effect.Effect<ForkstoryState>
  readonly dispatch: (messages: readonly AppMessage[]) => Effect.Effect<void>
  readonly settle: (
    done: Predicate.Predicate<ForkstoryState>,
    wait: Duration.Duration
  ) => Effect.Effect<Option.Option<ForkstoryState>>
  readonly run: <A>(effect: Effect.Effect<A>) => Promise<A>
}

export interface ForkstoryPlan {
  readonly messages: readonly AppMessage[]
  readonly done: Predicate.Predicate<ForkstoryState>
  readonly wait: Duration.Duration
  readonly followUp?: (settled: ForkstoryState) => Effect.Effect<ForkstoryPlan, ForkstoryToolRejected>
}

interface ForkstoryOutcome {
  readonly applied: readonly string[]
  readonly settled: boolean
  readonly state: ForkstoryState
}

export const forkstoryPort = (
  latest: SubscriptionRef.SubscriptionRef<ForkstoryState>,
  offer: (message: AppMessage) => void,
  run: <A>(effect: Effect.Effect<A>) => Promise<A>
): ForkstoryPort => ({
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
  latest: SubscriptionRef.SubscriptionRef<ForkstoryState>,
  offer: (message: AppMessage) => void
): Effect.Effect<ForkstoryPort> =>
  Effect.context().pipe(Effect.map((context) => forkstoryPort(latest, offer, Effect.runPromiseWith(context))))

export const storyWait = Duration.seconds(30)

export const viewWait = Duration.seconds(3)

const NonNegativeIntSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

export const GetStateInputSchema = Schema.Struct({})

export const SelectStoryInputSchema = Schema.Struct({ story: StoryId })

export const SetModeInputSchema = Schema.Struct({
  mode: ForkstoryModeSchema,
  draft: Schema.optionalKey(ForkstoryPresetSchema),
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
  topic: Schema.optionalKey(ExplainId),
  open: Schema.optionalKey(Schema.Boolean),
})

export type ToggleExplainInput = typeof ToggleExplainInputSchema.Type

type ForkstoryToolFailure = Schema.SchemaError | ForkstoryToolRejected

const reject = (message: string) => Effect.fail(new ForkstoryToolRejected({ message }))

const onStory = (state: ForkstoryState): Effect.Effect<ForkstoryState, ForkstoryToolRejected> => {
  if (state.page !== "story") {
    return reject("No story is on screen: this page is the 404. Open the Forkstory home page first.")
  }

  return state.live ? Effect.succeed(state) : reject("Forkstory is still waking up in the browser. Try again shortly.")
}

const verifySettled = (state: ForkstoryState): boolean =>
  state.verify.status === "failed" || (state.verify.status === "verified" && state.verify.current)

const readSettled = (state: ForkstoryState): boolean => state.read.session === "ready" || state.read.session === "lost"

export const stageSettled = (state: ForkstoryState): boolean =>
  state.mode === "verify" ? verifySettled(state) : readSettled(state)

const modeTab = (mode: ForkstoryMode): string => (mode === "verify" ? "prove" : "read")

export const brief = (state: ForkstoryState) => ({
  ...state,
  code: {
    file: state.code.file,
    entry: state.code.entry,
    edited: state.code.edited,
    lines: state.code.source.split("\n").length,
  },
})

const respond = (effect: Effect.Effect<WebMcpToolResult, ForkstoryToolFailure>): Effect.Effect<WebMcpToolResult> =>
  Effect.match(effect, {
    onFailure: (failure) => textResult(failure.message, true),
    onSuccess: (result) => result,
  })

const settleOutcome = (
  port: ForkstoryPort,
  before: ForkstoryState,
  plan: ForkstoryPlan
): Effect.Effect<ForkstoryOutcome> =>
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
  port: ForkstoryPort,
  before: ForkstoryState,
  plan: ForkstoryPlan
): Effect.Effect<ForkstoryOutcome, ForkstoryToolRejected> =>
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
  port: ForkstoryPort,
  before: ForkstoryState,
  plan: ForkstoryPlan
): Effect.Effect<WebMcpToolResult, ForkstoryToolRejected> =>
  Effect.map(outcomeOf(port, before, plan), (outcome) => textResult({ ...outcome, state: brief(outcome.state) }))

export const selectStoryPlan = (state: ForkstoryState, story: StoryId): ForkstoryPlan => ({
  messages: story === state.story ? [] : [AppMessage.SelectedStoryTab({ value: story })],
  done: (next) => next.story === story && stageSettled(next),
  wait: storyWait,
})

const draftPlan = (state: ForkstoryState, draft: ForkstoryPreset): ForkstoryPlan => ({
  messages: draft === state.draft ? [] : [AppMessage.SelectedDraftPreset({ preset: draft })],
  done: (next) => next.mode === "verify" && next.draft === draft && verifySettled(next),
  wait: storyWait,
})

const modePlan = (state: ForkstoryState, mode: ForkstoryMode): ForkstoryPlan => ({
  messages: mode === state.mode ? [] : [AppMessage.SelectedModeTab({ value: modeTab(mode) })],
  done: (next) => next.mode === mode && stageSettled(next),
  wait: storyWait,
})

export const setModePlan = (
  state: ForkstoryState,
  input: SetModeInput
): Effect.Effect<ForkstoryPlan, ForkstoryToolRejected> => {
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

const rootOf = (state: ForkstoryState): ForkstoryBranch | undefined =>
  state.read.branches.find((branch) => branch.parent === null)

const branchAt = (state: ForkstoryState, node: number): ForkstoryBranch | undefined =>
  state.read.branches.find((branch) => branch.node === node)

const wantedNode = (state: ForkstoryState, input: ChooseInput): number | null | undefined => {
  if (input.beat !== undefined) {
    return state.read.beat?.trail[input.beat]?.node
  }

  return input.reset === true ? rootOf(state)?.node : (input.node ?? state.read.beat?.node)
}

const targetOf = (state: ForkstoryState, input: ChooseInput): Effect.Effect<ForkstoryBranch, ForkstoryToolRejected> => {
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

const choiceOn = (target: ForkstoryBranch, choice: number): Effect.Effect<number, ForkstoryToolRejected> => {
  if (target.kind === "ending") {
    return reject(`${target.at} is an ending. Fork from an earlier beat with \`beat\` or \`node\`, then choose.`)
  }

  return choice < target.choices.length
    ? Effect.succeed(choice)
    : reject(`No choice ${choice} at ${target.at}: it offers choices 0 to ${target.choices.length - 1}.`)
}

const restartPlan: ForkstoryPlan = {
  messages: [AppMessage.ClickedRestartStory()],
  done: (next) => next.read.session === "ready" && next.read.beat?.beat === 0,
  wait: storyWait,
}

const movePlan = (
  target: ForkstoryBranch,
  choice: number | undefined
): Effect.Effect<ForkstoryPlan, ForkstoryToolRejected> => {
  const pick = target.active ? [] : [AppMessage.PickedPassage({ id: StoryNodeId.make(target.node) })]

  if (choice === undefined) {
    return Effect.succeed({
      messages: pick,
      done: (next) => next.read.session === "ready" && next.read.beat?.node === target.node,
      wait: viewWait,
    })
  }

  return choiceOn(target, choice).pipe(
    Effect.map((index): ForkstoryPlan => ({
      messages: [...pick, AppMessage.RequestedChoice({ choice: index })],
      done: (next) =>
        next.read.session === "ready" && next.read.beat?.parent === target.node && next.read.beat.choice === index,
      wait: storyWait,
    }))
  )
}

const moveCount = (input: ChooseInput): number =>
  [input.reset === true, input.beat !== undefined, input.node !== undefined].filter(Boolean).length

export const choosePlan = (
  state: ForkstoryState,
  input: ChooseInput
): Effect.Effect<ForkstoryPlan, ForkstoryToolRejected> => {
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

const replacePlan = (source: string): ForkstoryPlan => ({
  messages: [AppMessage.ReplacedEditorSource({ source })],
  done: (next) => next.mode === "verify" && next.code.source === source && verifySettled(next),
  wait: storyWait,
})

export const editStoryCodePlan = (state: ForkstoryState, source: string): ForkstoryPlan => {
  if (state.mode === "verify") {
    return replacePlan(source)
  }

  return { ...modePlan(state, "verify"), followUp: () => Effect.succeed(replacePlan(source)) }
}

const guidePlan = (state: ForkstoryState, open: boolean): ForkstoryPlan => {
  const { guide, topic } = state.explain

  if (open) {
    return {
      messages: guide ? [AppMessage.ClosedExplain()] : [AppMessage.ToggledExplainAll()],
      done: ({ explain }) => explain.guide && explain.topic === null,
      wait: viewWait,
    }
  }

  return {
    messages: [
      ...(topic === null ? [] : [AppMessage.ClosedExplain()]),
      ...(guide ? [AppMessage.ToggledExplainAll()] : []),
    ],
    done: ({ explain }) => !explain.guide && explain.topic === null,
    wait: viewWait,
  }
}

export const toggleExplainPlan = (
  state: ForkstoryState,
  input: ToggleExplainInput
): Effect.Effect<ForkstoryPlan, ForkstoryToolRejected> => {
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
    messages: open ? [AppMessage.ToggledExplainPopover({ id: wanted })] : [AppMessage.ClosedExplain()],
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
  port: ForkstoryPort,
  decoded: Effect.Effect<A, Schema.SchemaError>,
  plan: (state: ForkstoryState, input: A) => Effect.Effect<ForkstoryPlan, ForkstoryToolRejected>
): Effect.Effect<WebMcpToolResult> =>
  respond(
    Effect.gen(function* planAndEnact() {
      const input = yield* decoded
      const state = yield* port.current.pipe(Effect.flatMap(onStory))
      const steps = yield* plan(state, input)

      return yield* enact(port, state, steps)
    })
  )

export const getState = (port: ForkstoryPort, input: WebMcpToolInput): Effect.Effect<WebMcpToolResult> =>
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
        "Opens one inline ? popover. Read mode: code, stage, state, branches. Verify mode: verify, editor. Omit to use the ? Explain guide.",
    },
    open: { type: "boolean", description: "true opens, false closes. Omit to toggle." },
  },
  additionalProperties: false,
}

export const forkstoryTools = (port: ForkstoryPort): readonly WebMcpToolDefinition[] => [
  {
    name: "forkstory_get_state",
    title: "Read the Forkstory page",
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
      "Opens or closes the ? Explain guide, or one inline ? popover beside the part of the page you are teaching. An open popover's words come back in state.explain.card.",
    inputSchema: explainInput,
    annotations: { readOnlyHint: false, idempotentHint: false },
    execute: (input) => port.run(planned(port, decodeToggleExplain(input), toggleExplainPlan)),
  },
]
