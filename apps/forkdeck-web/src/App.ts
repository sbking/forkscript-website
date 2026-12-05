import { Command, Component, Head, Router, UiStruct, type View } from "@effect/ui"
import { Tabs, ToggleGroup, Tooltip, TooltipProvider } from "@effect/ui-kit"
import { Html, HtmlCommand, HtmlHead, HtmlSubscription } from "@effect/ui/html"
import { Duration, Effect, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import { Astrolabe, ForkCrest, RelicGlyph, type StatusGlyph, StatusIcon, WaxSeal } from "#components/Art"
import { CodeLine, dedent, type NumberedLine } from "#components/CodeHighlight"
import { CombatLog } from "#components/CombatLog"
import { ExplainAnchor, ExplainCallout, ExplainPopover, ExplainTopic } from "#components/Explain"
import { occurrences, RulesDialog, rulesLines } from "#components/RulesDialog"
import { SoundToggle } from "#components/SoundToggle"
import { TarotCard } from "#components/TarotCard"
import { cardName, RelicCatalog, StatusText } from "#domain/Cards"
import { FxTiming } from "#domain/FxSound"
import { type CombatPopup, derivePlayFx, PlayFx } from "#domain/PlayFx"
import { findPuzzle, type Puzzle, PuzzleId, puzzleOf, Puzzles } from "#domain/Puzzles"
import { cue, silentScore, SoundScore, verdictAtMs, verdictCue } from "#domain/SoundScore"
import { FolioTab, modeLabels, objectiveLabels, PileName, solveModeOf, TableMode } from "#domain/Table"
import {
  activeNode,
  childOf,
  orderBadges,
  pathTo,
  percent,
  plural,
  recommendedSteps,
  recordNode,
  resolveChoice,
  solveKey,
  Timeline,
  withNode,
} from "#domain/Timeline"
import {
  type CardId,
  type DrawBranch,
  type InitialState,
  NodeId,
  Objective,
  type Opening,
  OptimalReport,
  SessionId,
  SolveMode,
  SolveReport,
  SolveStep,
  type TurnNode,
  type TurnOutcome,
  type TurnView,
} from "#domain/Turn"

import { AppMessage } from "./AppMessage.ts"
import { InitialPuzzleState } from "./queries/InitialPuzzleState.ts"
import { AppRoute, searchOfRoute, type TableSearch } from "./routes.ts"
import { DeckVm } from "./services/DeckVm.ts"
import { type DeckSnapshot, forkDeckSnapshot } from "./webmcp/forkdeck-snapshot.ts"
import { ForkDeckWebMcp } from "./webmcp/forkdeck-webmcp.ts"

// ---------------------------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------------------------

/** Opens the puzzle's turn in the VM. A newer open interrupts an older one; `request` names it. */
export class OpenSession extends Command.Service<OpenSession>()("forkdeck/OpenSession", {
  args: { puzzleId: PuzzleId, request: Schema.Int },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* DeckVm
      return ({ puzzleId, request }) =>
        vm.openSession(puzzleId).pipe(
          Effect.match({
            onSuccess: (session) => AppMessage.SucceededOpenSession({ request, session }),
            onFailure: (error) => AppMessage.FailedOpenSession({ request, message: error.message }),
          })
        )
    })
  )
}

/** Resumes a paused decision with a card (or `"end"`). Plays run one at a time, in the order they were asked for. */
export class StepCard extends Command.Service<StepCard>()("forkdeck/StepCard", {
  args: { sessionId: SessionId, from: NodeId, choice: Schema.String },
  success: AppMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* DeckVm
      return ({ choice, from, sessionId }) =>
        vm.step(sessionId, from, choice).pipe(
          Effect.match({
            onSuccess: (node) => AppMessage.SucceededStepCard({ sessionId, node }),
            onFailure: (error) => AppMessage.FailedStepCard({ sessionId, message: error.message }),
          })
        )
    })
  )
}

/**
 * Solves the rest of the turn from a paused node in the live session. A newer solve or a play interrupts it, and the
 * interrupt reaches the search inside the VM through `cancelled()`.
 */
export class SolveNode extends Command.Service<SolveNode>()("forkdeck/SolveNode", {
  args: { sessionId: SessionId, nodeId: NodeId, mode: SolveMode, objective: Objective },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* DeckVm
      return ({ mode, nodeId, objective, sessionId }) => {
        const key = solveKey(nodeId, mode, objective)
        return vm.solve(sessionId, nodeId, mode, objective).pipe(
          Effect.match({
            onSuccess: (report) => AppMessage.SucceededSolveNode({ sessionId, key, report }),
            onFailure: (error) => AppMessage.FailedSolveNode({ sessionId, key, message: error.message }),
          })
        )
      }
    })
  )
}

/** Closes a session the page no longer shows, aborting its continuations. */
export class CloseSession extends Command.Service<CloseSession>()("forkdeck/CloseSession", {
  args: { sessionId: SessionId },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* DeckVm
      return ({ sessionId }) => vm.closeSession(sessionId)
    })
  )
}

/** How long Auto-Play waits between plays, so each card flight and combat popup reads clearly. */
export const AutoStepMs = 800

/** Waits before Auto-Play's next card; `seq` names the wait, so a stopped or restarted Auto-Play ignores it. */
export const WaitBeforeAutoStep = Command.make(
  "forkdeck/WaitBeforeAutoStep",
  { args: { seq: Schema.Int }, mode: "switch" },
  ({ seq }) => Effect.as(Effect.sleep(Duration.millis(AutoStepMs)), AppMessage.CompletedWaitBeforeAutoStep({ seq }))
)

const navigate = (search: TableSearch) => Router.push(AppRoute, AppRoute.Table({ search })).pipe(Command.asNoop)

/** The gallery of all ten demos: the site's root, another document than this app (which may live under a base path). */
export const demosHref = "/"

/** A primary click with no modifier key: the one the page takes over; a new tab or window follows the `href`. */
export const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

/** Words for a failure on the table: what went wrong, said without the engine's internals. */
const plainNotice = (message: string): string =>
  message.replace(/\b(the |The )?VM\b/g, (_, the: string | undefined) => `${the ?? ""}solver`)

// ---------------------------------------------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------------------------------------------

export const AppProps = Schema.Struct({ route: AppRoute })
export type AppProps = typeof AppProps.Type

/**
 * A runner-up line the player chose to follow: the solve it came from, its place there, and the steps still to play.
 * Step Next and Auto-Play play these steps rather than the best line from each new node, until the line ends or the
 * player takes the table elsewhere.
 */
export const PlannedLine = Schema.Struct({
  report: OptimalReport,
  index: Schema.Int,
  steps: Schema.Array(SolveStep),
})
export type PlannedLine = typeof PlannedLine.Type

/**
 * The table's state. The VM holds the live continuations; the page holds the timeline of views the VM reported, the
 * solves it ran, and what the folio shows.
 */
export const AppModel = Schema.Struct({
  route: AppRoute,
  puzzleId: PuzzleId,
  mode: TableMode,
  objective: Objective,
  timeline: Schema.NullOr(Timeline),
  /** The deepest node of the branch on screen, so the beads past the active one stay clickable after a jump back. */
  trailEnd: NodeId,
  requestSeq: Schema.Int,
  /** The open running that will put a session on the table, if any. */
  opening: Schema.NullOr(Schema.Int),
  stepping: Schema.Boolean,
  /** Whether the in-flight play came from solver assistance (`Step Next`, `Auto-Play`, or a solver mode). */
  steppingBySolver: Schema.Boolean,
  /** Node ids created with solver assistance, so a hand-only seal never credits solver moves. */
  assisted: Schema.Record(Schema.String, Schema.Boolean),
  solves: Schema.Record(Schema.String, SolveReport),
  solving: Schema.NullOr(Schema.String),
  /** The node a Play by Hand proof was asked for. */
  proving: Schema.NullOr(NodeId),
  line: Schema.Int,
  /** The runner-up line Step Next is following, if any; never empty. */
  plan: Schema.NullOr(PlannedLine),
  autoPlay: Schema.Boolean,
  autoSeq: Schema.Int,
  tab: FolioTab,
  rulesOpen: Schema.Boolean,
  tip: Schema.NullOr(Schema.String),
  /** Whether the open tooltip was toggled by a click/tap rather than opened by hover/pointer arrival. */
  tipPinned: Schema.Boolean,
  pile: PileName,
  /** Puzzles the player finished by hand. */
  solved: Schema.Record(Schema.String, Schema.Boolean),
  notice: Schema.NullOr(Schema.String),
  /** Latest card-play flight & combat feedback snapshot, keyed by `fxSeq` to retrigger GPU animations. */
  playFx: Schema.NullOr(PlayFx),
  fxSeq: Schema.Int,
  sound: Schema.Boolean,
  sfx: SoundScore,
  /** Global `? Explain` guide mode in the top rail (starts off). */
  explainAll: Schema.Boolean,
  /** Active inline `?` popover, if any. */
  explainTopic: Schema.NullOr(ExplainTopic),
})
export type AppModel = typeof AppModel.Type

/** The request the first open of a page uses: `init` and `restore` agree on it. */
const firstRequest = 0
const root = NodeId.make(0)

/** The open `init` starts for a route: a table deals its puzzle, the 404 deals nothing. */
const firstOpening = (route: AppRoute): number | null => (route._tag === "Table" ? firstRequest : null)

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  queries: {
    initial: {
      query: InitialPuzzleState,
      args: ({ model }: { readonly model: AppModel }) =>
        model.route._tag === "Table"
          ? { puzzleId: model.puzzleId, mode: solveModeOf(model.mode), objective: effectiveObjective(model) }
          : undefined,
      // A new puzzle, mode or objective shows nothing until its own proof lands, never the last one's.
      dropPrevious: true,
      // A root solve waits for this query (see `solveFor`); its result, or its failure, lets the table go on.
      onChange: (result) =>
        AsyncResult.isInitial(result) || result.waiting ? undefined : AppMessage.SettledInitialState(),
    },
  },
  /**
   * History keeps what the player chose (puzzle, mode, objective, tab, what they solved) and none of what the VM held:
   * after Back the old session is gone, no solve is running, and node ids mean nothing to the session `init` opens.
   */
  restore: (model, { route }) =>
    UiStruct.evolve(model, {
      timeline: null,
      trailEnd: root,
      opening: firstOpening(route),
      stepping: false,
      steppingBySolver: false,
      assisted: {},
      solves: {},
      solving: null,
      proving: null,
      line: 0,
      plan: null,
      autoPlay: false,
      rulesOpen: false,
      tip: null,
      tipPinned: false,
      notice: null,
      playFx: null,
      sfx: (sfx) => ({ seq: sfx.seq, cues: [] }),
      explainAll: false,
      explainTopic: null,
    }),
})

/** Play by Hand proves exact lethal; the other modes optimise the objective the folio picks. */
function effectiveObjective(model: AppModel): Objective {
  return model.mode === "hand" ? "exact-lethal" : model.objective
}

/** Whether the query's proof is for this puzzle's root, with this handler and objective. */
const provesRoot = (model: AppModel, initial: InitialState, mode: SolveMode, objective: Objective) =>
  initial.puzzleId === model.puzzleId && initial.report.mode === mode && initial.report.objective === objective

/**
 * The solve the table shows for a node: one the session on the table ran for that node, or the server's proof for
 * this puzzle's root. A proof for another puzzle or another node is never shown, nor played by Step Next.
 */
const reportFor = (model: AppModel, initial: InitialState | undefined, nodeId: NodeId): SolveReport | undefined => {
  const { timeline } = model
  if (timeline !== null && (timeline.puzzleId !== model.puzzleId || timeline.nodes[nodeId] === undefined)) {
    return undefined
  }
  const mode = solveModeOf(model.mode)
  const objective = effectiveObjective(model)
  const solved = timeline === null ? undefined : model.solves[solveKey(nodeId, mode, objective)]
  if (solved !== undefined) return solved
  return nodeId === root && initial !== undefined && provesRoot(model, initial, mode, objective)
    ? initial.report
    : undefined
}

/** The report the table acts on: in Play by Hand, only a proof the player asked for. */
const shownReport = (model: AppModel, initial: InitialState | undefined, nodeId: NodeId): SolveReport | undefined =>
  model.mode === "hand" && model.proving !== nodeId ? undefined : reportFor(model, initial, nodeId)

const isTableMode = Schema.is(TableMode)
const isObjective = Schema.is(Objective)
const isFolioTab = Schema.is(FolioTab)

const isCurrent = (model: AppModel, sessionId: SessionId) => model.timeline?.sessionId === sessionId

// ---------------------------------------------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------------------------------------------

const searchOf = (model: AppModel): TableSearch => ({
  puzzle: model.puzzleId,
  mode: model.mode,
  objective: model.objective,
})

/** The line Step Next starts to follow from `report`: a runner-up the player picked. The best line needs no plan. */
const planFrom = (report: SolveReport | undefined, line: number): PlannedLine | null => {
  if (report?.mode !== "optimal" || line <= 0) return null
  const steps = report.lines[line]?.steps
  return steps === undefined || steps.length === 0 ? null : { report, index: line, steps }
}

/**
 * The plan once `node` is on the table: the rest of its steps when `node` is the step it named (the draws that step
 * took come with it), otherwise no plan. A plan that has run out is no plan.
 */
const advancePlan = (plan: PlannedLine | null, node: TurnNode | undefined): PlannedLine | null => {
  const first = plan?.steps[0]
  if (plan === null || first === undefined || node === undefined) return null
  const taken = first.kind === "end" ? node.choice === "end" : first.kind === "play" && node.card === first.card
  if (!taken) return null
  let rest = plan.steps.slice(1)
  while (rest[0]?.kind === "draw") rest = rest.slice(1)
  return rest.length === 0 ? null : { ...plan, steps: rest }
}

/** The plan's solve, its line cut to the steps still to play: what the ribbon and the HP bar say while it runs. */
const plannedReport = (plan: PlannedLine): OptimalReport => ({
  ...plan.report,
  lines: plan.report.lines.map((line, index) => (index === plan.index ? { ...line, steps: plan.steps } : line)),
})

const sameSteps = (left: ReadonlyArray<SolveStep>, right: ReadonlyArray<SolveStep>) =>
  left.length === right.length &&
  left.every((step, index) => step.kind === right[index]!.kind && step.card === right[index]!.card)

const interruptSolve = AppDef.update(($) =>
  $.model.solving === null ? $.model : $.evolve({ solving: null }).run(Command.interrupt(SolveNode))
)

/** Forgets the session on screen, closing it in the VM. */
const leaveSession = AppDef.update(($) =>
  $.evolve({
    timeline: null,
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

/** Runs a solve for `nodeId` unless the table already has one, or the root's comes from the query. */
const solveFor = (nodeId: NodeId, mode: SolveMode, objective: Objective) =>
  AppDef.update(($) => {
    const { timeline } = $.model
    const key = solveKey(nodeId, mode, objective)
    if (timeline === null || $.model.solves[key] !== undefined || $.model.solving === key) return $.model
    const node = timeline.nodes[nodeId]
    if (node === undefined || node.view.phase !== "choose") return $.model
    if (nodeId === root) {
      // The root's proof comes with the query. While it loads, wait for it: `SettledInitialState` asks again.
      const result = $.queries.initial
      const initial = AsyncResult.isSuccess(result) ? result.value : undefined
      if (initial !== undefined && provesRoot($.model, initial, mode, objective)) return $.model
      if (AsyncResult.isInitial(result) || result.waiting) return $.model
    }
    return $.evolve({ solving: key }).run(SolveNode.make({ sessionId: timeline.sessionId, nodeId, mode, objective }))
  })

/** The optimal and Expectimax modes keep a live solve for whichever node is on the table. */
const ensureSolve = AppDef.update(($) => {
  const { timeline } = $.model
  if (timeline === null || $.model.mode === "hand") return $.model
  return $.combine(solveFor(timeline.activeId, solveModeOf($.model.mode), $.model.objective))
})

/** Auto-Play waits, then plays the next recommended card; it stops at the end of the turn. */
const scheduleAuto = AppDef.update(($) => {
  const { timeline } = $.model
  if (!$.model.autoPlay || timeline === null) return $.model
  if (activeNode(timeline).view.phase !== "choose") return $.evolve({ autoPlay: false })
  const initial = AsyncResult.isSuccess($.queries.initial) ? $.queries.initial.value : undefined
  // A followed line knows its next step; the best line waits for the node's solve.
  if ($.model.plan === null && reportFor($.model, initial, timeline.activeId) === undefined) return $.model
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

/** Puts `id` on the table: a jump along the timeline, never a replay. */
const jump = (id: NodeId, playFx: PlayFx | null = null, fxSeq?: number) =>
  AppDef.update(($) => {
    const { timeline } = $.model
    if (timeline === null || timeline.nodes[id] === undefined || id === timeline.activeId) return $.model
    const onTrail = pathTo(timeline, $.model.trailEnd).some((node) => node.id === id)
    const target = timeline.nodes[id]
    return $.combine(
      ($) =>
        $.evolve({
          timeline: UiStruct.evolve(timeline, { activeId: id }),
          trailEnd: onTrail ? $.model.trailEnd : id,
          line: 0,
          playFx,
          ...(fxSeq === undefined ? {} : { fxSeq }),
          // Only a step forward along the followed line keeps it; a bead, Undo or Reset has already dropped it.
          plan: target?.parentId === timeline.activeId ? advancePlan($.model.plan, target) : null,
        }),
      afterMove
    )
  })

/** The folio aside, scrolled into view on narrow viewports when a visitor taps a pile counter in the arena. */
const folioRef = Html.ref("Folio", "aside")

/** Plays a card (or ends the turn) from the decision on the table. A choice taken before is a jump to its node. */
const playChoice = (choice: string, bySolver: boolean) =>
  AppDef.update(($) => {
    const { timeline } = $.model
    if (timeline === null || $.model.stepping) return $.model
    const node = activeNode(timeline)
    if (node.view.phase !== "choose") return $.evolve({ sfx: scored($.model, denied) })
    if (choice !== "end" && !node.view.hand.some((card) => card.uid === choice && card.playable))
      return $.evolve({ sfx: scored($.model, denied) })
    const stepAssisted = bySolver || $.model.mode !== "hand"
    const known = childOf(timeline, node.id, choice)
    if (known !== undefined) {
      const nextAssisted = { ...$.model.assisted, [String(known.id)]: stepAssisted }
      const allByHand =
        $.model.mode === "hand" &&
        !stepAssisted &&
        pathTo(timeline, known.id).every((entry) => entry.parentId === null || !nextAssisted[String(entry.id)])
      const won = known.view.outcome?.result === "lethal" && allByHand
      const nextFxSeq = $.model.fxSeq + 1
      const fx = derivePlayFx(nextFxSeq, node.view, known)
      return $.combine(
        ($) =>
          $.evolve({
            assisted: nextAssisted,
            solved: (solved) => (won ? { ...solved, [$.model.puzzleId]: true } : solved),
          }),
        jump(known.id, fx, nextFxSeq),
        sounding(stepScore(fx, known, effectiveObjective($.model)))
      )
    }
    return $.combine(interruptSolve, ($) =>
      $.evolve({
        stepping: true,
        steppingBySolver: stepAssisted,
        notice: null,
      }).run(StepCard.make({ sessionId: timeline.sessionId, from: node.id, choice }))
    )
  })

/**
 * Plays the next card of the line on the table, solving first if the node has no solve yet. A runner-up line the
 * player picked is followed to its end: its next step, not the best line from the new node.
 */
const stepNext = AppDef.update(($) => {
  const { timeline } = $.model
  if (timeline === null || $.model.stepping) return $.model
  const node = activeNode(timeline)
  if (node.view.phase !== "choose") return $.evolve({ autoPlay: false, plan: null })
  const initial = AsyncResult.isSuccess($.queries.initial) ? $.queries.initial.value : undefined
  const report = reportFor($.model, initial, node.id)
  const plan = $.model.plan ?? planFrom(report, $.model.line)
  if (plan === null && report === undefined) return $.combine(ensureSolve)
  const first = plan === null ? recommendedSteps(report!, $.model.line)[0] : plan.steps[0]
  const choice = first === undefined ? undefined : resolveChoice(node.view, first)
  return choice === undefined
    ? $.evolve({ autoPlay: false, plan: null })
    : $.combine(($) => $.evolve({ plan }), playChoice(choice, true))
})

const changedRoute = AppDef.update("ChangedRoute", ($, { route }) => {
  // A page with no table closes the live session, forgets any open in flight (it closes on arrival) and stops
  // Auto-Play.
  if (route._tag === "NotFound") {
    return $.combine(leaveSession, ($) =>
      $.evolve({ route, opening: null, tip: null, tipPinned: false, explainAll: false, explainTopic: null })
    )
  }
  const search = searchOfRoute(route)
  const live = $.model.timeline !== null || $.model.opening !== null
  if (search.puzzle === $.model.puzzleId && live) {
    // Play by Hand runs no solve until the player asks: one left running for the last mode is stopped, and its late
    // failure (no longer the solve the table waits on) can't raise a notice on the hand table.
    const toHand = search.mode === "hand" && $.model.mode !== "hand"
    return $.combine(
      ...(toHand ? [interruptSolve] : []),
      ($) =>
        $.evolve({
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
  return $.combine(leaveSession, ($) => {
    const request = $.model.requestSeq + 1
    return $.evolve({
      route,
      puzzleId: search.puzzle,
      mode: search.mode,
      objective: search.objective,
      requestSeq: request,
      opening: request,
      notice: null,
      tip: null,
      tipPinned: false,
      pile: "draw",
      playFx: null,
      explainTopic: null,
    }).run(OpenSession.make({ puzzleId: search.puzzle, request }))
  })
})

const update = {
  ChangedRoute: changedRoute,
  // A document load, not a route of this app: the gallery is another page, at the site's root.
  ClickedDemosLink: AppDef.update("ClickedDemosLink", ($) =>
    $.set($.model).run(Router.Load.make({ href: demosHref }).pipe(Command.asNoop))
  ),
  RequestedPuzzle: AppDef.update("RequestedPuzzle", ($, { puzzleId }) =>
    puzzleId === $.model.puzzleId && $.model.route._tag === "Table"
      ? $.model
      : $.evolve({ sfx: scored($.model, [cue("tick")]) }).run(navigate({ ...searchOf($.model), puzzle: puzzleId }))
  ),
  ToggledModeGroup: AppDef.update("ToggledModeGroup", ($, { value }) => {
    const mode = value[0]
    return mode === undefined || !isTableMode(mode) || mode === $.model.mode
      ? $.model
      : $.evolve({ sfx: scored($.model, [cue("tick")]) }).run(navigate({ ...searchOf($.model), mode }))
  }),
  ToggledObjectiveGroup: AppDef.update("ToggledObjectiveGroup", ($, { value }) => {
    const objective = value[0]
    return objective === undefined || !isObjective(objective) || objective === $.model.objective
      ? $.model
      : $.evolve({ sfx: scored($.model, [cue("tick")]) }).run(navigate({ ...searchOf($.model), objective }))
  }),
  SelectedFolioTab: AppDef.update("SelectedFolioTab", ($, { value }) =>
    isFolioTab(value) ? $.evolve({ tab: value }) : $.model
  ),
  // A card played by hand leaves any followed line.
  RequestedPlayCard: AppDef.update("RequestedPlayCard", ($, { uid }) =>
    $.combine(($) => $.evolve({ plan: null }), playChoice(uid, false))
  ),
  RequestedEndTurn: AppDef.update("RequestedEndTurn", ($) =>
    $.combine(($) => $.evolve({ plan: null }), playChoice("end", false))
  ),
  PickedBead: AppDef.update("PickedBead", ($, { id }) =>
    $.combine(
      ($) => $.evolve({ autoPlay: false, plan: null, sfx: scored($.model, beadScore($.model, id)) }),
      interruptSolve,
      jump(id)
    )
  ),
  RequestedUndo: AppDef.update("RequestedUndo", ($) => {
    const parent = $.model.timeline === null ? null : activeNode($.model.timeline).parentId
    return parent === null
      ? $.evolve({ sfx: scored($.model, $.model.timeline === null ? [] : denied) })
      : $.combine(
          ($) => $.evolve({ autoPlay: false, plan: null, sfx: scored($.model, [cue("rewind")]) }),
          interruptSolve,
          jump(parent)
        )
  }),
  RequestedStepNext: AppDef.update("RequestedStepNext", ($) =>
    $.model.mode === "hand" ? $.model : $.combine(stepNext)
  ),
  ToggledAutoPlay: AppDef.update("ToggledAutoPlay", ($) =>
    $.model.mode === "hand"
      ? $.model.autoPlay
        ? $.evolve({ autoPlay: false, sfx: scored($.model, [cue("tick")]) })
        : $.model
      : $.model.autoPlay
        ? $.evolve({ autoPlay: false, sfx: scored($.model, [cue("tick")]) })
        : $.combine(($) => $.evolve({ autoPlay: true }), stepNext)
  ),
  RequestedResetTurn: AppDef.update("RequestedResetTurn", ($) =>
    $.combine(
      ($) => $.evolve({ autoPlay: false, plan: null, sfx: scored($.model, resetScore($.model)) }),
      interruptSolve,
      jump(root)
    )
  ),
  RequestedProveLethal: AppDef.update("RequestedProveLethal", ($) => {
    if ($.model.mode !== "hand") return $.model
    const { timeline } = $.model
    if (timeline === null) return $.model
    const node = activeNode(timeline)
    if (node.view.phase !== "choose") return $.evolve({ sfx: scored($.model, denied) })
    const initial = AsyncResult.isSuccess($.queries.initial) ? $.queries.initial.value : undefined
    const proof = knownProofScore($.model, initial, node.id)

    return $.combine(
      ($) => $.evolve({ proving: node.id, tab: "lines", sfx: scored($.model, proof) }),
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
  ClickedPile: AppDef.update("ClickedPile", ($, { pile }) => $.evolve({ pile, tab: "log" })),
  InspectedPile: AppDef.update("InspectedPile", ($, { pile }) =>
    $.evolve({ pile, tab: "log" }).run(
      HtmlCommand.scrollIntoView(folioRef, () => AppMessage.CompletedScrollToFolio(), {
        block: "nearest",
        behavior: "auto",
      })
    )
  ),
  CompletedScrollToFolio: AppDef.update("CompletedScrollToFolio", ($) => $.model),
  SucceededOpenSession: AppDef.update("SucceededOpenSession", ($, { request, session }) =>
    $.model.opening !== request
      ? $.set($.model).run(CloseSession.make({ sessionId: session.sessionId }))
      : $.combine(
          ($) =>
            $.evolve({
              opening: null,
              timeline: {
                sessionId: session.sessionId,
                puzzleId: $.model.puzzleId,
                activeId: session.root.id,
                nodes: [session.root],
              },
              trailEnd: session.root.id,
              sfx: scored($.model, dealScore(session.root.view.hand.length)),
            }),
          afterMove
        )
  ),
  FailedOpenSession: AppDef.update("FailedOpenSession", ($, { message, request }) =>
    $.model.opening !== request
      ? $.model
      : $.evolve({ opening: null, notice: `ForkScript couldn't deal this puzzle: ${plainNotice(message)}` })
  ),
  SucceededStepCard: AppDef.update("SucceededStepCard", ($, { node, sessionId }) => {
    const { timeline } = $.model
    if (timeline === null || !isCurrent($.model, sessionId)) return $.model
    const wasAssisted = $.model.steppingBySolver || $.model.mode !== "hand"
    const nextAssisted = { ...$.model.assisted, [String(node.id)]: wasAssisted }
    // The table moved (an Undo, a bead) while this play was in flight: keep its node, and leave the table be.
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
      pathTo(nextTimeline, node.id).every((entry) => entry.parentId === null || !nextAssisted[String(entry.id)])
    const won = node.view.outcome?.result === "lethal" && allByHand
    return $.combine(
      ($) =>
        $.evolve({
          stepping: false,
          steppingBySolver: false,
          assisted: nextAssisted,
          timeline: nextTimeline,
          trailEnd: node.id,
          line: 0,
          plan: advancePlan($.model.plan, node),
          playFx,
          fxSeq: nextFxSeq,
          sfx: scored($.model, stepScore(playFx, node, effectiveObjective($.model))),
          solved: (solved) => (won ? { ...solved, [$.model.puzzleId]: true } : solved),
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
    !isCurrent($.model, sessionId)
      ? $.model
      : $.combine(
          ($) =>
            $.evolve({
              solves: (solves) => ({ ...solves, [key]: report }),
              solving: (solving) => (solving === key ? null : solving),
              sfx: scored($.model, solveChime($.model, key, report)),
            }),
          // A followed line scheduled its next step when the node landed; only the best line waits for this solve.
          ($) => ($.model.plan === null ? $.combine(scheduleAuto) : $.model)
        )
  ),
  // Only the solve the table is waiting on can fail it: an obsolete failure stops nothing.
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
      ($) => ($.model.proving === null ? $.model : $.combine(solveFor($.model.proving, "optimal", "exact-lethal"))),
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

// ---------------------------------------------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------------------------------------------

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

const keyMessages: Readonly<Record<string, AppMessage>> = {
  p: AppMessage.ToggledModeGroup({ value: ["hand"] }),
  o: AppMessage.ToggledModeGroup({ value: ["optimal"] }),
  x: AppMessage.ToggledModeGroup({ value: ["expectimax"] }),
  n: AppMessage.RequestedStepNext(),
  a: AppMessage.ToggledAutoPlay(),
  r: AppMessage.RequestedResetTurn(),
  z: AppMessage.RequestedUndo(),
  Backspace: AppMessage.RequestedUndo(),
  e: AppMessage.RequestedEndTurn(),
  l: AppMessage.RequestedProveLethal(),
  i: AppMessage.RequestedOpenRules(),
  m: AppMessage.ToggledSound(),
}

/**
 * The table's keys: 1–5 pick a puzzle, P/O/X pick a mode, N steps the line, A toggles Auto-Play, R resets the turn,
 * Z or Backspace undoes, E ends the turn, L proves lethal from here, I opens the rules, M toggles sound. Keys typed
 * into a field, taken
 * by a focused control, or pressed under a dialog are left alone.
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
    model.rulesOpen ||
    model.route._tag !== "Table"
  )
    return undefined
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  if (key === "Escape" && (model.explainAll || model.explainTopic !== null)) {
    return event.repeat ? undefined : AppMessage.ClosedExplain()
  }
  if (/^[1-5]$/.test(key)) {
    const puzzle = Puzzles[Number(key) - 1]
    return puzzle === undefined || event.repeat ? undefined : AppMessage.RequestedPuzzle({ puzzleId: puzzle.id })
  }
  const message = keyMessages[key]
  if (message === undefined || (event.repeat && message._tag !== "RequestedUndo")) return undefined
  if (model.mode === "hand" && (message._tag === "RequestedStepNext" || message._tag === "ToggledAutoPlay")) {
    return undefined
  }
  if (model.mode !== "hand" && message._tag === "RequestedProveLethal") return undefined
  return message
}

// ---------------------------------------------------------------------------------------------------------------
// View helpers
// ---------------------------------------------------------------------------------------------------------------

type H = Html.H<AppMessage>

const playsIn = (steps: ReadonlyArray<SolveStep>) => steps.filter((step) => step.kind === "play").length

/**
 * A line's verdict in the ribbon's (or its card's) words. A bounded search claims only what it found, and "every line"
 * is said only when the best line itself falls: every objective ranks a surviving line above a fatal one. "No lethal"
 * is the best line's claim alone: a runner-up says only where it leaves the enemy, so it never contradicts line 1.
 */
const lineVerdict = (report: OptimalReport, index: number, place: "ribbon" | "card"): string => {
  const line = report.lines[index] ?? report.lines[0]!
  const { objective } = report
  const truncated = report.stats.truncated
  const { outcome } = line
  const plays = playsIn(line.steps)
  if (outcome.result === "dead") {
    const allFall = report.lines[0]?.outcome.result === "dead"
    if (allFall && (place === "ribbon" || line === report.lines[0])) {
      return truncated ? "Every line found ends with you falling" : "Every line ends with you falling"
    }
    if (place === "card") return "You fall on this line"
    return "Selected line ends with you falling · a surviving line exists"
  }
  if (objective === "max-damage") {
    const suffix = outcome.result === "lethal" ? " · lethal" : ""
    if (line !== report.lines[0]) {
      return place === "card"
        ? `${outcome.damageDealt} damage${suffix}`
        : `Selected line: ${outcome.damageDealt} damage${suffix}`
    }
    return `${truncated ? "Best damage found" : "Max damage"}: ${outcome.damageDealt}${suffix}`
  }
  if (objective === "max-survival") {
    return outcome.result === "lethal"
      ? `Survive at ${outcome.heroHp} HP · lethal in ${plural(plays, "play")}`
      : `Survive at ${outcome.heroHp} HP`
  }
  if (outcome.result === "lethal")
    return `${outcome.overkill === 0 ? "Exact lethal" : "Lethal"} in ${plural(plays, "play")}`
  if (line !== report.lines[0]) {
    return place === "card" ? `Leaves ${outcome.enemyHp} HP` : `Selected line leaves ${outcome.enemyHp} HP`
  }
  return truncated
    ? `No lethal found · best leaves ${outcome.enemyHp} HP`
    : `No lethal · best leaves ${outcome.enemyHp} HP`
}

type ExpectimaxSolve = Extract<SolveReport, { mode: "expectimax" }>

/** Whether an Expectimax value is exact: every draw world was played out. */
const exhaustive = (report: ExpectimaxSolve) => !report.stats.truncated && report.best.unexplored === 0

/** Whether the Expectimax plan kills in every world, proved: an exhaustive search and no losing mass at all. */
const certainLethal = (report: ExpectimaxSolve) =>
  exhaustive(report) && report.best.unexplored === 0 && report.best.lethal >= 1 - 1e-9

/** An expectation the report states, or a dash when no world was explored to take it over. */
const expected = (value: number | null) => (value === null ? "—" : value.toFixed(1))

const expectimaxVerdict = (report: ExpectimaxSolve): string => {
  const worlds = report.branches.length
  if (!exhaustive(report)) {
    // Probabilities are lower bounds; an expectation covers only the worlds the budget let play out. A plan priced in
    // full can still be the best of a search the budget cut elsewhere.
    const cut = report.best.unexplored > 0 ? `${percent(report.best.unexplored)} unexplored` : "bounded search"
    if (report.objective === "max-damage") {
      return `${expected(report.best.damage)} expected damage in explored worlds · ${cut}`
    }
    if (report.objective === "max-survival") return `≥ ${percent(report.best.alive)} survival · ${cut}`
    return `≥ ${percent(report.best.lethal)} lethal · ${cut}`
  }
  if (report.objective === "max-damage") {
    return `${expected(report.best.damage)} expected damage · ${plural(worlds, "draw world")}`
  }
  if (report.objective === "max-survival") {
    return `${expected(report.best.heroHp)} expected HP · ${percent(report.best.alive)} survival`
  }
  return `${percent(report.best.lethal)} lethal probability · ${plural(worlds, "draw world")}`
}

const outcomeVerdict = (outcome: TurnOutcome, boss: string, mode: TableMode): string =>
  outcome.result === "lethal"
    ? outcome.overkill === 0
      ? `${boss} falls at exactly 0 HP`
      : `${boss} falls · ${outcome.overkill} overkill`
    : outcome.result === "dead"
      ? mode === "hand"
        ? "You fall · pick a step or Undo to branch"
        : "You fall · reset the turn to try another line"
      : `Turn over · ${boss} holds ${outcome.enemyHp} HP`

/**
 * What the HP bar projects for the shown line: an exact HP it ends at (`hp`, hatched on the bar), or, for an
 * Expectimax plan short of certain lethal, an expectation in words only, so the bar never paints a kill that isn't
 * guaranteed.
 */
interface Projection {
  readonly hp: number | undefined
  readonly text: string
  readonly lethal: boolean
}

const projectionOf = (report: SolveReport | undefined, line: number, view: TurnView): Projection | undefined => {
  if (view.outcome !== null) return undefined
  const hp = Math.max(view.enemy.hp, 0)
  const exact = (left: number | undefined): Projection | undefined =>
    left === undefined || left >= hp
      ? undefined
      : { hp: left, text: left === 0 ? "Projected: lethal" : `Projected: ${left} HP left`, lethal: left === 0 }
  if (report === undefined) return view.enemy.poison > 0 ? exact(Math.max(0, hp - view.enemy.poison)) : undefined
  if (report.mode === "optimal") {
    const outcome = (report.lines[line] ?? report.lines[0])?.outcome
    return outcome === undefined || outcome.result === "dead" ? undefined : exact(outcome.enemyHp)
  }
  if (certainLethal(report)) return exact(0)
  if (exhaustive(report)) {
    return {
      hp: undefined,
      text: `Expected: ${expected(report.best.enemyHp)} HP left · ${percent(report.best.lethal)} lethal`,
      lethal: false,
    }
  }
  // Bounded: the HP is an expectation over the explored worlds only, never a cut world's mid-turn HP.
  return {
    hp: undefined,
    text:
      report.best.enemyHp === null
        ? `≥ ${percent(report.best.lethal)} lethal · ${percent(report.best.unexplored)} unexplored`
        : `Explored worlds: ${expected(report.best.enemyHp)} HP left · ≥ ${percent(report.best.lethal)} lethal`,
    lethal: false,
  }
}

const statusEntries = (
  owner: "enemy" | "hero",
  view: TurnView
): ReadonlyArray<{
  readonly glyph: StatusGlyph
  readonly name: string
  readonly value: number
  readonly tip: string
}> => {
  if (owner === "hero") {
    const { hero } = view
    return [
      { glyph: "strength" as const, name: "Strength", value: hero.strength, tip: StatusText.strength },
      { glyph: "weak" as const, name: "Weak", value: hero.weak, tip: StatusText.weak },
      { glyph: "frail" as const, name: "Frail", value: hero.frail, tip: StatusText.frail },
    ].filter((entry) => entry.value > 0)
  }
  const { enemy } = view
  return [
    { glyph: "vulnerable" as const, name: "Vulnerable", value: enemy.vulnerable, tip: StatusText.vulnerable },
    { glyph: "weak" as const, name: "Weak", value: enemy.weak, tip: StatusText.weak },
    { glyph: "poison" as const, name: "Poison", value: enemy.poison, tip: StatusText.poison },
    { glyph: "thorns" as const, name: "Thorns", value: enemy.thorns, tip: StatusText.thorns },
    { glyph: "artifact" as const, name: "Artifact", value: enemy.artifact, tip: StatusText.artifact },
  ].filter((entry) => entry.value > 0)
}

/** A control with an `@effect/ui-kit` Tooltip: the trigger is a button, the label its accessible name. */
const Tip = <C extends View.Children<AppMessage>>(
  h: H,
  model: AppModel,
  options: {
    readonly key: string
    readonly label: string
    readonly text: string
    readonly className: string
    readonly children: C
    readonly side?: "top" | "bottom"
    readonly onClick?: AppMessage
  }
) =>
  Tooltip(h, {
    key: options.key,
    props: {
      open: model.tip === options.key,
      side: options.side ?? "top",
      sideOffset: 8,
      delay: 250,
      closeOnClick: false,
    },
    onEmit: {
      RequestedOpen: () => AppMessage.RequestedOpenTip({ tip: options.key }),
      RequestedClose: () => AppMessage.RequestedCloseTip({ tip: options.key }),
    },
    view: (tooltip) => {
      const trigger = tooltip.trigger(
        h.button.class(options.className).attrs({ type: "button", "aria-label": options.label })
      )
      return h.span
        .class("tip-anchor")
        .children(
          trigger
            .on("click", options.onClick ?? AppMessage.ToggledTip({ tip: options.key }))
            .children(options.children),
          tooltip
            .positioner(h.div.class("tip-positioner"))
            .children(tooltip.popup(h.div.class("tip")).children(options.text))
        )
    },
  })

const StatusPills = (h: H, model: AppModel, owner: "enemy" | "hero", view: TurnView) =>
  h.div.class("statuses", `statuses-${owner}`).children(
    statusEntries(owner, view).map((entry) =>
      Tip(h, model, {
        key: `${owner}-${entry.glyph}`,
        label: `${entry.name} ${entry.value}`,
        text: entry.tip,
        className: `pill pill-${entry.glyph}`,
        children: [StatusIcon(h, entry.glyph), h.span(entry.name), h.b.class("tabular").children(String(entry.value))],
      })
    )
  )

// ---------------------------------------------------------------------------------------------------------------
// Rail
// ---------------------------------------------------------------------------------------------------------------

/**
 * The way back to the gallery of all ten demos. A real link, so a modified or middle click opens a new tab and a page
 * without JavaScript still follows it; a plain click loads the gallery's document.
 */
export const DemosLink = (h: H) =>
  h.a
    .class("demos-link")
    .attrs({ href: demosHref, id: "demos-link", "aria-label": "All 10 Demos" })
    .on("click", (click) => (isPlainClick(click) ? AppMessage.ClickedDemosLink() : undefined), { preventDefault: true })
    .children(
      h.span.class("demos-arrow").attr("aria-hidden", "true").children("←"),
      h.span.class("demos-long").children("All 10 Demos"),
      h.span.class("demos-short").children("Demos")
    )

const Rail = (h: H, model: AppModel, proved: boolean) => {
  const modes = ["hand", "optimal", "expectimax"] as const
  return h.header.class("rail").children(
    h.div
      .class("rail-left")
      .children(
        DemosLink(h),
        h.a
          .class("brand")
          .attrs({ href: AppRoute.Table.href(), "aria-label": "ForkDeck home" })
          .children(ForkCrest(h), h.span.class("wordmark").children("ForkDeck"))
      ),
    h.nav
      .class("puzzle-strip")
      .attr("aria-label", "Puzzles")
      .children(
        Puzzles.map((puzzle, index) => {
          const current = puzzle.id === model.puzzleId && model.route._tag === "Table"
          const solved = model.solved[puzzle.id] === true
          return h.button
            .key(`puzzle-${puzzle.id}`)
            .class("puzzle-tab", current && "on", solved && "solved")
            .attrs({
              type: "button",
              "aria-pressed": current ? "true" : "false",
              "aria-keyshortcuts": String(index + 1),
              title: `${puzzle.boss} · ${
                solved ? "solved by hand" : current && proved ? "lethal proved by ForkScript" : "verified by ForkScript"
              }`,
            })
            .on("click", AppMessage.RequestedPuzzle({ puzzleId: puzzle.id }))
            .children(
              h.span.class("puzzle-numeral").children(puzzle.numeral),
              h.span.class("puzzle-title").children(puzzle.title),
              WaxSeal(h, solved ? "check" : "fork")
            )
        })
      ),
    h.div.class("rail-right").children(
      h.div.class("mode-cluster").children(
        ToggleGroup(h, {
          key: "mode",
          props: { value: [model.mode], items: modes.map((value) => ({ value })) },
          onEmit: ({ value }) => AppMessage.ToggledModeGroup({ value }),
          view: (toggleGroup) =>
            toggleGroup.root(h.div.class("seg", "mode-seg").attr("aria-label", "Mode")).children(
              modes.map((mode) =>
                toggleGroup
                  .item({
                    element: h.button.key(mode).attrs({
                      "data-mode": mode,
                      "aria-keyshortcuts": mode === "hand" ? "P" : mode === "optimal" ? "O" : "X",
                    }),
                    value: mode,
                  })
                  .children(modeLabels[mode])
              )
            ),
        }),
        ExplainAnchor(h, {
          topic: "modes",
          open: model.explainTopic === "modes",
          onToggle: AppMessage.ToggledExplainTopic({ topic: "modes" }),
        })
      ),
      SoundToggle(h, {
        enabled: model.sound,
        score: model.sfx,
        onToggle: AppMessage.ToggledSound(),
        onRemembered: (enabled) => AppMessage.LoadedSoundPreference({ enabled }),
      }),
      h.button
        .class("explain-toggle", model.explainAll && "on")
        .attrs({
          type: "button",
          "aria-pressed": model.explainAll ? "true" : "false",
          "aria-label": model.explainAll ? "Hide Explain guide" : "Explain this screen",
          title: "Highlight and explain every part of the table",
        })
        .on("click", AppMessage.ToggledExplainAll())
        .children(h.span.class("explain-toggle-q").attr("aria-hidden", "true").children("?"), h.span("Explain"))
    )
  )
}

/** The premise in one line, under the rail: ForkScript branches the mutable combat code, and nothing is undone. */
const Premise = (h: H) =>
  h.p
    .class("premise")
    .children(
      h.b.class("premise-brand").children("ForkScript"),
      " branches mutable ",
      h.code.class("premise-code").children("playTurn()"),
      " code in memory to search card orders and Expectimax draws, without ",
      h.span.class("nowrap").children(h.code.class("premise-code").children("undoMove()"), ".")
    )

// ---------------------------------------------------------------------------------------------------------------
// Arena
// ---------------------------------------------------------------------------------------------------------------

/**
 * Whether the projection's words add to what the ribbon right below already says. A proved line's verdict ("Exact lethal
 * in 4 plays") and a certain Expectimax kill say it there, so the bar keeps only its hatch; an expectation, or the
 * poison tick a hand-played turn is heading for, is said beside the bar too.
 */
const projectionSpeaks = (projection: Projection, report: SolveReport | undefined): boolean =>
  report === undefined || projection.hp === undefined

const CombatPopups = (h: H, where: "enemy" | "hero", seq: number, popups: ReadonlyArray<CombatPopup>) =>
  popups.length === 0
    ? false
    : h.div
        .key(`popups-${where}-${seq}`)
        .class("fx-popups", `fx-popups-${where}`)
        .attrs({ "aria-hidden": "true", "data-fx-seq": String(seq) })
        .children(
          popups.map((popup, index) =>
            h.span
              .key(`pop-${seq}-${index}`)
              .class("fx-popup", `fx-tone-${popup.tone}`)
              .style({ "--i": String(index) })
              .children(popup.text)
          )
        )

const CardFlightOverlay = (h: H, fx: PlayFx) =>
  fx.card === null || fx.cardType === null
    ? false
    : h.div
        .key(`flight-stage-${fx.seq}`)
        .class("flight-stage", `flight-${fx.cardType.toLowerCase()}`, `dest-${fx.destination}`)
        .attrs({
          "aria-hidden": "true",
          "data-fx-seq": String(fx.seq),
          "data-fx-card": fx.card,
          "data-fx-dest": fx.destination,
        })
        .style({ "--origin-fan": String(fx.originFan) })
        .children(
          h.div.class("flight-aura"),
          h.div
            .class("card-flight")
            .children(h.div.class("card-flight-glow"), TarotCard(h, { card: fx.card, size: "flight" }))
        )

const BossPlinth = (
  h: H,
  model: AppModel,
  puzzle: Puzzle,
  view: TurnView,
  projection: Projection | undefined,
  report: SolveReport | undefined
) => {
  const { enemy } = view
  const fx = model.playFx
  const hp = Math.max(enemy.hp, 0)
  const projected = projection?.hp
  const ratio = (value: number) => `${Math.max(0, Math.min(100, (value / enemy.maxHp) * 100)).toFixed(2)}%`
  const intent = enemy.intent.hits > 1 ? `${enemy.intent.hits}×${enemy.intent.damage}` : `Strike ${enemy.intent.damage}`
  const poisonLethal = enemy.poison > 0 && enemy.hp > 0 && enemy.poison >= enemy.hp
  const spoken = projection !== undefined && projectionSpeaks(projection, report) ? projection : undefined
  return h.section
    .class("boss-plinth", model.explainAll && "explain-lit")
    .attrs({ "aria-label": `${enemy.name}, ${hp} of ${enemy.maxHp} HP` })
    .children(
      fx !== null && fx.enemyHit && h.div.key(`boss-hit-${fx.seq}`).class("boss-hit-flash").attr("aria-hidden", "true"),
      fx !== null && CombatPopups(h, "enemy", fx.seq, fx.enemyPopups),
      h.div
        .key(fx?.enemyHit ? `emblem-${fx.seq}` : "emblem")
        .class("boss-emblem", fx?.enemyHit && "fx-recoil")
        .children(WaxSeal(h, "skull")),
      h.div.class("boss-body").children(
        h.div.class("boss-head").children(
          h.div.class("boss-eyebrow-row").children(
            h.span.class("eyebrow").children(`Puzzle ${puzzle.numeral} · ${puzzle.title}`),
            ExplainAnchor(h, {
              topic: "arena",
              open: model.explainTopic === "arena",
              onToggle: AppMessage.ToggledExplainTopic({ topic: "arena" }),
            })
          ),
          h.div
            .class("boss-title-row")
            .children(
              h.h1.class("boss-name").children(enemy.name),
              statusEntries("enemy", view).length > 0 && StatusPills(h, model, "enemy", view)
            )
        ),
        h.p.class("boss-brief").attr("title", puzzle.brief).children(puzzle.brief),
        h.div
          .class("hpbar", fx?.enemyHit && "fx-hp-hit")
          .attrs({
            role: "meter",
            "aria-label": "Enemy HP",
            "aria-valuemin": "0",
            "aria-valuemax": String(enemy.maxHp),
            "aria-valuenow": String(hp),
            "aria-valuetext": `${hp} of ${enemy.maxHp} HP${projection === undefined ? "" : `, ${projection.text}`}`,
          })
          .style({ "--hp": ratio(hp), "--projected": ratio(projected ?? hp) })
          .children(
            h.span.class("hp-fill"),
            projected !== undefined && projected < hp && h.span.class("hp-loss"),
            h.span.class("hp-text").children(h.span.class("hp-pill", "tabular").children(`${hp} / ${enemy.maxHp} HP`))
          ),
        spoken !== undefined &&
          h.div
            .class("boss-meta")
            .children(
              h.span
                .class("projection", spoken.lethal && "lethal", spoken.hp === undefined && "expected")
                .children(spoken.text)
            )
      ),
      Tip(h, model, {
        key: "intent",
        label: `Intent: ${intent}`,
        text:
          view.outcome !== null
            ? view.outcome.result === "lethal"
              ? `${enemy.name} has fallen and never attacked.`
              : !view.log.some((entry) => entry.kind === "end" && entry.text === "You end your turn")
                ? `You fell before ${enemy.name} could attack (${view.outcome.damageTaken} damage taken).`
                : `${enemy.name} resolved its turn (${view.outcome.damageTaken} damage taken).`
            : poisonLethal
              ? `${enemy.name} intends ${enemy.intent.damage}${
                  enemy.intent.hits > 1 ? ` × ${enemy.intent.hits}` : ""
                }${enemy.weak > 0 ? " (Weak already applied)" : ""}, but ${enemy.poison} Poison ticks first and finishes it before it can attack.`
              : `${enemy.name} attacks for ${enemy.intent.damage}${
                  enemy.intent.hits > 1 ? ` × ${enemy.intent.hits}` : ""
                } when your turn ends${enemy.weak > 0 ? " (Weak already applied)" : ""}. Your Block absorbs it first.`,
        className: "intent",
        children: [
          StatusIcon(h, "intent"),
          h.span.class("intent-label").children("Intent"),
          h.b.class("tabular").children(intent),
        ],
      })
    )
}

const Beads = (h: H, model: AppModel, timeline: Timeline) => {
  const onTrail = pathTo(timeline, model.trailEnd)
  const trail = onTrail.some((node) => node.id === timeline.activeId) ? onTrail : pathTo(timeline, timeline.activeId)
  return h.ol
    .class("beads")
    .attr("aria-label", "Timeline: jump back to any decision")
    .children(
      trail.map((node, index) => {
        const active = node.id === timeline.activeId
        const branches = timeline.nodes.filter((other) => other.parentId === node.id).length
        const label = node.parentId === null ? "Start" : node.card === null ? "End turn" : cardName(node.card)
        return h.li
          .key(`bead-${node.id}`)
          .class("bead-item")
          .children(
            index > 0 && h.span.class("bead-link").attr("aria-hidden", "true"),
            h.button
              .class("bead", active && "on", node.view.outcome?.result ?? false)
              .attrs({
                type: "button",
                "data-node": String(node.id),
                "aria-current": active ? "step" : undefined,
                "aria-label": `${label}${active ? ", on the table" : ""}${branches > 1 ? `, ${branches} branches` : ""}`,
              })
              .on("click", AppMessage.PickedBead({ id: node.id }))
              .children(
                h.i.class("bead-dot").attr("aria-hidden", "true"),
                h.span.class("bead-label").children(label),
                branches > 1 && h.span.class("bead-fork").attr("aria-hidden", "true").children(`⑂${branches}`)
              )
          )
      })
    )
}

/**
 * The search behind the verdict: the timelines ForkScript branched into, the positions it had already solved and
 * reused, and how long it took. The premise above already says none of it needed an undo.
 */
const Telemetry = (h: H, report: SolveReport) =>
  h.p
    .class("telemetry", "tabular")
    .children(
      `${report.stats.worldsForked.toLocaleString("en-US")} timelines explored · ${report.stats.transpositionHits.toLocaleString(
        "en-US"
      )} cached · ${report.stats.durationMs.toFixed(1)} ms`,
      report.mode === "optimal" && report.assumedDraws ? " · draws assumed from the top" : ""
    )

const ribbonVerdict = (
  model: AppModel,
  puzzle: Puzzle,
  node: TurnNode | undefined,
  view: TurnView,
  report: SolveReport | undefined,
  line: number
): string => {
  if (view.outcome !== null) return outcomeVerdict(view.outcome, puzzle.boss, model.mode)
  if (report !== undefined) {
    return report.mode === "optimal" ? lineVerdict(report, line, "ribbon") : expectimaxVerdict(report)
  }
  if (model.solving !== null && node !== undefined && model.solving.startsWith(`${node.id}|`)) {
    return "Solving from this node…"
  }
  if (model.mode !== "hand") return "Solving…"
  if (!view.hand.some((card) => card.playable)) return "No playable cards · end your turn"
  return model.timeline !== null && node !== undefined && node.parentId !== null
    ? "Your turn · click any step to rewind"
    : "Your turn · play a card"
}

const shownLine = (model: AppModel, view: TurnView, report: SolveReport | undefined) => {
  const following = model.plan !== null && view.outcome === null
  return {
    lineReport: following ? plannedReport(model.plan!) : report,
    line: following ? model.plan!.index : model.line,
  }
}

const Ribbon = (
  h: H,
  model: AppModel,
  puzzle: Puzzle,
  node: TurnNode | undefined,
  view: TurnView,
  report: SolveReport | undefined,
  line: number
) => {
  const ended = view.outcome !== null
  const live = model.timeline !== null
  const canUndo = live && node !== undefined && node.parentId !== null
  const verdict = ribbonVerdict(model, puzzle, node, view, report, line)
  const tone = ended
    ? view.outcome!.result
    : report === undefined
      ? "pending"
      : report.mode === "optimal"
        ? ((report.lines[line] ?? report.lines[0])?.outcome.result ?? "pending")
        : certainLethal(report)
          ? "lethal"
          : "survived"
  return h.section
    .class("ribbon", `ribbon-${model.mode}`)
    .attrs({ "aria-label": "Verdict", "data-tone": tone })
    .children(
      h.div
        .class("ribbon-verdict")
        .children(
          h.p.class("verdict").attrs({ role: "status", "aria-live": "polite" }).children(verdict),
          report !== undefined && !ended && Telemetry(h, report)
        ),
      model.mode === "hand"
        ? [
            h.div
              .key("hand-actions")
              .class("ribbon-actions")
              .children(
                h.button
                  .class("brass-btn")
                  .attrs({ type: "button", "aria-keyshortcuts": "Z", disabled: !canUndo ? "" : undefined })
                  .on("click", AppMessage.RequestedUndo())
                  .children("Undo"),
                h.button
                  .class("brass-btn", "prove-btn")
                  .attrs({ type: "button", "aria-keyshortcuts": "L", disabled: !live || ended ? "" : undefined })
                  .on("click", AppMessage.RequestedProveLethal())
                  .children("Prove Lethal from Here")
              ),
            h.div
              .key("hand-trail")
              .class("ribbon-trail-bar")
              .children(
                model.timeline === null
                  ? h.p.class("muted").children("Dealing the turn…")
                  : Beads(h, model, model.timeline)
              ),
          ]
        : h.div.class("ribbon-actions").children(
            h.button
              .class("brass-btn", "primary")
              .attrs({
                type: "button",
                "aria-keyshortcuts": "N",
                // Step Next plays only a proof for this puzzle and this node, or the line the player is following.
                disabled:
                  !live || ended || model.stepping || (report === undefined && model.plan === null) ? "" : undefined,
              })
              .on("click", AppMessage.RequestedStepNext())
              .children("Step Next"),
            h.button
              .class("brass-btn", model.autoPlay && "on")
              .attrs({
                type: "button",
                "aria-pressed": model.autoPlay ? "true" : "false",
                "aria-keyshortcuts": "A",
                disabled: !live || ended ? "" : undefined,
              })
              .on("click", AppMessage.ToggledAutoPlay())
              .children(model.autoPlay ? "Pause" : "Auto-Play"),
            h.button
              .class("brass-btn")
              .attrs({
                type: "button",
                "aria-keyshortcuts": "R",
                disabled: !live || node?.id === root ? "" : undefined,
              })
              .on("click", AppMessage.RequestedResetTurn())
              .children("Reset Turn")
          )
    )
}

const HeroRow = (h: H, model: AppModel, view: TurnView, blind: boolean) => {
  const { enemy, hero } = view
  const fx = model.playFx
  const incoming = enemy.intent.damage * enemy.intent.hits
  const after = Math.max(0, incoming - hero.block)
  const poisonLethal = enemy.poison > 0 && enemy.hp > 0 && enemy.poison >= enemy.hp
  const piles = [
    { pile: "draw" as const, label: blind ? "Draw · face down" : "Draw", count: view.drawPile.length, veiled: blind },
    { pile: "discard" as const, label: "Discard", count: view.discard.length, veiled: false },
    { pile: "exhaust" as const, label: "Exhaust", count: view.exhaust.length, veiled: false },
  ]
  // The intent beside the boss already says what's coming; the band repeats it only when Block, poison or a lethal
  // blow changes the sum, and reports the damage taken once the turn is over.
  const showIncoming = view.outcome !== null || hero.block > 0 || enemy.poison > 0 || after >= hero.hp
  return h.section
    .class("hero-row")
    .attr("aria-label", "Your side of the table")
    .children(
      fx !== null && CombatPopups(h, "hero", fx.seq, fx.heroPopups),
      h.div
        .class("energy-orb", fx?.energyPulse && "fx-pulse")
        .attrs({ role: "img", "aria-label": `Energy ${hero.energy} of ${hero.maxEnergy}` })
        .children(
          fx !== null &&
            fx.energyPulse &&
            h.span.key(`orb-fx-${fx.seq}`).class("orb-burst").attr("aria-hidden", "true"),
          h.span.class("energy-now", "tabular").children(String(hero.energy)),
          h.span.class("energy-max", "tabular").children(`/${hero.maxEnergy}`),
          h.span.class("energy-label").children("Energy")
        ),
      h.div.class("hero-plinth", fx?.heroHit && "fx-recoil").children(
        h.div.class("hero-vitals").children(
          h.div
            .class("hero-hp")
            .children(
              h.span.class("eyebrow").children("You"),
              h.b.class("tabular").children(`${Math.max(hero.hp, 0)} / ${hero.maxHp}`),
              h.span.class("unit").children("HP")
            ),
          h.div.class("hero-guards").children(
            h.div
              .class("block-shield", hero.block > 0 && "up")
              .attrs({ role: "img", "aria-label": `${hero.block} Block` })
              .children(StatusIcon(h, "block"), h.b.class("tabular").children(String(hero.block)), h.span("Block")),
            statusEntries("hero", view).length > 0 && StatusPills(h, model, "hero", view)
          )
        ),
        showIncoming &&
          h.p
            .class("incoming", !poisonLethal && after >= hero.hp && view.outcome === null && "danger")
            .children(
              view.outcome === null
                ? poisonLethal
                  ? `Poison ticks ${enemy.poison} first · falls before attacking`
                  : `Incoming ${incoming}${hero.block > 0 ? ` · ${after} after Block` : ""}${
                      enemy.poison > 0 ? ` · poison ticks ${enemy.poison} first` : ""
                    }`
                : `Took ${view.outcome.damageTaken} damage this turn`
            )
      ),
      h.div
        .class("piles")
        .attr("aria-label", "Piles")
        .children(
          // An empty, face-up pile is muted; one with cards, or face down, is lit.
          piles.map(({ count, label, pile, veiled }) => {
            const pulsed = fx?.pilePulse === pile
            return h.button
              .key(`pile-${pile}`)
              .class(
                "pile",
                `pile-${pile}`,
                veiled && "veiled",
                count === 0 && !veiled && "empty",
                pulsed && "fx-pulse"
              )
              .attrs({ type: "button", "aria-label": `${label}: ${count} cards. Inspect in the folio.` })
              .on("click", AppMessage.InspectedPile({ pile }))
              .children(
                pulsed && h.span.key(`pile-fx-${fx!.seq}`).class("pile-burst").attr("aria-hidden", "true"),
                h.b.class("tabular").children(String(count)),
                h.span.class("pile-name").children(label.split(" ·")[0]!),
                veiled && h.span.class("pile-veil").attr("aria-hidden", "true").children("face down")
              )
          })
        ),
      h.div
        .class("relic-tray", view.relics.length === 0 && "empty")
        .attr("aria-label", "Relics")
        .children(
          h.span.class("tray-label").children("Relics"),
          view.relics.length === 0
            ? h.span.class("tray-empty").children("None bound")
            : h.div.class("relics").children(
                view.relics.map((relic) => {
                  const info = RelicCatalog[relic.id]
                  const flared = fx !== null && fx.relicIds.includes(relic.id)
                  const counter =
                    info.every > 0 ? `${relic.counter}/${info.every}` : relic.fires > 0 ? `×${relic.fires}` : ""
                  return Tip(h, model, {
                    key: `relic-${relic.id}`,
                    label: `${info.name}${counter === "" ? "" : `, ${counter}`}${relic.fired ? ", just triggered" : ""}`,
                    text: `${info.name}: ${info.text}${relic.fires > 0 ? ` Triggered ${plural(relic.fires, "time")} this turn.` : ""}`,
                    className: `medallion${relic.fired ? " lit" : ""}${flared ? " fx-relic-flare" : ""}`,
                    children: [
                      h.span
                        .class("medallion-disc")
                        .children(
                          flared &&
                            h.span
                              .key(`relic-fx-${fx!.seq}-${relic.id}`)
                              .class("relic-burst")
                              .attr("aria-hidden", "true"),
                          RelicGlyph(h, relic.id)
                        ),
                      h.span
                        .class("relic-text")
                        .children(
                          h.span.class("relic-name").children(info.name),
                          h.span.class("relic-short").children(info.short)
                        ),
                      counter !== "" && h.span.class("medallion-count", "tabular").children(counter),
                    ],
                  })
                })
              )
        )
    )
}

const Hand = (h: H, model: AppModel, view: TurnView, report: SolveReport | undefined) => {
  // A followed line badges its own next cards, so the glowing #1 is the card Step Next plays.
  const steps =
    view.outcome !== null
      ? []
      : model.plan !== null
        ? model.plan.steps
        : report === undefined
          ? []
          : recommendedSteps(report, model.line)
  const badges = orderBadges(view.hand, steps)
  const middle = (view.hand.length - 1) / 2
  const live = model.timeline !== null && !model.stepping && view.phase === "choose"
  return h.section
    .class("hand-zone")
    .attr("aria-label", "Your hand")
    .children(
      view.hand.length === 0
        ? h.p.class("hand-empty").children(view.outcome === null ? "Your hand is empty." : "The turn is over.")
        : h.div
            .class("hand")
            .attr("data-count", String(view.hand.length))
            .style({ "--count": String(view.hand.length) })
            .children(
              view.hand.map((card, index) =>
                TarotCard(h, {
                  card,
                  badge: badges[card.uid],
                  next: badges[card.uid] === 1,
                  fan: index - middle,
                  onPlay: live && card.playable ? AppMessage.RequestedPlayCard({ uid: card.uid }) : undefined,
                  onDeny: live && !card.playable ? AppMessage.RequestedPlayCard({ uid: card.uid }) : undefined,
                })
              )
            ),
      h.button
        .class("brass-btn", "end-turn")
        .attrs({
          type: "button",
          "aria-keyshortcuts": "E",
          disabled: live ? undefined : "",
          "data-recommended": steps[0]?.kind === "end" ? "true" : undefined,
        })
        .on("click", AppMessage.RequestedEndTurn())
        .children("End Turn")
    )
}

const Arena = (
  h: H,
  model: AppModel,
  puzzle: Puzzle,
  node: TurnNode | undefined,
  view: TurnView,
  report: SolveReport | undefined
) => {
  // While the player follows a runner-up line, the ribbon and the HP bar speak for that line, not the node's best.
  const { line, lineReport } = shownLine(model, view, report)
  return h.section
    .class("arena", model.explainAll && "explain-active")
    .attr("aria-label", "Table")
    .children(
      h.div.class("watermark").attr("aria-hidden", "true").children(Astrolabe(h)),
      model.playFx !== null && CardFlightOverlay(h, model.playFx),
      BossPlinth(h, model, puzzle, view, projectionOf(lineReport, line, view), lineReport),
      model.explainAll &&
        ExplainCallout(h, {
          topic: "arena",
          onDeepDive: AppMessage.ToggledExplainTopic({ topic: "arena" }),
        }),
      Ribbon(h, model, puzzle, node, view, lineReport, line),
      HeroRow(h, model, view, puzzle.blindDraw),
      model.explainAll &&
        ExplainCallout(h, {
          topic: "modes",
          onDeepDive: AppMessage.ToggledExplainTopic({ topic: "modes" }),
        }),
      Hand(h, model, view, report),
      model.notice !== null && h.p.class("notice").attr("role", "alert").children(model.notice)
    )
}

// ---------------------------------------------------------------------------------------------------------------
// Folio
// ---------------------------------------------------------------------------------------------------------------

const StepChips = (h: H, steps: ReadonlyArray<SolveStep>, poisonTick?: number) =>
  h.ol.class("chips").children(
    steps.map((step, index) =>
      h.li
        .key(`step-${index}`)
        .class("chip", `chip-${step.kind}`)
        .children(
          step.kind === "end"
            ? poisonTick !== undefined && poisonTick > 0
              ? `End · ${poisonTick} Poison`
              : "End"
            : step.kind === "draw"
              ? `draw ${cardName(step.card!)}`
              : cardName(step.card!)
        )
    )
  )

const OutcomeStats = (h: H, outcome: TurnOutcome) =>
  h.dl
    .class("outcome")
    .children(
      h.div.children(h.dt("Enemy"), h.dd.class("tabular").children(`${outcome.enemyHp} HP`)),
      h.div.children(h.dt("You"), h.dd.class("tabular").children(`${outcome.heroHp} HP`)),
      h.div.children(h.dt("Block"), h.dd.class("tabular").children(String(outcome.heroBlock))),
      h.div.children(
        h.dt("Verdict"),
        h.dd
          .class("verdict-chip", `is-${outcome.result}`)
          .children(
            outcome.result === "lethal"
              ? outcome.overkill === 0
                ? "Exact lethal"
                : "Lethal"
              : outcome.result === "dead"
                ? "You fall"
                : "Enemy lives"
          )
      )
    )

/** The line card that is on: the picked line, or the followed line wherever this node's solve lists it. */
const onLine = (model: AppModel, report: OptimalReport): number =>
  model.plan === null ? model.line : report.lines.findIndex((line) => sameSteps(line.steps, model.plan!.steps))

const OptimalLines = (h: H, model: AppModel, report: OptimalReport) => {
  const on = onLine(model, report)
  return h.ol
    .class("lines")
    .attr("aria-label", "Top lines")
    .children(
      report.lines.map((line, index) =>
        h.li.key(`line-${index}`).children(
          h.button
            .class("line-card", index === on && "on", `is-${line.outcome.result}`)
            .attrs({ type: "button", "aria-pressed": index === on ? "true" : "false" })
            .on("click", AppMessage.PickedLine({ index }))
            .children(
              h.span.class("line-rank").children(`${index + 1}`),
              h.span.class("line-title").children(lineVerdict(report, index, "card")),
              StepChips(h, line.steps, line.outcome.poisonTick),
              OutcomeStats(h, line.outcome)
            )
        )
      )
    )
}

/** An opening's headline for the objective: its bar (0–1), its number, and the expectations beside it. */
const openingMetric = (opening: Opening, objective: Objective, damageScale: number) => {
  // A bounded opening: its probabilities are lower bounds, and its expectations cover the explored worlds only.
  const bounded = opening.unexplored > 0
  const cut = bounded ? ` · ${percent(opening.unexplored)} unexplored` : ""
  const atLeast = bounded ? "≥ " : ""
  const over = bounded ? " (explored)" : ""
  if (objective === "max-damage") {
    return {
      fill: (opening.damage ?? 0) / damageScale,
      headline: `Exp. ${expected(opening.damage)} dmg${over}`,
      detail: `Exp. enemy ${expected(opening.enemyHp)} HP · ${atLeast}${percent(opening.lethal)} lethal${cut}`,
    }
  }
  if (objective === "max-survival") {
    return {
      fill: opening.alive,
      headline: `${atLeast}${percent(opening.alive)} survive`,
      detail: `Exp. you ${expected(opening.heroHp)} HP${over} · ${atLeast}${percent(opening.lethal)} lethal${cut}`,
    }
  }
  return {
    fill: opening.lethal,
    headline: `${atLeast}${percent(opening.lethal)} lethal`,
    detail: `Exp. enemy ${expected(opening.enemyHp)} HP · you ${expected(opening.heroHp)} HP${over}${cut}`,
  }
}

const OpeningRow = (h: H, opening: Opening, best: boolean, objective: Objective, damageScale: number) => {
  const metric = openingMetric(opening, objective, damageScale)
  return h.li
    .key(`opening-${opening.choice}`)
    .class("opening", best && "best")
    .attr("data-objective", objective)
    .children(
      h.span.class("opening-card").children(opening.card === null ? "End turn" : cardName(opening.card)),
      h.span
        .class("opening-bar")
        .style({ "--p": `${(Math.max(0, Math.min(1, metric.fill)) * 100).toFixed(1)}%` })
        .children(h.span.class("opening-fill")),
      h.b.class("opening-p", "tabular").children(metric.headline),
      h.span.class("opening-e", "tabular").children(metric.detail)
    )
}

const BranchRow = (h: H, branch: DrawBranch, index: number) =>
  h.li
    .key(`branch-${index}`)
    .class("branch", `is-${branch.outcome?.result ?? "unexplored"}`)
    .children(
      h.div
        .class("branch-head")
        .children(
          h.span
            .class("branch-draw")
            .children(
              branch.draws.length === 0
                ? "No draw"
                : `Draw ${branch.draws.map((card: CardId) => cardName(card)).join(" + ")}`
            ),
          h.b.class("branch-p", "tabular").children(percent(branch.probability)),
          branch.outcome === null
            ? h.span.class("verdict-chip", "is-unexplored").children("Unexplored")
            : h.span
                .class("verdict-chip", `is-${branch.outcome.result}`)
                .children(
                  branch.outcome.result === "lethal"
                    ? "Lethal"
                    : branch.outcome.result === "dead"
                      ? "You fall"
                      : `${branch.outcome.enemyHp} HP left`
                )
        ),
      StepChips(h, branch.steps, branch.outcome?.poisonTick)
    )

const ExpectimaxPanel = (h: H, report: ExpectimaxSolve) => {
  const damageScale = Math.max(1, ...report.openings.map((opening) => opening.damage ?? 0))
  const hasDraws = report.branches.some((branch) => branch.draws.length > 0)
  return h.div
    .class("expectimax")
    .children(
      h.h3.class("folio-h").children(hasDraws ? "Openings, priced over every draw" : "Openings from here"),
      h.ol
        .class("openings")
        .children(
          report.openings.map((opening, index) => OpeningRow(h, opening, index === 0, report.objective, damageScale))
        ),
      h.h3.class("folio-h").children(hasDraws ? "Draw worlds of the top line" : "Best line from here"),
      h.p
        .class("folio-note")
        .children(
          exhaustive(report)
            ? hasDraws
              ? "One branch per face-down card (1/n each), playing the best line in every world."
              : "No unseen draws remain on this line."
            : "The state budget ran out before every world was played out: unexplored worlds count as neither lethal nor survived, so probabilities are lower bounds, and expected HP covers only the explored worlds."
        ),
      h.ol.class("branches").children(report.branches.map((branch, index) => BranchRow(h, branch, index)))
    )
}

/** Numbered lines with a gap marked wherever the source skips lines between two of them. */
const withGaps = (lines: ReadonlyArray<NumberedLine>) =>
  lines.map((line, index) => ({ ...line, gap: index > 0 && lines[index - 1]!.no !== line.no - 1 }))

/**
 * The engine's own lines, under the proof: the loop pauses at `Turn.chooseCard`, then splices the hand, spends energy
 * and hurts the enemy in place. Read from the guest source with its real line numbers, never retyped.
 */
const proofLines = (() => {
  const picked = [
    (line: string) => line.includes("Turn.chooseCard("),
    (line: string) => line.trim() === "hand.splice(index, 1)",
    (line: string) => line.trim() === "hero.energy -= rules.cost",
    (line: string) => line.trim() === "hurtEnemy(hitDamage(rules), rules.name)",
  ].map((test) => rulesLines.findIndex(test))
  if (!picked.every((index) => index >= 0)) return []
  // Dedent each contiguous hunk independently so lines after a skipped gap align cleanly at column 0.
  const hunks: Array<Array<NumberedLine>> = []
  for (const index of picked) {
    const entry = { no: index + 1, text: rulesLines[index]! }
    const last = hunks[hunks.length - 1]
    if (last !== undefined && last[last.length - 1]!.no === entry.no - 1) last.push(entry)
    else hunks.push([entry])
  }
  return withGaps(hunks.flatMap((hunk) => dedent(hunk)))
})()

const ProofCard = (h: H, model: AppModel) =>
  h.section
    .class("proof-card", model.explainAll && "explain-lit")
    .attr("aria-labelledby", "proof-title")
    .children(
      h.header.class("proof-head").children(
        h.div.class("proof-title-group").children(
          h.h3
            .class("folio-h", "proof-title")
            .attr("id", "proof-title")
            .children("Inside ", h.code.children("playTurn()")),
          ExplainAnchor(h, {
            topic: "code",
            open: model.explainTopic === "code",
            onToggle: AppMessage.ToggledExplainTopic({ topic: "code" }),
          })
        ),
        h.button
          .class("link-btn")
          .attrs({ type: "button", "aria-haspopup": "dialog", "aria-keyshortcuts": "I" })
          .on("click", AppMessage.RequestedOpenRules())
          .children("Full source →")
      ),
      h.pre
        .class("code-block", "proof-code")
        .attrs({ tabindex: "0", "aria-label": "playTurn, the lines that play a card" })
        .children(
          h.code.children(
            proofLines.map((line) =>
              CodeLine(h, { key: `proof-${line.no}`, no: line.no, text: line.text, gap: line.gap })
            )
          )
        ),
      h.p
        .class("proof-note")
        .children(
          h.code.children("Turn.chooseCard()"),
          " pauses here so the solver can branch each move in isolation—no rollback code needed."
        ),
      model.explainAll &&
        ExplainCallout(h, {
          topic: "code",
          onDeepDive: AppMessage.ToggledExplainTopic({ topic: "code" }),
        })
    )

const drawProofLines = (() => {
  const picked = [
    (line: string) => line.includes("Turn.drawCard("),
    (line: string) => line.includes("drawPile.splice("),
  ].map((test) => rulesLines.findIndex(test))
  if (!picked.every((index) => index >= 0)) return []
  return withGaps(picked.flatMap((index) => dedent([{ no: index + 1, text: rulesLines[index]! }])))
})()

const ProofBar = (h: H, model: AppModel) =>
  h.section
    .class("proof-card", "proof-bar", model.explainAll && "explain-lit")
    .attr("aria-labelledby", "proof-title")
    .children(
      h.header.class("proof-head").children(
        h.div.class("proof-title-group").children(
          h.h3
            .class("folio-h", "proof-title")
            .attr("id", "proof-title")
            .children("Inside ", h.code.children("playTurn()")),
          ExplainAnchor(h, {
            topic: "code",
            open: model.explainTopic === "code",
            onToggle: AppMessage.ToggledExplainTopic({ topic: "code" }),
          })
        ),
        h.button
          .class("link-btn")
          .attrs({ type: "button", "aria-haspopup": "dialog", "aria-keyshortcuts": "I" })
          .on("click", AppMessage.RequestedOpenRules())
          .children("Full source →")
      ),
      drawProofLines.length > 0 &&
        h.pre
          .class("code-block", "proof-code", "proof-bar-code")
          .attrs({ tabindex: "0", "aria-label": "playTurn, the blind draw pause and deck splice" })
          .children(
            h.code.children(
              drawProofLines.map((line) =>
                CodeLine(h, { key: `draw-${line.no}`, no: line.no, text: line.text, gap: line.gap })
              )
            )
          ),
      h.p
        .class("proof-note")
        .children(
          h.code.children("Turn.drawCard()"),
          " pauses here so Expectimax can branch every face-down card in isolation—no deck-cloning code needed."
        ),
      model.explainAll &&
        ExplainCallout(h, {
          topic: "code",
          onDeepDive: AppMessage.ToggledExplainTopic({ topic: "code" }),
        })
    )

const HandLog = (h: H, view: TurnView) =>
  h.section
    .class("hand-log")
    .attr("aria-label", "Turn progress")
    .children(
      h.header
        .class("hand-log-head")
        .children(
          h.h3.class("folio-h").children("This turn"),
          h.span.class("hand-log-count", "tabular").children(plural(view.played.length, "play"))
        ),
      view.log.length === 0
        ? h.p
            .class("muted", "hand-log-empty")
            .children("Click any card to play it, or use the timeline beads above to jump back and branch.")
        : h.ol
            .class("log-list", "hand-log-list")
            .children(
              view.log.map((entry, index) =>
                h.li
                  .key(`hand-log-${index}`)
                  .class("log-entry", `log-${entry.kind}`)
                  .children(
                    h.span.class("log-dot").attr("aria-hidden", "true"),
                    h.span.class("log-text").children(entry.text)
                  )
              )
            )
    )

const LinesPanel = (h: H, model: AppModel, view: TurnView, report: SolveReport | undefined, ended: boolean) => {
  const objectives = ["exact-lethal", "max-damage", "max-survival"] as const
  return h.div.class("panel-lines").children(
    model.mode !== "hand" &&
      ToggleGroup(h, {
        key: "objective",
        props: { value: [model.objective], items: objectives.map((value) => ({ value })) },
        onEmit: ({ value }) => AppMessage.ToggledObjectiveGroup({ value }),
        view: (toggleGroup) =>
          toggleGroup
            .root(h.div.class("seg", "seg-sm", "objective-seg").attr("aria-label", "Objective"))
            .children(
              objectives.map((objective) =>
                toggleGroup
                  .item({ element: h.button.key(objective), value: objective })
                  .children(objectiveLabels[objective])
              )
            ),
      }),
    ended
      ? [
          h.p
            .key("ended-note")
            .class("folio-note")
            .children(
              model.mode === "hand"
                ? "The turn is over. Pick a step or Undo to branch again."
                : "The turn is over. Reset the turn to try another line."
            ),
          view.log.length > 0 && HandLog(h, view),
        ]
      : report === undefined
        ? model.mode === "hand"
          ? [
              h.p
                .key("hand-note")
                .class("folio-note")
                .children("Play by hand, or ask ForkScript to prove lethal from the decision on the table."),
              HandLog(h, view),
            ]
          : h.p.class("folio-note").children("ForkScript is solving from this decision…")
        : report.mode === "optimal"
          ? [
              h.h3
                .key("top-title")
                .class("folio-h")
                .children(
                  report.lines.length === 1
                    ? "Only legal line from here"
                    : `Top ${plural(report.lines.length, "line")} from here`
                ),
              OptimalLines(h, model, report),
            ]
          : ExpectimaxPanel(h, report),
    report?.mode === "expectimax" && !ended ? ProofBar(h, model) : ProofCard(h, model)
  )
}

const PilePanel = (h: H, model: AppModel, view: TurnView, blind: boolean) => {
  const piles = { draw: view.drawPile, discard: view.discard, exhaust: view.exhaust }
  const cards = piles[model.pile]
  const hidden = model.pile === "draw" && blind
  const shown = hidden ? cards.slice().sort() : cards
  return h.section
    .class("pile-panel")
    .attr("aria-label", "Piles")
    .children(
      h.div.class("pile-tabs").children(
        (["draw", "discard", "exhaust"] as const).map((pile) =>
          h.button
            .key(`pile-tab-${pile}`)
            .class("pile-tab", model.pile === pile && "on")
            .attrs({ type: "button", "aria-pressed": model.pile === pile ? "true" : "false" })
            .on("click", AppMessage.ClickedPile({ pile }))
            .children(`${pile[0]!.toUpperCase()}${pile.slice(1)} · ${piles[pile].length}`)
        )
      ),
      hidden &&
        h.p
          .class("folio-note")
          .children("Face down: you know what's in it, not the order. Expectimax forks every draw."),
      cards.length === 0
        ? h.p.class("muted").children("Empty.")
        : h.div.class("pile-cards").children(
            shown.map((card, index) =>
              h.div
                .key(`pile-${index}`)
                .class("pile-card")
                .children(TarotCard(h, { card, size: "mini" }))
            )
          )
    )
}

/** The Turn effect, its two pauses inside playTurn, and the Fx.use binding, dedented per hunk. */
const excerptLines = (() => {
  const hunks: Array<Array<NumberedLine>> = []
  const defStart = rulesLines.findIndex((line) => line.startsWith("const Turn = Fx.define<"))
  const defEnd = rulesLines.findIndex((line, index) => index > defStart && line === '}>("Turn")')
  if (defStart >= 0 && defEnd >= defStart) {
    hunks.push(rulesLines.slice(defStart, defEnd + 1).map((text, offset) => ({ no: defStart + offset + 1, text })))
  }
  for (const needle of ["Turn.drawCard(", "Turn.chooseCard("]) {
    const index = rulesLines.findIndex((line) => line.includes(needle))
    if (index >= 0) hunks.push([{ no: index + 1, text: rulesLines[index]! }])
  }
  const runIndex = rulesLines.findIndex((line) => line.includes("Fx.use("))
  if (runIndex >= 0) hunks.push([{ no: runIndex + 1, text: rulesLines[runIndex]! }])
  return withGaps(hunks.flatMap((hunk) => dedent(hunk)))
})()

/** The table's keys, as `keyMessage` maps them. */
const shortcuts: ReadonlyArray<readonly [string, string]> = [
  ["1–5", "Pick a puzzle"],
  ["P · O · X", "Switch mode"],
  ["N", "Step Next"],
  ["A", "Auto-Play"],
  ["Z · Bksp", "Undo"],
  ["R", "Reset the turn"],
  ["E", "End the turn"],
  ["L", "Prove lethal from here"],
  ["I", "Open full source"],
]

const KeysLegend = (h: H) =>
  h.section
    .class("keys-legend")
    .attr("aria-label", "Keyboard shortcuts")
    .children(
      h.h3.class("folio-h").children("Keys"),
      h.dl
        .class("keys")
        .children(
          shortcuts.map(([keys, what]) =>
            h.div.key(`key-${keys}`).children(h.dt.children(h.span.class("kbd").children(keys)), h.dd.children(what))
          )
        )
    )

const RulesPanel = (h: H) =>
  h.div.class("panel-rules").children(
    h.p
      .class("folio-note")
      .children(
        `The combat engine (${rulesLines.length} lines, `,
        h.span.class("nowrap").children(`${occurrences("undoMove(")} undoMove()`),
        " calls) declares ",
        h.code.children("Turn"),
        " with ",
        h.code.children("Fx.define()"),
        ", mutates state in ",
        h.code.children("playTurn()"),
        ", and binds a handler via ",
        h.code.children("Fx.use()"),
        ". ForkScript runs that same code three ways: live branching undo, optimal search, and Expectimax over unseen draws."
      ),
    h.pre
      .class("code-block", "excerpt")
      .attrs({ tabindex: "0", "aria-label": "Turn effect and playTurn excerpt" })
      .children(
        h.code.children(
          excerptLines.map((line) => CodeLine(h, { key: `ex-${line.no}`, no: line.no, text: line.text, gap: line.gap }))
        )
      ),
    h.button
      .class("brass-btn")
      .attrs({ type: "button", "aria-haspopup": "dialog", "aria-keyshortcuts": "I" })
      .on("click", AppMessage.RequestedOpenRules())
      .children("Open full source →"),
    KeysLegend(h)
  )

const tabs = [{ value: "lines" }, { value: "log" }, { value: "rules" }] as const

const Folio = AppDef.fragment((h, model: AppModel, view: TurnView, report: SolveReport | undefined, blind: boolean) =>
  Tabs(h, {
    props: { value: model.tab, tabs },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedFolioTab({ value }) },
    view: (folioTabs) =>
      folioTabs
        .root(
          h.aside
            .class("folio", model.explainAll && "explain-lit")
            .ref(folioRef)
            .attr("aria-label", "Grimoire folio")
        )
        .children(
          h.div.class("folio-head-bar").children(
            folioTabs
              .list(h.div.class("folio-tabs").attr("aria-label", "Folio"))
              .children(
                folioTabs.tab({ element: h.button.attr("data-tab", "lines"), value: "lines" }).children("Lines"),
                folioTabs.tab({ element: h.button.attr("data-tab", "log"), value: "log" }).children("Log & Piles"),
                folioTabs.tab({ element: h.button.attr("data-tab", "rules"), value: "rules" }).children("Rules & Code")
              ),
            ExplainAnchor(h, {
              topic: "folio",
              open: model.explainTopic === "folio",
              onToggle: AppMessage.ToggledExplainTopic({ topic: "folio" }),
            })
          ),
          folioTabs.panel({ element: h.div.class("folio-panel"), value: "lines" })?.children(
            model.explainAll &&
              ExplainCallout(h, {
                topic: "folio",
                onDeepDive: AppMessage.ToggledExplainTopic({ topic: "folio" }),
              }),
            LinesPanel(h, model, view, report, view.outcome !== null)
          ),
          folioTabs.panel({ element: h.div.class("folio-panel"), value: "log" })?.children(
            model.explainAll &&
              ExplainCallout(h, {
                topic: "folio",
                onDeepDive: AppMessage.ToggledExplainTopic({ topic: "folio" }),
              }),
            // Kept alive: the log's filter survives a trip to another tab.
            h.keepAlive((s) => CombatLog(s, { key: "log", props: { entries: view.log } })),
            PilePanel(h, model, view, blind)
          ),
          folioTabs.panel({ element: h.div.class("folio-panel"), value: "rules" })?.children(
            model.explainAll &&
              ExplainCallout(h, {
                topic: "folio",
                onDeepDive: AppMessage.ToggledExplainTopic({ topic: "folio" }),
              }),
            RulesPanel(h)
          )
        ),
  })
)

// ---------------------------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------------------------

const NotFoundStage = (h: H) =>
  h.main
    .class("stage", "missing")
    .children(
      h.section
        .class("plinth", "lost")
        .children(
          WaxSeal(h, "skull"),
          h.h1.class("boss-name").children("No table here"),
          h.p.class("folio-note").children("This page isn't part of the deck."),
          h.a.class("brass-btn", "primary").attr("href", AppRoute.Table.href()).children("Back to Puzzle I")
        )
    )

export const tableSnapshot = (model: AppModel, rawInitial: InitialState | undefined, failed: boolean): DeckSnapshot => {
  const initial = rawInitial !== undefined && rawInitial.puzzleId === model.puzzleId ? rawInitial : undefined
  const node = model.timeline === null ? undefined : activeNode(model.timeline)
  const view = node?.view ?? initial?.root
  const report = view === undefined ? undefined : shownReport(model, initial, node?.id ?? root)
  const shown = view === undefined ? undefined : shownLine(model, view, report)
  if (view === undefined || shown === undefined) {
    return forkDeckSnapshot(
      model,
      undefined,
      undefined,
      0,
      failed ? "ForkScript couldn't deal this puzzle." : "Dealing the turn…"
    )
  }
  const verdict = ribbonVerdict(model, puzzleOf(model.puzzleId), node, view, shown.lineReport, shown.line)
  return forkDeckSnapshot(model, view, shown.lineReport, shown.line, verdict)
}

const appView = AppDef.view((h, model) => {
  const result = h.queries.initial
  const rawInitial = AsyncResult.isSuccess(result) ? result.value : undefined
  const initial = rawInitial !== undefined && rawInitial.puzzleId === model.puzzleId ? rawInitial : undefined
  const puzzle = puzzleOf(model.puzzleId)
  const node = model.timeline === null ? undefined : activeNode(model.timeline)
  const view = node?.view ?? initial?.root
  const nodeId = node?.id ?? root
  const report = view === undefined ? undefined : shownReport(model, initial, nodeId)
  const proved = initial?.report.mode === "optimal" && initial.report.lines[0]?.outcome.result === "lethal"
  const snapshot = tableSnapshot(model, rawInitial, AsyncResult.isFailure(result))
  return TooltipProvider(h, {
    props: {},
    view: () =>
      h.div
        .class("app", model.explainAll && "app-explain-all")
        .attrs({
          "data-route": model.route._tag,
          "data-mode": model.mode,
          "data-live": model.timeline === null ? "false" : "true",
          "data-puzzle": model.puzzleId,
          "data-explain": model.explainAll ? "all" : (model.explainTopic ?? "off"),
        })
        .onMount(ForkDeckWebMcp({ snapshot }))
        .children(
          Rail(h, model, proved),
          model.route._tag === "Table" && Premise(h),
          model.route._tag === "Table" &&
            model.explainAll &&
            h.div
              .class("explain-banner")
              .attrs({ role: "region", "aria-label": "Explain guide active" })
              .children(
                h.span.children(
                  "Explain guide is on — read any numbered callout, click Details for deeper notes, or press ",
                  h.span.class("kbd").children("Esc"),
                  " to close."
                ),
                h.button
                  .class("link-btn")
                  .attrs({ type: "button" })
                  .on("click", AppMessage.ClosedExplain())
                  .children("Hide guide")
              ),
          model.route._tag === "NotFound"
            ? NotFoundStage(h)
            : view === undefined
              ? h.main.class("stage").children(
                  h.p
                    .class("notice")
                    .attr("role", "status")
                    .children(
                      AsyncResult.isFailure(result) ? "ForkScript couldn't deal this puzzle." : "Dealing the turn…"
                    )
                )
              : h.main
                  .class("stage")
                  .children(
                    Arena(h, model, puzzle, node, view, report),
                    Folio(h, model, view, report, puzzle.blindDraw)
                  ),
          model.explainTopic !== null &&
            h.div.class("explain-backdrop").attr("aria-hidden", "true").on("click", AppMessage.ClosedExplain()),
          model.explainTopic !== null &&
            ExplainPopover(h, {
              topic: model.explainTopic,
              onClose: AppMessage.ClosedExplain(),
            }),
          RulesDialog(h, {
            key: "rules",
            props: { open: model.rulesOpen },
            onEmit: { RequestedClose: () => AppMessage.RequestedCloseRules() },
          })
        ),
  })
})

const titleOf = (model: AppModel): string => {
  if (model.route._tag === "NotFound") return "Not found · ForkDeck"
  const puzzle = findPuzzle(model.puzzleId)
  return puzzle === undefined ? "ForkDeck" : `${puzzle.numeral}. ${puzzle.title} · ${modeLabels[model.mode]} · ForkDeck`
}

/**
 * ForkDeck: one-turn card-combat puzzles whose every number comes from a ForkScript VM. The combat engine is one plain
 * mutable `playTurn`; a live session keeps each paused decision for branching undo, and two solvers resume copies of
 * those continuations to prove lines and price unknown draws. It needs its Commands' services; see `App`.
 */
export const AppNoDeps = AppDef.make({
  init: ($) => {
    const search = searchOfRoute($.props.route)
    const opening = firstOpening($.props.route)
    return $.set({
      route: $.props.route,
      puzzleId: search.puzzle,
      mode: search.mode,
      objective: search.objective,
      timeline: null,
      trailEnd: root,
      requestSeq: firstRequest,
      opening,
      stepping: false,
      steppingBySolver: false,
      assisted: {},
      solves: {},
      solving: null,
      proving: null,
      line: 0,
      plan: null,
      autoPlay: false,
      autoSeq: 0,
      tab: "lines",
      rulesOpen: false,
      tip: null,
      tipPinned: false,
      pile: "draw",
      solved: {},
      notice: null,
      playFx: null,
      fxSeq: 0,
      sound: true,
      sfx: silentScore,
      explainAll: false,
      explainTopic: null,
    }).run(...(opening === null ? [] : [OpenSession.make({ puzzleId: search.puzzle, request: opening })]))
  },
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    HtmlSubscription.onDocument("keydown", (event) => keyMessage(model, event), { preventDefault: true }),
  ],
  head: ({ model }) => [HtmlHead.lang("en"), Head.title(titleOf(model))],
  view: appView,
})

/** Every Command Layer the App provides. */
export const AppCommandLayers = [OpenSession.layer, StepCard.layer, SolveNode.layer, CloseSession.layer] as const

/** ForkDeck with its Commands and query; the VM comes from the entry. */
export const App = AppNoDeps.pipe(Component.provide([...AppCommandLayers, InitialPuzzleState.layer]))
