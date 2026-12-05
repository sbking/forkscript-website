import { Schema } from "effect"

/**
 * The four demos: what the user controls in each (a Schema, so it hydrates and restores), how it opens, and the
 * input the model runs with. The models themselves are in `src/guest/models/`.
 */
import type { BayesInput, SonarInput, SonarPing, TrueSkillInput } from "#forkprob"

import { Clue, openingClues, wordleInput } from "./Wordle.ts"

export const DemoId = Schema.Literals(["wordle", "sonar", "bayes", "trueskill"])
export type DemoId = typeof DemoId.Type
export const demoIds: ReadonlyArray<DemoId> = ["wordle", "sonar", "bayes", "trueskill"]

/**
 * How each demo is named: `tab` on a wide masthead, `short` on a phone, `name` in the page title, and its figure
 * number and accessible title.
 */
export const demoMeta: Record<
  DemoId,
  {
    readonly tab: string
    readonly num: string
    readonly name: string
    readonly short: string
    readonly fig: string
    readonly title: string
  }
> = {
  wordle: {
    tab: "01 Wordle",
    num: "01",
    name: "Wordle",
    short: "Wordle",
    fig: "FIG. 01",
    title: "Wordle: surviving candidates",
  },
  sonar: {
    tab: "02 Sonar",
    num: "02",
    name: "Sonar",
    short: "Sonar",
    fig: "FIG. 02",
    title: "Sonar submarine tracking",
  },
  bayes: {
    tab: "03 Bayes & Monty Hall",
    num: "03",
    name: "Bayes & Monty Hall",
    short: "Bayes",
    fig: "FIG. 03",
    title: "Prior against posterior",
  },
  trueskill: {
    tab: "04 TrueSkill",
    num: "04",
    name: "TrueSkill",
    short: "TrueSkill",
    fig: "FIG. 04",
    title: "Player skill rankings",
  },
}

// ---------------------------------------------------------------------------------------------------------------
// Wordle
// ---------------------------------------------------------------------------------------------------------------

export const WordleState = Schema.Struct({ clues: Schema.Array(Clue) })
export type WordleState = typeof WordleState.Type
export const initialWordle: WordleState = { clues: openingClues }

// ---------------------------------------------------------------------------------------------------------------
// Sonar
// ---------------------------------------------------------------------------------------------------------------

export const GRID = 8
export const columns = "ABCDEFGH"
export const MAX_STEPS = 3
export const MAX_PINGS = 9

export const Ping = Schema.Struct({ x: Schema.Int, y: Schema.Int, d: Schema.Finite, t: Schema.Int })
export type Ping = typeof Ping.Type

export const SonarState = Schema.Struct({
  pings: Schema.Array(Ping),
  steps: Schema.Int,
  sigma: Schema.Finite,
})
export type SonarState = typeof SonarState.Type

/** The hidden submarine's track: where it is after each step. Fixed, so a link reproduces the same hunt. */
export const subTrack: ReadonlyArray<readonly [number, number]> = [
  [4, 4],
  [4, 3],
  [5, 3],
  [5, 2],
]

export const subAt = (t: number): readonly [number, number] => subTrack[Math.min(t, subTrack.length - 1)]!

/** A deterministic standard-normal draw for the `index`th ping (Box–Muller over a hashed seed). */
export const sensorNoise = (index: number): number => {
  const hash = (n: number) => {
    let h = (n * 0x9e3779b1) >>> 0
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }
  const u = Math.max(1e-9, hash(2 * index + 1))
  const v = hash(2 * index + 2)
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/**
 * A ping at cell (x, y) at the current step: the true distance to the submarine plus Gaussian sensor noise with
 * exactly the model's scale `sigma`, rounded to 0.1 and clamped at 0 (the model scores readings as continuous, which
 * its comment says).
 */
export const pingAt = (state: SonarState, x: number, y: number): Ping => {
  const [sx, sy] = subAt(state.steps)
  const reading = Math.hypot(sx - x, sy - y) + state.sigma * sensorNoise(state.pings.length + 1)
  return { x, y, d: Math.max(0, Math.round(reading * 10) / 10), t: state.steps }
}

/** Where `Step Submarine` pings from after the move: across the grid from the last ping. */
export const stepPingCell = (state: SonarState): readonly [number, number] => {
  const last = state.pings[state.pings.length - 1]
  return last === undefined ? [1, 6] : [GRID - 1 - last.x, GRID - 1 - last.y]
}

const openingSonar = (): SonarState => {
  const start: SonarState = { pings: [], steps: 0, sigma: 0.8 }
  const first = pingAt(start, 1, 3)
  const moved: SonarState = { pings: [first], steps: 1, sigma: 0.8 }
  return { pings: [first, pingAt(moved, 6, 1)], steps: 1, sigma: 0.8 }
}
export const initialSonar: SonarState = openingSonar()

export const sonarInput = (state: SonarState): SonarInput => ({
  size: GRID,
  sigma: state.sigma,
  steps: state.steps,
  pings: state.pings.map((ping): SonarPing => ({ x: ping.x, y: ping.y, d: ping.d, t: ping.t })),
})

export const cellName = (x: number, y: number): string => `${columns[x] ?? "?"}${y + 1}`

// ---------------------------------------------------------------------------------------------------------------
// Bayes & Monty Hall
// ---------------------------------------------------------------------------------------------------------------

export const BayesKind = Schema.Literals(["medical", "monty"])
export type BayesKind = typeof BayesKind.Type

export const BayesState = Schema.Struct({
  kind: BayesKind,
  prevalence: Schema.Finite,
  sensitivity: Schema.Finite,
  falsePositive: Schema.Finite,
  positives: Schema.Int,
  doors: Schema.Int,
  pick: Schema.Int,
  hostBias: Schema.Finite,
})
export type BayesState = typeof BayesState.Type

export const initialBayes: BayesState = {
  kind: "medical",
  prevalence: 0.01,
  sensitivity: 0.9,
  falsePositive: 0.05,
  positives: 1,
  doors: 3,
  pick: 0,
  hostBias: 0.5,
}

/** The door the host opened: the highest-numbered one the player didn't pick. */
export const openedDoor = (state: BayesState): number =>
  state.pick === state.doors - 1 ? state.doors - 2 : state.doors - 1

export const bayesInput = (state: BayesState): BayesInput =>
  state.kind === "medical"
    ? {
        kind: "medical",
        prevalence: state.prevalence,
        sensitivity: state.sensitivity,
        falsePositive: state.falsePositive,
        positives: state.positives,
      }
    : { kind: "monty", doors: state.doors, pick: state.pick, opened: openedDoor(state), hostBias: state.hostBias }

/** The analytic posterior P(sick | k positive tests), by Bayes' theorem: what exact enumeration must agree with. */
export const analyticSick = (state: BayesState): number => {
  const sick = state.prevalence * state.sensitivity ** state.positives
  const healthy = (1 - state.prevalence) * state.falsePositive ** state.positives
  return sick / (sick + healthy)
}

/** The prior over the outcomes the model returns, for the prior-against-posterior bars. */
export const bayesPrior = (state: BayesState): ReadonlyArray<{ readonly key: string; readonly prob: number }> =>
  state.kind === "medical"
    ? [
        { key: "Sick", prob: state.prevalence },
        { key: "Healthy", prob: 1 - state.prevalence },
      ]
    : Array.from({ length: state.doors }, (_, door) => ({ key: `Door ${door + 1}`, prob: 1 / state.doors }))

// ---------------------------------------------------------------------------------------------------------------
// TrueSkill
// ---------------------------------------------------------------------------------------------------------------

export const players: ReadonlyArray<string> = ["Ada", "Bayes", "Gauss", "Laplace"]
export const TIERS = 7

export const MatchResult = Schema.Struct({ winner: Schema.Int, loser: Schema.Int, decisive: Schema.Boolean })
export type MatchResult = typeof MatchResult.Type

export const TrueSkillState = Schema.Struct({ matches: Schema.Array(MatchResult) })
export type TrueSkillState = typeof TrueSkillState.Type

export const initialTrueSkill: TrueSkillState = {
  matches: [
    { winner: 0, loser: 1, decisive: true },
    { winner: 2, loser: 0, decisive: false },
    { winner: 1, loser: 3, decisive: false },
  ],
}

/** The pairings `Add Match` cycles through. */
const pairings: ReadonlyArray<readonly [number, number]> = [
  [3, 2],
  [0, 3],
  [2, 1],
  [1, 0],
  [3, 0],
  [2, 3],
]
export const MAX_MATCHES = 7

export const nextMatch = (state: TrueSkillState): MatchResult => {
  const [winner, loser] = pairings[state.matches.length % pairings.length]!
  return { winner, loser, decisive: false }
}

export const trueSkillInput = (state: TrueSkillState): TrueSkillInput => ({
  players,
  tiers: TIERS,
  matches: state.matches.map((match) => ({ winner: match.winner, loser: match.loser, decisive: match.decisive })),
})

/** The binomial-shaped tier prior the model uses, normalized, for the dashed ghost curve. */
export const tierPrior: ReadonlyArray<number> = (() => {
  const weights = [1]
  for (let i = 1; i < TIERS; i++) weights.push((weights[i - 1]! * (TIERS - i)) / i)
  const total = weights.reduce((a, b) => a + b, 0)
  return weights.map((weight) => weight / total)
})()

// ---------------------------------------------------------------------------------------------------------------
// Every demo
// ---------------------------------------------------------------------------------------------------------------

/** What each demo's controls hold. */
export const DemoStates = Schema.Struct({
  wordle: WordleState,
  sonar: SonarState,
  bayes: BayesState,
  trueskill: TrueSkillState,
})
export type DemoStates = typeof DemoStates.Type

export const initialDemoStates: DemoStates = {
  wordle: initialWordle,
  sonar: initialSonar,
  bayes: initialBayes,
  trueskill: initialTrueSkill,
}

/** The input a demo's model runs with. */
export const DemoInput = Schema.Union([
  Schema.TaggedStruct("wordle", { state: WordleState }),
  Schema.TaggedStruct("sonar", { state: SonarState }),
  Schema.TaggedStruct("bayes", { state: BayesState }),
  Schema.TaggedStruct("trueskill", { state: TrueSkillState }),
])
export type DemoInput = typeof DemoInput.Type

export const demoInputOf = (demo: DemoId, states: DemoStates): DemoInput => {
  switch (demo) {
    case "wordle":
      return { _tag: "wordle", state: states.wordle }
    case "sonar":
      return { _tag: "sonar", state: states.sonar }
    case "bayes":
      return { _tag: "bayes", state: states.bayes }
    case "trueskill":
      return { _tag: "trueskill", state: states.trueskill }
  }
}

export const modelInputOf = (input: DemoInput) => {
  switch (input._tag) {
    case "wordle":
      return wordleInput(input.state.clues)
    case "sonar":
      return sonarInput(input.state)
    case "bayes":
      return bayesInput(input.state)
    case "trueskill":
      return trueSkillInput(input.state)
  }
}
