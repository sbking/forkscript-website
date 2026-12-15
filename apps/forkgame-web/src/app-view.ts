import type { Html } from "@effect/ui/html"
import { Function } from "effect"
import { AsyncResult } from "effect/reactivity"

import { CodeModal } from "#components/code-modal"
import { CopyLine, ForesightPanel, summarizeForesight } from "#components/foresight-panel"
import { GameStage } from "#components/game-stage"
import { GuideModal } from "#components/guide-modal"
import { enterClicks, LevelEditor } from "#components/level-editor"
import { SealModal } from "#components/seal-modal"
import type { SealNotice } from "#components/seal-modal"
import { TimelineTree } from "#components/timeline-tree"
import type { NodeMark } from "#components/timeline-tree"
import { WebMcpBridge } from "#components/web-mcp-bridge"
import { previewBoard } from "#domain/board"
import { NodeIdSchema } from "#domain/game-state"
import type { Insight, NodeId, TimelineNode } from "#domain/game-state"
import { BuiltinLevels, levelObjective } from "#domain/level"
import type { Level } from "#domain/level"
import type { StageScene } from "#domain/stage"
import { activeNode, plural, provenLost, softlockTarget } from "#domain/timeline"
import type { InsightMap, TimelineGraph } from "#domain/timeline"
import type { InitialSnapshot } from "#queries/initial-level-session"

import { demosHref } from "./app-commands.ts"
import { Messages } from "./app-message.ts"
import {
  AppDef,
  editing,
  onPlay,
  maxQueuedMoves,
  isQuiet,
  builtinIndex,
  nextLevel,
  editorLevel,
  canRestart,
  pathAction,
} from "./app-state.ts"
import type { AppModel, AppToast } from "./app-state.ts"
import { AppRoutes } from "./routes.ts"
import { boardRows } from "./webmcp/forkgame-tools.ts"
import type { AgentSnapshot } from "./webmcp/forkgame-tools.ts"

const deathWords = new Map(
  Object.entries({
    laser: "LASERED",
    pit: "FELL INTO THE PIT",
    sentinel: "CAUGHT BY THE SENTINEL",
    out_of_turns: "OUT OF TURNS",
  })
)

const shownTimeline = (model: AppModel, initial: TimelineNode | undefined): TimelineGraph => {
  if (model.timeline !== null) {
    return model.timeline
  }

  const root: TimelineNode = initial ?? {
    id: NodeIdSchema.make(0),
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

const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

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
    .attr("aria-label", "ForkGame")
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
          .attrs({
            type: "button",
            title: level.name,
            "aria-label": level.name,
            "aria-pressed": index === current ? "true" : "false",
          })
          .on("click", Messages.RequestedLevel({ index }))
          .on("keydown", pressClicks(Messages.RequestedLevel({ index })), { preventDefault: true })
          .children(
            h.span.class("plate-n").children(String(index + 1).padStart(2, "0")),
            h.span.class("plate-name").children(level.name),
            h.span.class("plate-par").children(level.par === null ? "par —" : `par ${level.par}`),
            h.span.class("plate-check").children(best === undefined ? "" : `✓ ${best}`)
          )
      }),
      current < 0 &&
        h.button
          .key("plate-custom")
          .class("plate", "on")
          .attrs({ type: "button", title: model.level.name, "aria-pressed": "true" })
          .on("click", Messages.RequestedCustomLevel())
          .on("keydown", pressClicks(Messages.RequestedCustomLevel()), { preventDefault: true })
          .children(
            h.span.class("plate-n").children("✎"),
            h.span.class("plate-name").children(model.level.name),
            h.span.class("plate-par").children(model.level.par === null ? "par —" : `par ${model.level.par}`),
            h.span.class("plate-check")
          )
    )
})

const Tools = AppDef.fragment((h, model: AppModel) =>
  h.div.class("tools").children(
    h.button
      .class("tool", editing(model) && "on")
      .attrs({
        type: "button",
        title: "Level editor (E)",
        "aria-keyshortcuts": "E",
        "aria-pressed": editing(model) ? "true" : "false",
      })
      .on("click", Messages.ToggledEditor())
      .on("keydown", pressClicks(Messages.ToggledEditor()), { preventDefault: true })
      .children(h.kbd("E"), h.span("Edit")),
    h.button
      .class("tool", !model.sound && "off")
      .attrs({
        type: "button",
        title: "Sound (M)",
        "aria-keyshortcuts": "M",
        "aria-pressed": model.sound ? "true" : "false",
      })
      .on("click", Messages.ToggledSound())
      .on("keydown", pressClicks(Messages.ToggledSound()), { preventDefault: true })
      .children(h.kbd("M"), h.span("Sound")),
    h.button
      .class("tool", "code-tool")
      .attrs({
        type: "button",
        title: "How ForkScript drives this vault (I)",
        "aria-keyshortcuts": "I",
        "aria-haspopup": "dialog",
      })
      .on("click", Messages.RequestedOpenCodeModal())
      .on("keydown", pressClicks(Messages.RequestedOpenCodeModal()), { preventDefault: true })
      .children(h.kbd("I"), h.span("Code")),
    h.button
      .class("tool")
      .attrs({ type: "button", title: "Seal & wake a turn (L)", "aria-keyshortcuts": "L", "aria-haspopup": "dialog" })
      .on("click", Messages.RequestedOpenSealModal())
      .on("keydown", pressClicks(Messages.RequestedOpenSealModal()), { preventDefault: true })
      .children(h.kbd("L"), h.span("Seal")),
    h.button
      .class("tool", "guide-tool")
      .attrs({
        type: "button",
        title: "Guide (?)",
        "aria-keyshortcuts": "?",
        "aria-haspopup": "dialog",
        "aria-expanded": model.guide ? "true" : "false",
      })
      .on("click", Messages.ToggledGuide())
      .on("keydown", pressClicks(Messages.ToggledGuide()), { preventDefault: true })
      .children(h.kbd.attr("aria-hidden", "true").children("?"), h.span("Guide"))
  )
)

const Readout = AppDef.fragment((h, model: AppModel, node: TimelineNode) => {
  const { level } = model
  const index = builtinIndex(level)
  const left = level.maxTurns - node.turn
  const best = index < 0 ? undefined : model.progress[level.id]

  return h.section.class("block", "readout").children(
    h.div
      .class("lvl")
      .children(
        h.span.class("label").children(index < 0 ? "CUSTOM LEVEL" : `LEVEL ${String(index + 1).padStart(2, "0")}`),
        h.h1.class("lvl-name").children(level.name)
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
        h.span("PAR ", h.b(level.par === null ? "—" : String(level.par))),
        h.span("BEST ", h.b(best === undefined ? "—" : String(best))),
        h.span("LEFT ", h.b.class(left <= 3 && "low").children(String(left)))
      )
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
    .on("click", Messages.ClickedBanner())
    .on("keydown", pressClicks(Messages.ClickedBanner()), { preventDefault: true })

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
        h.b(deathWords.get(node.reason ?? "") ?? "DEAD"),
        h.span(`turn ${node.turn}`),
        h.em(CopyLine(h, { keys: "Z undo · R restart", touch: "tap to undo" }))
      )
})

interface ButtonState {
  readonly enabled: boolean
  readonly pressed?: boolean
  readonly popup?: "dialog"
}

const pressedAttr = (pressed: boolean | undefined): "true" | "false" | undefined => {
  if (pressed === undefined) {
    return undefined
  }

  return pressed ? "true" : "false"
}

const buttonAttrs = (shortcut: string, { enabled, pressed, popup }: ButtonState) => ({
  type: "button",
  "aria-keyshortcuts": shortcut,
  disabled: enabled ? undefined : "",
  "aria-pressed": pressedAttr(pressed),
  "aria-haspopup": popup,
})

const KeyButton = <M>(
  h: Html.H<M>,
  message: M,
  key: string,
  shortcut: string,
  label: string,
  state: ButtonState,
  ...classes: (string | false)[]
) =>
  h.button
    .class("key", ...classes)
    .attrs(buttonAttrs(shortcut, state))
    .on("click", message)
    .on("keydown", pressClicks(message, state.enabled), { preventDefault: true })
    .children(h.kbd(key), h.span(label))

const PowerButton = <M>(
  h: Html.H<M>,
  message: M,
  key: string,
  shortcut: string,
  label: string,
  sub: string,
  state: ButtonState,
  ...classes: (string | false)[]
) =>
  h.button
    .class("power", ...classes, state.pressed === true && "on")
    .attrs(buttonAttrs(shortcut, state))
    .on("click", message)
    .on("keydown", pressClicks(message, state.enabled), { preventDefault: true })
    .children(h.span.class("power-top").children(h.kbd(key), h.b(label)), h.span.class("power-sub").children(sub))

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

  const settled = open && !model.busy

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

const pathLabel = (model: AppModel, known: Insight | undefined) => {
  if (provenLost(known)) {
    return { label: "No Path", sub: "proven locked" }
  }

  const labels = {
    hide: { label: "Hide Path", sub: "route shown" },
    show: { label: "Show Path", sub: "shortest route" },
    search: { label: "Foresight", sub: "search futures" },
  }

  return labels[pathAction(model, known)]
}

const directions = [
  ["N", "↑", "Move up"],
  ["W", "←", "Move left"],
  ["S", "↓", "Move down"],
  ["E", "→", "Move right"],
] as const

const DirectionPad = AppDef.fragment((h, enabled: boolean) =>
  h.div
    .class("direction-pad")
    .attrs({ role: "group", "aria-label": "Move" })
    .children(
      directions.map(([move, glyph, label]) =>
        h.button
          .key(move)
          .class("pad-key", `pad-${move}`)
          .attrs({ type: "button", disabled: enabled ? undefined : "", "aria-label": label })
          .on("click", Messages.RequestedMove({ move }))
          .on("keydown", pressClicks(Messages.RequestedMove({ move }), enabled), { preventDefault: true })
          .children(glyph)
      )
    )
)

const Powers = AppDef.fragment((h, model: AppModel, known: Insight | undefined, can: ControlAvailability) => {
  const path = pathLabel(model, known)

  return h.section
    .class("block", "powers")
    .attr("aria-label", "ForkScript powers")
    .children(
      h.div.class("powers-head").children(h.span.class("label").children("FORKSCRIPT POWERS")),
      PowerButton(
        h,
        Messages.ToggledGhosts(),
        "G",
        "G",
        model.ghosts ? "Hide Ghosts" : "Ghost Trails",
        model.ghosts ? "trails active" : "preview futures",
        { enabled: can.ghosts, pressed: model.ghosts },
        "ghost"
      ),
      PowerButton(
        h,
        Messages.RequestedForesight(),
        "F",
        "F",
        path.label,
        path.sub,
        { enabled: can.path, pressed: pathAction(model, known) === "hide" },
        "path"
      ),
      PowerButton(
        h,
        Messages.RequestedHint(),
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
        Messages.RequestedOpenSealModal(),
        "L",
        "L",
        "Seal Turn",
        "portable link",
        {
          enabled: can.save,
          popup: "dialog",
        },
        "save"
      )
    )
})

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
            Messages.RequestedUndo(),
            "Z",
            "Z",
            "Undo",
            { enabled: can.undo },
            "util",
            rewindTo !== null && "pulse"
          ),
          KeyButton(h, Messages.RequestedRedo(), "⇧Z", "Shift+Z", "Redo", { enabled: can.redo }, "util"),
          KeyButton(
            h,
            Messages.RequestedMove({ move: "WAIT" }),
            "Space",
            "Space",
            "Wait",
            { enabled: can.wait },
            "util"
          ),
          KeyButton(h, Messages.RequestedRestart(), "R", "R", "Restart", { enabled: can.restart }, "util")
        ),
      h.p
        .class("keys-note")
        .children(
          h.span.class("for-keys").children("WASD or arrows to move · click an adjacent tile · click the pawn to wait"),
          h.span.class("for-touch").children("Tap a tile, swipe, or use the pad below · tap the pawn to wait")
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
        .on("click", Messages.RequestedOpenSealModal())
        .on("keydown", pressClicks(Messages.RequestedOpenSealModal()), { preventDefault: true })
        .children("Seal")
    )
)

const marksOf = (timeline: TimelineGraph, insight: InsightMap) => {
  const marks: Record<string, NodeMark> = {}

  for (const node of timeline.nodes) {
    const known = insight[String(node.id)]

    if (provenLost(known)) {
      marks[String(node.id)] = "locked"
    } else if (known?.solvable === true) {
      marks[String(node.id)] = "proven"
    }
  }

  return marks
}

const insightOn = (
  model: AppModel,
  timeline: TimelineGraph,
  node: TimelineNode,
  snapshot: InitialSnapshot | undefined
): Insight | undefined => {
  const own = model.insight[String(node.id)]

  if (own !== undefined) {
    return own
  }

  if (
    snapshot === undefined ||
    snapshot.insight === null ||
    model.saveToken !== null ||
    node.id !== timeline.rootId ||
    node.turn !== snapshot.root.turn ||
    timeline.levelKey !== model.levelKey
  ) {
    return undefined
  }

  return snapshot.insight
}

const StageCaption = <M>(h: Html.H<M>) =>
  h.p
    .class("stage-caption")
    .children(
      "Plain imperative puzzle rules. ",
      h.b("ForkScript"),
      " keeps every paused turn alive so you can rewind, branch, and search futures without writing ",
      h.code("undoMove()"),
      "."
    )

const PlayStage = AppDef.fragment(
  (h, model: AppModel, timeline: TimelineGraph, rewindTo: NodeId | null, known: Insight | undefined) => {
    const node = activeNode(timeline)
    const playing = node.status === "playing"
    const revealed = model.showInsight
    const can = controlAvailability(model, node, known)

    const scene: StageScene = {
      level: model.level,
      board: node.board,
      status: node.status,
      reason: node.reason,
      cue: model.cue,
      insight: revealed && known?.solvable === true && playing ? known.trail : null,
      ghosts: model.ghosts ? (known?.ghostPaths ?? null) : null,
      softlock: provenLost(known) && playing,
      editing: false,
    }

    const searching =
      model.searching !== null &&
      model.searching.nodeId === node.id &&
      !(isQuiet(model.searching) && known !== undefined)

    const summary = summarizeForesight(node, known, {
      searching,
      revealed,
      ghosts: scene.ghosts !== null,
      canRewind: node.parentId !== null,
    })

    return h.main.class("stage").children(
      h.section
        .class("board")
        .attr("aria-label", "Board")
        .children(
          h.div.class("board-canvas-wrap").children(
            GameStage(h, {
              key: "play",
              props: {
                scene,
                interactive: model.timeline !== null,
                paused: model.sealModal || model.codeModal || model.guide,
              },
              onEmit: {
                RequestedMove: ({ move }) => Messages.RequestedMove({ move }),
                RequestedPaint: Function.constUndefined,
              },
            }),
            Banner(h, model, node)
          ),
          model.seal === null ? StageCaption(h) : SealBlock(h, model.seal)
        ),
      h.aside
        .class("panel")
        .children(
          DirectionPad(h, can.wait),
          Readout(h, model, node),
          ForesightPanel(h, summary),
          Powers(h, model, known, can),
          Utilities(h, rewindTo, can)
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
  guide: model.guide,
  codeModal: model.codeModal,
  sealModal: model.sealModal,
  refusals: model.nudges,
  notice: model.toast?.message ?? null,
})

export const appView = AppDef.view((h, model) => {
  const { initial } = h.queries
  const snapshot = AsyncResult.isSuccess(initial) ? initial.value : undefined
  const timeline = shownTimeline(model, snapshot?.root)
  const node = activeNode(timeline)

  const rewindTo = model.timeline === null ? null : softlockTarget(model.timeline, model.insight, true)
  const known = insightOn(model, timeline, node, snapshot)
  const inEditor = editing(model)

  return h.div
    .class(
      "app",
      inEditor && "editing",
      model.live && "ready",

      !inEditor && node.status === "playing" && provenLost(known) && "softlocked"
    )
    .attr("data-route", model.route._tag)
    .children(
      h.header
        .class("top")
        .children(DemosLink(h, Messages.ClickedDemosLink()), Brand(h), Plates(h, model), Tools(h, model)),
      AppRoutes.match(model.route, {
        NotFound: () => NotFoundStage(h, Messages.RequestedLevel({ index: 0 })),
        Editor: () =>
          h.main.class("stage").children(
            LevelEditor(h, {
              key: `editor-${model.levelKey}`,
              props: {
                initialLevel: editorLevel(model),
                sound: model.sound,
                shortcuts: !model.sealModal && !model.codeModal && !model.guide,
              },
              onEmit: {
                Edited: ({ level }) => Messages.EditedLevel({ level }),
                RequestedPlay: ({ level }) => Messages.RequestedPlayEditor({ level }),
                RequestedClose: () => Messages.RequestedCloseEditor(),
              },
            })
          ),
        Play: () => PlayStage(h, model, timeline, rewindTo, known),
      }),
      TimelineTree(h, {
        key: "timeline",
        props: {
          timeline,
          maxTurns: model.level.maxTurns,
          marks: marksOf(timeline, model.insight),
          rewindTo,
          disabled: !onPlay(model) || model.timeline === null,
          busy: model.busy,
        },
        onEmit: {
          Picked: ({ id }) => Messages.PickedTimelineNode({ id }),
        },
      }),
      GuideModal(h, model.guide),
      SealModal(h, {
        key: `seal-modal-${model.wakes}`,
        props: {
          open: model.sealModal,
          notice: model.seal,

          canSeal: onPlay(model) && model.timeline !== null && node.status === "playing",

          busy: model.sealBusy || model.opening !== null || model.busy,
        },
        onEmit: {
          RequestedSeal: () => Messages.RequestedSeal(),
          RequestedCopy: () => Messages.RequestedCopySealLink(),
          RequestedWake: ({ text }) => Messages.RequestedWakeSeal({ text }),
          RequestedClose: () => Messages.RequestedCloseSealModal(),
        },
      }),
      CodeModal(h, {
        key: "code-modal",
        props: { open: model.codeModal },
        onEmit: { RequestedClose: () => Messages.RequestedCloseCodeModal() },
      }),
      model.toast !== null && Toast(h, model.toast),
      WebMcpBridge(h, {
        key: "webmcp",
        props: { view: agentViewOf(model, timeline, node, known) },
        onEmit: { Requested: ({ message }) => message },
      })
    )
})
