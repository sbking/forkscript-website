import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

export const ProgramIdSchema = Schema.Literals(["maze", "race", "odds", "color"])

export type ProgramId = typeof ProgramIdSchema.Type

export const programIds: readonly ProgramId[] = ["maze", "race", "odds", "color"]

export type ScopeDisplayMode = "maze" | "race" | "odds" | "color"

export interface ProgramSpec {
  readonly id: ProgramId
  readonly code: string
  readonly label: string
  readonly effectName: string
  readonly fnName: string
  readonly forkMethod: string
  readonly recordMethod: string
  readonly metricLabel: string
  readonly metricVar: string
  readonly unit: string
  readonly scopeMode: ScopeDisplayMode
  readonly scopeTitle: string
  readonly startValue: number
  readonly steps: number
  readonly defaultLimit: number
  readonly minLimit: number
  readonly maxLimit: number
}

export const programSpecs: Readonly<Record<ProgramId, ProgramSpec>> = {
  maze: {
    id: "maze",
    code: "01",
    label: "MAZE",
    effectName: "Nav",
    fnName: "findExit",
    forkMethod: "pick",
    recordMethod: "step",
    metricLabel: "energy",
    metricVar: "energy",
    unit: "⚡",
    scopeMode: "maze",
    scopeTitle: "VECTOR MAZE SCOPE",
    startValue: 100,
    steps: 6,
    defaultLimit: 40,
    minLimit: 0,
    maxLimit: 100,
  },
  race: {
    id: "race",
    code: "02",
    label: "RACE",
    effectName: "Sched",
    fnName: "withdrawTwice",
    forkMethod: "next",
    recordMethod: "trace",
    metricLabel: "balance",
    metricVar: "balance",
    unit: "$",
    scopeMode: "race",
    scopeTitle: "CONCURRENCY SCOPE",
    startValue: 100,
    steps: 6,
    defaultLimit: 0,
    minLimit: 0,
    maxLimit: 100,
  },
  odds: {
    id: "odds",
    code: "03",
    label: "ODDS",
    effectName: "Dice",
    fnName: "dragonStrike",
    forkMethod: "d20",
    recordMethod: "log",
    metricLabel: "HP",
    metricVar: "heroHp",
    unit: "HP",
    scopeMode: "odds",
    scopeTitle: "5e / d20 ODDS SCOPE",
    startValue: 24,
    steps: 2,
    defaultLimit: 8,
    minLimit: 0,
    maxLimit: 24,
  },
  color: {
    id: "color",
    code: "04",
    label: "COLOR",
    effectName: "Color",
    fnName: "colorGraph",
    forkMethod: "pick",
    recordMethod: "paint",
    metricLabel: "budget",
    metricVar: "budget",
    unit: "pt",
    scopeMode: "color",
    scopeTitle: "INTERFERENCE GRAPH SCOPE",
    startValue: 100,
    steps: 13,
    defaultLimit: 18,
    minLimit: 0,
    maxLimit: 100,
  },
}

export type RegColor = "R1" | "R2" | "R3"

export type ColorNodeId = "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j" | "k" | "l" | "m" | "n"

export const ColorNodeOrder: readonly ColorNodeId[] = [
  "a",
  "b",
  "c",
  "d",
  "e",
  "f",
  "g",
  "h",
  "i",
  "j",
  "k",
  "l",
  "m",
  "n",
]

export const ColorRegCosts: Readonly<Record<RegColor, number>> = {
  R1: 3,
  R2: 6,
  R3: 10,
}

export const ColorOptimalBudget = 29

export interface ColorGraphNodeSpec {
  readonly id: ColorNodeId
  readonly x: number
  readonly y: number
}

export const ColorGraphNodes: readonly ColorGraphNodeSpec[] = [
  { id: "a", x: 0.04, y: 0.5 },
  { id: "b", x: 0.18, y: 0.12 },
  { id: "c", x: 0.3, y: 0.5 },
  { id: "d", x: 0.18, y: 0.88 },
  { id: "e", x: 0.42, y: 0.08 },
  { id: "f", x: 0.42, y: 0.92 },
  { id: "g", x: 0.5, y: 0.33 },
  { id: "h", x: 0.5, y: 0.67 },
  { id: "i", x: 0.62, y: 0.08 },
  { id: "j", x: 0.62, y: 0.92 },
  { id: "k", x: 0.71, y: 0.5 },
  { id: "l", x: 0.83, y: 0.12 },
  { id: "m", x: 0.83, y: 0.88 },
  { id: "n", x: 0.96, y: 0.5 },
]

export const ColorGraphEdges: readonly (readonly [ColorNodeId, ColorNodeId])[] = [
  ["a", "b"],
  ["a", "c"],
  ["a", "d"],
  ["b", "c"],
  ["c", "d"],
  ["b", "e"],
  ["d", "f"],
  ["c", "e"],
  ["c", "f"],
  ["c", "g"],
  ["c", "h"],
  ["e", "g"],
  ["g", "h"],
  ["e", "i"],
  ["f", "j"],
  ["h", "j"],
  ["g", "k"],
  ["i", "k"],
  ["j", "k"],
  ["i", "l"],
  ["j", "m"],
  ["k", "l"],
  ["k", "m"],
  ["k", "n"],
  ["l", "n"],
  ["m", "n"],
]

export const ColorAdjacency = {
  a: ["b", "c", "d"],
  b: ["a", "c", "e"],
  c: ["a", "b", "d", "e", "f", "g", "h"],
  d: ["a", "c", "f"],
  e: ["b", "c", "g", "i"],
  f: ["c", "d", "j"],
  g: ["c", "e", "h", "k"],
  h: ["c", "g", "j"],
  i: ["e", "k", "l"],
  j: ["f", "h", "k", "m"],
  k: ["g", "i", "j", "l", "m", "n"],
  l: ["i", "k", "n"],
  m: ["j", "k", "n"],
  n: ["k", "l", "m"],
} as const satisfies Readonly<Record<ColorNodeId, readonly ColorNodeId[]>>

export interface MazeCellSpec {
  readonly id: string
  readonly col: number
  readonly row: number
  readonly cost: number
  readonly kind: "start" | "exit" | "normal" | "hazard" | "dead"
}

export const MazeCols = 4

export const MazeRows = 4

export const MazeStartCell = "A1"

export const MazeExitCell = "D4"

export const MazeCells: readonly MazeCellSpec[] = [
  { id: "A1", col: 0, row: 0, cost: 0, kind: "start" },
  { id: "B1", col: 1, row: 0, cost: 5, kind: "normal" },
  { id: "C1", col: 2, row: 0, cost: 5, kind: "normal" },
  { id: "D1", col: 3, row: 0, cost: 54, kind: "dead" },
  { id: "A2", col: 0, row: 1, cost: 26, kind: "hazard" },
  { id: "B2", col: 1, row: 1, cost: 5, kind: "normal" },
  { id: "C2", col: 2, row: 1, cost: 32, kind: "hazard" },
  { id: "D2", col: 3, row: 1, cost: 5, kind: "normal" },
  { id: "A3", col: 0, row: 2, cost: 36, kind: "hazard" },
  { id: "B3", col: 1, row: 2, cost: 5, kind: "normal" },
  { id: "C3", col: 2, row: 2, cost: 5, kind: "normal" },
  { id: "D3", col: 3, row: 2, cost: 5, kind: "normal" },
  { id: "A4", col: 0, row: 3, cost: 12, kind: "dead" },
  { id: "B4", col: 1, row: 3, cost: 26, kind: "dead" },
  { id: "C4", col: 2, row: 3, cost: 22, kind: "hazard" },
  { id: "D4", col: 3, row: 3, cost: 5, kind: "exit" },
]

export const MazeEdges: readonly (readonly [string, string])[] = [
  ["A1", "A2"],
  ["A1", "B1"],
  ["A2", "B2"],
  ["A2", "A3"],
  ["A3", "A4"],
  ["B1", "B2"],
  ["B1", "C1"],
  ["B2", "B3"],
  ["B2", "C2"],
  ["B3", "C3"],
  ["C1", "C2"],
  ["C1", "D1"],
  ["C2", "D2"],
  ["D2", "D3"],
  ["C3", "C4"],
  ["C3", "D3"],
  ["C4", "D4"],
  ["C4", "B4"],
  ["D3", "D4"],
]

export const HandlerKindSchema = Schema.Literals(["branchAll", "monteCarlo", "singleRun"])

export type HandlerKind = typeof HandlerKindSchema.Type

export const BranchModeSchema = Schema.Literals(["all", "astar"])

export type BranchMode = typeof BranchModeSchema.Type

export const branchModes: readonly BranchMode[] = ["all", "astar"]

export const branchModeLabel = (mode: BranchMode): string => (mode === "astar" ? "A*" : "ALL")

export const branchModeDescription = (mode: BranchMode): string =>
  mode === "astar" ? "Branch A* search, stop at the first goal" : "Branch All, explore every path"

export const isAStar = (request: {
  readonly handler: HandlerKind
  readonly branchMode?: BranchMode | undefined
}): boolean => request.handler === "branchAll" && request.branchMode === "astar"

export const MiddlewareKindSchema = Schema.Literals(["none", "budgetCap"])

export type MiddlewareKind = typeof MiddlewareKindSchema.Type

export const SingleBiasSchema = Schema.Literals(["step", "first", "random", "low", "high"])

export type SingleBias = typeof SingleBiasSchema.Type

export type SinglePolicyArg = "step" | "first" | "random" | "bold"

export const singlePolicyArg = (bias: SingleBias): SinglePolicyArg => {
  if (bias === "step") {
    return "step"
  }

  if (bias === "high") {
    return "bold"
  }

  if (bias === "random") {
    return "random"
  }

  return "first"
}

export const codeScreenTabs = ["code", "cap", "branch", "mc", "single", "host"] as const

export const CodeScreenTabSchema = Schema.Literals(codeScreenTabs)

export type CodeScreenTab = typeof CodeScreenTabSchema.Type

export const hostStyles = ["effect", "plain"] as const

export const HostStyleSchema = Schema.Literals(hostStyles)

export type HostStyle = typeof HostStyleSchema.Type

export const OutputJackIdSchema = Schema.Literals(["code-out", "cap-thru"])

export type OutputJackId = typeof OutputJackIdSchema.Type

export const InputJackIdSchema = Schema.Literals(["cap-in", "branch-in", "mc-in", "single-in"])

export type InputJackId = typeof InputJackIdSchema.Type

export const JackIdSchema = Schema.Literals(["code-out", "cap-thru", "cap-in", "branch-in", "mc-in", "single-in"])

export type JackId = typeof JackIdSchema.Type

export const CableIdSchema = Schema.Literals(["orange", "cyan"])

export type CableId = typeof CableIdSchema.Type

export const PatchCableSchema = Schema.Struct({
  id: CableIdSchema,
  from: OutputJackIdSchema,
  to: Schema.NullOr(InputJackIdSchema),
})

export type PatchCable = typeof PatchCableSchema.Type

export const PatchWiringSchema = Schema.Struct({
  orange: Schema.NullOr(InputJackIdSchema),
  cyan: Schema.NullOr(InputJackIdSchema),
})

export type PatchWiring = typeof PatchWiringSchema.Type

export const defaultWiring: PatchWiring = {
  orange: "cap-in",
  cyan: "branch-in",
}

export const handlerForInputJack = (jack: InputJackId): HandlerKind | undefined => {
  switch (jack) {
    case "branch-in": {
      return "branchAll"
    }

    case "mc-in": {
      return "monteCarlo"
    }

    case "single-in": {
      return "singleRun"
    }

    case "cap-in": {
      return undefined
    }

    default: {
      return undefined
    }
  }
}

export const inputJackForHandler = (handler: HandlerKind): InputJackId => {
  switch (handler) {
    case "branchAll": {
      return "branch-in"
    }

    case "monteCarlo": {
      return "mc-in"
    }

    case "singleRun": {
      return "single-in"
    }

    default: {
      return "branch-in"
    }
  }
}

export const isOutputJack = (jack: JackId): jack is OutputJackId => jack === "code-out" || jack === "cap-thru"

export const isInputJack = (jack: JackId): jack is InputJackId => !isOutputJack(jack)

export const isCompatibleConnection = (from: OutputJackId, to: InputJackId): boolean =>
  !(from === "cap-thru" && to === "cap-in")

export const cablesOf = (wiring: PatchWiring): readonly PatchCable[] => [
  { id: "orange", from: "code-out", to: wiring.orange },
  { id: "cyan", from: "cap-thru", to: wiring.cyan },
]

export const cableForOutput = (from: OutputJackId): CableId => (from === "code-out" ? "orange" : "cyan")

export const cableConnectedToInput = (wiring: PatchWiring, input: InputJackId): CableId | undefined => {
  if (wiring.orange === input) {
    return "orange"
  }

  if (wiring.cyan === input) {
    return "cyan"
  }

  return undefined
}

export const connectCable = (wiring: PatchWiring, from: OutputJackId, to: InputJackId): PatchWiring => {
  if (!isCompatibleConnection(from, to)) {
    return wiring
  }

  if (from === "code-out") {
    return {
      orange: to,
      cyan: wiring.cyan === to ? null : wiring.cyan,
    }
  }

  return {
    orange: wiring.orange === to ? null : wiring.orange,
    cyan: to,
  }
}

export const disconnectCable = (wiring: PatchWiring, cableId: CableId): PatchWiring =>
  cableId === "orange" ? { orange: null, cyan: wiring.cyan } : { orange: wiring.orange, cyan: null }

export const repatchHandler = (handler: HandlerKind, withCap: boolean): PatchWiring => {
  const target = inputJackForHandler(handler)

  if (withCap) {
    return { orange: "cap-in", cyan: target }
  }

  return { orange: target, cyan: null }
}

export type ResolvedPatch =
  | {
      readonly status: "patched"
      readonly handler: HandlerKind
      readonly middleware: MiddlewareKind
    }
  | {
      readonly status: "dangling-thru"
      readonly reason: string
    }
  | {
      readonly status: "unpatched"
      readonly reason: string
    }

export const resolvePatch = (wiring: PatchWiring): ResolvedPatch => {
  if (wiring.orange === null) {
    return {
      status: "unpatched",
      reason: "Connect CODE EFFECT OUT to a handler or BUDGET CAP",
    }
  }

  if (wiring.orange === "cap-in") {
    const handler = wiring.cyan === null ? undefined : handlerForInputJack(wiring.cyan)

    if (handler === undefined) {
      return {
        status: "dangling-thru",
        reason: "Connect BUDGET CAP THRU to a handler module",
      }
    }

    return {
      status: "patched",
      handler,
      middleware: "budgetCap",
    }
  }

  const directHandler = handlerForInputJack(wiring.orange)

  if (directHandler === undefined) {
    return {
      status: "unpatched",
      reason: "Connect CODE EFFECT OUT to a handler or BUDGET CAP",
    }
  }

  return {
    status: "patched",
    handler: directHandler,
    middleware: "none",
  }
}

export const MinBudgetLimit = 0

export const MaxBudgetLimit = 100

export const DefaultBudgetLimit = 40

export const MinSamples = 8

export const MaxSamples = 64

export const DefaultSamples = 24

export const clampBudgetLimit = (value: number): number =>
  Math.max(MinBudgetLimit, Math.min(MaxBudgetLimit, Math.round(value)))

export const clampBudgetLimitFor = (programId: ProgramId, value: number): number => {
  const { minLimit, maxLimit } = programSpecs[programId]

  return Math.max(minLimit, Math.min(maxLimit, Math.round(value)))
}

export const clampSamples = (value: number): number => Math.max(MinSamples, Math.min(MaxSamples, Math.round(value)))

export interface HandlerExpressionInput {
  readonly wiring: PatchWiring
  readonly programId: ProgramId
  readonly budgetLimit: number
  readonly samples: number
  readonly branchMode?: BranchMode | undefined
  readonly singleBias?: SingleBias
  readonly stepDepth?: number
  readonly traceScope?: boolean
}

const singleHandlerCall = (singleBias: SingleBias, stepDepth: number): string => {
  if (singleBias === "step") {
    return stepDepth > 0 ? `singleStep(${stepDepth})` : "singleStep()"
  }

  return `singleRun("${singlePolicyArg(singleBias)}")`
}

const handlerCallName = (
  handler: HandlerKind,
  options: Pick<HandlerExpressionInput, "samples" | "branchMode" | "singleBias" | "stepDepth">
): string => {
  if (handler === "branchAll") {
    return options.branchMode === "astar" ? "aStar" : "branchAll"
  }

  if (handler === "monteCarlo") {
    return `monteCarlo(${options.samples})`
  }

  return singleHandlerCall(options.singleBias ?? "step", options.stepDepth ?? 0)
}

export const handlerExpression = (input: HandlerExpressionInput): string => {
  const resolved = resolvePatch(input.wiring)
  const { fnName } = programSpecs[input.programId]

  if (resolved.status === "unpatched") {
    return `unpatched(${fnName}) — connect EFFECT OUT to a handler`
  }

  if (resolved.status === "dangling-thru") {
    return `Fx.use(budgetCap(${input.budgetLimit})) — patch THRU to a handler`
  }

  const handlerCall = handlerCallName(resolved.handler, input)
  const capSegment = resolved.middleware === "budgetCap" ? `.use(budgetCap(${input.budgetLimit}))` : ""
  const scopeSegment = input.traceScope === true ? ".use(trace())" : ""

  return `Fx.use(${handlerCall})${capSegment}${scopeSegment}.run(${fnName})`
}

export const PendingStepChoiceToneSchema = Schema.Literals(["cyan", "amber", "emerald", "rose", "violet"])

export type PendingStepChoiceTone = typeof PendingStepChoiceToneSchema.Type

export const PendingStepChoiceSchema = Schema.Struct({
  index: Schema.Int,
  label: Schema.String,
  detail: Schema.optional(Schema.String),
  tone: Schema.optional(PendingStepChoiceToneSchema),
})

export type PendingStepChoice = typeof PendingStepChoiceSchema.Type

export const PendingStepSchema = Schema.Struct({
  prompt: Schema.String,
  effectCall: Schema.String,
  stepIndex: Schema.Int,
  totalChosen: Schema.Int,
  focusTarget: Schema.optional(Schema.String),
  choices: Schema.Array(PendingStepChoiceSchema),
})

export type PendingStep = typeof PendingStepSchema.Type

export type GuestPendingStep = typeof PendingStepSchema.Encoded

export const ScopeFrameSchema = Schema.Struct({
  seq: Schema.Int,
  depth: Schema.Int,
  event: Schema.String,
  metric: Schema.Finite,
})

export type ScopeFrame = typeof ScopeFrameSchema.Type

export const PatchRunRequestSchema = Schema.Struct({
  programId: ProgramIdSchema,
  handler: HandlerKindSchema,
  branchMode: Schema.optional(BranchModeSchema),
  middleware: MiddlewareKindSchema,
  budgetLimit: Schema.Int.check(Schema.isBetween({ minimum: MinBudgetLimit, maximum: MaxBudgetLimit })),
  samples: Schema.Int.check(Schema.isBetween({ minimum: MinSamples, maximum: MaxSamples })),
  seed: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999_999 })),
  singleBias: SingleBiasSchema,
  stepChoices: Schema.optional(Schema.Array(Schema.Int)),
  traceScope: Schema.optional(Schema.Boolean),
})

export type PatchRunRequest = typeof PatchRunRequestSchema.Type

export const TraceStatusSchema = Schema.Literals(["settled", "clipped", "paused"])

export type TraceStatus = typeof TraceStatusSchema.Type

export const PatchTraceSchema = Schema.Struct({
  id: Schema.Int,
  status: TraceStatusSchema,
  balance: Schema.Finite,
  log: Schema.Array(Schema.String),
  points: Schema.Array(Schema.Finite),
  rolls: Schema.optional(Schema.Array(Schema.Int)),
  setupRuns: Schema.Int,
  clipAt: Schema.NullOr(Schema.Int),
})

export type PatchTrace = typeof PatchTraceSchema.Type

export const PatchRunResultSchema = Schema.Struct({
  programId: ProgramIdSchema,
  handler: HandlerKindSchema,
  middleware: MiddlewareKindSchema,
  setupRuns: Schema.Int,
  forks: Schema.Int,
  expansions: Schema.Int,
  clippedCount: Schema.Int,
  settledCount: Schema.Int,
  cleanupRuns: Schema.Int,
  traces: Schema.Array(PatchTraceSchema),
  scopeFrames: Schema.optional(Schema.Array(ScopeFrameSchema)),
  pendingStep: Schema.optional(Schema.NullOr(PendingStepSchema)),
})

export type PatchRunResult = typeof PatchRunResultSchema.Type

export type GuestPatchTrace = typeof PatchTraceSchema.Encoded

export type GuestPatchResult = typeof PatchRunResultSchema.Encoded

export const PatchRunSchema = Schema.Struct({
  request: PatchRunRequestSchema,
  result: PatchRunResultSchema,
  elapsedMs: Schema.Finite,
})

export type PatchRun = typeof PatchRunSchema.Type

export class PatchFailed extends Schema.TaggedError<PatchFailed, { readonly brand: unique symbol }>()("PatchFailed", {
  message: Schema.String,
}) {}

export const PatchProtocol = makeWorkerProtocol({
  RunPatch: { payload: PatchRunRequestSchema, success: PatchRunSchema, error: PatchFailed },
})

export const isMazeReached = (trace: PatchTrace): boolean =>
  trace.status === "settled" && trace.log.at(-1) === MazeExitCell && trace.balance > 0

export const isMazeDeadEnd = (trace: PatchTrace): boolean => trace.status === "settled" && !isMazeReached(trace)

export const isRaceOversell = (trace: PatchTrace): boolean => trace.balance < 0

export const isRaceFloorClip = (trace: PatchTrace): boolean => trace.status === "clipped" && trace.balance >= 0

export const isRaceSafe = (trace: PatchTrace): boolean => trace.status === "settled" && trace.balance >= 0

export const oddsEndHp = (trace: PatchTrace): number => {
  if (trace.status === "clipped") {
    return trace.balance
  }

  return Math.max(0, trace.points.at(-1) ?? trace.balance)
}

export const isOddsWin = (trace: PatchTrace): boolean => trace.status === "settled" && trace.balance > 0

export const isOddsClipped = (trace: PatchTrace): boolean => trace.status === "clipped"

export const isOddsKo = (trace: PatchTrace): boolean =>
  trace.status === "settled" && trace.balance <= 0 && (trace.points.at(-1) ?? 0) <= 0

export const isOddsTimeUp = (trace: PatchTrace): boolean =>
  trace.status === "settled" && trace.balance <= 0 && (trace.points.at(-1) ?? 0) > 0

export const isOddsLoss = (trace: PatchTrace): boolean => trace.status === "settled" && trace.balance <= 0

export const OddsTotalBranchUnits = 720

export const OddsMaxHp = 24

export const OddsStrBonus = 3

export interface OddsSummary {
  readonly winRate: number
  readonly winUnits: number
  readonly totalUnits: number
  readonly lossUnits: number
  readonly koUnits: number
  readonly timeUpUnits: number
  readonly clippedUnits: number
  readonly critUnits: number
  readonly hitUnits: number
  readonly missUnits: number
  readonly fumbleUnits: number
}

export const oddsRollCategory = (trace: PatchTrace): "fumble" | "miss" | "hit" | "crit" => {
  const atk = trace.rolls?.[0]

  if (atk !== undefined) {
    if (atk === 1) {
      return "fumble"
    }

    if (atk === 20) {
      return "crit"
    }

    return atk >= 10 ? "hit" : "miss"
  }

  const first = trace.log[0] ?? ""

  if (first === "NAT 1") {
    return "fumble"
  }

  if (first === "CRIT!") {
    return "crit"
  }

  return first === "HIT" ? "hit" : "miss"
}

export const oddsTraceWeight = (trace: PatchTrace, handler: HandlerKind, branchMode: BranchMode = "all"): number => {
  if (handler !== "branchAll" || branchMode === "astar") {
    return 1
  }

  const category = oddsRollCategory(trace)

  if (category === "crit") {
    return 1
  }

  if (category === "hit") {
    return 6
  }

  return 36
}

export const formatOddsRoll = (trace: PatchTrace): string => {
  const [atk, d1, d2] = trace.rolls ?? []

  if (atk === undefined) {
    return trace.log.join(" → ")
  }

  if (atk === 1) {
    return "d20=1 NAT 1"
  }

  if (atk === 20 && d1 !== undefined && d2 !== undefined) {
    const total = d1 + d2 + OddsStrBonus

    return `d20=20 CRIT! [${d1}+${d2}]+${OddsStrBonus}=${total}`
  }

  if (atk >= 10 && d1 !== undefined) {
    const total = d1 + OddsStrBonus

    return `d20=${atk} HIT [${d1}]+${OddsStrBonus}=${total}`
  }

  return `d20=${atk} MISS`
}

export const summarizeOdds = (
  traces: readonly PatchTrace[],
  handler: HandlerKind,
  branchMode: BranchMode = "all"
): OddsSummary => {
  let winUnits = 0
  let koUnits = 0
  let timeUpUnits = 0
  let clippedUnits = 0
  let critUnits = 0
  let hitUnits = 0
  let missUnits = 0
  let fumbleUnits = 0

  for (const trace of traces) {
    const weight = oddsTraceWeight(trace, handler, branchMode)
    const category = oddsRollCategory(trace)

    if (category === "crit") {
      critUnits += weight
    } else if (category === "hit") {
      hitUnits += weight
    } else if (category === "fumble") {
      fumbleUnits += weight
    } else {
      missUnits += weight
    }

    if (trace.status === "clipped") {
      clippedUnits += weight
    } else if (trace.status === "settled") {
      if (isOddsWin(trace)) {
        winUnits += weight
      } else if (isOddsTimeUp(trace)) {
        timeUpUnits += weight
      } else {
        koUnits += weight
      }
    }
  }

  const lossUnits = koUnits + timeUpUnits
  const totalUnits = handler === "branchAll" && branchMode === "all" ? OddsTotalBranchUnits : traces.length
  const winRate = totalUnits === 0 ? 0 : (winUnits / totalUnits) * 100

  return {
    winRate,
    winUnits,
    totalUnits,
    lossUnits,
    koUnits,
    timeUpUnits,
    clippedUnits,
    critUnits,
    hitUnits,
    missUnits,
    fumbleUnits,
  }
}

export const isColorValid = (trace: PatchTrace): boolean => trace.status === "settled" && trace.balance > 0

export const isColorConflict = (trace: PatchTrace): boolean => trace.status === "settled" && trace.balance <= 0

export const isColorClipped = (trace: PatchTrace): boolean => trace.status === "clipped"

export interface ColorTraceState {
  readonly regs: Readonly<Partial<Record<ColorNodeId, RegColor>>>
  readonly assignedCount: number
  readonly conflictNode: ColorNodeId | null
  readonly conflictReg: RegColor | null
  readonly conflictNeighbors: readonly ColorNodeId[]
}

const isRegColor = (value: string): value is RegColor => value === "R1" || value === "R2" || value === "R3"

const ColorNodeSet: ReadonlySet<string> = new Set(ColorNodeOrder)

const isColorNodeId = (value: string): value is ColorNodeId => ColorNodeSet.has(value)

export const parseColorTrace = (trace: PatchTrace): ColorTraceState => {
  const regs: Partial<Record<ColorNodeId, RegColor>> = { a: "R1" }
  let conflictNode: ColorNodeId | null = null
  let conflictReg: RegColor | null = null

  for (const entry of trace.log) {
    const clashIdx = entry.indexOf("!=")

    if (clashIdx !== -1) {
      const node = entry.slice(0, clashIdx)
      const reg = entry.slice(clashIdx + 2)

      if (isColorNodeId(node) && isRegColor(reg)) {
        conflictNode = node
        conflictReg = reg
      }

      continue
    }

    const eqIdx = entry.indexOf("=")

    if (eqIdx !== -1) {
      const node = entry.slice(0, eqIdx)
      const reg = entry.slice(eqIdx + 1)

      if (isColorNodeId(node) && isRegColor(reg)) {
        regs[node] = reg
      }
    }
  }

  const conflictNeighbors: ColorNodeId[] = []

  if (conflictNode !== null && conflictReg !== null) {
    for (const nb of ColorAdjacency[conflictNode]) {
      if (regs[nb] === conflictReg) {
        conflictNeighbors.push(nb)
      }
    }
  }

  return {
    regs,
    assignedCount: Object.keys(regs).length,
    conflictNode,
    conflictReg,
    conflictNeighbors,
  }
}

export const peakTraceOf = (traces: readonly PatchTrace[]): PatchTrace | undefined => {
  let best: PatchTrace | undefined

  for (const trace of traces) {
    if (trace.status === "settled" && (best === undefined || trace.balance > best.balance)) {
      best = trace
    }
  }

  return best
}

export const meanBalanceOf = (traces: readonly PatchTrace[]): number | undefined => {
  let sum = 0
  let count = 0

  for (const trace of traces) {
    if (trace.status === "settled") {
      sum += trace.balance
      count += 1
    }
  }

  return count === 0 ? undefined : Math.round(sum / count)
}

export const formatBudgetValue = (programId: ProgramId, value: number): string => {
  const { unit } = programSpecs[programId]

  if (unit === "$") {
    return value < 0 ? `-$${Math.abs(value)}` : `$${value}`
  }

  if (unit === "⚡") {
    return `${value}⚡`
  }

  return `${value} ${unit}`
}

export const expansionLabel = (expansions: number): string =>
  `${expansions} ${expansions === 1 ? "EXPANSION" : "EXPANSIONS"}`

export const searchCounts = (run: PatchRun): string => {
  const { forks, expansions } = run.result

  return `${forks} ${forks === 1 ? "FORK" : "FORKS"} · ${expansionLabel(expansions)}`
}

export const searchOutcome = (run: PatchRun): string => {
  const { programId } = run.request
  const last = run.result.traces.at(-1)

  if (programId === "race") {
    if (last === undefined || !isRaceOversell(last)) {
      return "NO DOUBLE-SPEND"
    }

    const status = last.status === "clipped" ? "CLIPPED" : "DOUBLE-SPEND"

    return `${status} ${formatBudgetValue(programId, last.balance)}`
  }

  if (last === undefined || last.status !== "settled" || last.balance <= 0) {
    return "NO GOAL"
  }

  return `${programId === "odds" ? "SLAIN" : "BEST"} ${formatBudgetValue(programId, last.balance)}`
}

export const formatTracePath = (log: readonly string[]): string => (log.length === 0 ? "—" : log.join(" → "))

const singleBiasLabels: Readonly<Record<ProgramId, Readonly<Record<SingleBias, string>>>> = {
  maze: { step: "step-by-step", first: "first-exit", random: "random", low: "south-first", high: "east-first" },
  race: { step: "step-by-step", first: "A-first", random: "random", low: "A-first", high: "B-first" },
  odds: { step: "step-by-step", first: "nat-1", random: "random", low: "nat-1", high: "nat-20" },
  color: { step: "step-by-step", first: "R1-first", random: "random", low: "R1-first", high: "R3-first" },
}

export const singleBiasLabel = (programId: ProgramId, bias: SingleBias): string => singleBiasLabels[programId][bias]

const branchModeLabels: Readonly<Record<ProgramId, string>> = {
  maze: "Every Nav.pick maze corridor",
  race: "Every Sched.next interleaving",
  odds: "Every 5e / d20 + d6 encounter",
  color: "Every Color.pick register assignment",
}

const searchModeLabels: Readonly<Record<ProgramId, string>> = {
  maze: "A* · least energy spent",
  race: "Best-first · double-spend",
  odds: "Best-first · highest rolls",
  color: "A* · lowest register cost",
}

const monteModeLabels: Readonly<Record<ProgramId, string>> = {
  maze: "seeded random maze walks",
  race: "seeded random schedules",
  odds: "seeded random 5e / d20 encounters",
  color: "seeded random graph colorings",
}

const singleModeLabels: Readonly<Record<ProgramId, string>> = {
  maze: "maze walk",
  race: "schedule",
  odds: "strike",
  color: "coloring",
}

export const handlerModeSummary = (options: {
  readonly programId: ProgramId
  readonly handler: HandlerKind
  readonly branchMode?: BranchMode | undefined
  readonly samples: number
  readonly singleBias: SingleBias
}): string => {
  if (options.handler === "branchAll") {
    return options.branchMode === "astar" ? searchModeLabels[options.programId] : branchModeLabels[options.programId]
  }

  if (options.handler === "monteCarlo") {
    return `${options.samples} ${monteModeLabels[options.programId]}`
  }

  return `1 ${singleBiasLabel(options.programId, options.singleBias)} ${singleModeLabels[options.programId]}`
}

const formatPipelineFooter = (options: {
  readonly handlerExpr: string
  readonly fnName: string
  readonly budgetLimit: number
  readonly capActive: boolean
  readonly traceScope: boolean
}): readonly string[] => {
  const traceCall = options.traceScope ? ".use(trace())" : ""

  if (options.capActive) {
    return [
      `Fx.use(${options.handlerExpr})`,
      `  .use(budgetCap(${options.budgetLimit}))${traceCall}.run(${options.fnName})`,
    ]
  }

  return [`Fx.use(${options.handlerExpr})`, `  ${traceCall}.run(${options.fnName})`]
}

const formatCapHandlerSnippet = (
  spec: ProgramSpec,
  options: {
    readonly budgetLimit: number
    readonly samples: number
    readonly branchMode?: BranchMode | undefined
    readonly singleBias: SingleBias
    readonly stepDepth: number
    readonly capActive: boolean
    readonly traceScope: boolean
    readonly activeHandler: HandlerKind | null | undefined
    readonly wiringStatus: ResolvedPatch["status"] | undefined
  }
): string => {
  const metric = spec.metricVar

  const body = [
    "function budgetCap(limit: number) {",
    `  return Fx.handler(${spec.effectName}, {`,
    "    return: (value) => value,",
    "",
    `    ${spec.recordMethod}: (ev, ${metric}, k) => {`,
    `      if (${metric} < limit) {`,
    '        k.abort("budget_cap")',
    `        return clipped(ev, ${metric})`,
    "      }",
    "",
    "      return k.resume()",
    "    },",
    "  })",
    "}",
    "",
  ]

  if (options.activeHandler === null) {
    const traceCall = options.traceScope ? ".use(trace())" : ""

    const standbyCall =
      options.wiringStatus === "dangling-thru"
        ? `Fx.use(budgetCap(${options.budgetLimit}))${traceCall}`
        : `unpatched(${spec.fnName})`

    return [...body, standbyCall].join("\n")
  }

  const handlerExpr = handlerCallName(options.activeHandler ?? "branchAll", options)

  return [
    ...body,
    ...formatPipelineFooter({
      handlerExpr,
      fnName: spec.fnName,
      budgetLimit: options.budgetLimit,
      capActive: options.capActive,
      traceScope: options.traceScope,
    }),
  ].join("\n")
}

const searchScoringLines: Readonly<Record<ProgramId, readonly string[]>> = {
  maze: ["    const g = spent() + choice.cost", '    const h = manhattan(choice.to, "D4") * 5', "    const f = g + h"],
  color: ["    const g = spent() + regCost[choice]", "    const h = remainingNodes() * 3", "    const f = g + h"],
  race: [
    "    const op = nextTxOp(choice)",
    "    const rank = { read: 0, check: 1, write: 2 }",
    "    const f = rank[op] - state.log.length * 3",
  ],
  odds: ["    const f = choices.length - choice"],
}

export const formatAStarHandlerSnippet = (
  spec: ProgramSpec,
  budgetLimit: number,
  capActive: boolean,
  traceScope: boolean
): string => {
  const forks =
    spec.id === "odds"
      ? ["  d20: (k) => enqueue(d20Sides, k),", "  d6: (k) => enqueue(d6Sides, k),"]
      : [`  ${spec.forkMethod}: enqueue,`]

  const observer = spec.id === "color" ? "observePaint" : "primaryObserve"
  const cap = capActive ? `  .use(budgetCap(${budgetLimit}))` : ""
  const trace = traceScope ? ".use(trace())" : ""

  return [
    "const frontier = Fx.shared([])",
    "function enqueue(choices, k) {",
    "  const state = save()",
    "  for (const choice of choices) {",
    ...searchScoringLines[spec.id],
    "    pushCandidate({ f, k, choice, state })",
    "  }",
    "  return []",
    "}",
    `const aStar = Fx.handler(${spec.effectName}, {`,
    "  return: (result) => [toTrace(result)],",
    ...forks,
    `  ${spec.recordMethod}: ${observer},`,
    "})",
    "const traces = Fx.use(aStar)",
    ...(capActive ? [cap + trace] : []),
    `  ${capActive ? "" : trace}.run(${spec.fnName})`,
    "while (frontier.value.length) {",
    "  const { k, choice, state } = popMin()",
    "  restore(state, choice)",
    "  const [trace] = k.resume(choice)",
    "  if (trace) traces.push(trace)",
    "  if (trace && isGoal(trace)) break",
    "}",
  ].join("\n")
}

const formatBranchHandlerSnippet = (
  spec: ProgramSpec,
  budgetLimit: number,
  capActive: boolean,
  traceScope: boolean
): string => {
  const metric = spec.metricVar

  const footer = formatPipelineFooter({
    handlerExpr: "branchAll",
    fnName: spec.fnName,
    budgetLimit,
    capActive,
    traceScope,
  })

  if (spec.id === "odds") {
    return [
      "const forkAll = (sides, k) => {",
      "  const traces = []",
      "",
      "  for (const side of sides) {",
      "    traces.push(...k.resume(side))",
      "  }",
      "",
      "  return traces",
      "}",
      "",
      "const branchAll = Fx.collector(Dice, {",
      "  return: (result) => [toTrace(result)],",
      "",
      "  d20: (k) => forkAll(d20Sides, k),",
      "  d6: (k) => forkAll(d6Sides, k),",
      "",
      "  log: (ev, heroHp, k) => k.resume(),",
      "})",
      "",
      ...footer,
    ].join("\n")
  }

  return [
    `const branchAll = Fx.collector(${spec.effectName}, {`,
    "  return: (result) => [toTrace(result)],",
    "",
    `  ${spec.forkMethod}: (choices, k) => {`,
    "    const traces = []",
    "",
    "    for (const choice of choices) {",
    "      traces.push(...k.resume(choice))",
    "    }",
    "",
    "    return traces",
    "  },",
    "",
    `  ${spec.recordMethod}: (ev, ${metric}, k) => k.resume(),`,
    "})",
    "",
    ...footer,
  ].join("\n")
}

const formatMonteCarloHandlerSnippet = (
  spec: ProgramSpec,
  samples: number,
  budgetLimit: number,
  capActive: boolean,
  traceScope: boolean
): string => {
  const metric = spec.metricVar

  const footer = formatPipelineFooter({
    handlerExpr: `monteCarlo(${samples})`,
    fnName: spec.fnName,
    budgetLimit,
    capActive,
    traceScope,
  })

  if (spec.id === "odds") {
    return [
      "function monteCarlo(samples: number) {",
      "  let first = true",
      "",
      "  const sample = (sides, k) => {",
      "    const draw = () => pickRandom(sides)",
      "    if (!first) return k.resume(draw())",
      "",
      "    first = false",
      "    const traces = []",
      "",
      "    for (let i = 0; i < samples; i++) {",
      "      traces.push(...k.resume(draw()))",
      "    }",
      "",
      "    return traces",
      "  }",
      "",
      "  return Fx.collector(Dice, {",
      "    return: (result) => [toTrace(result)],",
      "    d20: (k) => sample(d20Sides, k),",
      "    d6: (k) => sample(d6Sides, k),",
      "    log: (ev, heroHp, k) => k.resume(),",
      "  })",
      "}",
      "",
      ...footer,
    ].join("\n")
  }

  return [
    "function monteCarlo(samples: number) {",
    "  let first = true",
    "",
    `  return Fx.collector(${spec.effectName}, {`,
    "    return: (result) => [toTrace(result)],",
    "",
    `    ${spec.forkMethod}: (choices, k) => {`,
    "      const draw = () => pickRandom(choices)",
    "      if (!first) return k.resume(draw())",
    "",
    "      first = false",
    "      const traces = []",
    "",
    "      for (let i = 0; i < samples; i++) {",
    "        traces.push(...k.resume(draw()))",
    "      }",
    "",
    "      return traces",
    "    },",
    "",
    `    ${spec.recordMethod}: (ev, ${metric}, k) => k.resume(),`,
    "  })",
    "}",
    "",
    ...footer,
  ].join("\n")
}

const formatSingleStepHandlerSnippet = (
  spec: ProgramSpec,
  stepDepth: number,
  budgetLimit: number,
  capActive: boolean,
  traceScope: boolean
): string => {
  const metric = spec.metricVar

  const footer = formatPipelineFooter({
    handlerExpr: singleHandlerCall("step", stepDepth),
    fnName: spec.fnName,
    budgetLimit,
    capActive,
    traceScope,
  })

  if (spec.id === "odds") {
    return [
      "function singleStep(picked: number[]) {",
      "  let step = 0",
      "",
      "  const next = (sides, k) => {",
      "    const idx = picked[step++]",
      "    if (idx === undefined) {",
      '      k.abort("await_choice")',
      "      return [pausedTrace(sides)]",
      "    }",
      "    return k.resume(sides[idx])",
      "  }",
      "",
      "  return Fx.collector(Dice, {",
      "    return: (result) => [toTrace(result)],",
      "    d20: (k) => next(d20Sides, k),",
      "    d6: (k) => next(d6Sides, k),",
      "    log: (ev, heroHp, k) => k.resume(),",
      "  })",
      "}",
      "",
      ...footer,
    ].join("\n")
  }

  return [
    "function singleStep(picked: number[]) {",
    "  let step = 0",
    "",
    `  return Fx.collector(${spec.effectName}, {`,
    "    return: (result) => [toTrace(result)],",
    "",
    `    ${spec.forkMethod}: (choices, k) => {`,
    "      const idx = picked[step++]",
    "",
    "      if (idx === undefined) {",
    '        k.abort("await_choice")',
    "        return [pausedTrace(choices)]",
    "      }",
    "",
    "      return k.resume(choices[idx])",
    "    },",
    "",
    `    ${spec.recordMethod}: (ev, ${metric}, k) => k.resume(),`,
    "  })",
    "}",
    "",
    ...footer,
  ].join("\n")
}

const formatSingleRunHandlerSnippet = (
  spec: ProgramSpec,
  singleBias: SingleBias,
  stepDepth: number,
  budgetLimit: number,
  capActive: boolean,
  traceScope: boolean
): string => {
  const policyArg = singlePolicyArg(singleBias)

  if (policyArg === "step") {
    return formatSingleStepHandlerSnippet(spec, stepDepth, budgetLimit, capActive, traceScope)
  }

  const metric = spec.metricVar

  const footer = formatPipelineFooter({
    handlerExpr: `singleRun("${policyArg}")`,
    fnName: spec.fnName,
    budgetLimit,
    capActive,
    traceScope,
  })

  if (spec.id === "odds") {
    return [
      'type Mode = "first" | "random"',
      "",
      "const singleRun = (mode: Mode) => {",
      "  const pick = (sides, k) => {",
      '    const roll = mode === "random"',
      "      ? pickRandom(sides)",
      "      : sides[0]",
      "",
      "    return k.resume(roll)",
      "  }",
      "",
      "  return Fx.collector(Dice, {",
      "    return: (result) => [toTrace(result)],",
      "    d20: (k) => pick(d20Sides, k),",
      "    d6: (k) => pick(d6Sides, k),",
      "    log: (ev, heroHp, k) => k.resume(),",
      "  })",
      "}",
      "",
      ...footer,
    ].join("\n")
  }

  return [
    'type Mode = "first" | "random"',
    "",
    "const singleRun = (mode: Mode) =>",
    `  Fx.collector(${spec.effectName}, {`,
    "    return: (result) => [toTrace(result)],",
    "",
    `    ${spec.forkMethod}: (choices, k) => {`,
    '      const choice = mode === "random"',
    "        ? pickRandom(choices)",
    "        : choices[0]",
    "",
    "      return k.resume(choice)",
    "    },",
    "",
    `    ${spec.recordMethod}: (ev, ${metric}, k) => k.resume(),`,
    "  })",
    "",
    ...footer,
  ].join("\n")
}

const hostServices = {
  maze: ["MazeMap", "maze"],
  race: ["TaskQueue", "queue"],
  odds: ["CombatLog", "combat"],
  color: ["RegisterFile", "regs"],
} as const

export const formatHostSnippet = (options: HandlerExpressionInput & { readonly hostStyle: HostStyle }): string => {
  const resolved = resolvePatch(options.wiring)
  const { fnName } = programSpecs[options.programId]

  if (resolved.status !== "patched") {
    const output = resolved.status === "dangling-thru" ? "THRU" : "OUT"

    return `// ${fnName} is on standby.
// Connect ${output} to a handler to run the patch.`
  }

  const [service, instance] = hostServices[options.programId]
  const method = resolved.handler === "branchAll" && options.branchMode === "astar" ? "aStar" : resolved.handler
  const params: string[] = []
  const values: string[] = []

  if (method === "monteCarlo") {
    params.push("samples: number")
    values.push(String(options.samples))
  } else if (method === "singleRun") {
    params.push("mode: string")
    values.push(`"${options.singleBias ?? "step"}"`)
  }

  if (resolved.middleware === "budgetCap") {
    params.push("budgetCap: number")
    values.push(String(options.budgetLimit))
  }

  const signature = `${method}(${params.join(", ")}):`
  const call = `${instance}.${method}(${values.join(", ")})`
  const guest = `declare function ${fnName}(): Promise<number>`

  const serviceType = (result: string) => {
    const line = `  ${signature} ${result}`

    return [`interface ${service} {`, ...(line.length <= 54 ? [line] : [`  ${signature}`, `    ${result}`]), "}"]
  }

  if (options.hostStyle === "plain") {
    return [
      'import { ForkScript, Host } from "forkscript"',
      "",
      ...serviceType("Promise<number>"),
      "",
      guest,
      "",
      `export async function run(${instance}: ${service}) {`,
      "  const globals = () => ({",
      `    ${fnName}: Host.fn(() =>`,
      `      ${call}`,
      "    ),",
      "  })",
      "",
      "  const runtime = ForkScript.make({ globals })",
      `  return await runtime.run(() => ${fnName}())`,
      "}",
    ].join("\n")
  }

  return [
    'import { Context, type Effect } from "effect"',
    'import { ForkScript, Host } from "forkscript/effect"',
    "",
    ...serviceType("Effect.Effect<number>"),
    `export const ${service} =`,
    `  Context.Service<${service}>("${service}")`,
    "",
    `const hostCall = ${service}.use(${instance} =>`,
    `  ${call}`,
    ")",
    "",
    guest,
    "const globals = () => ({",
    `  ${fnName}: Host.fn(() => hostCall),`,
    "})",
    "const runtime = ForkScript.make({ globals })",
    `// Effect<Result, never, ${service}>`,
    "// Interrupt the fiber to cancel the host call.",
    `export const task = runtime.run(() => ${fnName}())`,
  ].join("\n")
}

export const formatHandlerSnippet = (
  tab: Exclude<CodeScreenTab, "code" | "host">,
  _template: string,
  options: {
    readonly programId: ProgramId
    readonly budgetLimit: number
    readonly samples: number
    readonly branchMode?: BranchMode | undefined
    readonly singleBias: SingleBias
    readonly stepDepth?: number
    readonly capActive?: boolean
    readonly traceScope?: boolean
    readonly activeHandler?: HandlerKind | null
    readonly wiringStatus?: ResolvedPatch["status"]
  }
): string => {
  const spec = programSpecs[options.programId]
  const capActive = options.capActive === true
  const traceScope = options.traceScope === true
  const stepDepth = options.stepDepth ?? 0

  if (tab === "cap") {
    return formatCapHandlerSnippet(spec, {
      budgetLimit: options.budgetLimit,
      samples: options.samples,
      branchMode: options.branchMode,
      singleBias: options.singleBias,
      stepDepth,
      capActive,
      traceScope,
      activeHandler: options.activeHandler,
      wiringStatus: options.wiringStatus,
    })
  }

  if (tab === "branch") {
    if (options.branchMode === "astar") {
      return formatAStarHandlerSnippet(spec, options.budgetLimit, capActive, traceScope)
    }

    return formatBranchHandlerSnippet(spec, options.budgetLimit, capActive, traceScope)
  }

  if (tab === "mc") {
    return formatMonteCarloHandlerSnippet(spec, options.samples, options.budgetLimit, capActive, traceScope)
  }

  return formatSingleRunHandlerSnippet(spec, options.singleBias, stepDepth, options.budgetLimit, capActive, traceScope)
}
