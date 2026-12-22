import { Command, Component, Router } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Cause, Match, Option, Predicate, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import { AlchemyDrawer, ChassisBackButton } from "#components/alchemy-drawer"
import { MountAudioEngine } from "#components/audio-mount"
import { BadgeCard } from "#components/badge-card"
import { GitHubCorner } from "#components/github-corner"
import { MountRackAgentTools } from "#components/rack-agent-mount"
import type { RackAgentState } from "#components/rack-agent-tools"
import { isExecutionSettled } from "#components/rack-agent-tools"
import { Rack3dStage } from "#components/rack3d-stage"
import { SpecPlate } from "#components/spec-plate"
import { BadgeSchema } from "#domain/badges"
import type { WorkId } from "#domain/catalog"
import { workById, WorkIdSchema, works } from "#domain/catalog"
import type { OutputJackId, PatchFailed, PatchRun, PatchRunRequest } from "#domain/patchbay"
import {
  BranchModeSchema,
  cableConnectedToInput,
  clampBudgetLimitFor,
  clampSamples,
  CodeScreenTabSchema,
  HostStyleSchema,
  connectCable,
  DefaultBudgetLimit,
  DefaultSamples,
  defaultWiring,
  disconnectCable,
  isCompatibleConnection,
  isOutputJack,
  JackIdSchema,
  MaxSamples,
  MinSamples,
  OutputJackIdSchema,
  PatchWiringSchema,
  programIds,
  ProgramIdSchema,
  programSpecs,
  repatchHandler,
  resolvePatch,
  SingleBiasSchema,
} from "#domain/patchbay"
import { PatchExecution } from "#queries/patch-execution"

import { boardState, initial, ModelSchema } from "./alchemy/state.ts"
import { activatePart, dispatch, Execute, subscriptions, updateWorkbench } from "./alchemy/workbench.ts"
import type { AppMessageType, AudioEvent, FoleyCue } from "./app-message.ts"
import { AppMessage, AudioEventSchema, CopyTargetSchema, ViewportModeSchema } from "./app-message.ts"
import { pageHead } from "./page-head.ts"
import { readLiveCartridgeHistoryWorkId } from "./render/rack3d/live-crt.ts"
import { AppRouteSchema, branchModeOf } from "./routes.ts"

export const AppPropsSchema = Schema.Struct({ route: AppRouteSchema })

export type AppProps = typeof AppPropsSchema.Type

export const AppModelSchema = Schema.Struct({
  route: AppRouteSchema,
  workbench: ModelSchema,
  viewportMode: ViewportModeSchema,
  programId: ProgramIdSchema,
  codeTab: CodeScreenTabSchema,
  hostStyle: HostStyleSchema,
  activeBadge: Schema.NullOr(BadgeSchema),
  guideOpen: Schema.Boolean,
  mobileCodeOpen: Schema.Boolean,
  wiring: PatchWiringSchema,
  budgetLimit: Schema.Int,
  samples: Schema.Int,
  seed: Schema.Int,
  branchMode: BranchModeSchema,
  singleBias: SingleBiasSchema,
  stepChoices: Schema.Array(Schema.Int),
  traceScope: Schema.Boolean,
  audioEnabled: Schema.Boolean,
  audioSeq: Schema.Int,
  audioEvent: AudioEventSchema,
  selectedOutput: Schema.NullOr(OutputJackIdSchema),
  hoveredTraceId: Schema.NullOr(Schema.Int),
  selectedTraceId: Schema.NullOr(Schema.Int),
  hoveredCartridge: Schema.NullOr(WorkIdSchema),
  cartridgeRequest: Schema.NullOr(WorkIdSchema),
  cartridgeRequestSeq: Schema.Int,
  copiedTarget: Schema.NullOr(CopyTargetSchema),
})

export type AppModel = typeof AppModelSchema.Type

export interface AppQueries {
  readonly execution: AsyncResult.AsyncResult<PatchRun, PatchFailed>
}

const isRackRoute = (route: AppModel["route"]): boolean =>
  Match.value(route).pipe(
    Match.tag("Rack", () => true),
    Match.tag("Alchemy", () => false),
    Match.tag("NotFound", () => false),
    Match.exhaustive
  )

export const executionArgs = (model: AppModel): PatchRunRequest | undefined => {
  if (!isRackRoute(model.route)) {
    return undefined
  }

  const resolved = resolvePatch(model.wiring)

  if (resolved.status !== "patched") {
    return undefined
  }

  const base: PatchRunRequest = {
    programId: model.programId,
    handler: resolved.handler,
    middleware: resolved.middleware,
    budgetLimit: model.budgetLimit,
    samples: model.samples,
    seed: model.seed,
    branchMode: model.branchMode,
    singleBias: model.singleBias,
    traceScope: model.traceScope,
  }

  if (resolved.handler === "singleRun" && model.singleBias === "step") {
    return { ...base, stepChoices: model.stepChoices }
  }

  return base
}

export interface ShownRun {
  readonly value: PatchRun | null
  readonly failure: string | null
  readonly waiting: boolean
}

export const shownRunOf = (result: AsyncResult.AsyncResult<PatchRun, PatchFailed>): ShownRun => {
  if (AsyncResult.isSuccess(result)) {
    return { value: result.value, failure: null, waiting: result.waiting }
  }

  if (AsyncResult.isFailure(result)) {
    return {
      value: Option.match(result.previousSuccess, { onNone: () => null, onSome: (prev) => prev.value }),
      failure: Option.match(Cause.findErrorOption(result.cause), {
        onNone: () => "Execution stopped unexpectedly.",
        onSome: (error) => error.message,
      }),
      waiting: result.waiting,
    }
  }

  return { value: null, failure: null, waiting: true }
}

export const rackAgentStateOf = (model: AppModel, queries: AppQueries): RackAgentState => {
  const shown = shownRunOf(queries.execution)
  const expected = executionArgs(model)

  return {
    onRack: isRackRoute(model.route),
    viewportMode: model.viewportMode,
    programId: model.programId,
    codeTab: model.codeTab,
    hostStyle: model.hostStyle,
    guideOpen: model.guideOpen,
    mobileCodeOpen: model.mobileCodeOpen,
    audioEnabled: model.audioEnabled,
    wiring: model.wiring,
    budgetLimit: model.budgetLimit,
    samples: model.samples,
    seed: model.seed,
    branchMode: model.branchMode,
    singleBias: model.singleBias,
    stepChoices: model.stepChoices,
    traceScope: model.traceScope,
    pendingCartridge: model.cartridgeRequest,
    run: expected === undefined ? null : shown.value,
    failure: expected === undefined ? null : shown.failure,
    settled: isExecutionSettled({ expected, value: shown.value, failure: shown.failure, waiting: shown.waiting }),
  }
}

const isJackId = Schema.is(JackIdSchema)

const nextSeed = (seed: number): number => ((seed * 1_664_525 + 1_013_904_223) % 899_999) + 1

const AppDef = Html.component({
  name: "App",
  props: AppPropsSchema,
  model: AppModelSchema,
  message: AppMessage,
  queries: {
    execution: { query: PatchExecution, args: ({ model }) => executionArgs(model) },
  },
  restore: false,
})

const NotFoundView = (h: Html.H<AppMessageType>) =>
  h.main
    .class("not-found")
    .attr("id", "not-found")
    .children(
      h.p.class("brand-eyebrow").children("SIGNAL LOST · 404"),
      h.h1.class("brand-headline").children("This module does not exist in the rack."),
      h.a
        .class("not-found-link")
        .attrs({ href: AppRouteSchema.Rack.href(), id: "home-link" })
        .children("Return to the patchbay")
    )

const UnifiedRack3dView = (h: Html.H<AppMessageType>, model: AppModel, shown: ShownRun, activeRun: PatchRun | null) =>
  Rack3dStage(h, {
    key: "rack3d-stage",
    props: {
      chassisOpen: Predicate.isTagged(model.route, "Alchemy"),
      pcbState: boardState(model.workbench),
      layoutMode: model.viewportMode === "mobile" ? "portrait" : "landscape",
      programId: model.programId,
      codeTab: model.codeTab,
      hostStyle: model.hostStyle,
      activeBadge: model.activeBadge,
      guideOpen: model.guideOpen,
      mobileCodeOpen: model.mobileCodeOpen,
      copiedTarget: model.copiedTarget,
      wiring: model.wiring,
      budgetLimit: model.budgetLimit,
      samples: model.samples,
      branchMode: model.branchMode,
      singleBias: model.singleBias,
      stepChoices: model.stepChoices,
      traceScope: model.traceScope,
      audioEnabled: model.audioEnabled,
      selectedOutput: model.selectedOutput,
      hoveredCartridge: model.hoveredCartridge,
      cartridgeRequest: model.cartridgeRequest,
      cartridgeRequestSeq: model.cartridgeRequestSeq,
      hoveredTraceId: model.hoveredTraceId,
      selectedTraceId: model.selectedTraceId,
      failure: shown.failure,
      run: activeRun,
    },
    onEmit: {
      OpenedAlchemyChassis: () => AppMessage.OpenedAlchemyChassis(),
      ActivatedPart: ({ part }) => activatePart(model.workbench, part),
      GrabbedPlug: () => AppMessage.GrabbedPlug(),
      Connected: ({ from, to }) => AppMessage.ConnectedCable({ from, to }),
      Disconnected: ({ cableId }) => AppMessage.DisconnectedCable({ cableId }),
      ClickedJack: ({ jackId }) => AppMessage.ClickedJack({ jackId }),
      ChangedBudgetLimit: ({ value }) => AppMessage.ChangedBudgetLimit({ value }),
      ChangedSamples: ({ value }) => AppMessage.ChangedSamples({ value }),
      ToggledAudio: () => AppMessage.ToggledAudio(),
      ToggledGuide: () => AppMessage.ToggledGuide(),
      ClosedGuide: () => AppMessage.ClosedGuide(),
      ToggledMobileCode: () => AppMessage.ToggledMobileCode(),
      ClosedMobileCode: () => AppMessage.ClosedMobileCode(),
      SelectedProgram: ({ programId }) => AppMessage.SelectedProgram({ programId }),
      SelectedHostStyle: ({ style }) => AppMessage.SelectedHostStyle({ style }),
      OpenedBadge: ({ badge }) => AppMessage.OpenedBadge({ badge }),
      SelectedCodeTab: ({ tab }) => AppMessage.SelectedCodeTab({ tab }),
      ResetDefaultPatch: () => AppMessage.ResetDefaultPatch(),
      ReseededMonteCarlo: () => AppMessage.ReseededMonteCarlo(),
      RerolledSingleRun: () => AppMessage.RerolledSingleRun(),
      SelectedBranchMode: ({ mode }) => AppMessage.SelectedBranchMode({ mode }),
      ToggledSingleBias: ({ bias }) => AppMessage.ToggledSingleBias({ bias }),
      ChoseStep: ({ choiceIndex, expectedDepth }) => AppMessage.ChoseStep({ choiceIndex, expectedDepth }),
      RewoundStep: () => AppMessage.RewoundStep(),
      RestartedStep: () => AppMessage.RestartedStep(),
      ToggledTraceScope: () => AppMessage.ToggledTraceScope(),
      CycledProgram: () => AppMessage.CycledProgram(),
      HoveredTrace: ({ traceId }) => AppMessage.HoveredTrace({ traceId }),
      SelectedTrace: ({ traceId, clipped }) => AppMessage.SelectedTrace({ traceId, clipped }),
      HoveredCartridge: ({ workId }) => AppMessage.HoveredCartridge({ workId }),
      StartedCartridgeLaunch: ({ workId }) => AppMessage.StartedCartridgeLaunch({ workId }),
      StartedCartridgeEject: ({ workId }) => AppMessage.StartedCartridgeEject({ workId }),
      CompletedCartridgeLaunch: ({ href }) => AppMessage.CompletedCartridgeLaunch({ href }),
      ClickedCartridge: ({ href }) => AppMessage.ClickedCartridge({ href }),
      PeeledNote: () => AppMessage.PeeledNote(),
      PlayedFoley: ({ cue, workId }) => AppMessage.PlayedFoley({ cue, workId }),
      CopiedInstallCommand: ({ target }) => AppMessage.CopiedInstallCommand({ target }),
      ClearedCopyFeedback: () => AppMessage.ClearedCopyFeedback(),
    },
  })

const RackView = AppDef.fragment((h, model: AppModel, queries: AppQueries) => {
  const open = Predicate.isTagged(model.route, "Alchemy")
  const shown = shownRunOf(queries.execution)
  const resolved = resolvePatch(model.wiring)
  const activeRun = resolved.status === "patched" ? shown.value : null

  return h.main
    .class("eurorack-page", open && "chassis-open")
    .attrs({ id: "rack-main" })
    .onMount(
      MountAudioEngine({
        enabled: model.audioEnabled,
        seq: model.audioSeq,
        event: model.audioEvent,
        run: activeRun,
      })
    )
    .children(
      h.section
        .class("rack-viewport", "is-3d-desktop", model.viewportMode === "mobile" && "is-3d-mobile")
        .attrs({ "aria-labelledby": "rack-headline" })
        .children(UnifiedRack3dView(h, model, shown, activeRun)),
      open && ChassisBackButton(h),
      open && AlchemyDrawer(h, model.workbench),
      !open && GitHubCorner(h),
      !open && SpecPlate(h, model.copiedTarget),
      model.activeBadge === null ? undefined : BadgeCard(h, model.activeBadge)
    )
})

const withAudio = (model: AppModel, event: AudioEvent) => ({
  audioSeq: model.audioSeq + 1,
  audioEvent: event,
})

const preferredOutputFor = (wiring: AppModel["wiring"], jackId: string): OutputJackId => {
  if (jackId === "cap-in") {
    return "code-out"
  }

  return wiring.orange === "cap-in" ? "cap-thru" : "code-out"
}

const cartridgeIndexOf = (workId: string | null): number => {
  if (workId === null) {
    return -1
  }

  return works.findIndex((work) => work.id === workId)
}

const foleyAudioOf = (cue: FoleyCue, workId: WorkId | null): AudioEvent => {
  const index = Math.max(workId === null ? 0 : cartridgeIndexOf(workId), 0)

  return Match.value(cue).pipe(
    Match.when("cartridge-release", () => AudioEventSchema.CartridgeRelease({ index })),
    Match.when("cartridge-slot", () => AudioEventSchema.CartridgeSlot()),
    Match.when("cartridge-seat", () => AudioEventSchema.CartridgeSeat()),
    Match.when("crt-power-on", () => AudioEventSchema.CrtPowerOn()),
    Match.when("cartridge-eject", () => AudioEventSchema.CartridgeEject()),
    Match.when("cartridge-rest", () => AudioEventSchema.CartridgeRest({ index })),
    Match.when("sticker-stick", () => AudioEventSchema.StickerStick()),
    Match.when("paper-hover", () => AudioEventSchema.PaperHoverRustle()),
    Match.exhaustive
  )
}

export const applyGuardedStepChoice = (options: {
  readonly wiring: AppModel["wiring"]
  readonly singleBias: AppModel["singleBias"]
  readonly stepChoices: readonly number[]
  readonly choiceIndex: number
  readonly expectedDepth: number
}): readonly number[] | null => {
  const resolved = resolvePatch(options.wiring)

  if (resolved.status !== "patched" || resolved.handler !== "singleRun" || options.singleBias !== "step") {
    return null
  }

  if (options.expectedDepth !== options.stepChoices.length) {
    return null
  }

  return [...options.stepChoices, options.choiceIndex]
}

export const AppNoDeps = AppDef.make({
  init: ($) => ({
    route: $.props.route,
    workbench: initial("invoice-approval"),
    viewportMode: "desktop",
    programId: "maze",
    codeTab: "code",
    hostStyle: "effect",
    activeBadge: null,
    guideOpen: false,
    mobileCodeOpen: false,
    wiring: defaultWiring,
    budgetLimit: DefaultBudgetLimit,
    samples: DefaultSamples,
    seed: 42,
    branchMode: branchModeOf($.props.route),
    singleBias: "step",
    stepChoices: [],
    traceScope: true,
    audioEnabled: true,
    audioSeq: 0,
    audioEvent: AudioEventSchema.None(),
    selectedOutput: null,
    hoveredTraceId: null,
    selectedTraceId: null,
    hoveredCartridge: null,
    cartridgeRequest: null,
    cartridgeRequestSeq: 0,
    copiedTarget: null,
  }),
  update: {
    OpenedAlchemyChassis: ($) =>
      $.evolve({
        activeBadge: null,
        guideOpen: false,
        mobileCodeOpen: false,
        ...withAudio($.model, AudioEventSchema.PaperTap()),
      }).run(Router.push(AppRouteSchema, AppRouteSchema.Alchemy()).pipe(Command.asNoop)),
    ClosedAlchemyChassis: ($) =>
      $.evolve({}).run(
        Router.push(
          AppRouteSchema,
          AppRouteSchema.Rack({ search: { branchMode: $.model.branchMode === "astar" ? "astar" : undefined } })
        ).pipe(Command.asNoop)
      ),
    Workbench: ($, { event }) => {
      const { model, command } = updateWorkbench($.model.workbench, event)
      const next = $.evolve({ workbench: model })

      return command ? next.run(command.pipe(Command.map(dispatch))) : next
    },
    ChangedRoute: ($, { route }) =>
      !isRackRoute(route) && readLiveCartridgeHistoryWorkId() !== null
        ? $.model
        : $.evolve({
            route,
            activeBadge: null,
            guideOpen: false,
            mobileCodeOpen: false,
            branchMode: Predicate.isTagged(route, "Alchemy") ? $.model.branchMode : branchModeOf(route),
          }),
    ChangedViewport: ($, { isMobile }) => {
      const nextMode = isMobile ? "mobile" : "desktop"

      return $.model.viewportMode === nextMode ? $.model : $.evolve({ viewportMode: nextMode, mobileCodeOpen: false })
    },
    SelectedProgram: ($, { programId }) =>
      $.evolve({
        programId,
        budgetLimit: programSpecs[programId].defaultLimit,
        stepChoices: [],
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.ProgramSwitch()),
      }),
    SelectedCodeTab: ($, { tab }) =>
      $.model.codeTab === tab
        ? $.model
        : $.evolve({
            codeTab: tab,
            ...withAudio($.model, AudioEventSchema.ProgramSwitch()),
          }),
    SelectedHostStyle: ($, { style }) => $.evolve({ hostStyle: style }),
    OpenedBadge: ($, { badge }) =>
      $.evolve({
        activeBadge: badge,
        guideOpen: false,
        mobileCodeOpen: false,
        ...withAudio($.model, AudioEventSchema.StickerPeel()),
      }),
    ClosedBadge: ($) => $.evolve({ activeBadge: null }),
    InspectedEffectHost: ($) =>
      $.evolve({
        activeBadge: null,
        codeTab: "host",
        hostStyle: "effect",
        mobileCodeOpen: $.model.viewportMode === "mobile",
        guideOpen: false,
        ...withAudio($.model, AudioEventSchema.PaperTap()),
      }),
    ToggledGuide: ($) => {
      const nextOpen = !$.model.guideOpen

      return $.evolve({
        guideOpen: nextOpen,
        mobileCodeOpen: nextOpen ? false : $.model.mobileCodeOpen,
        ...withAudio($.model, AudioEventSchema.PaperTap()),
      })
    },
    ClosedGuide: ($) => ($.model.guideOpen ? $.evolve({ guideOpen: false }) : $.model),
    ToggledMobileCode: ($) => {
      const nextOpen = !$.model.mobileCodeOpen

      return $.evolve({
        mobileCodeOpen: nextOpen,
        guideOpen: nextOpen ? false : $.model.guideOpen,
        ...withAudio($.model, AudioEventSchema.Toggle({ on: nextOpen })),
      })
    },
    ClosedMobileCode: ($) => ($.model.mobileCodeOpen ? $.evolve({ mobileCodeOpen: false }) : $.model),
    ChangedBudgetLimit: ($, { value }) => {
      const spec = programSpecs[$.model.programId]
      const clamped = clampBudgetLimitFor($.model.programId, value)
      const norm = (clamped - spec.minLimit) / Math.max(1, spec.maxLimit - spec.minLimit)

      return $.evolve({
        budgetLimit: clamped,
        hoveredTraceId: null,
        ...withAudio($.model, AudioEventSchema.KnobTick({ norm })),
      })
    },
    ChangedSamples: ($, { value }) => {
      const clamped = clampSamples(value)
      const norm = (clamped - MinSamples) / Math.max(1, MaxSamples - MinSamples)

      return $.evolve({
        samples: clamped,
        hoveredTraceId: null,
        ...withAudio($.model, AudioEventSchema.KnobTick({ norm })),
      })
    },
    ReseededMonteCarlo: ($) =>
      $.evolve({
        seed: nextSeed($.model.seed),
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.ProgramSwitch()),
      }),
    RerolledSingleRun: ($) => {
      const resolved = resolvePatch($.model.wiring)
      const isSingle = resolved.status === "patched" && resolved.handler === "singleRun"
      const withCap = $.model.wiring.orange === "cap-in"

      return $.evolve({
        wiring: isSingle ? $.model.wiring : repatchHandler("singleRun", withCap),
        singleBias: "random",
        stepChoices: [],
        seed: nextSeed($.model.seed),
        selectedOutput: null,
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.ProgramSwitch()),
      })
    },
    SelectedBranchMode: ($, { mode }) => {
      const resolved = resolvePatch($.model.wiring)
      const isBranch = resolved.status === "patched" && resolved.handler === "branchAll"
      const withCap = $.model.wiring.orange === "cap-in"

      return $.evolve({
        wiring: isBranch ? $.model.wiring : repatchHandler("branchAll", withCap),
        branchMode: mode,
        stepChoices: [],
        selectedOutput: null,
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.Toggle({ on: mode === "astar" })),
      }).run(
        Router.patchSearch(AppRouteSchema, AppRouteSchema.Rack(), {
          branchMode: mode === "astar" ? mode : undefined,
        }).pipe(Command.asNoop)
      )
    },
    ToggledSingleBias: ($, { bias }) => {
      const resolved = resolvePatch($.model.wiring)
      const isSingle = resolved.status === "patched" && resolved.handler === "singleRun"
      const withCap = $.model.wiring.orange === "cap-in"

      return $.evolve({
        wiring: isSingle ? $.model.wiring : repatchHandler("singleRun", withCap),
        singleBias: bias,
        stepChoices: [],
        selectedOutput: null,
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.Toggle({ on: bias !== "first" && bias !== "low" })),
      })
    },
    ChoseStep: ($, { choiceIndex, expectedDepth }) => {
      const nextChoices = applyGuardedStepChoice({
        wiring: $.model.wiring,
        singleBias: $.model.singleBias,
        stepChoices: $.model.stepChoices,
        choiceIndex,
        expectedDepth,
      })

      if (nextChoices === null) {
        return $.model
      }

      return $.evolve({
        stepChoices: nextChoices,
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.SelectBranch({ index: Math.max(0, choiceIndex), clipped: false })),
      })
    },
    RewoundStep: ($) =>
      $.model.stepChoices.length === 0
        ? $.model
        : $.evolve({
            stepChoices: $.model.stepChoices.slice(0, -1),
            hoveredTraceId: null,
            selectedTraceId: null,
            ...withAudio($.model, AudioEventSchema.Toggle({ on: false })),
          }),
    RestartedStep: ($) =>
      $.model.stepChoices.length === 0
        ? $.model
        : $.evolve({
            stepChoices: [],
            hoveredTraceId: null,
            selectedTraceId: null,
            ...withAudio($.model, AudioEventSchema.ProgramSwitch()),
          }),
    ToggledTraceScope: ($) => {
      const nextOn = !$.model.traceScope

      return $.evolve({
        traceScope: nextOn,
        ...withAudio($.model, AudioEventSchema.Toggle({ on: nextOn })),
      })
    },
    SetTraceScope: ($, { enabled }) =>
      $.model.traceScope === enabled
        ? $.model
        : $.evolve({
            traceScope: enabled,
            ...withAudio($.model, AudioEventSchema.Toggle({ on: enabled })),
          }),
    CycledProgram: ($) => {
      const idx = programIds.indexOf($.model.programId)
      const nextProgram = programIds[(idx + 1) % programIds.length] ?? "maze"

      return $.evolve({
        programId: nextProgram,
        budgetLimit: programSpecs[nextProgram].defaultLimit,
        stepChoices: [],
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.ProgramSwitch()),
      })
    },
    ToggledAudio: ($) => {
      const nextOn = !$.model.audioEnabled

      return $.evolve({
        audioEnabled: nextOn,
        ...withAudio($.model, AudioEventSchema.Toggle({ on: nextOn })),
      })
    },
    GrabbedPlug: ($) => $.evolve(withAudio($.model, AudioEventSchema.JackUnplug())),
    ConnectedCable: ($, { from, to }) =>
      $.evolve({
        wiring: connectCable($.model.wiring, from, to),
        stepChoices: [],
        selectedOutput: null,
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.JackPlug()),
      }),
    DisconnectedCable: ($, { cableId }) =>
      $.evolve({
        wiring: disconnectCable($.model.wiring, cableId),
        stepChoices: [],
        selectedOutput: null,
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.JackUnplug()),
      }),
    ClickedJack: ($, { jackId }) => {
      if (!isJackId(jackId)) {
        return $.model
      }

      if (isOutputJack(jackId)) {
        return $.evolve({
          selectedOutput: $.model.selectedOutput === jackId ? null : jackId,
          ...withAudio($.model, AudioEventSchema.JackUnplug()),
        })
      }

      if ($.model.selectedOutput !== null) {
        if (!isCompatibleConnection($.model.selectedOutput, jackId)) {
          return $.evolve({ selectedOutput: null })
        }

        return $.evolve({
          wiring: connectCable($.model.wiring, $.model.selectedOutput, jackId),
          stepChoices: [],
          selectedOutput: null,
          hoveredTraceId: null,
          selectedTraceId: null,
          ...withAudio($.model, AudioEventSchema.JackPlug()),
        })
      }

      const existing = cableConnectedToInput($.model.wiring, jackId)

      if (existing !== undefined) {
        return $.evolve({
          selectedOutput: existing === "orange" ? "code-out" : "cap-thru",
          ...withAudio($.model, AudioEventSchema.JackUnplug()),
        })
      }

      const preferredFrom = preferredOutputFor($.model.wiring, jackId)

      return $.evolve({
        wiring: connectCable($.model.wiring, preferredFrom, jackId),
        stepChoices: [],
        selectedOutput: null,
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.JackPlug()),
      })
    },
    QuickPatchedHandler: ($, { handler }) => {
      const withCap = $.model.wiring.orange === "cap-in"

      return $.evolve({
        wiring: repatchHandler(handler, withCap),
        stepChoices: [],
        selectedOutput: null,
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.JackPlug()),
      })
    },
    AppliedAgentPatch: ($, { handler, budgetCap }) =>
      $.evolve({
        wiring: repatchHandler(handler, budgetCap),
        stepChoices: [],
        selectedOutput: null,
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.JackPlug()),
      }),
    ResetDefaultPatch: ($) =>
      $.evolve({
        wiring: defaultWiring,
        branchMode: "all",
        budgetLimit: programSpecs[$.model.programId].defaultLimit,
        stepChoices: [],
        selectedOutput: null,
        hoveredTraceId: null,
        selectedTraceId: null,
        ...withAudio($.model, AudioEventSchema.JackPlug()),
      }).run(Router.patchSearch(AppRouteSchema, AppRouteSchema.Rack(), { branchMode: undefined }).pipe(Command.asNoop)),
    HoveredTrace: ($, { traceId }) =>
      $.model.hoveredTraceId === traceId ? $.model : $.evolve({ hoveredTraceId: traceId }),
    SelectedTrace: ($, { traceId, clipped }) =>
      $.evolve({
        selectedTraceId: $.model.selectedTraceId === traceId ? null : traceId,
        ...withAudio($.model, AudioEventSchema.SelectBranch({ index: traceId ?? 0, clipped })),
      }),
    HoveredCartridge: ($, { workId }) => {
      if ($.model.hoveredCartridge === workId) {
        return $.model
      }

      const idx = cartridgeIndexOf(workId)

      if (idx >= 0) {
        return $.evolve({
          hoveredCartridge: workId,
          ...withAudio($.model, AudioEventSchema.CartridgeLift({ index: idx })),
        })
      }

      return $.evolve({ hoveredCartridge: null })
    },
    StartedCartridgeLaunch: ($, { workId }) =>
      $.evolve({
        hoveredCartridge: workId,
        cartridgeRequest: null,
        guideOpen: false,
        mobileCodeOpen: false,
        ...withAudio($.model, AudioEventSchema.CartridgeRelease({ index: Math.max(cartridgeIndexOf(workId), 0) })),
      }),
    StartedCartridgeEject: ($) => $.evolve({ hoveredCartridge: null }),
    CompletedCartridgeLaunch: ($, { href }) => $.evolve({}).run(Router.Load.make({ href }).pipe(Command.asNoop)),
    ClickedCartridge: ($, { href }) =>
      $.evolve(withAudio($.model, AudioEventSchema.CartridgeLaunch())).run(
        Router.Load.make({ href }).pipe(Command.asNoop)
      ),
    RequestedCartridgeLaunch: ($, { workId }) => {
      const work = workById(workId)

      if (work === undefined) {
        return $.model
      }

      if (!isRackRoute($.model.route)) {
        return $.evolve(withAudio($.model, AudioEventSchema.CartridgeLaunch())).run(
          Router.Load.make({ href: work.path }).pipe(Command.asNoop)
        )
      }

      return $.evolve({ cartridgeRequest: workId, cartridgeRequestSeq: $.model.cartridgeRequestSeq + 1 })
    },
    PeeledNote: ($) => $.evolve(withAudio($.model, AudioEventSchema.PaperPeel())),
    PlayedFoley: ($, { cue, workId }) => $.evolve(withAudio($.model, foleyAudioOf(cue, workId))),
    CopiedInstallCommand: ($, { target }) =>
      $.evolve({
        copiedTarget: target,
        ...withAudio($.model, AudioEventSchema.PaperTap()),
      }),
    ClearedCopyFeedback: ($) => $.evolve({ copiedTarget: null }),
  },
  subscriptions: ({ model }) => [
    ...(Predicate.isTagged(model.route, "Alchemy") ? subscriptions(model.workbench) : []),
    Router.subscription(AppRouteSchema, model.route, (route) => AppMessage.ChangedRoute({ route })),
    HtmlSubscription.onMediaQuery("(max-width: 980px)", (isMobile) => AppMessage.ChangedViewport({ isMobile })),
  ],
  head: ({ model }) => pageHead(model.route),
  view: (h, model) =>
    h.div
      .class("page")
      .attr("id", "app-shell")
      .onMount(MountRackAgentTools({ state: rackAgentStateOf(model, h.queries) }))
      .children(Predicate.isTagged(model.route, "NotFound") ? NotFoundView(h) : RackView(h, model, h.queries)),
})

export const App = AppNoDeps.pipe(Component.provide([PatchExecution.layer, Execute.layer]))
