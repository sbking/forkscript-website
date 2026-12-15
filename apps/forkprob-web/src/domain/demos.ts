import { Array as Arr, Match, Schema } from "effect"

import type { BayesInput, SonarInput, SonarPing, TrueSkillInput } from "#forkprob"

import { seededDraw, UINT32_RANGE } from "./seeded-draw.ts"
import { ClueSchema, openingClues, wordleInput } from "./wordle.ts"

export const DemoIdSchema = Schema.Literals(["wordle", "sonar", "bayes", "trueskill"])

export type DemoId = typeof DemoIdSchema.Type

export const demoIds: readonly DemoId[] = ["wordle", "sonar", "bayes", "trueskill"]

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

export const WordleStateSchema = Schema.Struct({ clues: Schema.Array(ClueSchema) })

export type WordleState = typeof WordleStateSchema.Type

export const initialWordle: WordleState = { clues: openingClues }

export const GRID = 8

export const columns = "ABCDEFGH"

export const MAX_STEPS = 3

export const MAX_PINGS = 9

export const PingSchema = Schema.Struct({ x: Schema.Int, y: Schema.Int, d: Schema.Finite, t: Schema.Int })

export type Ping = typeof PingSchema.Type

export const SonarStateSchema = Schema.Struct({
  pings: Schema.Array(PingSchema),
  steps: Schema.Int,
  sigma: Schema.Finite,
})

export type SonarState = typeof SonarStateSchema.Type

export const subTrack: readonly (readonly [number, number])[] = [
  [4, 4],
  [4, 3],
  [5, 3],
  [5, 2],
]

export const subAt = (t: number): readonly [number, number] => Arr.getUnsafe(subTrack, Math.min(t, subTrack.length - 1))

export const sensorNoise = (index: number): number => {
  const u = Math.max(1e-9, seededDraw(2 * index + 1) / UINT32_RANGE)
  const v = seededDraw(2 * index + 2) / UINT32_RANGE

  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

export const pingAt = (state: SonarState, x: number, y: number): Ping => {
  const [sx, sy] = subAt(state.steps)
  const reading = Math.hypot(sx - x, sy - y) + state.sigma * sensorNoise(state.pings.length + 1)

  return { x, y, d: Math.max(0, Math.round(reading * 10) / 10), t: state.steps }
}

export const stepPingCell = (state: SonarState): readonly [number, number] => {
  const last = state.pings.at(-1)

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

export const BayesKindSchema = Schema.Literals(["medical", "monty"])

export type BayesKind = typeof BayesKindSchema.Type

export const BayesStateSchema = Schema.Struct({
  kind: BayesKindSchema,
  prevalence: Schema.Finite,
  sensitivity: Schema.Finite,
  falsePositive: Schema.Finite,
  positives: Schema.Int,
  doors: Schema.Int,
  pick: Schema.Int,
  hostBias: Schema.Finite,
})

export type BayesState = typeof BayesStateSchema.Type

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

export const analyticSick = (state: BayesState): number => {
  const sick = state.prevalence * state.sensitivity ** state.positives
  const healthy = (1 - state.prevalence) * state.falsePositive ** state.positives

  return sick / (sick + healthy)
}

export const bayesPrior = (state: BayesState): readonly { readonly key: string; readonly prob: number }[] =>
  state.kind === "medical"
    ? [
        { key: "Sick", prob: state.prevalence },
        { key: "Healthy", prob: 1 - state.prevalence },
      ]
    : Array.from({ length: state.doors }, (_, door) => ({ key: `Door ${door + 1}`, prob: 1 / state.doors }))

export const players: readonly string[] = ["Ada", "Bayes", "Gauss", "Laplace"]

export const TIERS = 7

export const MatchResultSchema = Schema.Struct({ winner: Schema.Int, loser: Schema.Int, decisive: Schema.Boolean })

export type MatchResult = typeof MatchResultSchema.Type

export const TrueSkillStateSchema = Schema.Struct({ matches: Schema.Array(MatchResultSchema) })

export type TrueSkillState = typeof TrueSkillStateSchema.Type

export const initialTrueSkill: TrueSkillState = {
  matches: [
    { winner: 0, loser: 1, decisive: true },
    { winner: 2, loser: 0, decisive: false },
    { winner: 1, loser: 3, decisive: false },
  ],
}

const pairings: readonly (readonly [number, number])[] = [
  [3, 2],
  [0, 3],
  [2, 1],
  [1, 0],
  [3, 0],
  [2, 3],
]

export const MAX_MATCHES = 7

export const nextMatch = (state: TrueSkillState): MatchResult => {
  const [winner, loser] = Arr.getUnsafe(pairings, state.matches.length % pairings.length)

  return { winner, loser, decisive: false }
}

export const trueSkillInput = (state: TrueSkillState): TrueSkillInput => ({
  players,
  tiers: TIERS,
  matches: state.matches.map((match) => ({ winner: match.winner, loser: match.loser, decisive: match.decisive })),
})

export const tierPrior: readonly number[] = (() => {
  const weights = [1]

  for (let i = 1; i < TIERS; i += 1) {
    weights.push((Arr.getUnsafe(weights, i - 1) * (TIERS - i)) / i)
  }

  const total = weights.reduce((a, b) => a + b, 0)

  return weights.map((weight) => weight / total)
})()

export const DemoStatesSchema = Schema.Struct({
  wordle: WordleStateSchema,
  sonar: SonarStateSchema,
  bayes: BayesStateSchema,
  trueskill: TrueSkillStateSchema,
})

export type DemoStates = typeof DemoStatesSchema.Type

export const initialDemoStates: DemoStates = {
  wordle: initialWordle,
  sonar: initialSonar,
  bayes: initialBayes,
  trueskill: initialTrueSkill,
}

export const WordleInputSchema = Schema.TaggedStruct("wordle", { state: WordleStateSchema })

const SonarInputSchema = Schema.TaggedStruct("sonar", { state: SonarStateSchema })

const BayesInputSchema = Schema.TaggedStruct("bayes", { state: BayesStateSchema })

const TrueSkillInputSchema = Schema.TaggedStruct("trueskill", { state: TrueSkillStateSchema })

export const DemoInputSchema = Schema.Union([
  WordleInputSchema,
  SonarInputSchema,
  BayesInputSchema,
  TrueSkillInputSchema,
])

export type DemoInput = typeof DemoInputSchema.Type

export const demoInputOf = (demo: DemoId, states: DemoStates): DemoInput =>
  Match.value(demo).pipe(
    Match.when("wordle", () => WordleInputSchema.make({ state: states.wordle })),
    Match.when("sonar", () => SonarInputSchema.make({ state: states.sonar })),
    Match.when("bayes", () => BayesInputSchema.make({ state: states.bayes })),
    Match.when("trueskill", () => TrueSkillInputSchema.make({ state: states.trueskill })),
    Match.exhaustive
  )

export const modelInputOf = (input: DemoInput) =>
  Match.valueTags(input, {
    wordle: ({ state }) => wordleInput(state.clues),
    sonar: ({ state }) => sonarInput(state),
    bayes: ({ state }) => bayesInput(state),
    trueskill: ({ state }) => trueSkillInput(state),
  })
