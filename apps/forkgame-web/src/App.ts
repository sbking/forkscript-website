import { Command, Component, Head, Router, Subscription, UiStruct } from "@effect/ui"
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html"
import { Duration, Effect, Option, Result, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"

import { CodeModal } from "#components/CodeModal"
import {
  ExplainButton,
  type ExplainContext,
  ExplainGuideBar,
  ExplainPopover,
  ExplainToggle,
  explainTriggerLabel,
  levelObjective,
  XrayCallout,
  xrayCopyFor,
  type XrayCopy,
} from "#components/Explain"
import { CopyLine, ForesightPanel, summarizeForesight } from "#components/ForesightPanel"
import { GameStage } from "#components/GameStage"
import { enterClicks, LevelEditor } from "#components/LevelEditor"
import { SealModal, SealNotice } from "#components/SealModal"
import { type NodeMark, TimelineTree } from "#components/TimelineTree"
import { WebMcpBridge } from "#components/web-mcp-bridge"
import { diffBoards, previewBoard } from "#domain/Board"
import { type Insight, type Move, NodeId, SessionId, type TimelineNode } from "#domain/GameState"
import { BuiltinLevels, checkLevel, findBuiltin, isBuiltin, Level, LevelId, LevelShape } from "#domain/Level"
import {
  encodeCustomLevel,
  formatSaveLink,
  parseSaveLink,
  parseSealToken,
  saveHashOf,
  SealToken,
  sealInfo,
} from "#domain/SealToken"
import { StageCue, type StageScene } from "#domain/Stage"
import {
  activeNode,
  inheritInsight,
  insightOf,
  InsightMap,
  kilobytes,
  plural,
  provenLost,
  redoTrail,
  softlockTarget,
  Timeline,
  type TimelineGraph,
  withNode,
} from "#domain/Timeline"

import { AppMessage, ExplainTopic, SearchIntent, SearchPurpose } from "./AppMessage.ts"
import { type InitialSnapshot, InitialLevelSession } from "./queries/InitialLevelSession.ts"
import { AppRoute, levelKeyOf, levelOfRoute, saveTokenOf, searchOfLevel, sessionKeyOf } from "./routes.ts"
import { ForkGameVm } from "./services/ForkGameVm.ts"
import { PlayerPreferences, Preferences } from "./services/Preferences.ts"
import { SaveLinks } from "./services/SaveLinks.ts"
import { jumpChoreography, type ScheduledCue, stepChoreography } from "./services/SoundChoreography.ts"
import { SoundCue, SoundEngine } from "./services/SoundEngine.ts"
import { boardRows } from "./webmcp/forkgame-tools.ts"
import type { AgentSnapshot } from "./webmcp/forkgame-tools.ts"

// ---------------------------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------------------------

/**
 * Opens a level in the VM, or wakes a `?save=` token for it. A newer open interrupts an older one, so picking
 * levels quickly ends on the last one picked; `request` names the open, so a late answer is recognised.
 */
export class OpenSession extends Command.Service<OpenSession>()("forkgame/OpenSession", {
  args: { level: Level, token: Schema.NullOr(SealToken), request: Schema.Int },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* ForkGameVm
      return ({ level, request, token }) =>
        vm.openSession(level, Option.fromNullishOr(token)).pipe(
          Effect.match({
            onSuccess: (session) => AppMessage.SucceededOpenSession({ request, session }),
            onFailure: (error) => AppMessage.FailedOpenSession({ request, message: error.message }),
          })
        )
    })
  )
}

/** Resumes a paused turn with one move. Moves run one at a time, in the order they were pressed. */
export class StepMove extends Command.Service<StepMove>()("forkgame/StepMove", {
  args: { sessionId: SessionId, from: NodeId, move: Schema.Literals(["N", "S", "E", "W", "WAIT"]) },
  success: AppMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* ForkGameVm
      return ({ from, move, sessionId }) =>
        vm.step(sessionId, from, move).pipe(
          Effect.match({
            onSuccess: (node) => AppMessage.SucceededStepMove({ sessionId, from, move, node }),
            onFailure: (error) => AppMessage.FailedStepMove({ sessionId, message: error.message }),
          })
        )
    })
  )
}

/** Jumps to a node of the timeline. Nothing is replayed: the node keeps its own continuation. */
export class JumpToNode extends Command.Service<JumpToNode>()("forkgame/JumpToNode", {
  args: { sessionId: SessionId, id: NodeId },
  success: AppMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* ForkGameVm
      return ({ id, sessionId }) =>
        vm.jumpTo(sessionId, id).pipe(
          Effect.match({
            onSuccess: (node) => AppMessage.SucceededJumpToNode({ sessionId, node }),
            onFailure: (error) => AppMessage.FailedJumpToNode({ sessionId, message: error.message }),
          })
        )
    })
  )
}

/**
 * Foresight: explores the possible futures of a node by resuming copies of its continuation. A newer search, or a
 * move, interrupts it, and the interrupt reaches the search inside the VM.
 */
export class RunForesight extends Command.Service<RunForesight>()("forkgame/RunForesight", {
  args: { sessionId: SessionId, nodeId: NodeId, purpose: SearchPurpose },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* ForkGameVm
      return ({ nodeId, purpose, sessionId }) =>
        vm.foresight(sessionId, nodeId, Option.none()).pipe(
          Effect.match({
            onSuccess: (report) => AppMessage.SucceededRunForesight({ sessionId, nodeId, purpose, report }),
            onFailure: (error) => AppMessage.FailedRunForesight({ sessionId, nodeId, message: error.message }),
          })
        )
    })
  )
}

/**
 * Saves an active turn into a sealed snapshot token and works out its save link. It changes nothing on the page: writing the
 * link into the hash and copying it waits for `WriteSealLink`, which runs only once the seal is known to belong to the
 * session still on screen.
 */
export class SealSave extends Command.Service<SealSave>()("forkgame/SealSave", {
  args: {
    sessionId: SessionId,
    nodeId: NodeId,
    levelId: LevelId,
    custom: Schema.NullOr(Level),
    turn: Schema.Int,
  },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* ForkGameVm
      const links = yield* SaveLinks
      return ({ custom, levelId, nodeId, sessionId, turn }) =>
        vm.sealSave(sessionId, nodeId).pipe(
          Effect.flatMap((token) => {
            const hash = formatSaveLink(token, levelId, Option.fromNullishOr(custom))
            return Effect.map(links.hrefOf(hash), (href) =>
              AppMessage.SucceededSealSave({ sessionId, token, hash, href, turn })
            )
          }),
          Effect.catch((error) => Effect.succeed(AppMessage.FailedSealSave({ sessionId, message: error.message })))
        )
    })
  )
}

/**
 * Writes a seal's link into the hash and copies it. A newer seal's write replaces an older one still running. It
 * reports back only to say the copy failed, so the notice stops claiming it.
 */
export class WriteSealLink extends Command.Service<WriteSealLink>()("forkgame/WriteSealLink", {
  args: { hash: Schema.String, href: Schema.String },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* SaveLinks
      return ({ hash, href }) =>
        links.writeHash(hash).pipe(
          Effect.andThen(links.copy(href)),
          Effect.map((copied) => AppMessage.CompletedWriteSealLink({ href, copied }))
        )
    })
  )
}

/**
 * Wakes a save link in a fresh session. A link that names no level tries each built-in one: the guest rejects a save
 * sealed for a different level.
 */
export class WakeSave extends Command.Service<WakeSave>()("forkgame/WakeSave", {
  args: { link: Schema.String, request: Schema.Int },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* ForkGameVm
      return ({ link, request }) =>
        Option.match(parseSaveLink(saveHashOf(link)), {
          onNone: () =>
            parseSealToken(link).pipe(
              Effect.match({
                onSuccess: () =>
                  AppMessage.FailedWakeSave({ request, message: "Save did not resume: unreadable save link" }),
                onFailure: (error) =>
                  AppMessage.FailedWakeSave({ request, message: `Save did not resume: ${error.message}` }),
              })
            ),
          onSome: ({ custom, levelId, token }) =>
            Effect.gen(function* () {
              const named = Option.flatMap(levelId, (id) => Option.fromNullishOr(findBuiltin(id)))
              const candidates = Option.isSome(custom)
                ? [custom.value]
                : Option.isSome(named)
                  ? [named.value]
                  : BuiltinLevels
              let failure = "unreadable save link"
              for (const level of candidates) {
                const woken = yield* Effect.result(vm.wakeSave(level, token))
                if (Result.isSuccess(woken)) {
                  return AppMessage.SucceededWakeSave({ request, session: woken.success, level, token })
                }
                failure = woken.failure.message
              }
              return AppMessage.FailedWakeSave({ request, message: `Save did not resume: ${failure}` })
            }),
        })
    })
  )
}

/** Closes a session the page no longer shows, aborting its continuations. */
export class CloseSession extends Command.Service<CloseSession>()("forkgame/CloseSession", {
  args: { sessionId: SessionId },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* ForkGameVm
      return ({ sessionId }) => vm.closeSession(sessionId)
    })
  )
}

/** Plays a sound cue after `delayMs`, so it lands on the frame the stage draws it (see `SoundChoreography`). */
export class PlaySound extends Command.Service<PlaySound>()("forkgame/PlaySound", {
  args: { cue: SoundCue, arg: Schema.NullOr(Schema.Finite), delayMs: Schema.Int },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sound = yield* SoundEngine
      return ({ arg, cue, delayMs }) =>
        Effect.andThen(
          delayMs > 0 ? Effect.sleep(Duration.millis(delayMs)) : Effect.void,
          sound.play(cue, arg ?? undefined)
        )
    })
  )
}

/** Reads the player's preferences: sound on or off, and their best solves. */
export class LoadPreferences extends Command.Service<LoadPreferences>()("forkgame/LoadPreferences", {
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const preferences = yield* Preferences
      return () =>
        Effect.map(preferences.load, (loaded) => AppMessage.CompletedLoadPreferences({ preferences: loaded }))
    })
  )
}

/** Stores the player's preferences. */
export class SavePreferences extends Command.Service<SavePreferences>()("forkgame/SavePreferences", {
  args: { preferences: PlayerPreferences },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* Preferences
      return ({ preferences }) => store.save(preferences)
    })
  )
}

/** Reads the page's hash, where a seal link carries its token. */
export class ReadSaveLink extends Command.Service<ReadSaveLink>()("forkgame/ReadSaveLink", {
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* SaveLinks
      return () => Effect.map(links.readHash, (hash) => AppMessage.CompletedReadSaveLink({ hash }))
    })
  )
}

/** Removes a save link from the hash once the page moved on from it. */
export class ClearSaveLink extends Command.Service<ClearSaveLink>()("forkgame/ClearSaveLink", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* SaveLinks
      return () => links.clearHash
    })
  )
}

/** Copies the last seal's link again. */
export class CopySaveLink extends Command.Service<CopySaveLink>()("forkgame/CopySaveLink", {
  args: { text: Schema.String },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* SaveLinks
      return ({ text }) => Effect.map(links.copy(text), (copied) => AppMessage.CompletedCopySaveLink({ copied }))
    })
  )
}

/** How long a toast stays up. */
export const ToastMs = 3400

/** Waits out a toast; `seq` names the toast, so a newer one isn't dismissed early. */
export const WaitBeforeDismissal = Command.make(
  "forkgame/WaitBeforeDismissal",
  { args: { seq: Schema.Int }, mode: "switch" },
  ({ seq }) => Effect.as(Effect.sleep(Duration.millis(ToastMs)), AppMessage.CompletedWaitBeforeDismissal({ seq }))
)

const navigate = (route: AppRoute) => Router.push(AppRoute, route).pipe(Command.asNoop)

/**
 * The gallery of all ten demos, at the site's root, outside this app's base. A full document load: the catch-all
 * route would parse `/` too, so the Router would otherwise render this app's 404 in place.
 */
export const demosHref = "/"
const loadDemos = Router.Load.make({ href: demosHref }).pipe(Command.asNoop)

// ---------------------------------------------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------------------------------------------

export const AppToast = Schema.Struct({
  message: Schema.String,
  kind: Schema.Literals(["good", "bad"]),
  seq: Schema.Int,
})
export type AppToast = typeof AppToast.Type

/** The editor's last draft, for the level it started from, so leaving the editor never loses an edit. */
export const EditorDraft = Schema.Struct({ levelKey: Schema.String, level: LevelShape })
export type EditorDraft = typeof EditorDraft.Type

/** The root's props: the route the Router reads. */
export const AppProps = Schema.Struct({ route: AppRoute })
export type AppProps = typeof AppProps.Type

/**
 * The game's state. The VM holds the live continuations; the page holds the timeline of boards the VM reported,
 * what Foresight said about them, and what the panel shows.
 */
export const AppModel = Schema.Struct({
  route: AppRoute,
  /** Whether the page runs in a browser yet: set once the player's preferences load, which the server never does. */
  live: Schema.Boolean,
  sound: Schema.Boolean,
  progress: Schema.Record(Schema.String, Schema.Int),
  level: Level,
  levelKey: Schema.String,
  /** The sealed turn the route woke the session from, so a different `?save=` on the same level opens again. */
  saveToken: Schema.NullOr(SealToken),
  timeline: Schema.NullOr(Timeline),
  /** Numbers each open and wake, so a late answer to a superseded one is recognised. */
  requestSeq: Schema.Int,
  /** The open or wake running that will replace the session on screen, if any. */
  opening: Schema.NullOr(Schema.Int),
  /** A step or a jump is running; moves pressed meanwhile wait in `queued`. */
  busy: Schema.Boolean,
  queued: Schema.Array(Schema.Literals(["N", "S", "E", "W", "WAIT"])),
  insight: InsightMap,
  showInsight: Schema.Boolean,
  ghosts: Schema.Boolean,
  /**
   * The search running for a node, and everything the player asked of it while it runs: the path (F), the ghost
   * swarm (G), a hint (H). A search with none of them is the quiet opening search. Asking again while it runs adds
   * to what it answers instead of restarting it.
   */
  searching: Schema.NullOr(SearchIntent),
  redo: Schema.Record(Schema.String, NodeId),
  cue: StageCue,
  seal: Schema.NullOr(SealNotice),
  sealModal: Schema.Boolean,
  /** The Code dialog, which shows the puzzle's game loop and the search that forks it. */
  codeModal: Schema.Boolean,
  /** Whether the global `? Explain` screen guide overlay is active (starts OFF). */
  explainGuide: Schema.Boolean,
  /** Which pane's inline `?` explanation popover is open, if any. */
  explainTopic: Schema.NullOr(ExplainTopic),
  sealBusy: Schema.Boolean,
  /** Counts successful wakes: the seal dialog is keyed by it, so a wake that worked empties its paste box. */
  wakes: Schema.Int,
  editorDraft: Schema.NullOr(EditorDraft),
  toast: Schema.NullOr(AppToast),
  toastSeq: Schema.Int,
  nudges: Schema.Int,
})
export type AppModel = typeof AppModel.Type

/** What a search was asked for, from the purpose a single request names. */
const intentOf = (nodeId: NodeId, purpose: SearchPurpose): SearchIntent => ({
  nodeId,
  wantPath: purpose === "foresight",
  wantGhosts: purpose === "ghosts",
  wantHint: purpose === "hint",
})

/** A search no one asked about: the quiet first search of a freshly opened turn. */
const isQuiet = (intent: SearchIntent): boolean => !intent.wantPath && !intent.wantGhosts && !intent.wantHint

/**
 * Whether the session on screen is still on the level's opening turn, whose verdict its first, quiet search
 * (`auto`) hasn't reported yet: until it does, the server's verdict for that board stands in.
 */
const awaitingOpeningVerdict = (model: AppModel): boolean => {
  const { searching, timeline } = model
  return (
    timeline !== null &&
    model.saveToken === null &&
    timeline.levelKey === model.levelKey &&
    timeline.activeId === timeline.rootId &&
    activeNode(timeline).turn === 0 &&
    searching !== null &&
    isQuiet(searching) &&
    searching.nodeId === timeline.rootId &&
    model.insight[String(timeline.rootId)] === undefined
  )
}

const maxQueuedMoves = 8

const initialCue: StageCue = { seq: 0, kind: "snap", move: null, from: null }

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  queries: {
    initial: {
      query: InitialLevelSession,
      // The server renders the level's opening board and its verdict from the VM. Once the page holds its own
      // session, the query only stands in for turn 0's verdict until the session's own search answers.
      args: ({ model }: { readonly model: AppModel }) =>
        model.timeline === null || awaitingOpeningVerdict(model)
          ? { level: model.level, token: model.saveToken }
          : undefined,
      dropPrevious: true,
    },
  },
  /**
   * History saves what the player chose (level, sound, best solves, the editor's draft, the last seal) and none of
   * what a Command or the VM held: after Back the old session is closed, no request is running, and node ids mean
   * nothing to the session `init` opens again.
   */
  restore: (model) =>
    UiStruct.evolve(model, {
      timeline: null,
      opening: null,
      busy: false,
      queued: [],
      insight: {},
      showInsight: false,
      ghosts: false,
      searching: null,
      redo: {},
      cue: initialCue,
      sealModal: false,
      codeModal: false,
      explainGuide: false,
      explainTopic: null,
      sealBusy: false,
      toast: null,
    }),
})

// ---------------------------------------------------------------------------------------------------------------
// Update: pieces over every message, composed with `$.combine`
// ---------------------------------------------------------------------------------------------------------------

/** Whether the editor is on screen: its keys and board are its own, so play-page actions do nothing there. */
const editing = (model: AppModel) => model.route._tag === "Editor"

/**
 * Whether the play page is on screen. Only it shows the turn that moves, rewinds, searches and level-advances act on:
 * the editor and the 404 leave the session alone, so the play page opens again on the turn it was left at.
 */
const onPlay = (model: AppModel) => model.route._tag === "Play"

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

/** A refused action: a buzz and a shake of the banner. */
const nudge = AppDef.update(($) => $.evolve({ nudges: (nudges) => nudges + 1 }).run(...soundsFor($.model, "deny")))

const builtinIndex = (level: Level) =>
  isBuiltin(level) ? BuiltinLevels.findIndex((entry) => entry.id === level.id) : -1

const nextLevel = (model: AppModel): Level | undefined => {
  const index = builtinIndex(model.level)
  return index < 0 ? undefined : BuiltinLevels[index + 1]
}

const snapCue = (cue: StageCue): StageCue => ({ seq: cue.seq + 1, kind: "snap", move: null, from: null })

/** A freshly opened session's timeline: its root node alone. */
const freshTimeline = (sessionId: SessionId, levelKey: string, root: TimelineNode): Timeline => ({
  sessionId,
  levelKey,
  rootId: root.id,
  activeId: root.id,
  nodes: [root],
})

/** Forgets everything about the session on screen, closing it in the VM. */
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
    explainTopic: null,
    cue: snapCue,
  }).run(
    ...($.model.searching === null ? [] : [Command.interrupt(RunForesight)]),
    ...($.model.timeline === null ? [] : [CloseSession.make({ sessionId: $.model.timeline.sessionId })])
  )
)

/** Opens `level` in the VM: its first turn, or the sealed turn `token` wakes to. */
const openLevel = (level: Level, token: SealToken | null) =>
  AppDef.update(($) =>
    $.combine(leaveSession, ($) => {
      const request = $.model.requestSeq + 1
      return $.evolve({
        level,
        levelKey: levelKeyOf(level),
        saveToken: token,
        requestSeq: request,
        opening: request,
      }).run(OpenSession.make({ level, token, request }))
    })
  )

/** Starts waking a pasted link or a `#save=` hash; the session on screen stays until it wakes. */
const startWake = (link: string) =>
  AppDef.update(($) => {
    const request = $.model.requestSeq + 1
    return $.evolve({ requestSeq: request, opening: request }).run(WakeSave.make({ link, request }))
  })

const interruptSearch = AppDef.update(($) =>
  $.model.searching === null ? $.model : $.evolve({ searching: null }).run(Command.interrupt(RunForesight))
)

/** Takes a move from the paused turn on screen. A move pressed while another runs waits its turn. */
const move = (direction: Move) =>
  AppDef.update(($) => {
    const { timeline } = $.model
    if (timeline === null || $.model.busy) {
      return $.model.queued.length < maxQueuedMoves && (timeline !== null || $.model.opening !== null)
        ? $.evolve({ queued: (queued) => [...queued, direction] })
        : $.model
    }
    const from = activeNode(timeline)
    if (from.status !== "playing") return $.combine(nudge)
    return $.combine(interruptSearch, ($) =>
      $.evolve({ busy: true }).run(StepMove.make({ sessionId: timeline.sessionId, from: from.id, move: direction }))
    )
  })

/** Runs the next waiting move, once the board on screen can take one. */
const drainQueue = AppDef.update(($) => {
  const [first, ...rest] = $.model.queued
  if (first === undefined || $.model.timeline === null) return $.model
  if (activeNode($.model.timeline).status !== "playing") return $.evolve({ queued: [] })
  return $.combine(($) => $.evolve({ queued: rest }), move(first))
})

/** Jumps to a node: back up a branch, or forward again. Jumping up remembers the way back down for redo. */
const jump = (id: NodeId) =>
  AppDef.update(($) => {
    const { timeline } = $.model
    if (timeline === null || $.model.busy || id === timeline.activeId || timeline.nodes[id] === undefined) {
      return $.model
    }
    return $.combine(interruptSearch, ($) =>
      $.evolve({ busy: true, redo: (redo) => ({ ...redo, ...redoTrail(timeline, timeline.activeId, id) }) }).run(
        JumpToNode.make({ sessionId: timeline.sessionId, id })
      )
    )
  })

const announce = (insight: Insight) =>
  insight.solvable
    ? playSound("foresight", insight.optimalMoves.length)
    : playSound(insight.truncated ? "unknown" : "unwinnable")

/**
 * Searches the node on screen. A search already running there carries on, never restarted: it adds this purpose to
 * what it was asked for, so G then F (or F then G, or H) mid-search all get their answer when it reports.
 */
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

/**
 * A freshly opened or woken turn searches its futures straight away, quietly: its verdict and ghost swarm are
 * ready at once, without a sound and without revealing the winning path. A move pressed meanwhile skips it.
 */
const searchOpening = AppDef.update(($) => {
  const { timeline } = $.model
  if (timeline === null || $.model.queued.length > 0) return $.model
  const node = activeNode(timeline)
  if (node.status !== "playing" || $.model.insight[String(node.id)] !== undefined) return $.model
  return $.combine(search(timeline, "auto"))
})

/** What a finished search does for the purpose it ran for, once its node is on screen. */
const useInsight = (insight: Insight, purpose: SearchPurpose) =>
  AppDef.update(($) => {
    switch (purpose) {
      case "foresight":
        return $.combine(($) => $.evolve({ showInsight: true }), announce(insight))
      case "hint": {
        const first = insight.optimalMoves[0]
        return $.combine(
          ($) => $.evolve({ showInsight: true }),
          insight.solvable && first !== undefined ? move(first) : announce(insight)
        )
      }
      // The swarm draws sampled futures only: the winning path stays hidden until F (or a hint) asks for it.
      case "ghosts":
        return $.combine(($) => $.evolve({ ghosts: true }), playSound("ghosts"))
      case "auto":
        return $.model
    }
  })

/**
 * Everything the player asked of a search, once it reports for the board on screen: the swarm, then the path or a
 * hint. The swarm stays quiet when the path's verdict sounds too.
 */
const useIntent = (insight: Insight, intent: SearchIntent) =>
  AppDef.update(($) => {
    const path = intent.wantHint
      ? [useInsight(insight, "hint")]
      : intent.wantPath
        ? [useInsight(insight, "foresight")]
        : []
    const swarm = !intent.wantGhosts
      ? []
      : path.length === 0
        ? [useInsight(insight, "ghosts")]
        : [AppDef.update(($) => $.evolve({ ghosts: true }))]
    return swarm.length + path.length === 0 ? $.model : $.combine(...swarm, ...path)
  })

const pickLevel = (index: number) =>
  AppDef.update(($) => {
    const level = BuiltinLevels[index]
    return level === undefined
      ? $.model
      : $.set($.model).run(navigate(AppRoute.Play({ search: { level: level.id } })), ...soundsFor($.model, "tick"))
  })

/**
 * The custom level's plate, as a built-in plate picks its level: from the editor (or any page but play) it plays the
 * custom level on screen. On the play page that level is already the one in play.
 */
const pickCustomLevel = AppDef.update(($) =>
  $.model.route._tag === "Play"
    ? $.model
    : $.set($.model).run(
        navigate(AppRoute.Play({ search: searchOfLevel($.model.level) })),
        ...soundsFor($.model, "tick")
      )
)

const takeNextLevel = AppDef.update(($) =>
  !onPlay($.model) || nextLevel($.model) === undefined ? $.model : $.combine(pickLevel(builtinIndex($.model.level) + 1))
)

const seal = AppDef.update(($) => {
  const { timeline } = $.model
  // Only the play page seals, as the seal dialog's `canSeal` says: the editor and the 404 hold no turn on screen.
  if ($.model.route._tag !== "Play" || timeline === null || $.model.sealBusy || $.model.busy) return $.model
  const node = activeNode(timeline)
  if (node.status !== "playing") return $.combine(toast("Only an active turn can be saved", "bad"), nudge)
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

/** The editor shows the level on screen, or the draft the player left in it for that level. */
const editorLevel = (model: AppModel): LevelShape =>
  model.editorDraft !== null && model.editorDraft.levelKey === model.levelKey ? model.editorDraft.level : model.level

const toggleEditor = AppDef.update(($) =>
  $.set($.model).run(
    navigate(
      editing($.model)
        ? AppRoute.Play({ search: searchOfLevel($.model.level) })
        : AppRoute.Editor({ search: searchOfLevel($.model.level) })
    ),
    ...soundsFor($.model, "tick")
  )
)

/**
 * The paused turn a search acts on: `undefined` when there's nothing to act on yet (off the play page, before a
 * session opens, or while a step runs), `"refused"` on an ended turn.
 */
const liveTurn = (
  model: AppModel
): { readonly timeline: Timeline; readonly node: TimelineNode } | "refused" | undefined => {
  const { timeline } = model
  if (!onPlay(model) || timeline === null || model.busy) return undefined
  const node = activeNode(timeline)
  return node.status !== "playing" ? "refused" : { timeline, node }
}

const undo = AppDef.update(($) => {
  const node = !onPlay($.model) || $.model.timeline === null || $.model.busy ? undefined : activeNode($.model.timeline)
  if (node === undefined) return $.model
  return node.parentId === null ? $.combine(nudge) : $.combine(jump(node.parentId))
})

const redo = AppDef.update(($) => {
  const node = !onPlay($.model) || $.model.timeline === null || $.model.busy ? undefined : activeNode($.model.timeline)
  if (node === undefined) return $.model
  const next = $.model.redo[String(node.id)]
  return next === undefined ? $.combine(nudge) : $.combine(jump(next))
})

/** Whether Restart has somewhere to go: the root from any other turn, or turn 0 from a resumed save's first turn. */
const canRestart = (timeline: Timeline | null): boolean =>
  timeline !== null && (timeline.activeId !== timeline.rootId || activeNode(timeline).turn > 0)

/**
 * R: back to the session's first turn. A session resumed from a save starts past turn 0 and has nothing earlier to
 * jump to, so on that first turn Restart opens the level afresh from turn 0, leaving the save's link and route.
 */
const restart = AppDef.update(($) => {
  const { level, route, seal, timeline } = $.model
  if (!onPlay($.model) || timeline === null || $.model.busy) return $.model
  if (!canRestart(timeline)) return $.combine(nudge)
  if (timeline.activeId !== timeline.rootId) return $.combine(jump(timeline.rootId))
  return $.combine(openLevel(level, null), ($) =>
    $.evolve({ seal: seal?.href === null ? null : seal }).run(
      ClearSaveLink.make(),
      ...(route._tag === "Play" && route.search.save !== undefined
        ? [navigate(AppRoute.Play({ search: searchOfLevel(level) }))]
        : []),
      ...soundsFor($.model, "rewind")
    )
  )
})

/**
 * What F does on the board on screen: hide a winning path on show, show the path of a verdict this board already
 * has, or search (with nothing known, or only a verdict inherited from an earlier board). The ghost swarm is G's
 * alone: F neither needs it nor turns it off.
 */
const pathAction = (model: AppModel, known: Insight | undefined): "hide" | "show" | "search" =>
  model.showInsight && known?.solvable === true
    ? "hide"
    : known === undefined || known.derived || !known.solvable
      ? "search"
      : "show"

const foresight = AppDef.update(($) => {
  const live = liveTurn($.model)
  if (live === undefined) return $.model
  if (live === "refused") return $.combine(nudge)
  const known = $.model.insight[String(live.node.id)]
  // A board proven unwinnable, by its own search or inherited from its parent's, has no path: F does nothing, as
  // its disabled No Path button does.
  if (provenLost(known)) return $.model
  switch (pathAction($.model, known)) {
    case "hide":
      return $.evolve({ showInsight: false }).run(...soundsFor($.model, "tick"))
    case "show":
      return $.combine(useInsight(known!, "foresight"))
    case "search":
      return known === undefined || known.derived
        ? $.combine(search(live.timeline, "foresight"))
        : $.combine(useInsight(known, "foresight"))
  }
})

const hint = AppDef.update(($) => {
  const live = liveTurn($.model)
  if (live === undefined) return $.model
  if (live === "refused") return $.combine(nudge)
  const known = $.model.insight[String(live.node.id)]
  // No move wins from a board proven unwinnable: H does nothing, as its disabled Step Hint button does.
  if (provenLost(known)) return $.model
  return known === undefined ? $.combine(search(live.timeline, "hint")) : $.combine(useInsight(known, "hint"))
})

const ghosts = AppDef.update(($) => {
  const live = liveTurn($.model)
  if (live === undefined) return $.model
  if (live === "refused") return $.combine(nudge)
  if ($.model.ghosts) return $.evolve({ ghosts: false }).run(...soundsFor($.model, "tick"))
  const known = $.model.insight[String(live.node.id)]
  return known?.ghostPaths != null ? $.combine(useInsight(known, "ghosts")) : $.combine(search(live.timeline, "ghosts"))
})

/** The sounds of one step, from what changed between the two boards the VM reported, each on its frame. */
const stepSounds = (model: AppModel, from: TimelineNode, node: TimelineNode, direction: Move) =>
  model.sound
    ? stepChoreography(diffBoards(from.board, node.board, direction), node.status, node.reason).map((scheduled) =>
        PlaySound.make(scheduled)
      )
    : []

/** A won built-in level records its best solve. */
const recordWin = (node: TimelineNode) =>
  AppDef.update(($) => {
    if (node.status !== "win" || !isBuiltin($.model.level)) return $.model
    const best = $.model.progress[$.model.level.id]
    if (best !== undefined && best <= node.turn) return $.model
    const progress = { ...$.model.progress, [$.model.level.id]: node.turn }
    return $.evolve({ progress }).run(SavePreferences.make({ preferences: { sound: $.model.sound, progress } }))
  })

const sealLine = (token: SealToken) => {
  const { bytes } = sealInfo(token)
  return { bytes, size: kilobytes(bytes), count: bytes.toLocaleString("en-US") }
}

/** Whether a result belongs to the session on screen; anything else is a late answer for a session left behind. */
const isCurrent = (model: AppModel, sessionId: SessionId) => model.timeline?.sessionId === sessionId

// ---------------------------------------------------------------------------------------------------------------
// Update: the handlers
// ---------------------------------------------------------------------------------------------------------------

/**
 * A route change keeps the session on screen when it still names it, and opens the route's level otherwise.
 *
 * The same level keeps its session unless a play route names a different sealed turn. On a play route the
 * `?save=` must match either the sealed turn the session woke from (`saveToken`) or the `?save=` of the route the
 * page leaves. So adding, changing or removing `?save=` on the play page opens the level again, while the editor,
 * the 404, and a wake (which clears `saveToken` and navigates to a plain play route) all come back to the session.
 */
const changedRoute = AppDef.update("ChangedRoute", ($, { route }) => {
  if (route._tag === "NotFound") return $.evolve({ route })
  const level = levelOfRoute(route)
  const token = saveTokenOf(route)
  const live = $.model.timeline !== null || $.model.opening !== null
  const sameTurn = route._tag !== "Play" || token === $.model.saveToken || token === saveTokenOf($.model.route)
  if (levelKeyOf(level) === $.model.levelKey && live && sameTurn) {
    return $.evolve({ route })
  }
  return $.combine(
    ($) => $.evolve({ route, seal: null, toast: null }),
    openLevel(level, token),
    ($) => $.set($.model).run(ClearSaveLink.make())
  )
})

const succeededStepMove = AppDef.update("SucceededStepMove", ($, { from, move: direction, node, sessionId }) => {
  const { timeline } = $.model
  if (timeline === null || !isCurrent($.model, sessionId)) return $.model
  const parent = timeline.nodes[from]
  if (parent === undefined) return $.model
  const own = $.model.insight[String(node.id)]
  const inherited = own === undefined ? inheritInsight($.model.insight[String(from)], node, direction) : undefined
  // Off a shown line onto a board nothing is known about, the path is no longer on screen: a later search (the
  // swarm's, say) must not reveal it by itself.
  const unsearched = own === undefined && inherited === undefined
  return $.combine(
    ($) =>
      $.evolve({
        busy: false,
        ghosts: false,
        showInsight: (shown) => shown && !unsearched,
        timeline: UiStruct.evolve(timeline, { nodes: withNode(timeline, node), activeId: node.id }),
        insight: (insight) => (inherited === undefined ? insight : { ...insight, [String(node.id)]: inherited }),
        cue: (cue) => ({ seq: cue.seq + 1, kind: "step", move: direction, from: parent.board }),
      }).run(...stepSounds($.model, parent, node, direction)),
    recordWin(node),
    drainQueue
  )
})

const succeededJumpToNode = AppDef.update("SucceededJumpToNode", ($, { node, sessionId }) => {
  const { timeline } = $.model
  if (timeline === null || !isCurrent($.model, sessionId)) return $.model
  const from = activeNode(timeline)
  const forward = node.turn > from.turn
  // A jump to a board nothing is known about drops the path, as a step off the line does.
  const unsearched = $.model.insight[String(node.id)] === undefined
  return $.combine(
    ($) =>
      $.evolve({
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
  if (timeline === null || !isCurrent($.model, sessionId)) return $.model
  const node = timeline.nodes[nodeId]
  if (node === undefined) return $.model
  const insight = insightOf(report, node.turn)
  // The search answers everything asked of it while it ran (see `search`), not only the purpose it started for.
  const asked = $.model.searching?.nodeId === nodeId ? $.model.searching : intentOf(nodeId, purpose)
  return $.combine(
    ($) =>
      $.evolve({
        searching: (searching) => (searching?.nodeId === nodeId ? null : searching),
        insight: (known) => ({ ...known, [String(nodeId)]: insight }),
      }),
    // A search for a node the player has since left only fills in what is known about it.
    ...(nodeId === timeline.activeId ? [useIntent(insight, asked)] : [])
  )
})

const sealCopied = (token: SealToken) => `${sealLine(token).size} turn snapshot link copied`

/**
 * A seal for the session on screen shows its notice, then writes its link into the hash and copies it. A seal for a
 * session the page has left changes nothing, on the page or in the address bar.
 */
const succeededSealSave = AppDef.update("SucceededSealSave", ($, { hash, href, sessionId, token, turn }) => {
  if (!isCurrent($.model, sessionId)) return $.model
  const { count } = sealLine(token)
  const main = sealCopied(token)
  const notice: SealNotice = {
    main,
    sub: `${count} bytes · turn ${turn} of ${$.model.level.name} · ${href.length.toLocaleString("en-US")}-char URL`,
    href,
  }
  return $.combine(
    ($) => $.evolve({ sealBusy: false, seal: notice }).run(WriteSealLink.make({ hash, href })),
    toast(main, "good"),
    playSound("seal")
  )
})

/** A copy that didn't happen: the link is only in the address bar, and the notice says so. */
const completedWriteSealLink = AppDef.update("CompletedWriteSealLink", ($, { copied, href }) => {
  const { seal } = $.model
  if (copied || seal === null || seal.href !== href) return $.model
  const main = seal.main.replace(/ copied$/, " · URL is in the address bar")
  return $.combine(
    ($) => $.evolve({ seal: { ...seal, main } }),
    toast("Copy failed · the link is in the address bar", "bad")
  )
})

/**
 * A woken save replaces the session on screen and plays: from the editor or the 404, or from a route that names
 * another level or a `?save=`, the page navigates to the woken level's play route. That route change keeps the
 * woken session (see `changedRoute`): it names the session's level and no sealed turn, and `saveToken` is cleared.
 */
const succeededWakeSave = AppDef.update("SucceededWakeSave", ($, { level, request, session, token }) => {
  if ($.model.opening !== request) return $.set($.model).run(CloseSession.make({ sessionId: session.sessionId }))
  const { count, size } = sealLine(token)
  const levelKey = levelKeyOf(level)
  const main = `Resumed turn ${session.root.turn} from a ${size} saved snapshot`
  const play = AppRoute.Play({ search: searchOfLevel(level) })
  const moves = $.model.route._tag !== "Play" || sessionKeyOf($.model.route) !== sessionKeyOf(play)
  // Moves pressed while a `#save=` wakes on load wait for its turn, as they wait for an opening session. A session
  // already on screen took its own moves (or queued them behind its own step), so none carry over into the save.
  const pending = $.model.timeline === null ? $.model.queued : []
  return $.combine(
    leaveSession,
    ($) =>
      $.evolve({
        level,
        levelKey,
        saveToken: null,
        opening: null,
        sealModal: false,
        wakes: (wakes) => wakes + 1,
        timeline: freshTimeline(session.sessionId, levelKey, session.root),
        queued: pending,
        seal: { main, sub: `${count} bytes · fresh session · no moves replayed`, href: null },
      }).run(...(moves ? [navigate(play)] : [])),
    searchOpening,
    drainQueue,
    toast(main, "good"),
    playSound("wake")
  )
})

const failedWakeSave = AppDef.update("FailedWakeSave", ($, { message, request }) => {
  if ($.model.opening !== request) return $.model
  return $.combine(
    ($) => $.evolve({ opening: null }),
    toast(message, "bad"),
    // With no session to keep (a `#save=` hash on load), open the level instead; the paste box keeps the draft.
    $.model.timeline === null ? openLevel($.model.level, null) : nudge
  )
})

/**
 * Forkgame: a turn-based puzzle whose every board comes from a ForkScript VM. Each turn is a paused continuation,
 * so the timeline branches instead of replaying, Foresight searches by resuming copies, and a save is the sealed
 * continuation itself. It needs its Commands' services; see `App`.
 */
const update = {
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
  RequestedSeal: seal,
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
    $.evolve({ sealModal: true, codeModal: false, explainTopic: null }).run(...soundsFor($.model, "tick"))
  ),
  RequestedOpenCodeModal: AppDef.update("RequestedOpenCodeModal", ($) =>
    $.evolve({ codeModal: true, sealModal: false, explainTopic: null }).run(...soundsFor($.model, "tick"))
  ),
  RequestedCloseCodeModal: AppDef.update("RequestedCloseCodeModal", ($) => $.evolve({ codeModal: false })),
  ToggledExplainGuide: AppDef.update("ToggledExplainGuide", ($) => {
    const next = !$.model.explainGuide
    return $.evolve({ explainGuide: next, explainTopic: next ? $.model.explainTopic : null }).run(
      ...soundsFor($.model, "tick")
    )
  }),
  ToggledExplainTopic: AppDef.update("ToggledExplainTopic", ($, { topic }) =>
    $.evolve({ explainTopic: $.model.explainTopic === topic ? null : topic }).run(...soundsFor($.model, "tick"))
  ),
  ClosedExplain: AppDef.update("ClosedExplain", ($) =>
    $.model.explainTopic !== null ? $.evolve({ explainTopic: null }) : $.evolve({ explainGuide: false })
  ),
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
          navigate(AppRoute.Play({ search: { custom: encodeCustomLevel(checked) } })),
          ...soundsFor($.model, "tick")
        ),
    })
  ),
  RequestedCloseEditor: toggleEditor,
  RequestedCloseSealModal: AppDef.update("RequestedCloseSealModal", ($) => $.evolve({ sealModal: false })),
  RequestedCopySealLink: AppDef.update("RequestedCopySealLink", ($) =>
    $.model.seal?.href == null ? $.model : $.set($.model).run(CopySaveLink.make({ text: $.model.seal.href }))
  ),
  RequestedWakeSeal: AppDef.update("RequestedWakeSeal", ($, { text }) =>
    $.model.opening !== null ? $.model : $.combine(startWake(text))
  ),
  CompletedLoadPreferences: AppDef.update("CompletedLoadPreferences", ($, { preferences }) =>
    $.evolve({ live: true, sound: preferences.sound, progress: preferences.progress })
  ),
  CompletedReadSaveLink: AppDef.update("CompletedReadSaveLink", ($, { hash }) =>
    hash.startsWith("#save=")
      ? $.combine(startWake(hash))
      : $.model.timeline === null && $.model.opening === null
        ? $.combine(openLevel($.model.level, $.model.saveToken))
        : $.model
  ),
  SucceededOpenSession: AppDef.update("SucceededOpenSession", ($, { request, session }) =>
    $.model.opening !== request
      ? $.set($.model).run(CloseSession.make({ sessionId: session.sessionId }))
      : $.combine(
          ($) =>
            $.evolve({
              opening: null,
              timeline: freshTimeline(session.sessionId, $.model.levelKey, session.root),
              cue: snapCue,
            }),
          searchOpening,
          drainQueue
        )
  ),
  FailedOpenSession: AppDef.update("FailedOpenSession", ($, { message, request }) =>
    $.model.opening !== request
      ? $.model
      : $.combine(
          ($) => $.evolve({ opening: null, queued: [] }),
          toast(message, "bad"),
          // A `?save=` that doesn't wake still leaves its level playable.
          ...($.model.saveToken === null ? [] : [openLevel($.model.level, null)])
        )
  ),
  SucceededStepMove: succeededStepMove,
  FailedStepMove: AppDef.update("FailedStepMove", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId)
      ? $.combine(($) => $.evolve({ busy: false, queued: [] }), toast(message, "bad"))
      : $.model
  ),
  SucceededJumpToNode: succeededJumpToNode,
  FailedJumpToNode: AppDef.update("FailedJumpToNode", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId)
      ? $.combine(($) => $.evolve({ busy: false, queued: [] }), toast(message, "bad"))
      : $.model
  ),
  SucceededRunForesight: succeededRunForesight,
  FailedRunForesight: AppDef.update("FailedRunForesight", ($, { message, nodeId, sessionId }) =>
    isCurrent($.model, sessionId)
      ? $.combine(
          ($) => $.evolve({ searching: (searching) => (searching?.nodeId === nodeId ? null : searching) }),
          toast(message, "bad")
        )
      : $.model
  ),
  SucceededSealSave: succeededSealSave,
  CompletedWriteSealLink: completedWriteSealLink,
  FailedSealSave: AppDef.update("FailedSealSave", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId) ? $.combine(($) => $.evolve({ sealBusy: false }), toast(message, "bad")) : $.model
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

// ---------------------------------------------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------------------------------------------

const keyMessages: Readonly<Record<string, AppMessage>> = {
  ArrowUp: AppMessage.RequestedMove({ move: "N" }),
  w: AppMessage.RequestedMove({ move: "N" }),
  ArrowDown: AppMessage.RequestedMove({ move: "S" }),
  s: AppMessage.RequestedMove({ move: "S" }),
  ArrowLeft: AppMessage.RequestedMove({ move: "W" }),
  a: AppMessage.RequestedMove({ move: "W" }),
  ArrowRight: AppMessage.RequestedMove({ move: "E" }),
  d: AppMessage.RequestedMove({ move: "E" }),
  " ": AppMessage.RequestedMove({ move: "WAIT" }),
  z: AppMessage.RequestedUndo(),
  u: AppMessage.RequestedUndo(),
  Backspace: AppMessage.RequestedUndo(),
  y: AppMessage.RequestedRedo(),
  r: AppMessage.RequestedRestart(),
  f: AppMessage.RequestedForesight(),
  h: AppMessage.RequestedHint(),
  g: AppMessage.ToggledGhosts(),
  c: AppMessage.RequestedSeal(),
  l: AppMessage.RequestedOpenSealModal(),
  i: AppMessage.RequestedOpenCodeModal(),
  m: AppMessage.ToggledSound(),
  e: AppMessage.ToggledEditor(),
}

/** What a `keydown` on the document reports, as `HtmlSubscription.onDocument` hands it over. */
export interface KeyFacts {
  readonly key: string
  readonly shift: boolean
  readonly ctrl: boolean
  readonly alt: boolean
  readonly meta: boolean
  readonly repeat: boolean
  readonly editable: boolean
  readonly composing: boolean
  readonly defaultPrevented: boolean
  readonly modal: boolean
}

/**
 * The play page's keys: WASD or arrows move, Space waits, Z/⇧Z undo and redo (and repeat while held), R restarts,
 * F, H and G search, ⇧S or C shares the turn, L opens the turn links dialog, I opens the Code dialog, 1–6 pick a level,
 * Enter takes the next level after a win. Keys typed into a field, taken by a focused control, or pressed under a
 * dialog are left alone. In the editor only M, L and I are the app's: the editor owns the rest. The 404 shows no turn,
 * so it takes only the top bar's keys: 1–6 pick a level, E opens the editor, M, L and I as everywhere.
 */
export const keyMessage = (model: AppModel, event: KeyFacts): AppMessage | undefined => {
  if (
    event.ctrl ||
    event.meta ||
    event.alt ||
    event.editable ||
    event.composing ||
    event.defaultPrevented ||
    event.modal ||
    model.sealModal ||
    model.codeModal
  )
    return undefined
  if (event.key === "Escape" && (model.explainTopic !== null || model.explainGuide)) {
    return AppMessage.ClosedExplain()
  }
  if (event.key === "?" && !event.repeat) {
    return AppMessage.ToggledExplainGuide()
  }
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  if (model.route._tag === "Editor") {
    return !event.repeat && !event.shift && (key === "m" || key === "l" || key === "i") ? keyMessages[key] : undefined
  }
  if (/^[1-9]$/.test(key)) {
    const index = Number(key) - 1
    return index < BuiltinLevels.length && !event.repeat ? AppMessage.RequestedLevel({ index }) : undefined
  }
  if (!onPlay(model)) {
    return !event.repeat && !event.shift && (key === "e" || key === "m" || key === "l" || key === "i")
      ? keyMessages[key]
      : undefined
  }
  const won = model.timeline !== null && activeNode(model.timeline).status === "win"
  const message: AppMessage | undefined =
    event.shift && key === "s"
      ? AppMessage.RequestedSeal()
      : event.shift && key === "z"
        ? AppMessage.RequestedRedo()
        : key === "Enter" && won && nextLevel(model) !== undefined
          ? AppMessage.RequestedNextLevel()
          : keyMessages[key]
  if (message === undefined) return undefined
  if (event.repeat && message._tag !== "RequestedUndo" && message._tag !== "RequestedRedo") return undefined
  return message
}

// ---------------------------------------------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------------------------------------------

const deathWords: Readonly<Record<string, string>> = {
  laser: "LASERED",
  pit: "FELL INTO THE PIT",
  sentinel: "CAUGHT BY THE SENTINEL",
  out_of_turns: "OUT OF TURNS",
}

/**
 * The timeline on screen: the session's, or until it opens, a display-only graph of the root the server read (or the
 * level's preview), which no session holds.
 */
const shownTimeline = (model: AppModel, initial: TimelineNode | undefined): TimelineGraph => {
  if (model.timeline !== null) return model.timeline
  const root: TimelineNode = initial ?? {
    id: NodeId.make(0),
    parentId: null,
    move: null,
    turn: 0,
    board: previewBoard(model.level),
    status: "playing",
    reason: null,
    moves: null,
    live: false,
  }
  return { levelKey: model.levelKey, rootId: root.id, activeId: root.id, nodes: [root] }
}

/** A primary click with no modifier key: the one the page takes over; a new tab or window follows the `href`. */
const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

/**
 * Enter or Space on a focused button is that button's, as a click is. Set with `{ preventDefault: true }` on its
 * `keydown`, this sends the button's click `message` and cancels the key, so the document's Enter (next level) and
 * Space (wait) find it taken and leave it. A held key repeats the press, as a held Enter repeats a button's click, and
 * the cancelled Space never ends in a second click on release. A disabled button takes no key. A link is not a button:
 * Space scrolls past it, so a link takes only Enter (`enterClicks`).
 */
const pressClicks =
  <M>(message: M, enabled = true) =>
  (key: Html.KeyPayload): M | undefined =>
    enabled &&
    (key.key === "Enter" || key.key === " ") &&
    !key.shift &&
    !key.ctrl &&
    !key.alt &&
    !key.meta &&
    !key.composing
      ? message
      : undefined

/**
 * The way back to the gallery of all ten demos, left of the wordmark. A real link, so a modified or middle click opens
 * a new tab and a page without JavaScript still follows it; a plain click loads the gallery's document.
 */
const DemosLink = <M>(h: Html.H<M>, onClick: M) =>
  h.a
    .class("demos-link")
    .attrs({ href: demosHref, id: "demos-link", "aria-label": "All 10 Demos" })
    .on("click", (click) => (isPlainClick(click) ? onClick : undefined), { preventDefault: true })
    .on("keydown", enterClicks(onClick), { preventDefault: true })
    .children(
      h.span.attr("aria-hidden", "true").children("←"),
      h.span.class("demos-long").children("All 10 Demos"),
      h.span.class("demos-short").children("Demos")
    )

const Brand = <M>(h: Html.H<M>) =>
  h.div
    .class("brand")
    .attr("aria-label", "Forkgame")
    .children(
      h.svg.attrs({ viewBox: "0 0 20 20", width: "18", height: "18", "aria-hidden": "true" }).children(
        h.path.attrs({
          d: "M4 17V11M4 11C4 6 10 9 10 3M4 11C4 7 16 10 16 3",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.8",
          "stroke-linecap": "round",
        }),
        h.circle.attrs({ cx: "4", cy: "17", r: "1.9", fill: "currentColor" }),
        h.circle.attrs({ cx: "10", cy: "3", r: "1.9", fill: "currentColor" }),
        h.circle.attrs({ cx: "16", cy: "3", r: "1.9", fill: "currentColor" })
      ),
      h.span("FORKGAME")
    )

const Plates = AppDef.fragment((h, model: AppModel) => {
  const current = builtinIndex(model.level)
  return h.nav
    .class("levels")
    .attr("aria-label", "Levels")
    .children(
      BuiltinLevels.map((level, index) => {
        const best = model.progress[level.id]
        return h.button
          .key(`plate-${level.id}`)
          .class("plate", index === current && "on", best !== undefined && "solved")
          .attrs({ type: "button", title: level.name, "aria-pressed": index === current ? "true" : "false" })
          .on("click", AppMessage.RequestedLevel({ index }))
          .on("keydown", pressClicks(AppMessage.RequestedLevel({ index })), { preventDefault: true })
          .children(
            h.span.class("plate-n").children(String(index + 1).padStart(2, "0")),
            h.span.class("plate-name").children(level.name),
            h.span.class("plate-par").children(level.par === null ? "par ?" : `par ${level.par}`),
            h.span.class("plate-check").children(best === undefined ? "" : `✓ ${best}`)
          )
      }),
      current < 0 &&
        h.button
          .key("plate-custom")
          .class("plate", "on")
          .attrs({ type: "button", title: model.level.name, "aria-pressed": "true" })
          .on("click", AppMessage.RequestedCustomLevel())
          .on("keydown", pressClicks(AppMessage.RequestedCustomLevel()), { preventDefault: true })
          .children(
            h.span.class("plate-n").children("✎"),
            h.span.class("plate-name").children(model.level.name),
            h.span.class("plate-par").children(model.level.par === null ? "par ?" : `par ${model.level.par}`),
            h.span.class("plate-check")
          )
    )
})

const Tools = AppDef.fragment((h, model: AppModel) =>
  h.div.class("tools").children(
    h.button
      .class("tool", model.route._tag === "Editor" && "on")
      .attrs({
        type: "button",
        title: "Level editor (E)",
        "aria-keyshortcuts": "E",
        "aria-pressed": model.route._tag === "Editor" ? "true" : "false",
      })
      .on("click", AppMessage.ToggledEditor())
      .on("keydown", pressClicks(AppMessage.ToggledEditor()), { preventDefault: true })
      .children(h.kbd("E"), h.span("Edit")),
    h.button
      .class("tool", !model.sound && "off")
      .attrs({
        type: "button",
        title: "Sound (M)",
        "aria-keyshortcuts": "M",
        "aria-pressed": model.sound ? "true" : "false",
      })
      .on("click", AppMessage.ToggledSound())
      .on("keydown", pressClicks(AppMessage.ToggledSound()), { preventDefault: true })
      .children(h.kbd("M"), h.span("Sound")),
    h.button
      .class("tool", "code-tool")
      .attrs({
        type: "button",
        title: "How ForkScript runs this board (I)",
        "aria-keyshortcuts": "I",
        "aria-haspopup": "dialog",
      })
      .on("click", AppMessage.RequestedOpenCodeModal())
      .on("keydown", pressClicks(AppMessage.RequestedOpenCodeModal()), { preventDefault: true })
      .children(h.kbd("I"), h.span("Code")),
    h.button
      .class("tool")
      .attrs({ type: "button", title: "Portable turn links (L)", "aria-keyshortcuts": "L", "aria-haspopup": "dialog" })
      .on("click", AppMessage.RequestedOpenSealModal())
      .on("keydown", pressClicks(AppMessage.RequestedOpenSealModal()), { preventDefault: true })
      .children(h.kbd("L"), h.span("Links"))
  )
)

const Readout = AppDef.fragment((h, model: AppModel, node: TimelineNode, xray: XrayCopy | undefined) => {
  const { level } = model
  const index = builtinIndex(level)
  const left = level.maxTurns - node.turn
  const best = index < 0 ? undefined : model.progress[level.id]
  return h.section.class("block", "readout", xray !== undefined && "xray-region").children(
    h.div.class("lvl").children(
      h.span.class("label").children(index < 0 ? "CUSTOM LEVEL" : `LEVEL ${String(index + 1).padStart(2, "0")}`),
      h.span.class("lvl-right").children(
        h.span.class("lvl-name").children(level.name),
        ExplainButton(h, {
          topic: "readout",
          label: explainTriggerLabel("readout"),
          active: model.explainTopic === "readout",
          onClick: AppMessage.ToggledExplainTopic({ topic: "readout" }),
          compact: true,
        })
      )
    ),
    h.p.class("lvl-desc").children(levelObjective(level)),
    h.div
      .class("turn")
      .children(
        h.span.class("turn-word").children("Turn"),
        h.span.class("turn-now").attr("data-testid", "turn-now").children(String(node.turn)),
        h.span.class("turn-max").children(`/ ${level.maxTurns}`)
      ),
    h.div
      .class("pips")
      .attr("aria-hidden", "true")
      .children(
        Array.from({ length: level.maxTurns }, (_, turn) =>
          h.i.key(`pip-${turn}`).class(turn < node.turn ? "used" : left <= 3 && "low")
        )
      ),
    h.div
      .class("meta")
      .children(
        h.span("PAR ", h.b(level.par === null ? "?" : String(level.par))),
        h.span("BEST ", h.b(best === undefined ? "—" : String(best))),
        h.span("LEFT ", h.b.class(left <= 3 && "low").children(String(left)))
      ),
    xray !== undefined &&
      XrayCallout(h, {
        copy: xray,
        onDetails: AppMessage.ToggledExplainTopic({ topic: "readout" }),
        compact: true,
      })
  )
})

const Banner = AppDef.fragment((h, model: AppModel, node: TimelineNode) => {
  const nudged = model.nudges > 0 && "nudge"
  if (node.status === "playing") {
    return h.div.key(`banner-${model.nudges}`).class("banner", nudged).attrs({ hidden: "", "data-state": "playing" })
  }
  const next = node.status === "win" && nextLevel(model) !== undefined
  const banner = h.button
    .key(`banner-${model.nudges}`)
    .class("banner", nudged)
    .attrs({ type: "button", "data-state": node.status, "aria-live": "assertive" })
    .on("click", AppMessage.ClickedBanner())
    .on("keydown", pressClicks(AppMessage.ClickedBanner()), { preventDefault: true })
  return node.status === "win"
    ? banner.children(
        h.b("SOLVED"),
        h.span(`${plural(node.turn, "move")}${model.level.par === null ? "" : ` · par ${model.level.par}`}`),
        h.em(
          CopyLine(
            h,
            next ? { keys: "↵ next level", touch: "tap for next level" } : { keys: "Z rewinds", touch: "tap to rewind" }
          )
        )
      )
    : banner.children(
        h.b(deathWords[node.reason ?? ""] ?? "DEAD"),
        h.span(`turn ${node.turn}`),
        h.em(CopyLine(h, { keys: "Z undo · R restart", touch: "tap to undo" }))
      )
})

/** A button's state: off (`disabled`) when its action would do nothing, and pressed when it toggles something on. */
interface ButtonState {
  readonly enabled: boolean
  readonly pressed?: boolean
}

const buttonAttrs = (shortcut: string, { enabled, pressed }: ButtonState) => ({
  type: "button",
  "aria-keyshortcuts": shortcut,
  disabled: enabled ? undefined : "",
  "aria-pressed": pressed === undefined ? undefined : pressed ? ("true" as const) : ("false" as const),
})

const KeyButton = <M>(
  h: Html.H<M>,
  message: M,
  key: string,
  shortcut: string,
  label: string,
  state: ButtonState,
  ...classes: Array<string | false>
) =>
  h.button
    .class("key", ...classes)
    .attrs(buttonAttrs(shortcut, state))
    .on("click", message)
    .on("keydown", pressClicks(message, state.enabled), { preventDefault: true })
    .children(h.kbd(key), h.span(label))

/** One ForkScript power: its key, its name, and a few words on what it does. */
const PowerButton = <M>(
  h: Html.H<M>,
  message: M,
  key: string,
  shortcut: string,
  label: string,
  sub: string,
  state: ButtonState,
  ...classes: Array<string | false>
) =>
  h.button
    .class("power", ...classes, state.pressed === true && "on")
    .attrs(buttonAttrs(shortcut, state))
    .on("click", message)
    .on("keydown", pressClicks(message, state.enabled), { preventDefault: true })
    .children(h.span.class("power-top").children(h.kbd(key), h.b(label)), h.span.class("power-sub").children(sub))

/**
 * Which play controls can act on the board on screen. A control that would only buzz, or drop its click, is disabled
 * rather than advertised: Undo needs an earlier turn, Redo a remembered branch, Restart somewhere to go, and the rest
 * an active turn. The powers also need the session open: until it is, there is no turn for them to act on (a move
 * pressed meanwhile waits for it, so Wait stays on). The path needs a board not already proven unwinnable, and a
 * hint, also a way to win. While a step or jump runs, everything but Wait is off until its board lands: each would
 * act on a turn about to leave the screen. Wait queues behind it instead, and is off only once the queue is full.
 */
export interface ControlAvailability {
  readonly undo: boolean
  readonly redo: boolean
  readonly restart: boolean
  readonly wait: boolean
  readonly ghosts: boolean
  readonly path: boolean
  readonly hint: boolean
  readonly save: boolean
}

export const controlAvailability = (
  model: AppModel,
  node: TimelineNode,
  known: Insight | undefined
): ControlAvailability => {
  const playing = node.status === "playing"
  const open = model.timeline !== null
  // A step or jump is running: the turn on screen is about to change.
  const settled = open && !model.busy
  // What `move` does with a press now: run it at once, or wait in the queue (for the step running, or the opening).
  const takesMove = settled || (model.queued.length < maxQueuedMoves && (open || model.opening !== null))
  return {
    undo: settled && node.parentId !== null,
    redo: settled && model.redo[String(node.id)] !== undefined,
    restart: settled && canRestart(model.timeline),
    wait: playing && takesMove,
    ghosts: settled && playing,
    path: settled && playing && !provenLost(known),
    hint: settled && playing && !provenLost(known),
    save: settled && playing && !model.sealBusy,
  }
}

/** What the path's button says: hide a path on show, show a known one, none on a proven soft-lock, or search. */
const pathLabel = (model: AppModel, known: Insight | undefined): { readonly label: string; readonly sub: string } => {
  if (provenLost(known)) return { label: "No Path", sub: "already proven" }
  switch (pathAction(model, known)) {
    case "hide":
      return { label: "Hide Path", sub: "path visible" }
    case "show":
      return { label: "Show Path", sub: "the winning line" }
    case "search":
      return { label: "Foresight", sub: "explore futures" }
  }
}

/** The four things ForkScript adds to an ordinary puzzle: the ghost swarm, the winning path, a hint and a share link. */
const Powers = AppDef.fragment(
  (h, model: AppModel, known: Insight | undefined, can: ControlAvailability, xray: XrayCopy | undefined) => {
    const path = pathLabel(model, known)
    return h.section
      .class("block", "powers", xray !== undefined && "xray-region")
      .attr("aria-label", "ForkScript powers")
      .children(
        h.div.class("powers-head").children(
          h.span.class("label").children("FORKSCRIPT POWERS"),
          ExplainButton(h, {
            topic: "powers",
            label: explainTriggerLabel("powers"),
            active: model.explainTopic === "powers",
            onClick: AppMessage.ToggledExplainTopic({ topic: "powers" }),
            compact: true,
          })
        ),
        PowerButton(
          h,
          AppMessage.ToggledGhosts(),
          "G",
          "G",
          model.ghosts ? "Hide Swarm" : "Ghost Swarm",
          model.ghosts ? "swarm active" : "sampled futures",
          { enabled: can.ghosts, pressed: model.ghosts },
          "ghost"
        ),
        PowerButton(
          h,
          AppMessage.RequestedForesight(),
          "F",
          "F",
          path.label,
          path.sub,
          { enabled: can.path, pressed: pathAction(model, known) === "hide" },
          "path"
        ),
        PowerButton(
          h,
          AppMessage.RequestedHint(),
          "H",
          "H",
          "Step Hint",
          "next best move",
          {
            enabled: can.hint,
          },
          "hint"
        ),
        PowerButton(
          h,
          AppMessage.RequestedSeal(),
          "⇧S",
          "Shift+S",
          "Share URL",
          "freeze in a link",
          {
            enabled: can.save,
          },
          "save"
        ),
        xray !== undefined &&
          h.div.class("powers-xray").children(
            XrayCallout(h, {
              copy: xray,
              onDetails: AppMessage.ToggledExplainTopic({ topic: "powers" }),
              compact: true,
            })
          )
      )
  }
)

/** The plain play controls, calmer than the powers: undo (pulsing when soft-locked), redo, wait and restart. */
const Utilities = AppDef.fragment((h, rewindTo: NodeId | null, can: ControlAvailability) =>
  h.section
    .class("utilities")
    .attr("aria-label", "Controls")
    .children(
      h.div
        .class("util-strip")
        .children(
          KeyButton(
            h,
            AppMessage.RequestedUndo(),
            "Z",
            "Z",
            "Undo",
            { enabled: can.undo },
            "util",
            rewindTo !== null && "pulse"
          ),
          KeyButton(h, AppMessage.RequestedRedo(), "⇧Z", "Shift+Z", "Redo", { enabled: can.redo }, "util"),
          KeyButton(
            h,
            AppMessage.RequestedMove({ move: "WAIT" }),
            "Space",
            "Space",
            "Wait",
            { enabled: can.wait },
            "util"
          ),
          KeyButton(h, AppMessage.RequestedRestart(), "R", "R", "Restart", { enabled: can.restart }, "util")
        ),
      h.p
        .class("keys-note")
        .children(
          h.span.class("for-keys").children("WASD / arrows move · click an adjacent tile"),
          h.span.class("for-touch").children("Tap a tile beside the pawn · tap the pawn to wait · or swipe")
        )
    )
)

const SealBlock = AppDef.fragment((h, notice: SealNotice) =>
  h.section
    .class("block", "seal")
    .children(
      h.div.class("seal-main").children(notice.main),
      h.div.class("telemetry").children(notice.sub),
      h.button
        .class("key", "small")
        .attrs({ type: "button", "aria-haspopup": "dialog" })
        .on("click", AppMessage.RequestedOpenSealModal())
        .on("keydown", pressClicks(AppMessage.RequestedOpenSealModal()), { preventDefault: true })
        .children("Links…")
    )
)

const marksOf = (timeline: TimelineGraph, insight: InsightMap): Record<string, NodeMark> => {
  const marks: Record<string, NodeMark> = {}
  for (const node of timeline.nodes) {
    const known = insight[String(node.id)]
    if (provenLost(known)) marks[String(node.id)] = "locked"
    else if (known?.solvable === true) marks[String(node.id)] = "proven"
  }
  return marks
}

/**
 * What is known about the node on screen: the session's own insight, or until the session's quiet first search
 * answers, the verdict the server proved for the same opening board.
 */
const insightOn = (
  model: AppModel,
  timeline: TimelineGraph,
  node: TimelineNode,
  snapshot: InitialSnapshot | undefined
): Insight | undefined => {
  const own = model.insight[String(node.id)]
  if (own !== undefined) return own
  if (
    snapshot?.insight == null ||
    model.saveToken !== null ||
    node.id !== timeline.rootId ||
    node.turn !== snapshot.root.turn ||
    timeline.levelKey !== model.levelKey
  )
    return undefined
  return snapshot.insight
}

/** The calm line under the board: what is going on underneath, in a sentence. */
const StageCaption = <M>(h: Html.H<M>) =>
  h.p
    .class("stage-caption")
    .children(
      "Standard turn-based puzzle logic. ",
      h.b("ForkScript"),
      " forks any paused turn in memory to explore future moves, without writing ",
      h.code("undoMove()"),
      "."
    )

const PlayStage = AppDef.fragment(
  (
    h,
    model: AppModel,
    timeline: TimelineGraph,
    rewindTo: NodeId | null,
    known: Insight | undefined,
    explainCtx: ExplainContext
  ) => {
    const node = activeNode(timeline)
    const playing = node.status === "playing"
    // The verdict always shows; the winning path only once the player asks for it (F or a hint). The ghost swarm
    // draws sampled futures and never reveals the path on its own.
    const revealed = model.showInsight
    const can = controlAvailability(model, node, known)
    const xray = model.explainGuide ? xrayCopyFor(explainCtx) : undefined
    const scene: StageScene = {
      level: model.level,
      board: node.board,
      status: node.status,
      reason: node.reason,
      cue: model.cue,
      insight: revealed && known?.solvable === true && playing ? known.trail : null,
      ghosts: model.ghosts && known?.ghostPaths != null ? known.ghostPaths : null,
      softlock: provenLost(known) && playing,
      editing: false,
    }
    // A quiet search with a verdict already on screen (the server's) shows that verdict rather than "Searching…".
    const searching =
      model.searching !== null &&
      model.searching.nodeId === node.id &&
      !(isQuiet(model.searching) && known !== undefined)
    return h.main.class("stage").children(
      h.section
        .class("board", xray !== undefined && "xray-region")
        .attr("aria-label", "Board")
        .children(
          h.div.class("board-canvas-wrap").children(
            GameStage(h, {
              key: "play",
              props: { scene, interactive: model.timeline !== null, paused: model.sealModal || model.codeModal },
              onEmit: {
                RequestedMove: ({ move: direction }) => AppMessage.RequestedMove({ move: direction }),
                RequestedPaint: () => undefined,
              },
            }),
            Banner(h, model, node),
            ExplainButton(h, {
              topic: "board",
              label: explainTriggerLabel("board"),
              active: model.explainTopic === "board",
              onClick: AppMessage.ToggledExplainTopic({ topic: "board" }),
              extraClass: "board-explain-btn",
            })
          ),
          xray !== undefined &&
            h.div.class("board-xray").children(
              XrayCallout(h, {
                copy: xray.board,
                onDetails: AppMessage.ToggledExplainTopic({ topic: "board" }),
                compact: true,
              })
            ),
          StageCaption(h)
        ),
      h.aside.class("panel").children(
        Readout(h, model, node, xray?.readout),
        ForesightPanel(
          h,
          summarizeForesight(node, known, {
            searching,
            revealed,
            ghosts: model.ghosts && known?.ghostPaths != null,
            canRewind: node.parentId !== null,
          }),
          {
            active: model.explainTopic === "foresight",
            label: explainTriggerLabel("foresight"),
            onToggle: AppMessage.ToggledExplainTopic({ topic: "foresight" }),
            xray: xray?.foresight,
          }
        ),
        Powers(h, model, known, can, xray?.powers),
        Utilities(h, rewindTo, can),
        model.seal !== null && SealBlock(h, model.seal)
      )
    )
  }
)

const NotFoundStage = <M>(h: Html.H<M>, home: M) =>
  h.main
    .class("stage", "missing")
    .children(
      h.section
        .class("block")
        .children(
          h.div.class("label").children(h.span("404")),
          h.div.class("verdict").children("No timeline here"),
          h.button
            .class("key", "primary")
            .attr("type", "button")
            .on("click", home)
            .on("keydown", pressClicks(home), { preventDefault: true })
            .children(h.span("Back to level 01"))
        )
    )

/** The last toast, over whichever page is on screen: play, the editor or the 404. */
const Toast = AppDef.fragment((h, shown: AppToast) =>
  h.div
    .key(`toast-${shown.seq}`)
    .class("toast", "show")
    .attrs({ "data-kind": shown.kind, role: "status" })
    .children(shown.message)
)

const agentLevelOf = (model: AppModel, level: Level): AgentSnapshot["level"] => {
  const index = builtinIndex(level)

  return {
    index: index < 0 ? null : index,
    id: level.id,
    name: level.name,
    objective: levelObjective(level),
    par: level.par,
    maxTurns: level.maxTurns,
    best: model.progress[level.id] ?? null,
  }
}

const agentActivityOf = (model: AppModel): AgentSnapshot["activity"] => {
  if (model.opening !== null) {
    return "opening"
  }

  if (model.busy) {
    return "moving"
  }

  return model.searching !== null && !isQuiet(model.searching) ? "searching" : "idle"
}

const agentVerdictOf = (model: AppModel, node: TimelineNode, known: Insight | undefined): AgentSnapshot["verdict"] => {
  if (known === undefined) {
    return model.searching?.nodeId === node.id ? "searching" : "unknown"
  }

  if (known.solvable) {
    return "winnable"
  }

  return known.truncated ? "inconclusive" : "unwinnable"
}

const agentViewOf = (
  model: AppModel,
  timeline: TimelineGraph,
  node: TimelineNode,
  known: Insight | undefined
): AgentSnapshot => ({
  page: model.route._tag,
  live: model.live && model.timeline !== null,
  activity: agentActivityOf(model),
  level: agentLevelOf(model, model.level),
  levels: BuiltinLevels.map((level) => agentLevelOf(model, level)),
  rows: boardRows(node.board),
  turn: node.turn,
  turnsLeft: node.board.turnsLeft,
  outcome: node.status,
  reason: node.reason,
  rootId: timeline.rootId,
  activeId: timeline.activeId,
  canRedo: model.redo[String(node.id)] !== undefined,
  nodes: timeline.nodes.map((entry) => ({
    id: entry.id,
    parentId: entry.parentId,
    move: entry.move,
    turn: entry.turn,
    status: entry.status,
  })),
  verdict: agentVerdictOf(model, node, known),
  inherited: known?.derived ?? false,
  solution: known?.solvable === true ? known.optimalMoves : null,
  statesExplored: known?.stats.statesExplored ?? null,
  ghosts: model.ghosts,
  showPath: model.showInsight,
  explainGuide: model.explainGuide,
  explainTopic: model.explainTopic,
  codeModal: model.codeModal,
  sealModal: model.sealModal,
  refusals: model.nudges,
  notice: model.toast?.message ?? null,
})

const appView = AppDef.view((h, model) => {
  const initial = h.queries.initial
  const snapshot = AsyncResult.isSuccess(initial) ? initial.value : undefined
  const timeline = shownTimeline(model, snapshot?.root)
  const node = activeNode(timeline)
  // A proven soft-lock always warns, whether or not the player asked to see Foresight's path.
  const rewindTo = model.timeline === null ? null : softlockTarget(model.timeline, model.insight, true)
  const known = insightOn(model, timeline, node, snapshot)
  const inEditor = editing(model)
  const explainCtx: ExplainContext = {
    level: model.level,
    node,
    insight: known,
    showInsight: model.showInsight,
    ghosts: model.ghosts,
    turnsInTree: timeline.nodes.length,
  }
  return h.div
    .class(
      "app",
      inEditor && "editing",
      model.live && "ready",
      model.explainGuide && "has-guide",
      !inEditor && node.status === "playing" && provenLost(known) && "softlocked"
    )
    .attr("data-route", model.route._tag)
    .children(
      h.header
        .class("top")
        .children(
          DemosLink(h, AppMessage.ClickedDemosLink()),
          Brand(h),
          Plates(h, model),
          Tools(h, model),
          ExplainToggle(h, model.explainGuide)
        ),
      model.explainGuide && ExplainGuideBar(h, { hasPopover: model.explainTopic !== null, onPlay: onPlay(model) }),
      model.route._tag === "NotFound"
        ? NotFoundStage(h, AppMessage.RequestedLevel({ index: 0 }))
        : inEditor
          ? h.main.class("stage").children(
              LevelEditor(h, {
                key: `editor-${model.levelKey}`,
                props: {
                  initialLevel: editorLevel(model),
                  sound: model.sound,
                  shortcuts: !model.sealModal && !model.codeModal && model.explainTopic === null && !model.explainGuide,
                },
                onEmit: {
                  Edited: ({ level }) => AppMessage.EditedLevel({ level }),
                  RequestedPlay: ({ level }) => AppMessage.RequestedPlayEditor({ level }),
                  RequestedClose: () => AppMessage.RequestedCloseEditor(),
                },
              })
            )
          : PlayStage(h, model, timeline, rewindTo, known, explainCtx),
      TimelineTree(h, {
        key: "timeline",
        props: {
          timeline,
          maxTurns: model.level.maxTurns,
          marks: marksOf(timeline, model.insight),
          rewindTo,
          disabled: !onPlay(model) || model.timeline === null,
          busy: model.busy,
          explainActive: model.explainTopic === "timeline",
          explainGuide: model.explainGuide && onPlay(model),
        },
        onEmit: {
          Picked: ({ id }) => AppMessage.PickedTimelineNode({ id }),
          RequestedExplain: () => AppMessage.ToggledExplainTopic({ topic: "timeline" }),
        },
      }),
      SealModal(h, {
        key: `seal-modal-${model.wakes}`,
        props: {
          open: model.sealModal,
          notice: model.seal,
          // Only the play page seals (see `seal`): the editor and the 404 show a level, not a live turn.
          canSeal: !inEditor && model.route._tag === "Play" && model.timeline !== null && node.status === "playing",
          // A step or jump running would seal the turn it leaves: Freeze waits for the board on screen.
          busy: model.sealBusy || model.opening !== null || model.busy,
        },
        onEmit: {
          RequestedSeal: () => AppMessage.RequestedSeal(),
          RequestedCopy: () => AppMessage.RequestedCopySealLink(),
          RequestedWake: ({ text }) => AppMessage.RequestedWakeSeal({ text }),
          RequestedClose: () => AppMessage.RequestedCloseSealModal(),
        },
      }),
      CodeModal(h, {
        key: "code-modal",
        props: { open: model.codeModal },
        onEmit: { RequestedClose: () => AppMessage.RequestedCloseCodeModal() },
      }),
      model.explainTopic !== null && ExplainPopover(h, model.explainTopic, explainCtx),
      model.toast !== null && Toast(h, model.toast),
      WebMcpBridge(h, {
        key: "webmcp",
        props: { view: agentViewOf(model, timeline, node, known) },
        onEmit: { Requested: ({ message }) => message },
      })
    )
})

/** The page's title: the level's name, the editor, or the 404. */
const titleOf = (model: AppModel): string =>
  model.route._tag === "NotFound"
    ? "Not found · Forkgame"
    : model.route._tag === "Editor"
      ? "Level editor · Forkgame"
      : `${model.level.name} · Forkgame`

/** A save link pasted into the address bar while the page is open. */
const saveHashChanges = Subscription.make(
  "save-hash",
  Stream.unwrap(
    Effect.gen(function* () {
      const links = yield* SaveLinks
      return links.watchHash
    })
  ).pipe(Stream.map((hash) => AppMessage.ChangedSaveHash({ hash })))
)

/**
 * Forkgame: a turn-based puzzle whose every board comes from a ForkScript VM. Each turn is a paused continuation,
 * so the timeline branches instead of replaying, Foresight searches by resuming copies, and a save is the sealed
 * continuation itself. It needs its Commands' services; see `App`.
 */
export const AppNoDeps = AppDef.make({
  init: ($) => {
    const level = levelOfRoute($.props.route)
    return $.set({
      route: $.props.route,
      live: false,
      sound: true,
      progress: {},
      level,
      levelKey: levelKeyOf(level),
      saveToken: saveTokenOf($.props.route),
      timeline: null,
      requestSeq: 0,
      opening: null,
      busy: false,
      queued: [],
      insight: {},
      showInsight: false,
      ghosts: false,
      searching: null,
      redo: {},
      cue: initialCue,
      seal: null,
      sealModal: false,
      codeModal: false,
      explainGuide: false,
      explainTopic: null,
      sealBusy: false,
      wakes: 0,
      editorDraft: null,
      toast: null,
      toastSeq: 0,
      nudges: 0,
    }).run(LoadPreferences.make(), ReadSaveLink.make())
  },
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    saveHashChanges,
    HtmlSubscription.onDocument("keydown", (event) => keyMessage(model, event), { preventDefault: true }),
  ],
  head: ({ model }) => [HtmlHead.lang("en"), Head.title(titleOf(model))],
  view: appView,
})

/** Every Command Layer the App provides. */
export const AppCommandLayers = [
  OpenSession.layer,
  StepMove.layer,
  JumpToNode.layer,
  RunForesight.layer,
  SealSave.layer,
  WriteSealLink.layer,
  WakeSave.layer,
  CloseSession.layer,
  PlaySound.layer,
  LoadPreferences.layer,
  SavePreferences.layer,
  ReadSaveLink.layer,
  ClearSaveLink.layer,
  CopySaveLink.layer,
] as const

/** Forkgame with its Commands and queries; the platform services (VM, sound, storage, links) come from the entry. */
export const App = AppNoDeps.pipe(Component.provide([...AppCommandLayers, InitialLevelSession.layer]))
