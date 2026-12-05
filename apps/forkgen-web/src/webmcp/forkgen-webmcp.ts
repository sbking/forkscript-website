import { Mount } from "@effect/ui"
import { registerWebMcpToolsScoped, textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Context, Duration, Effect, Layer, Option, Predicate, Queue, Schema, Stream, SubscriptionRef } from "effect"

import { explainTopicContent, XRAY_REGIONS } from "#domain/ExplainContent"
import { maxSeed, minSeed, sheetIds, sheets, wrapSeed } from "#domain/Sheet"

import { PlaybackSpeed, SheetWorkspaceMessage, WorkspaceExplainTopic } from "../sheet-workspace-message.ts"
import { ForkgenSnapshot, sheetIdOf, WebMcpSheet, webMcpSheetOf } from "./forkgen-snapshot.ts"
import type { ForkgenState } from "./forkgen-snapshot.ts"

type WorkspaceMessage = typeof SheetWorkspaceMessage.Type

export const SettleLimitMs = 20_000

export const CodeExplainLimitMs = 3000

export interface ForkgenWebMcpChannels {
  readonly latest: SubscriptionRef.SubscriptionRef<Option.Option<ForkgenState>>
  readonly outbox: Queue.Queue<WorkspaceMessage>
}

export class ForkgenWebMcpHub extends Context.Service<ForkgenWebMcpHub, ForkgenWebMcpChannels>()(
  "@forkscript-website/forkgen-web/ForkgenWebMcpHub"
) {
  static readonly layer = Layer.effect(
    ForkgenWebMcpHub,
    Effect.gen(function* makeHub() {
      const latest = yield* SubscriptionRef.make(Option.none<ForkgenState>())
      const outbox = yield* Queue.unbounded<WorkspaceMessage>()

      return ForkgenWebMcpHub.of({ latest, outbox })
    })
  )
}

export interface Settled {
  readonly settled: boolean
  readonly state: ForkgenState
}

export interface ForkgenBridge {
  readonly read: Effect.Effect<ForkgenState>
  readonly send: (
    messages: readonly WorkspaceMessage[],
    until: (state: ForkgenState) => boolean
  ) => Effect.Effect<Settled>
  readonly codeExplainOpen: Effect.Effect<boolean>
  readonly pressCodeExplain: (open: boolean) => Effect.Effect<boolean>
}

const ReplayMove = Schema.Literals(["first", "previous", "next", "final"])

const StateInput = Schema.Struct({ waitForSolve: Schema.optionalKey(Schema.Boolean) })

const SelectSheetInput = Schema.Struct({ sheet: WebMcpSheet, seed: Schema.optionalKey(Schema.Int) })

const SetSeedInput = Schema.Struct({
  seed: Schema.optionalKey(Schema.Int),
  step: Schema.optionalKey(Schema.Literals(["next", "previous", "random"])),
})

const ToggleInput = Schema.Struct({
  impossible: Schema.optionalKey(Schema.Boolean),
  constraint: Schema.optionalKey(Schema.String),
  enabled: Schema.optionalKey(Schema.Boolean),
  heatmap: Schema.optionalKey(Schema.Boolean),
  ghosts: Schema.optionalKey(Schema.Boolean),
  speed: Schema.optionalKey(PlaybackSpeed),
  step: Schema.optionalKey(Schema.Union([Schema.Int, ReplayMove])),
  play: Schema.optionalKey(Schema.Boolean),
})

const EditInput = Schema.Struct({
  source: Schema.optionalKey(Schema.String),
  reset: Schema.optionalKey(Schema.Boolean),
  run: Schema.optionalKey(Schema.Boolean),
  showCode: Schema.optionalKey(Schema.Boolean),
})

const ExplainInput = Schema.Struct({
  topic: Schema.optionalKey(Schema.Literals(["guide", ...WorkspaceExplainTopic.literals, "code"])),
  open: Schema.optionalKey(Schema.Boolean),
})

type ToggleRequest = typeof ToggleInput.Type

const failure = (message: string): WebMcpToolResult => textResult(message, true)

const decoded =
  <A>(schema: Schema.Decoder<A>, run: (input: A) => Effect.Effect<WebMcpToolResult>) =>
  (input: WebMcpToolInput): Promise<WebMcpToolResult> =>
    Effect.runPromise(
      Schema.decodeUnknownEffect(schema)(input).pipe(
        Effect.matchEffect({
          onFailure: (issue) => Effect.succeed(failure(`Invalid input: ${issue.message}`)),
          onSuccess: run,
        })
      )
    )

const sheetCatalog = sheetIds.map((id) => ({
  sheet: webMcpSheetOf[id],
  number: sheets[id].number,
  title: sheets[id].title,
  impossibleConstraint: sheets[id].constraints.find((spec) => spec.impossible)?.key ?? null,
}))

const seedOutOfRange = (seed: number): string | undefined =>
  seed < minSeed || seed > maxSeed ? `Seed ${seed} is off the dial: pick ${minSeed}–${maxSeed}.` : undefined

const dialOf = (state: ForkgenState): number => state.pendingSeed ?? state.seed

const steppedSeed = { next: (dial: number) => wrapSeed(dial + 1), previous: (dial: number) => wrapSeed(dial - 1) }

const replayMoves = {
  first: () => 0,
  previous: (step: number) => step - 1,
  next: (step: number) => step + 1,
  final: (_step: number, last: number) => last,
} satisfies Record<typeof ReplayMove.Type, (step: number, last: number) => number>

const replayIndex = (state: ForkgenState, move: number | typeof ReplayMove.Type): number | undefined => {
  if (state.replay === null) {
    return undefined
  }

  const { lastStep, step } = state.replay
  const raw = Predicate.isNumber(move) ? move : replayMoves[move](step, lastStep)

  return Math.min(Math.max(0, raw), lastStep)
}

const findConstraint = (state: ForkgenState, query: string) => {
  const wanted = query.trim().toLowerCase()

  return (
    state.constraints.find((entry) => entry.key.toLowerCase() === wanted) ??
    state.constraints.find((entry) => entry.label.toLowerCase().includes(wanted))
  )
}

const constraintsMatch = (state: ForkgenState, wanted: ReadonlyMap<string, boolean>): boolean =>
  state.constraints.every((entry) => (wanted.get(entry.key) ?? entry.enabled) === entry.enabled)

const unchanged = (state: ForkgenState): Settled => ({ settled: !state.busy, state })

const wantedConstraints = (state: ForkgenState, input: ToggleRequest): Map<string, boolean> | string => {
  const wanted = new Map<string, boolean>()

  if (input.impossible !== undefined) {
    const impossible = state.constraints.find((entry) => entry.impossible)

    if (impossible === undefined) {
      return `${state.title} has no impossible constraint.`
    }

    wanted.set(impossible.key, input.impossible)
  }

  if (input.constraint !== undefined) {
    const found = findConstraint(state, input.constraint)

    if (found === undefined) {
      const known = state.constraints.map((entry) => `${entry.key} (${entry.label})`).join(", ")

      return `No constraint on ${state.title} matches "${input.constraint}". Constraints: ${known}.`
    }

    wanted.set(found.key, input.enabled ?? !found.enabled)
  }

  return wanted
}

const switchMessages = (state: ForkgenState, wanted: ReadonlyMap<string, boolean>): WorkspaceMessage[] =>
  state.constraints.flatMap((entry) => {
    const next = wanted.get(entry.key)

    return next === undefined || next === entry.enabled
      ? []
      : [SheetWorkspaceMessage.ToggledConstraintSwitch({ key: entry.key, checked: next })]
  })

const overlayMessages = (state: ForkgenState, input: ToggleRequest): WorkspaceMessage[] => [
  ...(input.heatmap === undefined || input.heatmap === state.overlays.heatmap
    ? []
    : [SheetWorkspaceMessage.ToggledHeatmapSwitch({ checked: input.heatmap })]),
  ...(input.ghosts === undefined || input.ghosts === state.overlays.ghosts
    ? []
    : [SheetWorkspaceMessage.ToggledGhostsSwitch({ checked: input.ghosts })]),
  ...(input.speed === undefined || input.speed === state.overlays.speed
    ? []
    : [SheetWorkspaceMessage.ToggledSpeedGroup({ value: [input.speed] })]),
]

const overlaysMatch = (state: ForkgenState, input: ToggleRequest): boolean =>
  (input.heatmap === undefined || state.overlays.heatmap === input.heatmap) &&
  (input.ghosts === undefined || state.overlays.ghosts === input.ghosts) &&
  (input.speed === undefined || state.overlays.speed === input.speed)

const moveReplay = (bridge: ForkgenBridge, from: Settled, index: number | undefined): Effect.Effect<Settled> => {
  if (index === undefined || from.state.replay?.step === index) {
    return Effect.succeed(from)
  }

  const message =
    index === from.state.replay?.lastStep
      ? SheetWorkspaceMessage.ClickedFinalStep()
      : SheetWorkspaceMessage.ScrubbedReplay({ index })

  return bridge.send([message], (next) => next.replay?.step === index)
}

const setPlaying = (bridge: ForkgenBridge, from: Settled, play: boolean | undefined): Effect.Effect<Settled> =>
  play === undefined || play === from.state.overlays.playing
    ? Effect.succeed(from)
    : bridge.send([SheetWorkspaceMessage.ClickedTogglePlay()], (next) => next.overlays.playing === play)

const getState = (bridge: ForkgenBridge): WebMcpToolDefinition => ({
  name: "forkgen_get_state",
  title: "Read the Forkgen drafting table",
  description:
    "Returns the live Forkgen sheet: which generator is on the table (dungeon, pipes, pcb or roster) and its seed, the verdict (verified; impossible = proved impossible by exhausting every world; exhausted = a sample found nothing, which proves nothing; budget_exhausted; unverified; error), the search summary (branches, rewinds, conflicts, undone writes, solve time, the host verifier's checks), the dead-end conflicts grouped by reason, every hard constraint with whether it is on and which one is the impossible switch, the heatmap, ghosts and replay state, any code failure, the live generator source code, and which explainers are open. Waits for an in-flight solve unless waitForSolve is false. Read it before teaching.",
  inputSchema: {
    type: "object",
    properties: {
      waitForSolve: {
        type: "boolean",
        default: true,
        description: "Wait for a solve in progress to finish before answering.",
      },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, idempotentHint: true },
  execute: decoded(
    StateInput,
    Effect.fn("ForkgenWebMcp.getState")(function* getStateTool({ waitForSolve = true }) {
      const now = yield* bridge.read
      const { settled, state } = now.busy && waitForSolve ? yield* bridge.send([], () => true) : unchanged(now)

      return textResult({ settled, ...state, sheets: sheetCatalog, seedRange: { min: minSeed, max: maxSeed } })
    })
  ),
})

const selectSheet = (bridge: ForkgenBridge): WebMcpToolDefinition => ({
  name: "forkgen_select_sheet",
  title: "Switch Forkgen sheet",
  description:
    "Puts another generator on the drafting table and solves it: dungeon (lock-and-key dungeon), pipes (pipe network collapse), pcb (circuit trace router) or roster (shift roster). Optionally jumps straight to a seed. Waits for the new plate's solve and returns its state.",
  inputSchema: {
    type: "object",
    properties: {
      sheet: { type: "string", enum: ["dungeon", "pipes", "pcb", "roster"] },
      seed: {
        type: "integer",
        minimum: minSeed,
        maximum: maxSeed,
        description: "Keeps the current seed when omitted.",
      },
    },
    required: ["sheet"],
    additionalProperties: false,
  },
  execute: decoded(
    SelectSheetInput,
    Effect.fn("ForkgenWebMcp.selectSheet")(function* selectSheetTool({ seed, sheet }) {
      const before = yield* bridge.read
      const target = seed ?? dialOf(before)
      const outOfRange = seedOutOfRange(target)

      if (outOfRange !== undefined) {
        return failure(outOfRange)
      }

      if (before.sheet === sheet && before.seed === target && before.pendingSeed === null) {
        return textResult({ changed: false, ...unchanged(before) })
      }

      const { settled, state } = yield* bridge.send(
        [SheetWorkspaceMessage.RequestedSheetWebMcp({ sheet: sheetIdOf[sheet], seed: target })],
        (next) => next.sheet === sheet && next.seed === target && next.pendingSeed === null
      )

      return textResult({
        changed: true,
        selected: `${state.sheetNumber} ${state.title} · seed ${state.seed}`,
        settled,
        state,
      })
    })
  ),
})

const setSeed = (bridge: ForkgenBridge): WebMcpToolDefinition => ({
  name: "forkgen_set_seed",
  title: "Turn the Forkgen seed dial",
  description:
    "Changes the seed of the sheet on the table and solves the new plate: pass seed for an exact seed, or step next, previous or random (the New Seed button). A seed fixes every shuffle in the generator, so the same seed always draws the same plate. Waits for the solve and returns the new state.",
  inputSchema: {
    type: "object",
    properties: {
      seed: { type: "integer", minimum: minSeed, maximum: maxSeed },
      step: { type: "string", enum: ["next", "previous", "random"] },
    },
    additionalProperties: false,
  },
  execute: decoded(
    SetSeedInput,
    Effect.fn("ForkgenWebMcp.setSeed")(function* setSeedTool({ seed, step }) {
      if ((seed === undefined) === (step === undefined)) {
        return failure("Pass exactly one of seed or step.")
      }

      const before = yield* bridge.read
      const outOfRange = seed === undefined ? undefined : seedOutOfRange(seed)

      if (outOfRange !== undefined) {
        return failure(outOfRange)
      }

      if (seed === before.seed && before.pendingSeed === null) {
        return textResult({ changed: false, ...unchanged(before) })
      }

      const target = step === "next" || step === "previous" ? steppedSeed[step](dialOf(before)) : seed

      const message =
        target === undefined
          ? SheetWorkspaceMessage.ClickedRandomSeed()
          : SheetWorkspaceMessage.RequestedSheetWebMcp({ sheet: sheetIdOf[before.sheet], seed: target })

      const { settled, state } = yield* bridge.send(
        [message],
        (next) =>
          next.sheet === before.sheet &&
          next.pendingSeed === null &&
          (target === undefined ? next.seed !== before.seed : next.seed === target)
      )

      return textResult({ changed: state.seed !== before.seed, from: before.seed, to: state.seed, settled, state })
    })
  ),
})

const toggleConstraints = (bridge: ForkgenBridge): WebMcpToolDefinition => ({
  name: "forkgen_toggle_constraints",
  title: "Flip Forkgen constraints and overlays",
  description:
    "Flips the switches on the sheet. impossible turns the sheet's prove-impossible constraint on or off (the solver then has to exhaust every world to prove that no plate exists). constraint names one hard constraint by key or label (enabled sets it; omit enabled to toggle it). heatmap and ghosts switch the plate's conflict heatmap and the ghosts of rewound writes; speed sets the replay speed. step moves the replay (a 0-based step index, or first, previous, next, final) and play starts or pauses Watch Replay. A constraint change re-solves the sheet; the tool waits for the solve and returns the new state.",
  inputSchema: {
    type: "object",
    properties: {
      impossible: { type: "boolean", description: "Turn impossible mode on (true) or off (false)." },
      constraint: { type: "string", description: "A constraint key or part of its label, such as minPath." },
      enabled: { type: "boolean", description: "The state for constraint; omit it to toggle." },
      heatmap: { type: "boolean" },
      ghosts: { type: "boolean" },
      speed: { type: "string", enum: ["1x", "2x"] },
      step: {
        oneOf: [
          { type: "integer", minimum: 0 },
          { type: "string", enum: ["first", "previous", "next", "final"] },
        ],
      },
      play: { type: "boolean", description: "true to watch the replay, false to pause it." },
    },
    additionalProperties: false,
  },
  execute: decoded(
    ToggleInput,
    Effect.fn("ForkgenWebMcp.toggleConstraints")(function* toggleConstraintsTool(input) {
      const asked = [
        input.impossible,
        input.constraint,
        input.heatmap,
        input.ghosts,
        input.speed,
        input.step,
        input.play,
      ]

      if (asked.every((value) => value === undefined)) {
        return failure("Pass impossible, constraint, heatmap, ghosts, speed, step or play.")
      }

      const before = yield* bridge.read
      const wanted = wantedConstraints(before, input)

      if (Predicate.isString(wanted)) {
        return failure(wanted)
      }

      const switches = switchMessages(before, wanted)
      const overlays = overlayMessages(before, input)

      const switched =
        switches.length + overlays.length === 0
          ? unchanged(before)
          : yield* bridge.send(
              [...switches, ...overlays],
              (next) => constraintsMatch(next, wanted) && overlaysMatch(next, input)
            )

      const index = input.step === undefined ? undefined : replayIndex(switched.state, input.step)

      if (input.step !== undefined && index === undefined) {
        return failure("The plate has no replay yet: wait for the solve, then step it.")
      }

      const stepped = yield* moveReplay(bridge, switched, index)
      const played = yield* setPlaying(bridge, stepped, input.play)

      return textResult({
        constraintsChanged: switches.length,
        overlaysChanged: overlays.length,
        impossibleMode: played.state.impossibleMode,
        verdict: played.state.verdict,
        settled: played.settled,
        state: played.state,
      })
    })
  ),
})

const editGenerator = (bridge: ForkgenBridge): WebMcpToolDefinition => ({
  name: "forkgen_edit_generator",
  title: "Edit the live Forkgen generator",
  description:
    "Replaces the sheet's generator with source (plain imperative JavaScript that writes into the grid, forks with g.choose and rewinds with g.fail) and re-solves it in the ForkScript VM, or puts the sheet's own generator back with reset. Shows the Generator Code tab unless showCode is false; pass run false to leave the edit unrun. Returns the verdict, the search summary, and any compile, syntax or runtime failure with its line. Read the current source with forkgen_get_state first.",
  inputSchema: {
    type: "object",
    properties: {
      source: { type: "string", minLength: 1, description: "The whole generator source." },
      reset: { type: "boolean", description: "true to restore the sheet's own generator." },
      run: { type: "boolean", default: true },
      showCode: { type: "boolean", default: true },
    },
    additionalProperties: false,
  },
  execute: decoded(
    EditInput,
    Effect.fn("ForkgenWebMcp.editGenerator")(function* editGeneratorTool({
      reset = false,
      run = true,
      showCode = true,
      source,
    }) {
      if (reset === (source !== undefined)) {
        return failure("Pass either source or reset: true.")
      }

      const before = yield* bridge.read

      const tab =
        showCode && before.tab !== "code" ? [SheetWorkspaceMessage.SelectedInspectorTabs({ value: "code" })] : []

      if (source === undefined) {
        const restored = yield* bridge.send(
          [SheetWorkspaceMessage.RequestedResetCodeEditor(), ...tab],
          (next) => next.request > before.request && !next.code.edited && !next.code.running
        )

        return textResult({ reset: true, verdict: restored.state.verdict, ...restored })
      }

      if (source.trim() === "") {
        return failure("The source is empty.")
      }

      const drafted = yield* bridge.send(
        [SheetWorkspaceMessage.EditedCodeEditor({ source }), ...tab],
        (next) => next.code.source === source && (!showCode || next.tab === "code")
      )

      if (!run) {
        return textResult({ ran: false, ...drafted })
      }

      const ran = yield* bridge.send(
        [SheetWorkspaceMessage.RequestedRunCodeEditor()],
        (next) => next.request > drafted.state.request
      )

      return textResult({
        ran: true,
        verdict: ran.state.verdict,
        failure: ran.state.failure,
        search: ran.state.search,
        ...ran,
      })
    })
  ),
})

const explainGuide = Effect.fn("ForkgenWebMcp.explainGuide")(function* explainGuide(
  bridge: ForkgenBridge,
  before: ForkgenState,
  open: boolean | undefined
) {
  const wanted = open ?? !before.explain.guide

  const { state } =
    wanted === before.explain.guide
      ? unchanged(before)
      : yield* bridge.send(
          [wanted ? SheetWorkspaceMessage.ToggledExplainOverlay() : SheetWorkspaceMessage.ClosedExplainOverlay()],
          (next) => next.explain.guide === wanted
        )

  return textResult({ topic: "guide", open: state.explain.guide, regions: state.explain.guide ? XRAY_REGIONS : [] })
})

const explainCode = Effect.fn("ForkgenWebMcp.explainCode")(function* explainCode(
  bridge: ForkgenBridge,
  before: ForkgenState,
  open: boolean | undefined
) {
  const showing = before.tab === "code" && (yield* bridge.codeExplainOpen)
  const wanted = open ?? !showing

  if (wanted && before.tab !== "code") {
    yield* bridge.send([SheetWorkspaceMessage.SelectedInspectorTabs({ value: "code" })], (next) => next.tab === "code")
  }

  const opened = wanted === showing ? showing : yield* bridge.pressCodeExplain(wanted)

  return textResult({
    topic: "code",
    open: opened,
    content: wanted ? explainTopicContent("code", sheetIdOf[before.sheet]) : null,
  })
})

const explainTopic = Effect.fn("ForkgenWebMcp.explainTopic")(function* explainTopic(
  bridge: ForkgenBridge,
  before: ForkgenState,
  topic: typeof WorkspaceExplainTopic.Type,
  open: boolean | undefined
) {
  const showing = before.explain.topic === topic
  const wanted = open ?? !showing

  if (wanted && (topic === "constraints" || topic === "summary") && before.tab !== "spec") {
    yield* bridge.send([SheetWorkspaceMessage.SelectedInspectorTabs({ value: "spec" })], (next) => next.tab === "spec")
  }

  const message = wanted
    ? SheetWorkspaceMessage.OpenedExplainTopic({ topic })
    : SheetWorkspaceMessage.ClosedExplainTopic({ topic })

  const { state } =
    wanted === showing
      ? unchanged(before)
      : yield* bridge.send([message], (next) => (next.explain.topic === topic) === wanted)

  return textResult({
    topic,
    open: state.explain.topic === topic,
    content: wanted ? explainTopicContent(topic, sheetIdOf[before.sheet]) : null,
  })
})

const toggleExplain = (bridge: ForkgenBridge): WebMcpToolDefinition => ({
  name: "forkgen_toggle_explain",
  title: "Open Forkgen explainers",
  description:
    "Shows the viewer an explainer on the page and returns its text so you can teach from it. topic guide (the default) toggles the numbered ? Explain blueprint guide over the whole table; overview, plate, seed, replay, constraints, summary or code opens that inline ? popover (constraints and summary switch to the Constraints tab, code to the Generator Code tab). Pass open to force it on or off.",
  inputSchema: {
    type: "object",
    properties: {
      topic: {
        type: "string",
        enum: ["guide", "overview", "plate", "seed", "replay", "constraints", "summary", "code"],
        default: "guide",
      },
      open: { type: "boolean", description: "true to show it, false to hide it; omit it to toggle." },
    },
    additionalProperties: false,
  },
  execute: decoded(
    ExplainInput,
    Effect.fn("ForkgenWebMcp.toggleExplain")(function* toggleExplainTool({ open, topic = "guide" }) {
      const before = yield* bridge.read

      if (topic === "guide") {
        return yield* explainGuide(bridge, before, open)
      }

      if (topic === "code") {
        return yield* explainCode(bridge, before, open)
      }

      return yield* explainTopic(bridge, before, topic, open)
    })
  ),
})

export const forkgenTools = (bridge: ForkgenBridge): readonly WebMcpToolDefinition[] => [
  getState(bridge),
  selectSheet(bridge),
  setSeed(bridge),
  toggleConstraints(bridge),
  editGenerator(bridge),
  toggleExplain(bridge),
]

const codeExplainSelector = '[data-explain-topic="explain-code"]'

export interface CodePopoverDom {
  readonly shown: () => boolean
  readonly press: () => void
  readonly watch: (onChange: () => void) => () => void
}

export const documentCodePopover = (document: Document): CodePopoverDom => ({
  shown: () => document.querySelector(codeExplainSelector) !== null,
  press: () => {
    document.querySelector<HTMLElement>("#explain-code-btn")?.click()
  },
  watch: (onChange) => {
    const observer = new MutationObserver(onChange)

    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true })

    return () => {
      observer.disconnect()
    }
  },
})

const awaitCodePopover = (dom: CodePopoverDom, open: boolean): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    const stop = dom.watch(() => {
      if (dom.shown() === open) {
        stop()
        resume(Effect.succeed(open))
      }
    })

    if (dom.shown() === open) {
      stop()
      resume(Effect.succeed(open))
    }

    return Effect.sync(stop)
  }).pipe(
    Effect.timeoutOption(Duration.millis(CodeExplainLimitMs)),
    Effect.map(() => dom.shown())
  )

export const hubBridge = (hub: ForkgenWebMcpChannels, fallback: ForkgenState, dom: CodePopoverDom): ForkgenBridge => {
  const read = SubscriptionRef.get(hub.latest).pipe(Effect.map(Option.getOrElse(() => fallback)))

  const settle = (until: (state: ForkgenState) => boolean): Effect.Effect<Settled> =>
    SubscriptionRef.changes(hub.latest).pipe(
      Stream.map(Option.getOrElse(() => fallback)),
      Stream.filter((state) => !state.busy && until(state)),
      Stream.runHead,
      Effect.timeoutOption(Duration.millis(SettleLimitMs)),
      Effect.map(Option.flatten),
      Effect.flatMap(
        Option.match({
          onNone: (): Effect.Effect<Settled> => read.pipe(Effect.map((state) => ({ settled: false, state }))),
          onSome: (state): Effect.Effect<Settled> => Effect.succeed({ settled: true, state }),
        })
      )
    )

  return {
    read,
    send: (messages, until) => Queue.offerAll(hub.outbox, messages).pipe(Effect.andThen(settle(until))),
    codeExplainOpen: Effect.sync(dom.shown),
    pressCodeExplain: (open) => Effect.sync(dom.press).pipe(Effect.andThen(awaitCodePopover(dom, open))),
  }
}

export const ForkgenWebMcp = Mount.makeStream(
  "ForkgenWebMcp",
  { args: { snapshot: ForkgenSnapshot } },
  (node: HTMLElement, { snapshot }, changes) =>
    Stream.unwrap(
      Effect.gen(function* serveForkgenWebMcp() {
        const hub = yield* ForkgenWebMcpHub

        yield* SubscriptionRef.set(hub.latest, Option.some(snapshot))
        yield* Effect.forkScoped(
          Stream.runForEach(changes, (next) => SubscriptionRef.set(hub.latest, Option.some(next.snapshot)))
        )
        yield* registerWebMcpToolsScoped(
          forkgenTools(hubBridge(hub, snapshot, documentCodePopover(node.ownerDocument)))
        )

        return Stream.fromQueue(hub.outbox)
      })
    )
)
