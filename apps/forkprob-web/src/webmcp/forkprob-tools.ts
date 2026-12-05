import { textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpJsonSchema,
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Duration, Effect, FiberSet, Option, Schema, Stream } from "effect"
import type { Scope } from "effect"

import { explainEntryFor, xrayCopyFor } from "#components/Explain"
import type { ExplainContext } from "#components/Explain"
import { BayesKind, DemoId, demoIds, demoMeta } from "#domain/Demos"
import type { EngineMode } from "#domain/Engine"
import { Clue, hiddenAnswer, isWord, MAX_CLUES, normalizeGuess, openingClues, words } from "#domain/Wordle"

import { AppMessage, ExplainTopic } from "../AppMessage.ts"
import { Plate } from "../routes.ts"

// oxlint-disable-next-line eslint/no-redeclare -- A Schema and its decoded type share one name across TypeScript's value and type namespaces.
export const WebMcpSolver = Schema.Literals(["exact", "importance", "particles"])

export type WebMcpSolver = typeof WebMcpSolver.Type

export const solverOf = (mode: EngineMode): WebMcpSolver => (mode === "smc" ? "particles" : mode)

export const engineOf = (solver: WebMcpSolver): EngineMode => (solver === "particles" ? "smc" : solver)

export const WebMcpTelemetry = Schema.Struct({
  solver: WebMcpSolver,
  survivingProbability: Schema.Finite,
  survivingReadout: Schema.String,
  prunedPaths: Schema.Int,
  entropyBits: Schema.NullOr(Schema.Finite),
  worlds: Schema.Int,
  support: Schema.Int,
  topPosterior: Schema.Array(Schema.Struct({ key: Schema.String, prob: Schema.Finite })),
})

// oxlint-disable-next-line eslint/no-redeclare -- A Schema and its decoded type share one name across TypeScript's value and type namespaces.
export const ForkprobSnapshot = Schema.Struct({
  page: Schema.Literals(["lab", "not-found"]),
  demo: DemoId,
  solver: WebMcpSolver,
  plate: Plate,
  status: Schema.Literals(["updating", "failed", "ready"]),
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
  modelFile: Schema.String,
  modelSource: Schema.String,
  modelEdited: Schema.Boolean,
  requestedSource: Schema.String,
  telemetry: Schema.NullOr(WebMcpTelemetry),
  wordleClues: Schema.Array(Clue),
  wordleSecret: Schema.NullOr(Schema.String),
  wordleSecretHidden: Schema.Boolean,
  bayesKind: BayesKind,
  explainGuide: Schema.Boolean,
  explainTopic: Schema.NullOr(ExplainTopic),
})

export type ForkprobSnapshot = typeof ForkprobSnapshot.Type

export interface LiveSnapshot {
  readonly version: number
  readonly snapshot: ForkprobSnapshot
}

export interface ForkprobPort {
  readonly current: Effect.Effect<LiveSnapshot>
  readonly changes: Stream.Stream<LiveSnapshot>
  readonly dispatch: (message: AppMessage) => Effect.Effect<void>
}

export class ForkprobToolError extends Schema.TaggedError<ForkprobToolError, { readonly brand: unique symbol }>()(
  "ForkprobToolError",
  { message: Schema.String }
) {}

const appliedWithin = Duration.seconds(3)

const settledWithin = Duration.seconds(30)

const maskedSecret = "•••••"

const explainContextOf = (snapshot: ForkprobSnapshot): ExplainContext => ({
  demo: snapshot.demo,
  engine: engineOf(snapshot.telemetry?.solver ?? snapshot.solver),
  bayesKind: snapshot.bayesKind,
})

const lessonOf = (snapshot: ForkprobSnapshot, topic: ExplainTopic) => {
  const entry = explainEntryFor(topic, explainContextOf(snapshot))

  return {
    topic,
    eyebrow: entry.eyebrow,
    title: entry.title,
    lookingAt: entry.lookingAt,
    forkscript: entry.forkscript,
    tryThis: entry.tryThis,
  }
}

const guideOf = (snapshot: ForkprobSnapshot) =>
  Object.values(xrayCopyFor(explainContextOf(snapshot))).map((copy) => ({
    region: copy.num,
    topic: copy.topic,
    title: copy.title,
    body: copy.body,
  }))

const secretDisplayOf = (snapshot: ForkprobSnapshot): string | null => {
  if (snapshot.wordleSecret === null) {
    return null
  }

  return snapshot.wordleSecretHidden ? maskedSecret : snapshot.wordleSecret
}

export const publicStateOf = (snapshot: ForkprobSnapshot) => ({
  page: snapshot.page,
  demo: {
    id: snapshot.demo,
    name: demoMeta[snapshot.demo].name,
    title: demoMeta[snapshot.demo].title,
  },
  solver: snapshot.solver,
  plate: snapshot.plate,
  status: snapshot.status,
  failure: snapshot.failure,
  model: {
    file: snapshot.modelFile,
    edited: snapshot.modelEdited,
    source: snapshot.modelSource,
    pendingSource: snapshot.requestedSource === snapshot.modelSource ? null : snapshot.requestedSource,
  },
  telemetry: snapshot.telemetry,
  wordle: {
    clues: snapshot.wordleClues.map((clue) => ({ guess: clue.guess, marks: [...clue.marks] })),
    maxClues: MAX_CLUES,
    mode: snapshot.wordleSecret === null ? "manual" : "secret",
    secretWord: snapshot.wordleSecret === null || snapshot.wordleSecretHidden ? null : snapshot.wordleSecret,
    secretDisplay: secretDisplayOf(snapshot),
    secretHidden: snapshot.wordleSecretHidden,
  },
  explain: {
    guide: snapshot.explainGuide,
    topic: snapshot.explainTopic,
    lesson: snapshot.explainTopic === null ? null : lessonOf(snapshot, snapshot.explainTopic),
  },
})

const reportOf = (live: LiveSnapshot, note: string) => textResult({ note, state: publicStateOf(live.snapshot) })

const failWith = (message: string) => Effect.fail(new ForkprobToolError({ message }))

const decodeWith =
  <A, I>(schema: Schema.Codec<A, I>) =>
  (input: WebMcpToolInput): Effect.Effect<A, ForkprobToolError> =>
    Schema.decodeUnknownEffect(schema)(input).pipe(
      Effect.mapError((issue) => new ForkprobToolError({ message: `Invalid input: ${issue.message}` }))
    )

const awaitLive = (port: ForkprobPort, reached: (live: LiveSnapshot) => boolean, within: Duration.Duration) =>
  port.changes.pipe(
    Stream.filter(reached),
    Stream.runHead,
    Effect.timeoutOption(within),
    Effect.map(Option.flatten),
    Effect.flatMap(Option.match({ onNone: () => port.current, onSome: Effect.succeed }))
  )

const step = (port: ForkprobPort, message: AppMessage, applied: (snapshot: ForkprobSnapshot) => boolean) =>
  Effect.gen(function* stepThenAwait() {
    const before = yield* port.current
    yield* port.dispatch(message)

    return yield* awaitLive(port, (live) => live.version > before.version && applied(live.snapshot), appliedWithin)
  })

const settle = (port: ForkprobPort) => awaitLive(port, (live) => live.snapshot.status !== "updating", settledWithin)

const changed = () => true

const requireLab = (live: LiveSnapshot) =>
  live.snapshot.page === "lab"
    ? Effect.succeed(live)
    : failWith("The page is the not-found page. Navigate to the forkprob lab before using this tool.")

const ensureDemo = (port: ForkprobPort, demo: DemoId) =>
  Effect.gen(function* ensureDemoTab() {
    const live = yield* requireLab(yield* port.current)

    if (live.snapshot.demo === demo) {
      return live
    }

    const switched = yield* step(
      port,
      AppMessage.SelectedDemoTab({ value: demo }),
      (snapshot) => snapshot.demo === demo
    )

    return switched.snapshot.demo === demo ? switched : yield* failWith(`The page did not switch to the ${demo} demo.`)
  })

const runTool =
  <A, I>(
    run: (effect: Effect.Effect<WebMcpToolResult>) => Promise<WebMcpToolResult>,
    schema: Schema.Codec<A, I>,
    program: (input: A) => Effect.Effect<WebMcpToolResult, ForkprobToolError>
  ) =>
  (input: WebMcpToolInput): Promise<WebMcpToolResult> =>
    run(
      decodeWith(schema)(input).pipe(
        Effect.flatMap(program),
        Effect.catchTag("ForkprobToolError", (refusal) => Effect.succeed(textResult(refusal.message, true))),
        Effect.withSpan("forkprob.webmcp.tool")
      )
    )

const GetStateInput = Schema.Struct({})

const SelectDemoInput = Schema.Struct({ demo: DemoId })

const SetSolverInput = Schema.Struct({ solver: WebMcpSolver })

const WordleAction = Schema.Literals(["set_secret", "guess", "clear", "reset", "hide_secret", "reveal_secret"])

const WordleActionInput = Schema.Struct({
  action: WordleAction,
  word: Schema.optionalKey(Schema.String),
  hidden: Schema.optionalKey(Schema.Boolean),
})

const EditModelInput = Schema.Struct({
  action: Schema.Literals(["run", "reset"]),
  source: Schema.optionalKey(Schema.String),
  demo: Schema.optionalKey(DemoId),
})

const ExplainTarget = Schema.Literals([
  "guide",
  "close",
  "solver",
  "telemetry",
  "primary",
  "evidence",
  "trace",
  "model",
])

const ToggleExplainInput = Schema.Struct({
  target: ExplainTarget,
  open: Schema.optionalKey(Schema.Boolean),
})

const isExplainTopic = Schema.is(ExplainTopic)

const lexiconHint = () =>
  `Choose one of the ${words.length} words in forkprob's lexicon, such as ${words.slice(0, 10).join(", ")}.`

const chooseSecret = (port: ForkprobPort, choice: string) => {
  if (choice === "MANUAL") {
    return step(port, AppMessage.SelectedSecretWord({ word: "" }), (snapshot) => snapshot.wordleSecret === null)
  }

  if (choice === "RANDOM") {
    return step(port, AppMessage.ClickedRandomSecretWord(), changed)
  }

  if (!isWord(choice)) {
    return failWith(`"${choice}" is not a secret word forkprob knows. ${lexiconHint()}`)
  }

  return step(port, AppMessage.SelectedSecretWord({ word: choice }), (snapshot) => snapshot.wordleSecret === choice)
}

const setSecret = (port: ForkprobPort, word: string, hidden: boolean | undefined) =>
  Effect.gen(function* setSecretWord() {
    const chosen = yield* chooseSecret(port, word.trim().toUpperCase())

    if (
      hidden === undefined ||
      chosen.snapshot.wordleSecret === null ||
      chosen.snapshot.wordleSecretHidden === hidden
    ) {
      return chosen
    }

    return yield* step(port, AppMessage.ToggledSecretVisibility(), (snapshot) => snapshot.wordleSecretHidden === hidden)
  })

const setSecretVisibility = (port: ForkprobPort, live: LiveSnapshot, hidden: boolean) => {
  if (live.snapshot.wordleSecret === null) {
    return failWith("No secret word is set: the board is in manual mode. Use set_secret first.")
  }

  if (live.snapshot.wordleSecretHidden === hidden) {
    return Effect.succeed(live)
  }

  return step(port, AppMessage.ToggledSecretVisibility(), (snapshot) => snapshot.wordleSecretHidden === hidden)
}

const addGuess = (port: ForkprobPort, live: LiveSnapshot, word: string) => {
  const guess = normalizeGuess(word)

  if (guess === null) {
    return failWith(`"${word}" is not a five-letter guess (letters A-Z only).`)
  }

  const count = live.snapshot.wordleClues.length

  if (count >= MAX_CLUES) {
    return failWith(`The board already holds ${MAX_CLUES} clues. Use the clear or reset action first.`)
  }

  return step(port, AppMessage.ClickedGuessWord({ word: guess }), (snapshot) => snapshot.wordleClues.length > count)
}

type WordleActionName = typeof WordleAction.Type

type WordleNote = (snapshot: ForkprobSnapshot, odds: string) => string

const wordleNotes = {
  set_secret: (snapshot, odds) =>
    snapshot.wordleSecret === null
      ? `Manual mode: click tiles to color clues yourself.${odds}`
      : `Secret word set; clues are now scored against it.${odds}`,
  guess: (_snapshot, odds) => `Guess added as a clue row.${odds}`,
  clear: (_snapshot, odds) => `Board cleared: every word in the lexicon is possible again.${odds}`,
  reset: (_snapshot, odds) => `Board reset to the opening clues with the default secret.${odds}`,
  hide_secret: () => "Secret word hidden from the board so the reader can play blind.",
  reveal_secret: () => "Secret word revealed on the board.",
} satisfies Record<WordleActionName, WordleNote>

const wordleNote = (action: WordleActionName, live: LiveSnapshot) => {
  const surviving = live.snapshot.telemetry?.worlds ?? null
  const odds = surviving === null ? "" : ` ${surviving} candidate answer(s) survive.`

  return wordleNotes[action](live.snapshot, odds)
}

type WordleAct = (
  port: ForkprobPort,
  live: LiveSnapshot,
  input: typeof WordleActionInput.Type
) => Effect.Effect<LiveSnapshot, ForkprobToolError>

const wordleActs = {
  set_secret: (port, _live, input) => setSecret(port, input.word ?? "", input.hidden),
  guess: (port, live, input) => addGuess(port, live, input.word ?? ""),
  clear: (port) => step(port, AppMessage.ClickedClearClues(), (snapshot) => snapshot.wordleClues.length === 0),
  reset: (port) =>
    step(
      port,
      AppMessage.ClickedResetClues(),
      (snapshot) => snapshot.wordleSecret === hiddenAnswer && snapshot.wordleClues.length === openingClues.length
    ),
  hide_secret: (port, live) => setSecretVisibility(port, live, true),
  reveal_secret: (port, live) => setSecretVisibility(port, live, false),
} satisfies Record<WordleActionName, WordleAct>

const wordleAction = (port: ForkprobPort, input: typeof WordleActionInput.Type) =>
  Effect.gen(function* actOnWordleBoard() {
    const live = yield* ensureDemo(port, "wordle")
    const needsWord = input.action === "set_secret" || input.action === "guess"

    if (needsWord && (input.word === undefined || input.word.trim() === "")) {
      return yield* failWith(`The ${input.action} action needs a word.`)
    }

    yield* wordleActs[input.action](port, live, input)
    const settled = yield* settle(port)

    return reportOf(settled, wordleNote(input.action, settled))
  })

const editModel = (port: ForkprobPort, input: typeof EditModelInput.Type) =>
  Effect.gen(function* editModelSource() {
    const live = input.demo === undefined ? yield* requireLab(yield* port.current) : yield* ensureDemo(port, input.demo)
    const { demo } = live.snapshot

    if (input.action === "run" && (input.source === undefined || input.source.trim() === "")) {
      return yield* failWith("The run action needs the full ForkScript model source in `source`.")
    }

    if (live.snapshot.plate !== "model") {
      yield* step(port, AppMessage.SelectedPlateTab({ value: "model" }), (snapshot) => snapshot.plate === "model")
    }

    const source = input.action === "run" ? (input.source ?? null) : null
    yield* step(port, AppMessage.RequestedModelSource({ demo, source }), changed)
    const settled = yield* settle(port)
    const { failure } = settled.snapshot

    if (failure !== null) {
      const at = failure.line === null ? "" : ` at line ${failure.line}`

      return reportOf(settled, `The model failed${at}: ${failure.message}. The figures keep the last run that worked.`)
    }

    return reportOf(
      settled,
      input.action === "reset"
        ? `The ${demo} demo runs its bundled model again.`
        : `The edited ${demo} model ran under the ${settled.snapshot.solver} solver.`
    )
  })

const toggleGuide = (port: ForkprobPort, live: LiveSnapshot, open: boolean | undefined) => {
  const desired = open ?? !live.snapshot.explainGuide

  if (live.snapshot.explainGuide === desired) {
    return Effect.succeed(live)
  }

  return step(port, AppMessage.ToggledExplainGuide(), (snapshot) => snapshot.explainGuide === desired)
}

const toggleTopic = (port: ForkprobPort, live: LiveSnapshot, topic: ExplainTopic, open: boolean | undefined) => {
  const isOpen = live.snapshot.explainTopic === topic
  const desired = open ?? !isOpen

  if (isOpen === desired) {
    return Effect.succeed(live)
  }

  return step(port, AppMessage.ToggledExplainTopic({ topic }), (snapshot) =>
    desired ? snapshot.explainTopic === topic : snapshot.explainTopic === null
  )
}

const closeExplain = (port: ForkprobPort, live: LiveSnapshot) =>
  Effect.gen(function* closeExplainers() {
    const topic = live.snapshot.explainTopic

    const closedTopic =
      topic === null
        ? live
        : yield* step(port, AppMessage.ToggledExplainTopic({ topic }), (snapshot) => snapshot.explainTopic === null)

    return closedTopic.snapshot.explainGuide
      ? yield* step(port, AppMessage.ToggledExplainGuide(), (snapshot) => !snapshot.explainGuide)
      : closedTopic
  })

const toggleExplain = (port: ForkprobPort, input: typeof ToggleExplainInput.Type) =>
  Effect.gen(function* toggleExplainer() {
    const live = yield* requireLab(yield* port.current)
    const { target } = input

    if (target === "close") {
      return reportOf(yield* closeExplain(port, live), "Every explainer is closed.")
    }

    if (target === "guide") {
      const toggled = yield* toggleGuide(port, live, input.open)

      return toggled.snapshot.explainGuide
        ? textResult({
            note: "The ? Explain X-ray guide is on: each region of the page is outlined with a numbered note.",
            guide: guideOf(toggled.snapshot),
            state: publicStateOf(toggled.snapshot),
          })
        : reportOf(toggled, "The ? Explain X-ray guide is off.")
    }

    if (!isExplainTopic(target)) {
      return yield* failWith("Unknown explain target.")
    }

    const toggled = yield* toggleTopic(port, live, target, input.open)

    return toggled.snapshot.explainTopic === target
      ? textResult({
          note: `The ${target} popover is open. Teach from its lesson, then suggest its tryThis step.`,
          lesson: lessonOf(toggled.snapshot, target),
          state: publicStateOf(toggled.snapshot),
        })
      : reportOf(toggled, `The ${target} popover is closed.`)
  })

const emptySchema: WebMcpJsonSchema = { type: "object", properties: {}, additionalProperties: false }

const demoSchema: WebMcpJsonSchema = {
  type: "string",
  enum: [...demoIds],
  description: "wordle (01 Wordle), sonar (02 Sonar hunt), bayes (03 Bayes & Monty Hall), trueskill (04 TrueSkill).",
}

export const forkprobToolNames = [
  "forkprob_get_state",
  "forkprob_select_demo",
  "forkprob_set_solver",
  "forkprob_wordle_action",
  "forkprob_edit_model_code",
  "forkprob_toggle_explain",
] as const

export const forkprobWebMcpTools = (
  port: ForkprobPort
): Effect.Effect<readonly WebMcpToolDefinition[], never, Scope.Scope> =>
  Effect.map(FiberSet.makeRuntimePromise<never, WebMcpToolResult, never>(), (run) => [
    {
      name: "forkprob_get_state",
      title: "Read the forkprob lab",
      description:
        "Read the live forkprob page: the active demo and inference solver, the ForkScript model source that produced the figures, the run's telemetry (surviving probability, pruned paths, uncertainty in bits, top posterior outcomes), the Wordle board and secret-word mode (masked while hidden), and any open explainer lesson. Call this first, and again after acting, to teach the reader what changed and why.",
      inputSchema: emptySchema,
      annotations: { readOnlyHint: true, idempotentHint: true },
      execute: runTool(run, GetStateInput, () =>
        port.current.pipe(
          Effect.map((live) =>
            textResult({
              note: "Current forkprob state.",
              demos: demoIds.map((id) => ({ id, name: demoMeta[id].name })),
              solvers: ["exact", "importance", "particles"],
              explainTopics: ["solver", "telemetry", "primary", "evidence", "trace", "model"],
              state: publicStateOf(live.snapshot),
            })
          )
        )
      ),
    },
    {
      name: "forkprob_select_demo",
      title: "Switch the probabilistic model",
      description:
        "Switch the page to another probabilistic demo, as the masthead tabs do. Waits for the new model's first run and returns the updated state.",
      inputSchema: {
        type: "object",
        properties: { demo: demoSchema },
        required: ["demo"],
        additionalProperties: false,
      },
      annotations: { idempotentHint: true },
      execute: runTool(run, SelectDemoInput, ({ demo }) =>
        Effect.gen(function* selectDemoTool() {
          yield* ensureDemo(port, demo)

          return reportOf(yield* settle(port), `Showing ${demoMeta[demo].title}.`)
        })
      ),
    },
    {
      name: "forkprob_set_solver",
      title: "Switch the inference solver",
      description:
        "Switch the inference solver while the model code stays the same: exact enumerates every branch for true odds, importance draws weighted random runs, particles runs a resampling particle filter. Waits for the rerun and returns the new telemetry.",
      inputSchema: {
        type: "object",
        properties: { solver: { type: "string", enum: ["exact", "importance", "particles"] } },
        required: ["solver"],
        additionalProperties: false,
      },
      annotations: { idempotentHint: true },
      execute: runTool(run, SetSolverInput, ({ solver }) =>
        Effect.gen(function* setSolverTool() {
          const live = yield* requireLab(yield* port.current)

          if (live.snapshot.solver !== solver) {
            yield* step(
              port,
              AppMessage.ToggledEngineSwitch({ value: [engineOf(solver)] }),
              (snapshot) => snapshot.solver === solver
            )
          }

          return reportOf(yield* settle(port), `The ${solver} solver now runs the same model.`)
        })
      ),
    },
    {
      name: "forkprob_wordle_action",
      title: "Play the Wordle demo",
      description:
        'Play 01 Wordle (switches to it if needed). Actions: set_secret (word is a lexicon word, "manual" for hand-colored tiles, or "random"; optional hidden hides it from the board), guess (adds a five-letter guess as a clue row, scored against the secret), clear (removes every clue), reset (opening clues and default secret), hide_secret, reveal_secret. Returns the surviving answers and uncertainty.',
      inputSchema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["set_secret", "guess", "clear", "reset", "hide_secret", "reveal_secret"],
          },
          word: { type: "string", description: 'A five-letter word, or "manual" / "random" for set_secret.' },
          hidden: { type: "boolean", description: "For set_secret: hide the secret word from the board." },
        },
        required: ["action"],
        additionalProperties: false,
      },
      execute: runTool(run, WordleActionInput, (input) => wordleAction(port, input)),
    },
    {
      name: "forkprob_edit_model_code",
      title: "Edit and run the model code",
      description:
        "Open the Edit Model plate and run new ForkScript model source live (action run, with the full source), or restore the bundled model (action reset). Read the current source with forkprob_get_state first and edit it. A failed edit keeps the last good figures and reports the error line.",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["run", "reset"] },
          source: { type: "string", description: "The full TypeScript model source to run." },
          demo: demoSchema,
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { destructiveHint: false },
      execute: runTool(run, EditModelInput, (input) => editModel(port, input)),
    },
    {
      name: "forkprob_toggle_explain",
      title: "Show an explainer",
      description:
        "Teach the reader: toggle the ? Explain X-ray guide (target guide), open or close one inline ? popover (solver, telemetry, primary, evidence, trace, model), or close every explainer (target close). Returns the lesson text shown on the page.",
      inputSchema: {
        type: "object",
        properties: {
          target: {
            type: "string",
            enum: ["guide", "close", "solver", "telemetry", "primary", "evidence", "trace", "model"],
          },
          open: { type: "boolean", description: "Open (true) or close (false); omit to toggle." },
        },
        required: ["target"],
        additionalProperties: false,
      },
      execute: runTool(run, ToggleExplainInput, (input) => toggleExplain(port, input)),
    },
  ])
