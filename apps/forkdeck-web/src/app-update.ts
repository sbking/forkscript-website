import { Command, Router, UiStruct } from "@effect/ui"
import { Schema, Predicate } from "effect"
import { AsyncResult } from "effect/reactivity"

import { FxTiming } from "#domain/fx-sound"
import { derivePlayFx } from "#domain/play-fx"
import type { PlayFx } from "#domain/play-fx"
import { cue, verdictAtMs, verdictCue } from "#domain/sound-score"
import type { SoundScore } from "#domain/sound-score"
import { FolioTabSchema, solveModeOf, TableModeSchema } from "#domain/table"
import {
  activeNode,
  childOf,
  pathTo,
  recommendedSteps,
  recordNode,
  resolveChoice,
  solveKey,
  withNode,
} from "#domain/timeline"
import { ObjectiveSchema } from "#domain/turn"
import type { InitialState, NodeId, Objective, SessionId, SolveMode, SolveReport, TurnNode } from "#domain/turn"

import {
  OpenSession,
  CloseSession,
  StepCard,
  SolveNode,
  WaitBeforeAutoStep,
  demosHref,
  navigate,
} from "./app-commands.ts"
import { AppDef, effectiveObjective, provesRoot, reportFor, root } from "./app-state.ts"
import type { AppModel, PlannedLine } from "./app-state.ts"
import { searchOfRoute } from "./routes.ts"
import type { TableSearch } from "./routes.ts"

const plainNotice = (message: string): string =>
  message.replaceAll(/\b(?<article>the |The )?VM\b/gu, (_, the: string | undefined) => `${the ?? ""}solver`)

const isTableMode = Schema.is(TableModeSchema)

const isObjective = Schema.is(ObjectiveSchema)

const isFolioTab = Schema.is(FolioTabSchema)

const isCurrent = (model: AppModel, sessionId: SessionId) => model.timeline?.sessionId === sessionId

const searchOf = (model: AppModel): TableSearch => ({
  puzzle: model.puzzleId,
  mode: model.mode,
  objective: model.objective,
})

const planFrom = (report: SolveReport | undefined, line: number): PlannedLine | null => {
  if (report?.mode !== "optimal" || line <= 0) {
    return null
  }

  const steps = report.lines[line]?.steps

  return steps === undefined || steps.length === 0 ? null : { report, index: line, steps }
}

const advancePlan = (plan: PlannedLine | null, node: TurnNode | undefined): PlannedLine | null => {
  const first = plan?.steps[0]

  if (plan === null || first === undefined || node === undefined) {
    return null
  }

  const taken = first.kind === "end" ? node.choice === "end" : first.kind === "play" && node.card === first.card

  if (!taken) {
    return null
  }

  let rest = plan.steps.slice(1)

  while (rest[0]?.kind === "draw") {
    rest = rest.slice(1)
  }

  return rest.length === 0 ? null : { ...plan, steps: rest }
}

const interruptSolve = AppDef.update(($) =>
  $.model.solving === null ? $.model : $.evolve({ solving: null }).run(Command.interrupt(SolveNode))
)

const leaveSession = AppDef.update(($) =>
  $.evolve({
    timeline: null,
    hovering: null,
    focused: null,
    trailEnd: root,
    stepping: false,
    steppingBySolver: false,
    assisted: {},
    solves: {},
    solving: null,
    proving: null,
    line: 0,
    plan: null,
    autoPlay: false,
    autoSeq: $.model.autoSeq + 1,
    playFx: null,
    explainTopic: null,
  }).run(
    ...($.model.solving === null ? [] : [Command.interrupt(SolveNode)]),
    ...($.model.timeline === null ? [] : [CloseSession.make({ sessionId: $.model.timeline.sessionId })])
  )
)

const solveFor = (nodeId: NodeId, mode: SolveMode, objective: Objective) =>
  AppDef.update(($) => {
    const { timeline } = $.model
    const key = solveKey(nodeId, mode, objective)

    if (timeline === null || $.model.solves[key] !== undefined || $.model.solving === key) {
      return $.model
    }

    const node = timeline.nodes[nodeId]

    if (node === undefined || node.view.phase !== "choose") {
      return $.model
    }

    if (nodeId === root) {
      const result = $.queries.initial
      const initial = AsyncResult.isSuccess(result) ? result.value : undefined

      if (initial !== undefined && provesRoot($.model, initial, mode, objective)) {
        return $.model
      }

      if (AsyncResult.isInitial(result) || result.waiting) {
        return $.model
      }
    }

    return $.evolve({ solving: key }).run(SolveNode.make({ sessionId: timeline.sessionId, nodeId, mode, objective }))
  })

const ensureSolve = AppDef.update(($) => {
  const { timeline } = $.model

  if (timeline === null || $.model.mode === "hand") {
    return $.model
  }

  return $.combine(solveFor(timeline.activeId, solveModeOf($.model.mode), $.model.objective))
})

const inspectOpening = AppDef.update(($) => {
  const { timeline, mode } = $.model

  if (timeline === null || mode !== "hand") {
    return $.model
  }

  return $.combine(solveFor(timeline.activeId, solveModeOf(mode), effectiveObjective($.model)))
})

const scheduleAuto = AppDef.update(($) => {
  const { timeline } = $.model

  if (!$.model.autoPlay || timeline === null) {
    return $.model
  }

  if (activeNode(timeline).view.phase !== "choose") {
    return $.evolve({ autoPlay: false })
  }

  const initial = AsyncResult.isSuccess($.queries.initial) ? $.queries.initial.value : undefined

  if ($.model.plan === null && reportFor($.model, initial, timeline.activeId) === undefined) {
    return $.model
  }

  const seq = $.model.autoSeq + 1

  return $.evolve({ autoSeq: seq }).run(WaitBeforeAutoStep.make({ seq }))
})

const afterMove = AppDef.update(($) => $.combine(ensureSolve, scheduleAuto))

const scored = (model: AppModel, cues: SoundScore["cues"]): SoundScore =>
  !model.sound || cues.length === 0 ? model.sfx : { seq: model.sfx.seq + 1, cues }

const sounding = (cues: SoundScore["cues"]) => AppDef.update(($) => $.evolve({ sfx: scored($.model, cues) }))

const stepScore = (fx: PlayFx | null, node: TurnNode, objective: Objective): SoundScore["cues"] => {
  const play = fx?.sound ?? [cue(node.card === null ? "end-turn" : "card-play", FxTiming.snapMs)]
  const popupFullMs = FxTiming.popupLeadMs + FxTiming.popupRiseMs
  const verdict = verdictCue(node.view.outcome, objective, verdictAtMs(play, popupFullMs))

  return verdict === null ? play : [...play, verdict]
}

const dealScore = (handSize: number): SoundScore["cues"] =>
  Array.from({ length: Math.min(3, handSize) }, (_, index) =>
    cue("card-draw", index * FxTiming.drawStrideMs, index === 0 ? 0.9 : 0.75)
  )

export const SolverChimeMinMs = 200

const provedCue = (report: SolveReport) =>
  report.mode === "optimal" && report.lines[0]?.outcome.result === "lethal" ? cue("solver-done") : cue("loss")

const knownProofScore = (model: AppModel, initial: InitialState | undefined, nodeId: NodeId): SoundScore["cues"] => {
  const known = reportFor(model, initial, nodeId)

  return known === undefined ? [] : [provedCue(known)]
}

const solveChime = (model: AppModel, key: string, report: SolveReport): SoundScore["cues"] => {
  if (model.proving !== null && key === solveKey(model.proving, "optimal", "exact-lethal")) {
    return [provedCue(report)]
  }

  const { timeline } = model

  const watched =
    timeline !== null &&
    model.mode !== "hand" &&
    !model.autoPlay &&
    key === solveKey(timeline.activeId, solveModeOf(model.mode), model.objective)

  return watched && report.stats.durationMs >= SolverChimeMinMs ? [cue("solver-done")] : []
}

const beadScore = (model: AppModel, id: NodeId): SoundScore["cues"] => {
  const { timeline } = model

  if (timeline === null || id === timeline.activeId || timeline.nodes[id] === undefined) {
    return []
  }

  const deeper = pathTo(timeline, id).length > pathTo(timeline, timeline.activeId).length

  return [cue(deeper ? "forward" : "rewind")]
}

const resetScore = (model: AppModel): SoundScore["cues"] =>
  model.timeline !== null && model.timeline.activeId !== root ? [cue("rewind")] : []

const denied = [cue("deny")]

const jump = (id: NodeId, playFx: PlayFx | null = null, fxSeq?: number) =>
  AppDef.update(($) => {
    const { timeline } = $.model

    if (timeline === null || timeline.nodes[id] === undefined || id === timeline.activeId) {
      return $.model
    }

    const onTrail = pathTo(timeline, $.model.trailEnd).some((node) => node.id === id)
    const target = timeline.nodes[id]

    return $.combine(
      (draft) =>
        draft.evolve({
          timeline: UiStruct.evolve(timeline, { activeId: id }),
          hovering: null,
          focused: null,
          trailEnd: onTrail ? draft.model.trailEnd : id,
          line: 0,
          playFx,
          fxSeq: fxSeq ?? draft.model.fxSeq,
          plan: target?.parentId === timeline.activeId ? advancePlan(draft.model.plan, target) : null,
        }),
      afterMove
    )
  })

const playChoice = (choice: string, bySolver: boolean) =>
  AppDef.update(($) => {
    const { timeline } = $.model

    if (timeline === null || $.model.stepping) {
      return $.model
    }

    const node = activeNode(timeline)

    if (node.view.phase !== "choose") {
      return $.evolve({ sfx: scored($.model, denied) })
    }

    if (choice !== "end" && !node.view.hand.some((card) => card.uid === choice && card.playable)) {
      return $.evolve({ sfx: scored($.model, denied) })
    }

    const stepAssisted = bySolver || $.model.mode !== "hand"
    const known = childOf(timeline, node.id, choice)

    if (known !== undefined) {
      const nextAssisted = { ...$.model.assisted, [String(known.id)]: stepAssisted }

      const allByHand =
        $.model.mode === "hand" &&
        !stepAssisted &&
        pathTo(timeline, known.id).every((entry) => entry.parentId === null || nextAssisted[String(entry.id)] !== true)

      const won = known.view.outcome?.result === "lethal" && allByHand
      const nextFxSeq = $.model.fxSeq + 1
      const fx = derivePlayFx(nextFxSeq, node.view, known)

      return $.combine(
        (draft) =>
          draft.evolve({
            assisted: nextAssisted,
            solved: (solved) => (won ? { ...solved, [draft.model.puzzleId]: true } : solved),
          }),
        jump(known.id, fx, nextFxSeq),
        sounding(stepScore(fx, known, effectiveObjective($.model)))
      )
    }

    return $.combine(interruptSolve, (draft) =>
      draft
        .evolve({
          stepping: true,
          steppingBySolver: stepAssisted,
          notice: null,
        })
        .run(StepCard.make({ sessionId: timeline.sessionId, from: node.id, choice }))
    )
  })

const stepNext = AppDef.update(($) => {
  const { timeline } = $.model

  if (timeline === null || $.model.stepping) {
    return $.model
  }

  const node = activeNode(timeline)

  if (node.view.phase !== "choose") {
    return $.evolve({ autoPlay: false, plan: null })
  }

  const initial = AsyncResult.isSuccess($.queries.initial) ? $.queries.initial.value : undefined
  const report = reportFor($.model, initial, node.id)
  const plan = $.model.plan ?? planFrom(report, $.model.line)

  if (plan === null && report === undefined) {
    return $.combine(ensureSolve)
  }

  const first = plan?.steps[0] ?? (report === undefined ? undefined : recommendedSteps(report, $.model.line)[0])
  const choice = first === undefined ? undefined : resolveChoice(node.view, first)

  return choice === undefined
    ? $.evolve({ autoPlay: false, plan: null })
    : $.combine((draft) => draft.evolve({ plan }), playChoice(choice, true))
})

const changedRoute = AppDef.update("ChangedRoute", ($, { route }) => {
  const search = searchOfRoute(route)
  const live = $.model.timeline !== null || $.model.opening !== null

  if (search.puzzle === $.model.puzzleId && live) {
    const toHand = search.mode === "hand" && $.model.mode !== "hand"

    return $.combine(
      ...(toHand ? [interruptSolve] : []),
      (draft) =>
        draft.evolve({
          route,
          mode: search.mode,
          objective: search.objective,
          line: 0,
          plan: null,
          autoPlay: false,
          proving: null,
          tip: null,
          tipPinned: false,
          playFx: null,
          explainTopic: null,
        }),
      ensureSolve
    )
  }

  return $.combine(leaveSession, (draft) => {
    const request = draft.model.requestSeq + 1

    return draft
      .evolve({
        route,
        puzzleId: search.puzzle,
        mode: search.mode,
        objective: search.objective,
        requestSeq: request,
        opening: request,
        tab: "lines",
        notice: null,
        tip: null,
        tipPinned: false,
        pile: "draw",
        playFx: null,
        explainTopic: null,
      })
      .run(OpenSession.make({ puzzleId: search.puzzle, request }))
  })
})

export const update = {
  HoveredCard: AppDef.update("HoveredCard", ($, { uid }) =>
    $.combine((next) => next.evolve({ hovering: uid }), inspectOpening)
  ),
  LeftCard: AppDef.update("LeftCard", ($, { uid }) =>
    $.model.hovering === uid ? $.evolve({ hovering: null }) : $.model
  ),
  FocusedCard: AppDef.update("FocusedCard", ($, { uid }) =>
    $.combine((next) => next.evolve({ focused: uid, hovering: null }), inspectOpening)
  ),
  BlurredCard: AppDef.update("BlurredCard", ($, { uid }) =>
    $.model.focused === uid ? $.evolve({ focused: null }) : $.model
  ),
  ChangedRoute: changedRoute,
  ClickedDemosLink: AppDef.update("ClickedDemosLink", ($) =>
    $.set($.model).run(Router.Load.make({ href: demosHref }).pipe(Command.asNoop))
  ),
  RequestedPuzzle: AppDef.update("RequestedPuzzle", ($, { puzzleId }) =>
    puzzleId === $.model.puzzleId && Predicate.isTagged($.model.route, "Table")
      ? $.model
      : $.evolve({ sfx: scored($.model, [cue("tick")]) }).run(
          navigate({
            ...searchOf($.model),
            puzzle: puzzleId,
            mode: puzzleId === "mirror-oracle" ? "expectimax" : $.model.mode,
          })
        )
  ),
  ToggledModeGroup: AppDef.update("ToggledModeGroup", ($, { value }) => {
    const [mode] = value

    return mode === undefined || !isTableMode(mode) || mode === $.model.mode
      ? $.model
      : $.evolve({ sfx: scored($.model, [cue("tick")]) }).run(navigate({ ...searchOf($.model), mode }))
  }),
  ToggledObjectiveGroup: AppDef.update("ToggledObjectiveGroup", ($, { value }) => {
    const [objective] = value

    return objective === undefined || !isObjective(objective) || objective === $.model.objective
      ? $.model
      : $.evolve({ sfx: scored($.model, [cue("tick")]) }).run(navigate({ ...searchOf($.model), objective }))
  }),
  SelectedFolioTab: AppDef.update("SelectedFolioTab", ($, { value }) =>
    isFolioTab(value) ? $.evolve({ tab: value }) : $.model
  ),
  RequestedPlayCard: AppDef.update("RequestedPlayCard", ($, { uid }) =>
    $.combine((draft) => draft.evolve({ plan: null }), playChoice(uid, false))
  ),
  RequestedEndTurn: AppDef.update("RequestedEndTurn", ($) =>
    $.combine((draft) => draft.evolve({ plan: null }), playChoice("end", false))
  ),
  PickedBead: AppDef.update("PickedBead", ($, { id }) =>
    $.combine(
      (draft) => draft.evolve({ autoPlay: false, plan: null, sfx: scored(draft.model, beadScore(draft.model, id)) }),
      interruptSolve,
      jump(id)
    )
  ),
  RequestedUndo: AppDef.update("RequestedUndo", ($) => {
    const parent = $.model.timeline === null ? null : activeNode($.model.timeline).parentId

    return parent === null
      ? $.evolve({ sfx: scored($.model, $.model.timeline === null ? [] : denied) })
      : $.combine(
          (draft) => draft.evolve({ autoPlay: false, plan: null, sfx: scored(draft.model, [cue("rewind")]) }),
          interruptSolve,
          jump(parent)
        )
  }),
  RequestedStepNext: AppDef.update("RequestedStepNext", ($) =>
    $.model.mode === "hand" ? $.model : $.combine(stepNext)
  ),
  ToggledAutoPlay: AppDef.update("ToggledAutoPlay", ($) => {
    if ($.model.autoPlay) {
      return $.evolve({ autoPlay: false, sfx: scored($.model, [cue("tick")]) })
    }

    return $.model.mode === "hand" ? $.model : $.combine((next) => next.evolve({ autoPlay: true }), stepNext)
  }),
  RequestedResetTurn: AppDef.update("RequestedResetTurn", ($) =>
    $.combine(
      (draft) => draft.evolve({ autoPlay: false, plan: null, sfx: scored(draft.model, resetScore(draft.model)) }),
      interruptSolve,
      jump(root)
    )
  ),
  RequestedProveLethal: AppDef.update("RequestedProveLethal", ($) => {
    if ($.model.mode !== "hand") {
      return $.model
    }

    const { timeline } = $.model

    if (timeline === null) {
      return $.model
    }

    const node = activeNode(timeline)

    if (node.view.phase !== "choose") {
      return $.evolve({ sfx: scored($.model, denied) })
    }

    const initial = AsyncResult.isSuccess($.queries.initial) ? $.queries.initial.value : undefined
    const proof = knownProofScore($.model, initial, node.id)

    return $.combine(
      (draft) => draft.evolve({ proving: node.id, tab: "lines", sfx: scored(draft.model, proof) }),
      solveFor(node.id, "optimal", "exact-lethal")
    )
  }),
  PickedLine: AppDef.update("PickedLine", ($, { index }) => $.evolve({ line: index, plan: null })),
  RequestedOpenRules: AppDef.update("RequestedOpenRules", ($) =>
    $.evolve({ rulesOpen: true, tip: null, tipPinned: false, explainAll: false, explainTopic: null })
  ),
  RequestedCloseRules: AppDef.update("RequestedCloseRules", ($) => $.evolve({ rulesOpen: false })),
  RequestedOpenTip: AppDef.update("RequestedOpenTip", ($, { tip }) =>
    $.model.tip === tip && $.model.tipPinned ? $.model : $.evolve({ tip, tipPinned: false })
  ),
  RequestedCloseTip: AppDef.update("RequestedCloseTip", ($, { tip }) =>
    $.model.tip === tip ? $.evolve({ tip: null, tipPinned: false }) : $.model
  ),
  ToggledTip: AppDef.update("ToggledTip", ($, { tip }) =>
    $.model.tip === tip && $.model.tipPinned
      ? $.evolve({ tip: null, tipPinned: false })
      : $.evolve({ tip, tipPinned: true })
  ),
  ToggledExplainAll: AppDef.update("ToggledExplainAll", ($) =>
    $.evolve({
      explainAll: !$.model.explainAll,
      explainTopic: null,
      tip: null,
      tipPinned: false,
    })
  ),
  ToggledExplainTopic: AppDef.update("ToggledExplainTopic", ($, { topic }) =>
    $.evolve({
      explainAll: false,
      explainTopic: $.model.explainTopic === topic ? null : topic,
      tip: null,
      tipPinned: false,
    })
  ),
  ClosedExplain: AppDef.update("ClosedExplain", ($) => $.evolve({ explainAll: false, explainTopic: null })),
  ClickedPile: AppDef.update("ClickedPile", ($, { pile }) => $.evolve({ pile, tab: "piles" })),
  SucceededOpenSession: AppDef.update("SucceededOpenSession", ($, { request, session }) =>
    $.model.opening === request
      ? $.combine(
          (draft) =>
            draft.evolve({
              opening: null,
              timeline: {
                sessionId: session.sessionId,
                puzzleId: draft.model.puzzleId,
                activeId: session.root.id,
                nodes: [session.root],
              },
              trailEnd: session.root.id,
              sfx: scored(draft.model, dealScore(session.root.view.hand.length)),
            }),
          afterMove
        )
      : $.set($.model).run(CloseSession.make({ sessionId: session.sessionId }))
  ),
  FailedOpenSession: AppDef.update("FailedOpenSession", ($, { message, request }) =>
    $.model.opening === request
      ? $.evolve({ opening: null, notice: `ForkScript couldn't deal this puzzle: ${plainNotice(message)}` })
      : $.model
  ),
  SucceededStepCard: AppDef.update("SucceededStepCard", ($, { node, sessionId }) => {
    const { timeline } = $.model

    if (timeline === null || !isCurrent($.model, sessionId)) {
      return $.model
    }

    const wasAssisted = $.model.steppingBySolver || $.model.mode !== "hand"
    const nextAssisted = { ...$.model.assisted, [String(node.id)]: wasAssisted }

    if (node.parentId !== timeline.activeId) {
      return $.evolve({
        stepping: false,
        steppingBySolver: false,
        assisted: nextAssisted,
        timeline: recordNode(timeline, node),
      })
    }

    const nextTimeline = withNode(timeline, node)
    const parent = node.parentId === null ? undefined : timeline.nodes[node.parentId]
    const nextFxSeq = $.model.fxSeq + 1
    const playFx = parent === undefined ? null : derivePlayFx(nextFxSeq, parent.view, node)

    const allByHand =
      $.model.mode === "hand" &&
      !wasAssisted &&
      pathTo(nextTimeline, node.id).every((entry) => entry.parentId === null || nextAssisted[String(entry.id)] !== true)

    const won = node.view.outcome?.result === "lethal" && allByHand

    return $.combine(
      (draft) =>
        draft.evolve({
          stepping: false,
          steppingBySolver: false,
          assisted: nextAssisted,
          timeline: nextTimeline,
          hovering: null,
          focused: null,
          trailEnd: node.id,
          line: 0,
          plan: advancePlan(draft.model.plan, node),
          playFx,
          fxSeq: nextFxSeq,
          sfx: scored(draft.model, stepScore(playFx, node, effectiveObjective(draft.model))),
          solved: (solved) => (won ? { ...solved, [draft.model.puzzleId]: true } : solved),
        }),
      afterMove
    )
  }),
  FailedStepCard: AppDef.update("FailedStepCard", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId)
      ? $.evolve({
          stepping: false,
          steppingBySolver: false,
          autoPlay: false,
          plan: null,
          notice: plainNotice(message),
          sfx: scored($.model, denied),
        })
      : $.model
  ),
  SucceededSolveNode: AppDef.update("SucceededSolveNode", ($, { key, report, sessionId }) =>
    isCurrent($.model, sessionId)
      ? $.combine(
          (draft) =>
            draft.evolve({
              solves: (solves) => ({ ...solves, [key]: report }),
              solving: (solving) => (solving === key ? null : solving),
              sfx: scored(draft.model, solveChime(draft.model, key, report)),
            }),
          (draft) => (draft.model.plan === null ? draft.combine(scheduleAuto) : draft.model)
        )
      : $.model
  ),
  FailedSolveNode: AppDef.update("FailedSolveNode", ($, { key, message, sessionId }) =>
    isCurrent($.model, sessionId) && $.model.solving === key
      ? $.evolve({ solving: null, autoPlay: false, notice: plainNotice(message), sfx: scored($.model, denied) })
      : $.model
  ),
  CompletedWaitBeforeAutoStep: AppDef.update("CompletedWaitBeforeAutoStep", ($, { seq }) =>
    $.model.autoPlay && seq === $.model.autoSeq ? $.combine(stepNext) : $.model
  ),
  SettledInitialState: AppDef.update("SettledInitialState", ($) =>
    $.combine(
      sounding($.model.mode !== "hand" && AsyncResult.isSuccess($.queries.initial) ? [cue("solver-done")] : []),
      ensureSolve,
      (draft) =>
        draft.model.proving === null
          ? draft.model
          : draft.combine(solveFor(draft.model.proving, "optimal", "exact-lethal")),
      scheduleAuto
    )
  ),
  ToggledSound: AppDef.update("ToggledSound", ($) =>
    $.evolve({
      sound: !$.model.sound,
      sfx: $.model.sound ? $.model.sfx : { seq: $.model.sfx.seq + 1, cues: [cue("tick")] },
    })
  ),
  LoadedSoundPreference: AppDef.update("LoadedSoundPreference", ($, { enabled }) => $.evolve({ sound: enabled })),
}
