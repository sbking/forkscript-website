import { Command, UiStruct } from "@effect/ui"
import { Equal, Predicate, Result } from "effect"
import { AsyncResult } from "effect/reactivity"

import type { SealNotice } from "#components/seal-modal"
import { diffBoards } from "#domain/board"
import type { Insight, Move, NodeId, SessionId, TimelineNode } from "#domain/game-state"
import { BuiltinLevels, checkLevel, isBuiltin } from "#domain/level"
import type { Level } from "#domain/level"
import { encodeCustomLevel, sealInfo } from "#domain/seal-token"
import type { SealToken } from "#domain/seal-token"
import type { StageCue } from "#domain/stage"
import { activeNode, inheritInsight, insightOf, kilobytes, provenLost, redoTrail, withNode } from "#domain/timeline"
import type { Timeline } from "#domain/timeline"
import { jumpChoreography, stepChoreography } from "#services/sound-choreography"
import type { ScheduledCue } from "#services/sound-choreography"
import type { SoundCue } from "#services/sound-engine"

import {
  OpenSession,
  StepMove,
  JumpToNode,
  RunForesight,
  SealSave,
  WriteSealLink,
  WakeSave,
  CloseSession,
  PlaySound,
  SavePreferences,
  ClearSaveLink,
  CopySaveLink,
  WaitBeforeDismissal,
  loadDemos,
  navigate,
} from "./app-commands.ts"
import type { SearchIntent, SearchPurpose } from "./app-message.ts"
import {
  AppDef,
  editing,
  onPlay,
  maxQueuedMoves,
  intentOf,
  builtinIndex,
  nextLevel,
  canRestart,
  pathAction,
} from "./app-state.ts"
import type { AppModel, AppToast } from "./app-state.ts"
import { AppRoutes, levelKeyOf, levelOfRoute, saveTokenOf, searchOfLevel, sessionKeyOf } from "./routes.ts"

const soundsFor = (model: AppModel, cue: SoundCue, arg: number | null = null, delayMs = 0) =>
  model.sound ? [PlaySound.make({ cue, arg, delayMs })] : []

const playSound = (cue: SoundCue, arg: number | null = null, delayMs = 0) =>
  AppDef.update(($) => $.set($.model).run(...soundsFor($.model, cue, arg, delayMs)))

const playScheduled = (scheduled: ScheduledCue) => playSound(scheduled.cue, scheduled.arg, scheduled.delayMs)

const toast = (message: string, kind: AppToast["kind"]) =>
  AppDef.update(($) => {
    const seq = $.model.toastSeq + 1

    return $.evolve({ toast: { message, kind, seq }, toastSeq: seq }).run(WaitBeforeDismissal.make({ seq }))
  })

const nudge = AppDef.update(($) => $.evolve({ nudges: (nudges) => nudges + 1 }).run(...soundsFor($.model, "deny")))

const snapCue = (cue: StageCue): StageCue => ({ seq: cue.seq + 1, kind: "snap", move: null, from: null })

const freshTimeline = (sessionId: SessionId, levelKey: string, root: TimelineNode): Timeline => ({
  sessionId,
  levelKey,
  rootId: root.id,
  activeId: root.id,
  nodes: [root],
})

const leaveSession = AppDef.update(($) =>
  $.evolve({
    timeline: null,
    busy: false,
    queued: [],
    insight: {},
    showInsight: false,
    ghosts: false,
    searching: null,
    redo: {},
    sealBusy: false,
    nudges: 0,
    guide: false,
    cue: snapCue,
  }).run(
    ...($.model.searching === null ? [] : [Command.interrupt(RunForesight)]),
    ...($.model.timeline === null ? [] : [CloseSession.make({ sessionId: $.model.timeline.sessionId })])
  )
)

const openLevel = (level: Level, token: SealToken | null) =>
  AppDef.update(($) =>
    $.combine(leaveSession, (step) => {
      const request = step.model.requestSeq + 1

      return step
        .evolve({
          level,
          levelKey: levelKeyOf(level),
          saveToken: token,
          requestSeq: request,
          opening: request,
        })
        .run(OpenSession.make({ level, token, request }))
    })
  )

const startWake = (link: string) =>
  AppDef.update(($) => {
    const request = $.model.requestSeq + 1

    return $.evolve({ requestSeq: request, opening: request }).run(WakeSave.make({ link, request }))
  })

const interruptSearch = AppDef.update(($) =>
  $.model.searching === null ? $.model : $.evolve({ searching: null }).run(Command.interrupt(RunForesight))
)

const move = (direction: Move) =>
  AppDef.update(($) => {
    const { timeline } = $.model

    if (timeline === null || $.model.busy) {
      return $.model.queued.length < maxQueuedMoves && (timeline !== null || $.model.opening !== null)
        ? $.evolve({ queued: (queued) => [...queued, direction] })
        : $.model
    }

    const from = activeNode(timeline)

    if (from.status !== "playing") {
      return $.combine(nudge)
    }

    return $.combine(interruptSearch, (step) =>
      step.evolve({ busy: true }).run(StepMove.make({ sessionId: timeline.sessionId, from: from.id, move: direction }))
    )
  })

const drainQueue = AppDef.update(($) => {
  const [first, ...rest] = $.model.queued

  if (first === undefined || $.model.timeline === null) {
    return $.model
  }

  if (activeNode($.model.timeline).status !== "playing") {
    return $.evolve({ queued: [] })
  }

  return $.combine((step) => step.evolve({ queued: rest }), move(first))
})

const jump = (id: NodeId) =>
  AppDef.update(($) => {
    const { timeline } = $.model

    if (timeline === null || $.model.busy || id === timeline.activeId || timeline.nodes[id] === undefined) {
      return $.model
    }

    return $.combine(interruptSearch, (step) =>
      step
        .evolve({ busy: true, redo: (redo) => ({ ...redo, ...redoTrail(timeline, timeline.activeId, id) }) })
        .run(JumpToNode.make({ sessionId: timeline.sessionId, id }))
    )
  })

const announce = (insight: Insight) =>
  insight.solvable
    ? playSound("foresight", insight.optimalMoves.length)
    : playSound(insight.truncated ? "unknown" : "unwinnable")

const search = (timeline: Timeline, purpose: SearchPurpose) =>
  AppDef.update(($) => {
    const running = $.model.searching
    const asked = intentOf(timeline.activeId, purpose)

    if (running?.nodeId === timeline.activeId) {
      return $.evolve({
        searching: {
          nodeId: running.nodeId,
          wantPath: running.wantPath || asked.wantPath,
          wantGhosts: running.wantGhosts || asked.wantGhosts,
          wantHint: running.wantHint || asked.wantHint,
        },
      })
    }

    return $.evolve({ searching: asked }).run(
      RunForesight.make({ sessionId: timeline.sessionId, nodeId: timeline.activeId, purpose })
    )
  })

const searchOpening = AppDef.update(($) => {
  const { timeline } = $.model

  if (timeline === null || $.model.queued.length > 0) {
    return $.model
  }

  const node = activeNode(timeline)

  if (node.status !== "playing" || $.model.insight[String(node.id)] !== undefined) {
    return $.model
  }

  return $.combine(search(timeline, "auto"))
})

const useInsight = (insight: Insight, purpose: SearchPurpose) =>
  AppDef.update(($) => {
    if (purpose === "foresight") {
      return $.combine((step) => step.evolve({ showInsight: true }), announce(insight))
    }

    if (purpose === "hint") {
      const [first] = insight.optimalMoves

      return $.combine(
        (step) => step.evolve({ showInsight: true }),
        insight.solvable && first !== undefined ? move(first) : announce(insight)
      )
    }

    if (purpose === "ghosts") {
      return $.combine((step) => step.evolve({ ghosts: true }), playSound("ghosts"))
    }

    return $.model
  })

const useIntent = (insight: Insight, intent: SearchIntent) =>
  AppDef.update(($) => {
    if (!intent.wantHint && !intent.wantPath) {
      return intent.wantGhosts ? $.combine(useInsight(insight, "ghosts")) : $.model
    }

    const apply = useInsight(insight, intent.wantHint ? "hint" : "foresight")

    return intent.wantGhosts ? $.combine((step) => step.evolve({ ghosts: true }), apply) : $.combine(apply)
  })

const pickLevel = (index: number) =>
  AppDef.update(($) => {
    const level = BuiltinLevels[index]

    return level === undefined
      ? $.model
      : $.set($.model).run(navigate(AppRoutes.Play({ search: { level: level.id } })), ...soundsFor($.model, "tick"))
  })

const pickCustomLevel = AppDef.update(($) =>
  onPlay($.model)
    ? $.model
    : $.set($.model).run(
        navigate(AppRoutes.Play({ search: searchOfLevel($.model.level) })),
        ...soundsFor($.model, "tick")
      )
)

const takeNextLevel = AppDef.update(($) =>
  !onPlay($.model) || nextLevel($.model) === undefined ? $.model : $.combine(pickLevel(builtinIndex($.model.level) + 1))
)

const sealTurn = AppDef.update(($) => {
  const { timeline } = $.model

  if (!onPlay($.model) || timeline === null || $.model.sealBusy || $.model.busy) {
    return $.model
  }

  const node = activeNode(timeline)

  if (node.status !== "playing") {
    return $.combine(toast("Only an active turn can be saved", "bad"), nudge)
  }

  return $.evolve({ sealBusy: true }).run(
    SealSave.make({
      sessionId: timeline.sessionId,
      nodeId: node.id,
      levelId: $.model.level.id,
      custom: isBuiltin($.model.level) ? null : $.model.level,
      turn: node.turn,
    })
  )
})

const toggleSound = AppDef.update(($) => {
  const sound = !$.model.sound

  return $.evolve({ sound }).run(
    SavePreferences.make({ preferences: { sound, progress: $.model.progress } }),
    ...(sound ? [PlaySound.make({ cue: "tick", arg: null, delayMs: 0 })] : [])
  )
})

const toggleEditor = AppDef.update(($) =>
  $.set($.model).run(
    navigate(
      editing($.model)
        ? AppRoutes.Play({ search: searchOfLevel($.model.level) })
        : AppRoutes.Editor({ search: searchOfLevel($.model.level) })
    ),
    ...soundsFor($.model, "tick")
  )
)

const liveTurn = (
  model: AppModel
): { readonly timeline: Timeline; readonly node: TimelineNode } | "refused" | undefined => {
  const { timeline } = model

  if (!onPlay(model) || timeline === null || model.busy) {
    return undefined
  }

  const node = activeNode(timeline)

  return node.status === "playing" ? { timeline, node } : "refused"
}

const undo = AppDef.update(($) => {
  const node = !onPlay($.model) || $.model.timeline === null || $.model.busy ? undefined : activeNode($.model.timeline)

  if (node === undefined) {
    return $.model
  }

  return node.parentId === null ? $.combine(nudge) : $.combine(jump(node.parentId))
})

const redo = AppDef.update(($) => {
  const node = !onPlay($.model) || $.model.timeline === null || $.model.busy ? undefined : activeNode($.model.timeline)

  if (node === undefined) {
    return $.model
  }

  const next = $.model.redo[String(node.id)]

  return next === undefined ? $.combine(nudge) : $.combine(jump(next))
})

const restart = AppDef.update(($) => {
  const { level, route, seal, timeline } = $.model

  if (!onPlay($.model) || timeline === null || $.model.busy) {
    return $.model
  }

  if (!canRestart(timeline)) {
    return $.combine(nudge)
  }

  if (timeline.activeId !== timeline.rootId) {
    return $.combine(jump(timeline.rootId))
  }

  return $.combine(openLevel(level, null), (step) =>
    step
      .evolve({ seal: seal?.href === null ? null : seal })
      .run(
        ClearSaveLink.make(),
        ...(Predicate.isTagged(route, "Play") && route.search.save !== undefined
          ? [navigate(AppRoutes.Play({ search: searchOfLevel(level) }))]
          : []),
        ...soundsFor(step.model, "rewind")
      )
  )
})

const foresight = AppDef.update(($) => {
  const live = liveTurn($.model)

  if (live === undefined) {
    return $.model
  }

  if (live === "refused") {
    return $.combine(nudge)
  }

  const known = $.model.insight[String(live.node.id)]

  if (provenLost(known)) {
    return $.model
  }

  if (pathAction($.model, known) === "hide") {
    return $.evolve({ showInsight: false }).run(...soundsFor($.model, "tick"))
  }

  return known === undefined || known.derived
    ? $.combine(search(live.timeline, "foresight"))
    : $.combine(useInsight(known, "foresight"))
})

const hint = AppDef.update(($) => {
  const live = liveTurn($.model)

  if (live === undefined) {
    return $.model
  }

  if (live === "refused") {
    return $.combine(nudge)
  }

  const known = $.model.insight[String(live.node.id)]

  if (provenLost(known)) {
    return $.model
  }

  return known === undefined ? $.combine(search(live.timeline, "hint")) : $.combine(useInsight(known, "hint"))
})

const ghosts = AppDef.update(($) => {
  const live = liveTurn($.model)

  if (live === undefined) {
    return $.model
  }

  if (live === "refused") {
    return $.combine(nudge)
  }

  if ($.model.ghosts) {
    return $.evolve({ ghosts: false }).run(...soundsFor($.model, "tick"))
  }

  const known = $.model.insight[String(live.node.id)]

  return known?.ghostPaths === null || known?.ghostPaths === undefined
    ? $.combine(search(live.timeline, "ghosts"))
    : $.combine(useInsight(known, "ghosts"))
})

const stepSounds = (model: AppModel, from: TimelineNode, node: TimelineNode, direction: Move) =>
  model.sound
    ? stepChoreography(diffBoards(from.board, node.board, direction), node.status, node.reason).map((scheduled) =>
        PlaySound.make(scheduled)
      )
    : []

const recordWin = (node: TimelineNode) =>
  AppDef.update(($) => {
    if (node.status !== "win" || !isBuiltin($.model.level)) {
      return $.model
    }

    const best = $.model.progress[$.model.level.id]

    if (best !== undefined && best <= node.turn) {
      return $.model
    }

    const progress = { ...$.model.progress, [$.model.level.id]: node.turn }

    return $.evolve({ progress }).run(SavePreferences.make({ preferences: { sound: $.model.sound, progress } }))
  })

const sealLine = (token: SealToken) => {
  const { bytes } = sealInfo(token)

  return { bytes, size: kilobytes(bytes), count: bytes.toLocaleString("en-US") }
}

const isCurrent = (model: AppModel, sessionId: SessionId) => model.timeline?.sessionId === sessionId

const changedRoute = AppDef.update("ChangedRoute", ($, { route }) => {
  if (Predicate.isTagged(route, "NotFound")) {
    return $.evolve({ route })
  }

  const level = levelOfRoute(route)
  const token = saveTokenOf(route)
  const live = $.model.timeline !== null || $.model.opening !== null

  const sameTurn =
    !Predicate.isTagged(route, "Play") || token === $.model.saveToken || token === saveTokenOf($.model.route)

  if (levelKeyOf(level) === $.model.levelKey && live && sameTurn) {
    return $.evolve({ route })
  }

  return $.combine(
    (step) => step.evolve({ route, seal: null, toast: null }),
    openLevel(level, token),
    (step) => step.set(step.model).run(ClearSaveLink.make())
  )
})

const succeededStepMove = AppDef.update("SucceededStepMove", ($, { from, move: direction, node, sessionId }) => {
  const { timeline } = $.model

  if (timeline === null || !isCurrent($.model, sessionId)) {
    return $.model
  }

  const parent = timeline.nodes[from]

  if (parent === undefined) {
    return $.model
  }

  const own = $.model.insight[String(node.id)]
  const inherited = own === undefined ? inheritInsight($.model.insight[String(from)], node, direction) : undefined

  const unsearched = own === undefined && inherited === undefined

  return $.combine(
    (step) =>
      step
        .evolve({
          busy: false,
          ghosts: false,
          showInsight: (shown) => shown && !unsearched,
          timeline: UiStruct.evolve(timeline, { nodes: withNode(timeline, node), activeId: node.id }),
          insight: (insight) => (inherited === undefined ? insight : { ...insight, [String(node.id)]: inherited }),
          cue: (cue) => ({ seq: cue.seq + 1, kind: "step", move: direction, from: parent.board }),
        })
        .run(...stepSounds(step.model, parent, node, direction)),
    recordWin(node),
    drainQueue
  )
})

const succeededJumpToNode = AppDef.update("SucceededJumpToNode", ($, { node, sessionId }) => {
  const { timeline } = $.model

  if (timeline === null || !isCurrent($.model, sessionId)) {
    return $.model
  }

  const from = activeNode(timeline)
  const forward = node.turn > from.turn

  const unsearched = $.model.insight[String(node.id)] === undefined

  return $.combine(
    (step) =>
      step.evolve({
        busy: false,
        ghosts: false,
        showInsight: (shown) => shown && !unsearched,
        timeline: UiStruct.evolve(timeline, { nodes: withNode(timeline, node), activeId: node.id }),
        cue: (cue) => ({ seq: cue.seq + 1, kind: forward ? "forward" : "rewind", move: null, from: from.board }),
      }),
    playScheduled(jumpChoreography(forward)),
    drainQueue
  )
})

const succeededRunForesight = AppDef.update("SucceededRunForesight", ($, { nodeId, purpose, report, sessionId }) => {
  const { timeline } = $.model

  if (timeline === null || !isCurrent($.model, sessionId)) {
    return $.model
  }

  const node = timeline.nodes[nodeId]

  if (node === undefined) {
    return $.model
  }

  const insight = insightOf(report, node.turn)

  const asked = $.model.searching?.nodeId === nodeId ? $.model.searching : intentOf(nodeId, purpose)

  return $.combine(
    (step) =>
      step.evolve({
        searching: (searching) => (searching?.nodeId === nodeId ? null : searching),
        insight: (known) => ({ ...known, [String(nodeId)]: insight }),
      }),

    ...(nodeId === timeline.activeId ? [useIntent(insight, asked)] : [])
  )
})

const sealCopied = (token: SealToken) => `${sealLine(token).size} turn snapshot link copied`

const succeededSealSave = AppDef.update("SucceededSealSave", ($, { hash, href, sessionId, token, turn }) => {
  if (!isCurrent($.model, sessionId)) {
    return $.model
  }

  const { count } = sealLine(token)
  const main = sealCopied(token)

  const notice: SealNotice = {
    main,
    sub: `${count} bytes · turn ${turn} of ${$.model.level.name} · ${href.length.toLocaleString("en-US")}-char URL`,
    href,
  }

  return $.combine(
    (step) => step.evolve({ sealBusy: false, seal: notice }).run(WriteSealLink.make({ hash, href })),
    toast(main, "good"),
    playSound("seal")
  )
})

const completedWriteSealLink = AppDef.update("CompletedWriteSealLink", ($, { copied, href }) => {
  const { seal } = $.model

  if (copied || seal === null || seal.href !== href) {
    return $.model
  }

  const main = seal.main.replace(/ copied$/u, " · URL is in the address bar")

  return $.combine(
    (step) => step.evolve({ seal: { ...seal, main } }),
    toast("Copy failed · the link is in the address bar", "bad")
  )
})

const succeededWakeSave = AppDef.update("SucceededWakeSave", ($, { level, request, session, token }) => {
  if ($.model.opening !== request) {
    return $.set($.model).run(CloseSession.make({ sessionId: session.sessionId }))
  }

  const { count, size } = sealLine(token)
  const levelKey = levelKeyOf(level)
  const main = `Resumed turn ${session.root.turn} from a ${size} saved snapshot`
  const play = AppRoutes.Play({ search: searchOfLevel(level) })
  const moves = !onPlay($.model) || sessionKeyOf($.model.route) !== sessionKeyOf(play)

  const pending = $.model.timeline === null ? $.model.queued : []

  return $.combine(
    leaveSession,
    (step) =>
      step
        .evolve({
          level,
          levelKey,
          saveToken: null,
          opening: null,
          sealModal: false,
          wakes: (wakes) => wakes + 1,
          timeline: freshTimeline(session.sessionId, levelKey, session.root),
          queued: pending,
          seal: { main, sub: `${count} bytes · fresh session · no moves replayed`, href: null },
        })
        .run(...(moves ? [navigate(play)] : [])),
    searchOpening,
    drainQueue,
    toast(main, "good"),
    playSound("wake")
  )
})

const failedWakeSave = AppDef.update("FailedWakeSave", ($, { message, request }) => {
  if ($.model.opening !== request) {
    return $.model
  }

  return $.combine(
    (step) => step.evolve({ opening: null }),
    toast(message, "bad"),

    $.model.timeline === null ? openLevel($.model.level, null) : nudge
  )
})

export const update = {
  ChangedRoute: changedRoute,
  ChangedSaveHash: AppDef.update("ChangedSaveHash", ($, { hash }) =>
    hash.startsWith("#save=") ? $.combine(startWake(hash)) : $.model
  ),
  RequestedMove: AppDef.update("RequestedMove", ($, { move: direction }) =>
    onPlay($.model) ? $.combine(move(direction)) : $.model
  ),
  RequestedUndo: undo,
  RequestedRedo: redo,
  RequestedRestart: restart,
  RequestedForesight: foresight,
  RequestedHint: hint,
  ToggledGhosts: ghosts,
  RequestedSeal: sealTurn,
  ToggledSound: toggleSound,
  ToggledEditor: toggleEditor,
  RequestedNextLevel: takeNextLevel,
  RequestedLevel: AppDef.update("RequestedLevel", ($, { index }) => $.combine(pickLevel(index))),
  RequestedCustomLevel: pickCustomLevel,
  ClickedBanner: AppDef.update("ClickedBanner", ($) => {
    const node = $.model.timeline === null ? undefined : activeNode($.model.timeline)

    return node?.status === "win" && nextLevel($.model) !== undefined ? $.combine(takeNextLevel) : $.combine(undo)
  }),
  RequestedOpenSealModal: AppDef.update("RequestedOpenSealModal", ($) =>
    $.evolve({ sealModal: true, codeModal: false, guide: false }).run(...soundsFor($.model, "tick"))
  ),
  RequestedOpenCodeModal: AppDef.update("RequestedOpenCodeModal", ($) =>
    $.evolve({ codeModal: true, sealModal: false, guide: false }).run(...soundsFor($.model, "tick"))
  ),
  RequestedCloseCodeModal: AppDef.update("RequestedCloseCodeModal", ($) => $.evolve({ codeModal: false })),
  ToggledGuide: AppDef.update("ToggledGuide", ($) =>
    $.evolve({ guide: (open) => !open, codeModal: false, sealModal: false }).run(...soundsFor($.model, "tick"))
  ),
  ClosedGuide: AppDef.update("ClosedGuide", ($) => $.evolve({ guide: false })),
  ClickedDemosLink: AppDef.update("ClickedDemosLink", ($) => $.set($.model).run(loadDemos)),
  PickedTimelineNode: AppDef.update("PickedTimelineNode", ($, { id }) =>
    onPlay($.model) ? $.combine(jump(id)) : $.model
  ),
  EditedLevel: AppDef.update("EditedLevel", ($, { level }) =>
    $.evolve({ editorDraft: { levelKey: $.model.levelKey, level } })
  ),
  RequestedPlayEditor: AppDef.update("RequestedPlayEditor", ($, { level }) =>
    Result.match(checkLevel(level), {
      onFailure: (problem) => $.combine(toast(problem, "bad")),
      onSuccess: (checked) =>
        $.set($.model).run(
          navigate(AppRoutes.Play({ search: { custom: encodeCustomLevel(checked) } })),
          ...soundsFor($.model, "tick")
        ),
    })
  ),
  RequestedCloseEditor: toggleEditor,
  RequestedCloseSealModal: AppDef.update("RequestedCloseSealModal", ($) => $.evolve({ sealModal: false })),
  RequestedCopySealLink: AppDef.update("RequestedCopySealLink", ($) =>
    $.model.seal?.href === null || $.model.seal === null
      ? $.model
      : $.set($.model).run(CopySaveLink.make({ text: $.model.seal.href }))
  ),
  RequestedWakeSeal: AppDef.update("RequestedWakeSeal", ($, { text }) =>
    $.model.opening === null ? $.combine(startWake(text)) : $.model
  ),
  CompletedLoadPreferences: AppDef.update("CompletedLoadPreferences", ($, { preferences }) =>
    $.evolve({ live: true, sound: preferences.sound, progress: preferences.progress })
  ),
  CompletedReadSaveLink: AppDef.update("CompletedReadSaveLink", ($, { hash }) => {
    if (hash.startsWith("#save=")) {
      return $.combine(startWake(hash))
    }

    return $.model.timeline === null && $.model.opening === null
      ? $.combine(openLevel($.model.level, $.model.saveToken))
      : $.model
  }),
  SucceededOpenSession: AppDef.update("SucceededOpenSession", ($, { request, session }) => {
    if ($.model.opening !== request) {
      return $.set($.model).run(CloseSession.make({ sessionId: session.sessionId }))
    }

    const { initial } = $.queries
    const { root, sessionId } = session

    const openingInsight =
      request === 1 &&
      $.model.saveToken === null &&
      AsyncResult.isSuccess(initial) &&
      Equal.equals(initial.value.root, root)
        ? initial.value.insight
        : null

    return $.combine(
      (step) =>
        step.evolve({
          opening: null,
          timeline: freshTimeline(sessionId, step.model.levelKey, root),
          insight: openingInsight === null ? {} : { [String(root.id)]: openingInsight },
          cue: snapCue,
        }),
      searchOpening,
      drainQueue
    )
  }),
  FailedOpenSession: AppDef.update("FailedOpenSession", ($, { message, request }) =>
    $.model.opening === request
      ? $.combine(
          (step) => step.evolve({ opening: null, queued: [] }),
          toast(message, "bad"),

          ...($.model.saveToken === null ? [] : [openLevel($.model.level, null)])
        )
      : $.model
  ),
  SucceededStepMove: succeededStepMove,
  FailedStepMove: AppDef.update("FailedStepMove", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId)
      ? $.combine((step) => step.evolve({ busy: false, queued: [] }), toast(message, "bad"))
      : $.model
  ),
  SucceededJumpToNode: succeededJumpToNode,
  FailedJumpToNode: AppDef.update("FailedJumpToNode", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId)
      ? $.combine((step) => step.evolve({ busy: false, queued: [] }), toast(message, "bad"))
      : $.model
  ),
  SucceededRunForesight: succeededRunForesight,
  FailedRunForesight: AppDef.update("FailedRunForesight", ($, { message, nodeId, sessionId }) =>
    isCurrent($.model, sessionId)
      ? $.combine(
          (step) => step.evolve({ searching: (searching) => (searching?.nodeId === nodeId ? null : searching) }),
          toast(message, "bad")
        )
      : $.model
  ),
  SucceededSealSave: succeededSealSave,
  CompletedWriteSealLink: completedWriteSealLink,
  FailedSealSave: AppDef.update("FailedSealSave", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId)
      ? $.combine((step) => step.evolve({ sealBusy: false }), toast(message, "bad"))
      : $.model
  ),
  SucceededWakeSave: succeededWakeSave,
  FailedWakeSave: failedWakeSave,
  CompletedCopySaveLink: AppDef.update("CompletedCopySaveLink", ($, { copied }) =>
    $.combine(
      toast(copied ? "Save link copied" : "Copy failed · the link is in the address bar", copied ? "good" : "bad")
    )
  ),
  CompletedWaitBeforeDismissal: AppDef.update("CompletedWaitBeforeDismissal", ($, { seq }) =>
    $.model.toast?.seq === seq ? $.evolve({ toast: null }) : $.model
  ),
}
