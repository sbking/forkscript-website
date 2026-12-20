import type {
  WebMcpJsonSchema,
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Result, Schema } from "effect"

import { WorkIdSchema, workById, works } from "#domain/catalog"
import type { HandlerKind, PatchRun, PatchRunRequest } from "#domain/patchbay"
import {
  branchModes,
  BranchModeSchema,
  codeScreenTabs,
  CodeScreenTabSchema,
  HostStyleSchema,
  hostStyles,
  handlerModeSummary,
  HandlerKindSchema,
  isAStar,
  isColorClipped,
  isColorConflict,
  isColorValid,
  isMazeReached,
  isRaceFloorClip,
  isRaceOversell,
  isRaceSafe,
  MaxBudgetLimit,
  MaxSamples,
  meanBalanceOf,
  MinBudgetLimit,
  MinSamples,
  PatchRunSchema,
  PatchWiringSchema,
  peakTraceOf,
  programIds,
  ProgramIdSchema,
  programSpecs,
  resolvePatch,
  SingleBiasSchema,
  summarizeOdds,
} from "#domain/patchbay"

import type { AppMessageType } from "../app-message.ts"
import { AppMessage, ViewportModeSchema } from "../app-message.ts"

export const RackAgentStateSchema = Schema.Struct({
  onRack: Schema.Boolean,
  viewportMode: ViewportModeSchema,
  programId: ProgramIdSchema,
  codeTab: CodeScreenTabSchema,
  hostStyle: HostStyleSchema,
  guideOpen: Schema.Boolean,
  mobileCodeOpen: Schema.Boolean,
  audioEnabled: Schema.Boolean,
  wiring: PatchWiringSchema,
  budgetLimit: Schema.Int,
  samples: Schema.Int,
  seed: Schema.Int,
  branchMode: BranchModeSchema,
  singleBias: SingleBiasSchema,
  stepChoices: Schema.optional(Schema.Array(Schema.Int)),
  traceScope: Schema.Boolean,
  pendingCartridge: Schema.NullOr(WorkIdSchema),
  run: Schema.NullOr(PatchRunSchema),
  failure: Schema.NullOr(Schema.String),
  settled: Schema.Boolean,
})

export type RackAgentState = typeof RackAgentStateSchema.Type

export interface RackAgentPort {
  readonly current: () => RackAgentState
  readonly dispatch: (messages: readonly AppMessageType[]) => Effect.Effect<RackAgentState>
}

export const RackAgentToolNames = [
  "forkscript_rack_get_state",
  "forkscript_rack_select_program",
  "forkscript_rack_repatch",
  "forkscript_rack_set_controls",
  "forkscript_rack_show_code_tab",
  "forkscript_rack_toggle_guide",
  "forkscript_rack_launch_cartridge",
] as const

const sameStepChoices = (left: readonly number[] | undefined, right: readonly number[] | undefined): boolean => {
  const a = left ?? []
  const b = right ?? []

  if (a.length !== b.length) {
    return false
  }

  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false
    }
  }

  return true
}

const sameRequest = (left: PatchRunRequest, right: PatchRunRequest): boolean =>
  left.programId === right.programId &&
  left.handler === right.handler &&
  left.middleware === right.middleware &&
  left.budgetLimit === right.budgetLimit &&
  left.samples === right.samples &&
  left.seed === right.seed &&
  (left.branchMode ?? "all") === (right.branchMode ?? "all") &&
  left.singleBias === right.singleBias &&
  sameStepChoices(left.stepChoices, right.stepChoices) &&
  (left.traceScope ?? true) === (right.traceScope ?? true)

export interface ExecutionView {
  readonly expected: PatchRunRequest | undefined
  readonly value: PatchRun | null
  readonly failure: string | null
  readonly waiting: boolean
}

export const isExecutionSettled = (view: ExecutionView): boolean => {
  if (view.expected === undefined) {
    return true
  }

  if (view.waiting) {
    return false
  }

  if (view.failure !== null) {
    return true
  }

  return view.value !== null && sameRequest(view.value.request, view.expected)
}

const programLabelOf = (programId: RackAgentState["programId"]): string =>
  `${programSpecs[programId].code} ${programSpecs[programId].label}`

const patchOf = (state: RackAgentState) => {
  const resolved = resolvePatch(state.wiring)
  const cables = { orange: state.wiring.orange, cyan: state.wiring.cyan }

  if (resolved.status === "patched") {
    return {
      status: resolved.status,
      handler: resolved.handler,
      budgetCap: resolved.middleware === "budgetCap",
      cables,
    }
  }

  return {
    status: resolved.status,
    handler: null,
    budgetCap: state.wiring.orange === "cap-in",
    reason: resolved.reason,
    cables,
  }
}

const programExecutionMetrics = (request: PatchRunRequest, result: PatchRun["result"]) => {
  const { traces } = result
  const isMaze = request.programId === "maze"
  const isRace = request.programId === "race"
  const isOdds = request.programId === "odds"
  const isColor = request.programId === "color"
  const oddsStats = isOdds && !isAStar(request) ? summarizeOdds(traces, request.handler) : null

  return {
    mazeReached: isMaze ? traces.filter(isMazeReached).length : 0,
    raceOversells: isRace ? traces.filter(isRaceOversell).length : 0,
    raceFloorClips: isRace ? traces.filter(isRaceFloorClip).length : 0,
    raceSafe: isRace ? traces.filter(isRaceSafe).length : 0,
    oddsWinRate: oddsStats === null ? null : Math.round(oddsStats.winRate * 10) / 10,
    colorValid: isColor ? traces.filter(isColorValid).length : 0,
    colorConflicts: isColor ? traces.filter(isColorConflict).length : 0,
    colorClipped: isColor ? traces.filter(isColorClipped).length : 0,
  }
}

const executionOf = (state: RackAgentState) => {
  if (state.run === null) {
    return { status: state.failure === null ? "idle" : "failed", failure: state.failure, settled: state.settled }
  }

  const { request, result, elapsedMs } = state.run
  const balances = result.traces.map((trace) => trace.balance)
  const best = peakTraceOf(result.traces)
  const metrics = programExecutionMetrics(request, result)

  return {
    status: state.failure === null ? "ran" : "failed",
    failure: state.failure,
    settled: state.settled,
    programId: request.programId,
    handler: request.handler,
    mode: handlerModeSummary(request),
    budgetCap: request.middleware === "budgetCap",
    budgetLimit: request.budgetLimit,
    samples: request.samples,
    seed: request.seed,
    branchMode: request.branchMode ?? "all",
    singleBias: request.singleBias,
    stepChoices: request.stepChoices ?? [],
    pendingStep: result.pendingStep ?? null,
    traceScope: request.traceScope ?? true,
    scopeFrames: result.scopeFrames?.length ?? 0,
    traces: result.traces.length,
    settledCount: result.settledCount,
    clippedCount: result.clippedCount,
    prunedByBudgetCap: request.middleware === "budgetCap" ? result.clippedCount : 0,
    mazeReached: metrics.mazeReached,
    raceOversells: metrics.raceOversells,
    raceFloorClips: metrics.raceFloorClips,
    raceSafe: metrics.raceSafe,
    oddsWinRate: metrics.oddsWinRate,
    colorValid: metrics.colorValid,
    colorConflicts: metrics.colorConflicts,
    colorClipped: metrics.colorClipped,
    forks: result.forks,
    expansions: result.expansions,
    setupRuns: result.setupRuns,
    cleanupRuns: result.cleanupRuns,
    peakBalance: balances.length === 0 ? null : Math.max(...balances),
    bestBalance: best?.balance ?? null,
    meanSettledBalance: meanBalanceOf(result.traces) ?? null,
    unit: programSpecs[request.programId].unit,
    elapsedMs: Math.round(elapsedMs),
  }
}

export const rackStateOf = (state: RackAgentState) => ({
  route: state.onRack ? "rack" : "not-found",
  viewport: state.viewportMode,
  program: { id: state.programId, label: programLabelOf(state.programId) },
  programs: programIds.map((id) => ({ id, label: programLabelOf(id) })),
  patch: patchOf(state),
  controls: {
    budgetLimit: state.budgetLimit,
    budgetLimitRange: { min: MinBudgetLimit, max: MaxBudgetLimit },
    samples: state.samples,
    samplesRange: { min: MinSamples, max: MaxSamples },
    branchMode: state.branchMode,
    singleBias: state.singleBias,
    stepChoices: state.stepChoices ?? [],
    traceScope: state.traceScope,
    seed: state.seed,
  },
  codeTab: state.codeTab,
  hostStyle: state.hostStyle,
  codeTabs: codeScreenTabs,
  guideOpen: state.guideOpen,
  mobileCodeOpen: state.mobileCodeOpen,
  audioEnabled: state.audioEnabled,
  execution: executionOf(state),
  pendingCartridge: state.pendingCartridge,
  cartridges: works.map((work) => ({ id: work.id, slot: work.slot, name: work.name, path: work.path })),
})

const SelectProgramInput = Schema.Struct({ programId: ProgramIdSchema })

const RepatchInput = Schema.Struct({
  handler: Schema.optional(HandlerKindSchema),
  budgetCap: Schema.optional(Schema.Boolean),
  reset: Schema.optional(Schema.Boolean),
})

const ControlsInput = Schema.Struct({
  budgetLimit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: MinBudgetLimit, maximum: MaxBudgetLimit }))
  ),
  samples: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: MinSamples, maximum: MaxSamples }))),
  branchMode: Schema.optional(BranchModeSchema),
  singleBias: Schema.optional(SingleBiasSchema),
  stepChoice: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: 32 }))),
  rewindStep: Schema.optional(Schema.Boolean),
  restartStep: Schema.optional(Schema.Boolean),
  reseed: Schema.optional(Schema.Boolean),
  rerollSingle: Schema.optional(Schema.Boolean),
  traceScope: Schema.optional(Schema.Boolean),
})

const CodeTabInput = Schema.Struct({ tab: CodeScreenTabSchema, hostStyle: Schema.optional(HostStyleSchema) })

const GuideInput = Schema.Struct({ open: Schema.optional(Schema.Boolean) })

const LaunchInput = Schema.Struct({ workId: WorkIdSchema })

const strictInput = { onExcessProperty: "error" } as const

const decodeSelectProgram = Schema.decodeUnknownResult(SelectProgramInput, strictInput)

const decodeRepatch = Schema.decodeUnknownResult(RepatchInput, strictInput)

const decodeControls = Schema.decodeUnknownResult(ControlsInput, strictInput)

const decodeCodeTab = Schema.decodeUnknownResult(CodeTabInput, strictInput)

const decodeGuide = Schema.decodeUnknownResult(GuideInput, strictInput)

const decodeLaunch = Schema.decodeUnknownResult(LaunchInput, strictInput)

const runTool = (program: Effect.Effect<WebMcpToolResult>): Promise<WebMcpToolResult> => Effect.runPromise(program)

const invalidInput = (tool: string, message: string): WebMcpToolResult =>
  textResult(`Invalid input for ${tool}: ${message}`, true)

const stateResult = (summary: string, state: RackAgentState): WebMcpToolResult =>
  textResult({ summary, state: rackStateOf(state) })

const currentHandlerOf = (state: RackAgentState): HandlerKind => {
  const resolved = resolvePatch(state.wiring)

  return resolved.status === "patched" ? resolved.handler : "branchAll"
}

const controlMessagesOf = (input: typeof ControlsInput.Type, before: RackAgentState): AppMessageType[] => {
  const messages: AppMessageType[] = []
  let nextDepth = before.stepChoices?.length ?? 0

  if (input.budgetLimit !== undefined) {
    messages.push(AppMessage.ChangedBudgetLimit({ value: input.budgetLimit }))
  }

  if (input.samples !== undefined) {
    messages.push(AppMessage.ChangedSamples({ value: input.samples }))
  }

  if (input.branchMode !== undefined) {
    messages.push(AppMessage.SelectedBranchMode({ mode: input.branchMode }))
    nextDepth = 0
  }

  if (input.singleBias !== undefined) {
    messages.push(AppMessage.ToggledSingleBias({ bias: input.singleBias }))
    nextDepth = 0
  }

  if (input.restartStep === true) {
    messages.push(AppMessage.RestartedStep())
    nextDepth = 0
  }

  if (input.rewindStep === true) {
    messages.push(AppMessage.RewoundStep())
    nextDepth = Math.max(0, nextDepth - 1)
  }

  if (input.stepChoice !== undefined) {
    messages.push(AppMessage.ChoseStep({ choiceIndex: input.stepChoice, expectedDepth: nextDepth }))
  }

  if (input.reseed === true) {
    messages.push(AppMessage.ReseededMonteCarlo())
  }

  if (input.rerollSingle === true) {
    messages.push(AppMessage.RerolledSingleRun())
  }

  if (input.traceScope !== undefined) {
    messages.push(AppMessage.SetTraceScope({ enabled: input.traceScope }))
  }

  return messages
}

const handlerEnum: readonly HandlerKind[] = ["branchAll", "monteCarlo", "singleRun"]

const objectSchema = (
  properties: Readonly<Record<string, WebMcpJsonSchema>>,
  required: readonly string[]
): WebMcpJsonSchema => ({ type: "object", properties, required, additionalProperties: false })

const getStateTool = (port: RackAgentPort): WebMcpToolDefinition => ({
  name: "forkscript_rack_get_state",
  title: "Read the ForkScript patchbay",
  description:
    "Reads the selected program, patch cables, controls, code tab, guide, audio and ROM cartridges. VM results include fork points, expansions (resumed choices), settled and clipped traces, balances, exits, double-spends, guard aborts, safe schedules, valid colorings and conflicts. ODDS reports no win rate for A* because it stops at the first winning roll.",
  inputSchema: objectSchema({}, []),
  annotations: { readOnlyHint: true, idempotentHint: true },
  execute: (input: WebMcpToolInput) => {
    if (Array.isArray(input)) {
      return invalidInput("forkscript_rack_get_state", "Expected a JSON object.")
    }

    const excess = Object.keys(input)

    if (excess.length > 0) {
      return invalidInput("forkscript_rack_get_state", `Expected no excess property at ${JSON.stringify(excess)}`)
    }

    return textResult(rackStateOf(port.current()))
  },
})

const selectProgramTool = (port: RackAgentPort): WebMcpToolDefinition => ({
  name: "forkscript_rack_select_program",
  title: "Select a rack program",
  description:
    "Switches the rack to a preset program: maze (01 MAZE), race (02 RACE), odds (03 ODDS) or color (04 COLOR). The budget dial resets to that program's default and the VM re-runs.",
  inputSchema: objectSchema(
    { programId: { type: "string", enum: programIds, description: "maze, race, odds or color." } },
    ["programId"]
  ),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  execute: (input: WebMcpToolInput) =>
    runTool(
      Effect.gen(function* selectProgram() {
        const decoded = decodeSelectProgram(input)

        if (Result.isFailure(decoded)) {
          return invalidInput("forkscript_rack_select_program", decoded.failure.message)
        }

        const { programId } = decoded.success
        const state = yield* port.dispatch([AppMessage.SelectedProgram({ programId })])

        return stateResult(`Selected ${programLabelOf(programId)}.`, state)
      })
    ),
})

const repatchTool = (port: RackAgentPort): WebMcpToolDefinition => ({
  name: "forkscript_rack_repatch",
  title: "Repatch the rack cables",
  description:
    "Moves the patch cables. Give handler (branchAll, monteCarlo or singleRun) and/or budgetCap (true routes CODE OUT through the BUDGET CAP module first). Omitted fields keep the current patch. Pass reset: true alone to restore the default patch (BUDGET CAP into branchAll) and the program's default budget.",
  inputSchema: objectSchema(
    {
      handler: { type: "string", enum: handlerEnum, description: "Handler module to patch into." },
      budgetCap: { type: "boolean", description: "Whether BUDGET CAP middleware sits in the signal path." },
      reset: { type: "boolean", description: "Restore the default patch. Cannot be combined with other fields." },
    },
    []
  ),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  execute: (input: WebMcpToolInput) =>
    runTool(
      Effect.gen(function* repatchCables() {
        const decoded = decodeRepatch(input)

        if (Result.isFailure(decoded)) {
          return invalidInput("forkscript_rack_repatch", decoded.failure.message)
        }

        const { handler, budgetCap, reset } = decoded.success

        if (reset === true) {
          if (handler !== undefined || budgetCap !== undefined) {
            return invalidInput("forkscript_rack_repatch", "reset cannot be combined with handler or budgetCap.")
          }

          const state = yield* port.dispatch([AppMessage.ResetDefaultPatch()])

          return stateResult("Restored the default patch.", state)
        }

        if (handler === undefined && budgetCap === undefined) {
          return invalidInput("forkscript_rack_repatch", "give handler, budgetCap, or reset: true.")
        }

        const before = port.current()
        const nextHandler = handler ?? currentHandlerOf(before)
        const nextCap = budgetCap ?? before.wiring.orange === "cap-in"
        const state = yield* port.dispatch([AppMessage.AppliedAgentPatch({ handler: nextHandler, budgetCap: nextCap })])

        return stateResult(`Patched ${nextCap ? "BUDGET CAP → " : ""}${nextHandler}.`, state)
      })
    ),
})

const setControlsTool = (port: RackAgentPort): WebMcpToolDefinition => ({
  name: "forkscript_rack_set_controls",
  title: "Turn the rack dials",
  description: `Set one or more rack controls. budgetLimit (${MinBudgetLimit}–${MaxBudgetLimit}) sets the BUDGET CAP floor. samples (${MinSamples}–${MaxSamples}) sets the Monte Carlo count. branchMode patches BRANCH ALL and selects exhaustive search (all) or priority search (astar). singleBias patches SINGLE RUN in step, first, random, low or high mode. stepChoice picks a paused STEP choice. rewindStep and restartStep control STEP history. Set reseed or rerollSingle to true to resample. rerollSingle patches SINGLE RUN. traceScope toggles GHOST frames on the CRT.`,
  inputSchema: objectSchema(
    {
      budgetLimit: { type: "integer", minimum: MinBudgetLimit, maximum: MaxBudgetLimit },
      samples: { type: "integer", minimum: MinSamples, maximum: MaxSamples },
      branchMode: { type: "string", enum: branchModes },
      singleBias: { type: "string", enum: ["step", "first", "random", "low", "high"] },
      stepChoice: { type: "integer", minimum: -1, maximum: 32 },
      rewindStep: { type: "boolean" },
      restartStep: { type: "boolean" },
      reseed: { type: "boolean" },
      rerollSingle: { type: "boolean" },
      traceScope: { type: "boolean" },
    },
    []
  ),
  annotations: { readOnlyHint: false, destructiveHint: false },
  execute: (input: WebMcpToolInput) =>
    runTool(
      Effect.gen(function* setControls() {
        const decoded = decodeControls(input)

        if (Result.isFailure(decoded)) {
          return invalidInput("forkscript_rack_set_controls", decoded.failure.message)
        }

        const messages = controlMessagesOf(decoded.success, port.current())

        if (messages.length === 0) {
          return invalidInput(
            "forkscript_rack_set_controls",
            "give budgetLimit, samples, branchMode, singleBias, reseed: true, rerollSingle: true, or traceScope."
          )
        }

        const state = yield* port.dispatch(messages)

        return stateResult(`Applied ${messages.length} control change${messages.length === 1 ? "" : "s"}.`, state)
      })
    ),
})

const showCodeTabTool = (port: RackAgentPort): WebMcpToolDefinition => ({
  name: "forkscript_rack_show_code_tab",
  title: "Show a handler on the code screen",
  description:
    "Switches the recessed code screen to a tab: code (the program), cap (budgetCap middleware), branch (branchAll or aStar handler), mc (monteCarlo handler) single (singleRun handler), or host (Effect v4 or plain TypeScript). On a phone-sized layout this also opens the code panel.",
  inputSchema: objectSchema(
    {
      tab: { type: "string", enum: codeScreenTabs, description: "Program, handler, or host code." },
      hostStyle: { type: "string", enum: hostStyles, description: "Style for the host tab." },
    },
    ["tab"]
  ),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  execute: (input: WebMcpToolInput) =>
    runTool(
      Effect.gen(function* showCodeTab() {
        const decoded = decodeCodeTab(input)

        if (Result.isFailure(decoded)) {
          return invalidInput("forkscript_rack_show_code_tab", decoded.failure.message)
        }

        const { tab, hostStyle } = decoded.success
        const before = port.current()
        const messages: AppMessageType[] = [AppMessage.SelectedCodeTab({ tab })]

        if (tab === "host" && hostStyle !== undefined) {
          messages.push(AppMessage.SelectedHostStyle({ style: hostStyle }))
        }

        if (before.viewportMode === "mobile" && !before.mobileCodeOpen) {
          messages.push(AppMessage.ToggledMobileCode())
        }

        const state = yield* port.dispatch(messages)

        return stateResult(`Showing the ${tab} tab.`, state)
      })
    ),
})

const toggleGuideTool = (port: RackAgentPort): WebMcpToolDefinition => ({
  name: "forkscript_rack_toggle_guide",
  title: "Toggle the ? GUIDE overlay",
  description: "Turns the ? GUIDE overlay on or off. Pass open: true or false to set it; omit open to flip it.",
  inputSchema: objectSchema({ open: { type: "boolean" } }, []),
  annotations: { readOnlyHint: false, destructiveHint: false },
  execute: (input: WebMcpToolInput) =>
    runTool(
      Effect.gen(function* toggleGuide() {
        const decoded = decodeGuide(input)

        if (Result.isFailure(decoded)) {
          return invalidInput("forkscript_rack_toggle_guide", decoded.failure.message)
        }

        const before = port.current()
        const { open } = decoded.success

        if (open !== undefined && open === before.guideOpen) {
          return stateResult(`The guide is already ${open ? "open" : "closed"}.`, before)
        }

        const state = yield* port.dispatch([AppMessage.ToggledGuide()])

        return stateResult(`The guide is now ${state.guideOpen ? "open" : "closed"}.`, state)
      })
    ),
})

const launchCartridgeTool = (port: RackAgentPort): WebMcpToolDefinition => ({
  name: "forkscript_rack_launch_cartridge",
  title: "Launch a ROM cartridge",
  description:
    "Inserts a ROM cartridge into the slot under the CRT and opens that showcase demo. The page navigates away once the insertion animation finishes.",
  inputSchema: objectSchema(
    { workId: { type: "string", enum: works.map((work) => work.id), description: "Cartridge id." } },
    ["workId"]
  ),
  annotations: { readOnlyHint: false, destructiveHint: false },
  execute: (input: WebMcpToolInput) =>
    runTool(
      Effect.gen(function* launchCartridge() {
        const decoded = decodeLaunch(input)

        if (Result.isFailure(decoded)) {
          return invalidInput("forkscript_rack_launch_cartridge", decoded.failure.message)
        }

        const work = workById(decoded.success.workId)

        if (work === undefined) {
          return invalidInput("forkscript_rack_launch_cartridge", `unknown cartridge ${decoded.success.workId}.`)
        }

        const state = yield* port.dispatch([AppMessage.RequestedCartridgeLaunch({ workId: work.id })])

        return textResult({
          summary: `Inserting the ${work.name} cartridge; the page will open ${work.path}.`,
          cartridge: { id: work.id, slot: work.slot, name: work.name, path: work.path },
          state: rackStateOf(state),
        })
      })
    ),
})

export const rackAgentTools = (port: RackAgentPort): readonly WebMcpToolDefinition[] => [
  getStateTool(port),
  selectProgramTool(port),
  repatchTool(port),
  setControlsTool(port),
  showCodeTabTool(port),
  toggleGuideTool(port),
  launchCartridgeTool(port),
]
