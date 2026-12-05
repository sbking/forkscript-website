import { Mount } from "@effect/ui"
import { registerWebMcpToolsScoped, textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Duration, Effect, Option, Queue, Schema, Stream, SubscriptionRef } from "effect"

import { ExplainContent, ExplainTopic } from "#components/Explain"
import type { ExplainTopic as Topic } from "#components/Explain"
import { Puzzles } from "#domain/Puzzles"
import { Objective } from "#domain/Turn"

import { AppMessage } from "../AppMessage.ts"
import { ForkDeckSnapshot, tableModeOf, WebMcpMode } from "./forkdeck-snapshot.ts"
import type { DeckSnapshot, HandCardLine } from "./forkdeck-snapshot.ts"

export interface ForkDeckBridge {
  readonly read: Effect.Effect<DeckSnapshot>
  readonly send: (message: AppMessage) => Effect.Effect<DeckSnapshot>
}

const SelectPuzzleInput = Schema.Struct({ puzzle: Schema.String })

const SetModeInput = Schema.Struct({
  mode: WebMcpMode,
  objective: Schema.optionalKey(Objective),
})

const PlayCardInput = Schema.Struct({
  action: Schema.optionalKey(Schema.Literals(["play", "end_turn", "undo", "reset"])),
  index: Schema.optionalKey(Schema.Int),
  card: Schema.optionalKey(Schema.String),
})

const StepSolverInput = Schema.Struct({
  action: Schema.optionalKey(Schema.Literals(["step", "auto_play", "prove_lethal"])),
  line: Schema.optionalKey(Schema.Int),
  enabled: Schema.optionalKey(Schema.Boolean),
})

const ExplainInput = Schema.Struct({
  topic: Schema.optionalKey(Schema.Literals(["guide", ...ExplainTopic.literals])),
  open: Schema.optionalKey(Schema.Boolean),
})

const failure = (message: string): WebMcpToolResult => textResult(message, true)

const decoded =
  <A>(schema: Schema.Decoder<A>, run: (input: A) => Effect.Effect<WebMcpToolResult>) =>
  (input: WebMcpToolInput): Promise<WebMcpToolResult> =>
    Effect.runPromise(
      Schema.decodeEffect(schema)(input).pipe(
        Effect.matchEffect({
          onFailure: (issue) => Effect.succeed(failure(`Invalid input: ${issue.message}`)),
          onSuccess: run,
        })
      )
    )

const handLine = (card: HandCardLine) =>
  `${card.index}: ${card.name} (${card.cost} energy${card.playable ? "" : ", not playable"}) ${card.text}`

const puzzleList = (solved: readonly string[]) =>
  Puzzles.map((puzzle, index) => ({
    numeral: puzzle.numeral,
    key: index + 1,
    id: puzzle.id,
    title: puzzle.title,
    boss: puzzle.boss,
    solvedByHand: solved.includes(puzzle.id),
  }))

const puzzleMatching = (query: string) => {
  const wanted = query.trim().toLowerCase()

  const exact = Puzzles.find(
    (puzzle, index) =>
      puzzle.numeral.toLowerCase() === wanted ||
      String(index + 1) === wanted ||
      puzzle.id === wanted ||
      puzzle.title.toLowerCase() === wanted
  )

  if (exact !== undefined || wanted.length < 3) {
    return exact
  }

  return Puzzles.find((puzzle) => puzzle.boss.toLowerCase().includes(wanted))
}

const cardMatching = (hand: readonly HandCardLine[], wanted: string) => {
  const name = wanted.trim().toLowerCase()
  const matches = hand.filter((held) => held.name.toLowerCase() === name || held.card === name)

  return matches.find((held) => held.playable) ?? matches[0]
}

const chosenCard = (hand: readonly HandCardLine[], index: number | undefined, card: string | undefined) => {
  if (index !== undefined) {
    return hand[index]
  }

  return card === undefined || card.trim() === "" ? undefined : cardMatching(hand, card)
}

const tableBlocker = (state: DeckSnapshot): string | null => {
  if (state.page !== "table") {
    return "ForkDeck is not showing a puzzle table. Call forkdeck_select_puzzle first."
  }

  return state.ready ? null : "The turn is still being dealt. Call forkdeck_get_state again in a moment."
}

const getState = (bridge: ForkDeckBridge): WebMcpToolDefinition => ({
  name: "forkdeck_get_state",
  title: "Read the ForkDeck table",
  description:
    "Returns the live ForkDeck table: the active puzzle (I–V), the mode (play / optimal / expectimax), hero HP, Block, Energy and statuses, relics with their counters, the enemy's HP, statuses and announced intent, every card in hand with its index, cost and current text, the piles, the turn's combat log, and the solver's verdict, ranked lines and next recommended move when one has been computed. Use it before teaching or playing.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, idempotentHint: true },
  execute: () =>
    Effect.runPromise(
      bridge.read.pipe(
        Effect.map((state) =>
          textResult({
            ...state,
            puzzles: puzzleList(state.solvedByHand),
            handSummary: state.hand.map(handLine),
          })
        )
      )
    ),
})

const selectPuzzle = (bridge: ForkDeckBridge): WebMcpToolDefinition => ({
  name: "forkdeck_select_puzzle",
  title: "Switch ForkDeck puzzle",
  description:
    "Switches to one of the five puzzles and deals a fresh turn. Accepts a numeral (I–V), a number (1–5), a puzzle id, a title, or part of the boss name. Picking the puzzle already on the table resets its turn instead.",
  inputSchema: {
    type: "object",
    properties: {
      puzzle: {
        type: "string",
        description: "I, II, III, IV or V (or 1–5, a puzzle id, a title, or part of the boss name).",
        examples: ["I", "3", "mirror-oracle", "Thorned"],
      },
    },
    required: ["puzzle"],
    additionalProperties: false,
  },
  execute: decoded(SelectPuzzleInput, ({ puzzle }) =>
    Effect.gen(function* selectPuzzleTool() {
      const target = puzzleMatching(puzzle)

      if (target === undefined) {
        const options = Puzzles.map((entry) => `${entry.numeral} ${entry.title}`).join(", ")

        return failure(`No puzzle matches "${puzzle}". Choose one of: ${options}.`)
      }

      const before = yield* bridge.read
      const same = before.page === "table" && before.puzzle.id === target.id
      const message = same ? AppMessage.RequestedResetTurn() : AppMessage.RequestedPuzzle({ puzzleId: target.id })
      const state = yield* bridge.send(message)

      return textResult({ selected: `${target.numeral}. ${target.title} against ${target.boss}`, reset: same, state })
    })
  ),
})

const setMode = (bridge: ForkDeckBridge): WebMcpToolDefinition => ({
  name: "forkdeck_set_mode",
  title: "Switch ForkDeck mode",
  description:
    "Switches how the turn is played: play (Play by Hand, the viewer plays and can ask for a lethal proof), optimal (Optimal Line, the solver ranks every card order), or expectimax (Expectimax, every unknown draw is forked and priced). Optionally sets the objective the optimal and expectimax solvers optimise.",
  inputSchema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: ["play", "optimal", "expectimax"] },
      objective: {
        type: "string",
        enum: ["exact-lethal", "max-damage", "max-survival"],
        description: "Only used by the optimal and expectimax modes. Play by Hand always proves exact lethal.",
      },
    },
    required: ["mode"],
    additionalProperties: false,
  },
  execute: decoded(SetModeInput, ({ mode, objective }) =>
    Effect.gen(function* setModeTool() {
      const before = yield* bridge.read

      if (before.page !== "table") {
        return failure("ForkDeck is not showing a puzzle table. Call forkdeck_select_puzzle first.")
      }

      const moved =
        before.mode === mode ? before : yield* bridge.send(AppMessage.ToggledModeGroup({ value: [tableModeOf[mode]] }))

      const keep = objective === undefined || mode === "play" || moved.objective === objective
      const state = keep ? moved : yield* bridge.send(AppMessage.ToggledObjectiveGroup({ value: [objective] }))

      return textResult({ mode: state.modeLabel, objective: state.objectiveLabel, state })
    })
  ),
})

const rewind = (bridge: ForkDeckBridge, before: DeckSnapshot, action: "undo" | "reset") =>
  Effect.gen(function* rewindTool() {
    if (!before.canUndo) {
      return failure("Nothing to rewind: the table is already at the start of the turn.")
    }

    const state = yield* bridge.send(action === "undo" ? AppMessage.RequestedUndo() : AppMessage.RequestedResetTurn())

    return textResult({ action, state })
  })

const playFromHand = (bridge: ForkDeckBridge, before: DeckSnapshot, index?: number, card?: string) =>
  Effect.gen(function* playFromHandTool() {
    const chosen = chosenCard(before.hand, index, card)

    if (chosen === undefined) {
      const wanted = index === undefined ? `"${card ?? ""}"` : `index ${index}`

      return failure(`No card in hand matches ${wanted}. Hand: ${before.hand.map(handLine).join(" | ")}`)
    }

    if (!chosen.playable) {
      return failure(
        `${chosen.name} costs ${chosen.cost} energy and the hero has ${before.hero.energy}: it can't be played now.`
      )
    }

    const state = yield* bridge.send(AppMessage.RequestedPlayCard({ uid: chosen.uid }))

    return textResult({ action: "play", played: chosen.name, log: state.log.slice(before.log.length), state })
  })

const playCard = (bridge: ForkDeckBridge): WebMcpToolDefinition => ({
  name: "forkdeck_play_card",
  title: "Play a ForkDeck card",
  description:
    "Plays a card from the hand by its index (from forkdeck_get_state) or its name, with the table's full card flight and combat popups. The same tool ends the turn (action end_turn), steps back one play (action undo), or rewinds to the start of the turn (action reset). Returns the new table and the combat log lines the move produced.",
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["play", "end_turn", "undo", "reset"], default: "play" },
      index: { type: "integer", minimum: 0, description: "The card's index in hand, as forkdeck_get_state lists it." },
      card: { type: "string", description: "The card's name or id, such as Strike or heavy-blade." },
    },
    additionalProperties: false,
  },
  execute: decoded(PlayCardInput, ({ action = "play", card, index }) =>
    Effect.gen(function* playCardTool() {
      const before = yield* bridge.read
      const blocked = tableBlocker(before)

      if (blocked !== null) {
        return failure(blocked)
      }

      if (action === "undo" || action === "reset") {
        return yield* rewind(bridge, before, action)
      }

      if (before.phase !== "choose") {
        return failure(`The turn is over (${before.verdict}). Use action undo or reset to rewind, or pick a puzzle.`)
      }

      if (before.busy && !before.solving) {
        return failure("A play is still resolving. Try again in a moment.")
      }

      if (action === "play") {
        return yield* playFromHand(bridge, before, index, card)
      }

      const state = yield* bridge.send(AppMessage.RequestedEndTurn())

      return textResult({ action, log: state.log.slice(before.log.length), state })
    })
  ),
})

const proveLethal = (bridge: ForkDeckBridge, before: DeckSnapshot) =>
  Effect.gen(function* proveLethalTool() {
    if (before.mode !== "play") {
      return failure("prove_lethal is for Play by Hand. In this mode the solver's verdict is already in the state.")
    }

    if (before.phase !== "choose") {
      return failure(`The turn is over (${before.verdict}).`)
    }

    const state = yield* bridge.send(AppMessage.RequestedProveLethal())

    return textResult({ action: "prove_lethal", verdict: state.verdict, solver: state.solver, state })
  })

const autoPlay = (bridge: ForkDeckBridge, before: DeckSnapshot, enabled?: boolean) =>
  Effect.gen(function* autoPlayTool() {
    const wanted = enabled ?? !before.autoPlay
    const stoppable = before.mode !== "play" || (before.autoPlay && !wanted)

    if (!stoppable) {
      return failure("Auto-Play runs in optimal or expectimax mode. Call forkdeck_set_mode first.")
    }

    const state = wanted === before.autoPlay ? before : yield* bridge.send(AppMessage.ToggledAutoPlay())

    return textResult({ action: "auto_play", autoPlay: state.autoPlay, state })
  })

const stepLine = (bridge: ForkDeckBridge, before: DeckSnapshot, line?: number) =>
  Effect.gen(function* stepLineTool() {
    if (before.mode === "play") {
      return failure(
        "The solver only plays in optimal or expectimax mode. Call forkdeck_set_mode first, or use prove_lethal here."
      )
    }

    if (before.phase !== "choose") {
      return failure(`The turn is over (${before.verdict}). Use forkdeck_play_card with action reset to replay it.`)
    }

    const follows = line !== undefined && before.solver?.mode === "optimal"
    const picked = follows ? yield* bridge.send(AppMessage.PickedLine({ index: line })) : before
    const first = yield* bridge.send(AppMessage.RequestedStepNext())
    const waited = first.playedThisTurn.length === picked.playedThisTurn.length && first.phase === "choose"
    const state = waited ? yield* bridge.send(AppMessage.RequestedStepNext()) : first

    return textResult({
      action: "step",
      played: state.playedThisTurn.slice(picked.playedThisTurn.length),
      log: state.log.slice(picked.log.length),
      state,
    })
  })

const stepSolver = (bridge: ForkDeckBridge): WebMcpToolDefinition => ({
  name: "forkdeck_step_solver",
  title: "Drive the ForkDeck solver",
  description:
    "Lets the solver drive. step plays the next move of the solver's line (optimal and expectimax modes; pass line to follow a runner-up line from forkdeck_get_state). auto_play turns Auto-Play on or off (pass enabled, or omit it to toggle). prove_lethal asks the solver to prove exact lethal from the current hand without playing (Play by Hand mode).",
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["step", "auto_play", "prove_lethal"], default: "step" },
      line: { type: "integer", minimum: 0, description: "Optimal Line only: which ranked line to follow." },
      enabled: { type: "boolean", description: "auto_play only: true to start, false to stop." },
    },
    additionalProperties: false,
  },
  execute: decoded(StepSolverInput, ({ action = "step", enabled, line }) =>
    Effect.gen(function* stepSolverTool() {
      const before = yield* bridge.read
      const blocked = tableBlocker(before)

      if (blocked !== null) {
        return failure(blocked)
      }

      if (action === "prove_lethal") {
        return yield* proveLethal(bridge, before)
      }

      return action === "auto_play" ? yield* autoPlay(bridge, before, enabled) : yield* stepLine(bridge, before, line)
    })
  ),
})

const explainGuide = (bridge: ForkDeckBridge, before: DeckSnapshot, open?: boolean) =>
  Effect.gen(function* explainGuideTool() {
    const wanted = open ?? !before.explain.guide
    const state = wanted === before.explain.guide ? before : yield* bridge.send(AppMessage.ToggledExplainAll())

    return textResult({ guide: state.explain.guide, topics: state.explain.guide ? Object.values(ExplainContent) : [] })
  })

const explainTopic = (bridge: ForkDeckBridge, before: DeckSnapshot, topic: Topic, open?: boolean) =>
  Effect.gen(function* explainTopicTool() {
    const showing = before.explain.topic === topic
    const wanted = open ?? !showing
    const message = wanted ? AppMessage.ToggledExplainTopic({ topic }) : AppMessage.ClosedExplain()
    const state = wanted === showing ? before : yield* bridge.send(message)

    return textResult({ topic: state.explain.topic, content: wanted ? ExplainContent[topic] : null })
  })

const toggleExplain = (bridge: ForkDeckBridge): WebMcpToolDefinition => ({
  name: "forkdeck_toggle_explain",
  title: "Open ForkDeck explainers",
  description:
    "Shows the viewer an explainer on the page and returns its text so you can teach from it. topic guide (the default) toggles the numbered ? Explain guide over the whole table; arena, modes, folio or code opens that inline ? popover. Pass open to force it on or off.",
  inputSchema: {
    type: "object",
    properties: {
      topic: { type: "string", enum: ["guide", "arena", "modes", "folio", "code"], default: "guide" },
      open: { type: "boolean", description: "true to show it, false to hide it; omit to toggle." },
    },
    additionalProperties: false,
  },
  execute: decoded(ExplainInput, ({ open, topic = "guide" }) =>
    Effect.gen(function* toggleExplainTool() {
      const before = yield* bridge.read

      if (before.page !== "table") {
        return failure("ForkDeck is not showing a puzzle table.")
      }

      return topic === "guide"
        ? yield* explainGuide(bridge, before, open)
        : yield* explainTopic(bridge, before, topic, open)
    })
  ),
})

export const forkDeckTools = (bridge: ForkDeckBridge): readonly WebMcpToolDefinition[] => [
  getState(bridge),
  selectPuzzle(bridge),
  setMode(bridge),
  playCard(bridge),
  stepSolver(bridge),
  toggleExplain(bridge),
]

export const SettleQuietMs = 200

export const SettleLimitMs = 8000

const settledIn = (latest: SubscriptionRef.SubscriptionRef<DeckSnapshot>) =>
  SubscriptionRef.changes(latest).pipe(
    Stream.debounce(Duration.millis(SettleQuietMs)),
    Stream.filter((state) => !state.busy),
    Stream.runHead,
    Effect.timeoutOption(Duration.millis(SettleLimitMs)),
    Effect.flatMap((found) =>
      Option.match(Option.flatten(found), {
        onNone: () => SubscriptionRef.get(latest),
        onSome: Effect.succeed,
      })
    )
  )

export const ForkDeckWebMcp = Mount.makeStream(
  "ForkDeckWebMcp",
  { args: { snapshot: ForkDeckSnapshot } },
  (_node: HTMLElement, { snapshot }, changes) =>
    Stream.unwrap(
      Effect.gen(function* forkDeckWebMcp() {
        const latest = yield* SubscriptionRef.make(snapshot)
        const outbox = yield* Queue.unbounded<AppMessage>()

        yield* Effect.forkScoped(Stream.runForEach(changes, (next) => SubscriptionRef.set(latest, next.snapshot)))
        yield* registerWebMcpToolsScoped(
          forkDeckTools({
            read: SubscriptionRef.get(latest),
            send: (message) => Effect.andThen(Queue.offer(outbox, message), settledIn(latest)),
          })
        )

        return Stream.fromQueue(outbox)
      })
    )
)
