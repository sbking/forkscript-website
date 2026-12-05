import { textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpJsonSchema,
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Schema } from "effect"

import { DeathReason, Move, NodeId, Outcome } from "#domain/GameState"
import type { BoardState } from "#domain/GameState"
import { BuiltinLevels } from "#domain/Level"

import { AppMessage, ExplainTopic } from "../AppMessage.ts"

const AgentLevel = Schema.Struct({
  index: Schema.NullOr(Schema.Int),
  id: Schema.String,
  name: Schema.String,
  objective: Schema.String,
  par: Schema.NullOr(Schema.Int),
  maxTurns: Schema.Int,
  best: Schema.NullOr(Schema.Int),
})

const AgentNode = Schema.Struct({
  id: Schema.Int,
  parentId: Schema.NullOr(Schema.Int),
  move: Schema.NullOr(Move),
  turn: Schema.Int,
  status: Outcome,
})

export const AgentView = Schema.Struct({
  page: Schema.Literals(["Play", "Editor", "NotFound"]),
  live: Schema.Boolean,
  activity: Schema.Literals(["idle", "opening", "moving", "searching"]),
  level: AgentLevel,
  levels: Schema.Array(AgentLevel),
  rows: Schema.Array(Schema.String),
  turn: Schema.Int,
  turnsLeft: Schema.Int,
  outcome: Outcome,
  reason: Schema.NullOr(DeathReason),
  rootId: Schema.Int,
  activeId: Schema.Int,
  canRedo: Schema.Boolean,
  nodes: Schema.Array(AgentNode),
  verdict: Schema.Literals(["unknown", "searching", "winnable", "unwinnable", "inconclusive"]),
  inherited: Schema.Boolean,
  solution: Schema.NullOr(Schema.Array(Move)),
  statesExplored: Schema.NullOr(Schema.Int),
  ghosts: Schema.Boolean,
  showPath: Schema.Boolean,
  explainGuide: Schema.Boolean,
  explainTopic: Schema.NullOr(ExplainTopic),
  codeModal: Schema.Boolean,
  sealModal: Schema.Boolean,
  refusals: Schema.Int,
  notice: Schema.NullOr(Schema.String),
})

export type AgentSnapshot = typeof AgentView.Type

export interface ForkgamePort {
  readonly current: Effect.Effect<AgentSnapshot>
  readonly send: (message: AppMessage, done: (view: AgentSnapshot) => boolean) => Effect.Effect<AgentSnapshot>
}

const MoveAction = Schema.Literals(["up", "down", "left", "right", "wait", "undo", "redo", "restart"])

const Power = Schema.Literals(["ghosts", "foresight", "stepHint", "codeModal"])

const ExplainTarget = Schema.Literals(["guide", "board", "readout", "foresight", "powers", "timeline", "code"])

const levelIds = BuiltinLevels.map((level) => level.id)

const SelectLevelInput = Schema.Struct({ levelId: Schema.Literals(levelIds) })

const MoveInput = Schema.Struct({ move: MoveAction })

const PowerInput = Schema.Struct({ power: Power, enabled: Schema.optionalKey(Schema.Boolean) })

const ExplainInput = Schema.Struct({ target: ExplainTarget, open: Schema.optionalKey(Schema.Boolean) })

const JumpInput = Schema.Struct({ nodeId: Schema.Int })

const directionOf: Readonly<Record<Move, string>> = { N: "up", S: "down", E: "right", W: "left", WAIT: "wait" }

const moveMessages: Readonly<Record<typeof MoveAction.Type, AppMessage>> = {
  up: AppMessage.RequestedMove({ move: "N" }),
  down: AppMessage.RequestedMove({ move: "S" }),
  left: AppMessage.RequestedMove({ move: "W" }),
  right: AppMessage.RequestedMove({ move: "E" }),
  wait: AppMessage.RequestedMove({ move: "WAIT" }),
  undo: AppMessage.RequestedUndo(),
  redo: AppMessage.RequestedRedo(),
  restart: AppMessage.RequestedRestart(),
}

const legend = {
  "@": "player",
  G: "goal",
  "#": "wall",
  ".": "floor",
  B: "crate",
  S: "switch",
  D: "closed door",
  d: "open door",
  "<>^v": "laser emitter",
  "*": "laser beam",
  C: "crumbling bridge",
  X: "pit",
  M: "sentinel",
}

const concepts = {
  timeline:
    "Every turn is a paused ForkScript continuation. Undo, redo and jumping resume an earlier turn, so a new move there grows a new branch instead of replaying from the start.",
  foresight:
    "Foresight (Show Path) forks the paused turn and searches the copies breadth-first for the shortest winning line, or proves that no line wins.",
  ghostSwarm: "Ghost Swarm draws futures sampled by the same search over the board.",
  stepHint: "Step Hint plays the first move of Foresight's shortest winning line.",
  explain: "forkgame_toggle_explain opens the explainer for a pane on the player's screen, so they can read along.",
}

const terrainOf = (tile: string, doorsOpen: boolean): string => {
  if (tile === "@" || tile === "B") {
    return "."
  }

  return tile === "D" && doorsOpen ? "d" : tile
}

export const boardRows = (board: BoardState): readonly string[] => {
  const cells = board.grid
    .join("")
    .split("")
    .map((tile) => terrainOf(tile, board.doorsOpen))

  for (const tile of board.beams) {
    cells[tile] = "*"
  }

  for (const tile of board.crates) {
    cells[tile] = "B"
  }

  for (const tile of board.sentinels) {
    cells[tile] = "M"
  }

  cells[board.player] = "@"

  return board.grid.map((_, row) => cells.slice(row * board.width, (row + 1) * board.width).join(""))
}

const objectiveOf = (level: AgentSnapshot["level"]): string =>
  level.par === null
    ? `${level.objective} Reach the goal (G) within ${level.maxTurns} turns.`
    : `${level.objective} Reach the goal (G) within ${level.maxTurns} turns. Par is ${level.par}.`

const pathTo = (view: AgentSnapshot, id: number): readonly string[] => {
  const moves: string[] = []

  for (let cursor = view.nodes[id]; cursor !== undefined && cursor.move !== null;) {
    moves.unshift(directionOf[cursor.move])
    cursor = cursor.parentId === null ? undefined : view.nodes[cursor.parentId]
  }

  return moves
}

const timelineOf = (view: AgentSnapshot) => {
  const parents = new Set(view.nodes.map((node) => node.parentId))
  const children = new Map<number, number>()

  for (const node of view.nodes) {
    if (node.parentId !== null) {
      children.set(node.parentId, (children.get(node.parentId) ?? 0) + 1)
    }
  }

  const active = view.nodes[view.activeId]

  return {
    nodeCount: view.nodes.length,
    branchCount: view.nodes.filter((node) => !parents.has(node.id)).length,
    forkCount: [...children.values()].filter((count) => count > 1).length,
    rootId: view.rootId,
    activeId: view.activeId,
    canUndo: active !== undefined && active.parentId !== null,
    canRedo: view.canRedo,
    path: pathTo(view, view.activeId),
    nodes: view.nodes.map((node) => ({
      id: node.id,
      parentId: node.parentId,
      move: node.move === null ? null : directionOf[node.move],
      turn: node.turn,
      status: node.status,
    })),
  }
}

export const stateOf = (view: AgentSnapshot) => ({
  page: view.page,
  activity: view.activity,
  level: { ...view.level, objective: objectiveOf(view.level) },
  status: {
    turn: view.turn,
    turnsLeft: view.turnsLeft,
    maxTurns: view.level.maxTurns,
    par: view.level.par,
    outcome: view.outcome,
    won: view.outcome === "win",
    lost: view.outcome === "dead" || view.outcome === "timeout",
    reason: view.reason,
    softlocked: view.outcome === "playing" && view.verdict === "unwinnable",
  },
  board: { rows: view.rows, legend },
  timeline: timelineOf(view),
  foresight: {
    verdict: view.verdict,
    inherited: view.inherited,
    solution: view.solution === null ? null : view.solution.map((move) => directionOf[move]),
    statesExplored: view.statesExplored,
  },
  powers: { ghostSwarm: view.ghosts, showPath: view.showPath },
  panels: {
    explainGuide: view.explainGuide,
    explainTopic: view.explainTopic,
    codeModal: view.codeModal,
    sealModal: view.sealModal,
  },
  notice: view.notice,
  levels: view.levels.map((level) => ({ ...level, current: level.id === view.level.id })),
  concepts,
})

const issueOf = (error: Schema.SchemaError): WebMcpToolResult => textResult(`Invalid input: ${error.message}`, true)

const decodeWith =
  <A>(schema: Schema.Decoder<A>, run: (input: A) => Effect.Effect<WebMcpToolResult>) =>
  (input: WebMcpToolInput): Promise<WebMcpToolResult> =>
    Effect.runPromise(
      Schema.decodeUnknownEffect(schema)(input).pipe(
        Effect.matchEffect({ onFailure: (error) => Effect.succeed(issueOf(error)), onSuccess: run })
      )
    )

const always = (): boolean => true

const dispatch = (
  port: ForkgamePort,
  action: string,
  message: AppMessage,
  done: (view: AgentSnapshot) => boolean = always
) =>
  Effect.gen(function* dispatchAndSettle() {
    const before = yield* port.current
    const after = yield* port.send(message, done)

    return textResult({
      action,
      changed: after !== before,
      refused: after.refusals > before.refusals,
      state: stateOf(after),
    })
  })

const unchanged = (port: ForkgamePort, action: string) =>
  port.current.pipe(Effect.map((view) => textResult({ action, changed: false, refused: false, state: stateOf(view) })))

const toggle = (port: ForkgamePort, action: string, on: boolean, wanted: boolean | undefined, message: AppMessage) =>
  wanted === on ? unchanged(port, action) : dispatch(port, action, message)

const setCodeModal = (port: ForkgamePort, action: string, view: AgentSnapshot, wanted: boolean | undefined) => {
  const next = wanted ?? !view.codeModal

  if (next === view.codeModal) {
    return unchanged(port, action)
  }

  return dispatch(port, action, next ? AppMessage.RequestedOpenCodeModal() : AppMessage.RequestedCloseCodeModal())
}

const powerOf = (port: ForkgamePort, power: typeof Power.Type, view: AgentSnapshot, wanted: boolean | undefined) => {
  if (power === "ghosts") {
    return toggle(port, power, view.ghosts, wanted, AppMessage.ToggledGhosts())
  }

  if (power === "foresight") {
    return toggle(port, power, view.showPath, wanted, AppMessage.RequestedForesight())
  }

  if (power === "stepHint") {
    return dispatch(port, power, AppMessage.RequestedHint())
  }

  return setCodeModal(port, power, view, wanted)
}

const explainOf = (
  port: ForkgamePort,
  target: typeof ExplainTarget.Type,
  view: AgentSnapshot,
  wanted: boolean | undefined
) => {
  if (target === "guide") {
    return toggle(port, target, view.explainGuide, wanted, AppMessage.ToggledExplainGuide())
  }

  if (target === "code") {
    return setCodeModal(port, target, view, wanted)
  }

  return toggle(port, target, view.explainTopic === target, wanted, AppMessage.ToggledExplainTopic({ topic: target }))
}

const jumpTo = (port: ForkgamePort, view: AgentSnapshot, nodeId: number) => {
  if (view.nodes[nodeId] === undefined) {
    return Effect.succeed(
      textResult(`No timeline node ${nodeId}: the timeline has nodes 0 to ${view.nodes.length - 1}.`, true)
    )
  }

  return dispatch(
    port,
    "jump",
    AppMessage.PickedTimelineNode({ id: NodeId.make(nodeId) }),
    (next) => next.activeId === nodeId
  )
}

const selectLevel = (port: ForkgamePort, levelId: (typeof levelIds)[number]) =>
  dispatch(
    port,
    `select ${levelId}`,
    AppMessage.RequestedLevel({ index: levelIds.indexOf(levelId) }),
    (view) => view.live && view.level.id === levelId
  )

const withView = <A>(port: ForkgamePort, run: (view: AgentSnapshot) => Effect.Effect<A>) =>
  port.current.pipe(Effect.flatMap(run))

const objectInput = (
  properties: Readonly<Record<string, WebMcpJsonSchema>>,
  required: readonly string[]
): WebMcpJsonSchema => ({ type: "object", properties, required, additionalProperties: false })

const wantedState = {
  type: "boolean",
  description: "The state wanted. Leave it out to flip the current state.",
} as const

export const forkgameTools = (port: ForkgamePort): readonly WebMcpToolDefinition[] => [
  {
    name: "forkgame_get_state",
    title: "Read the Forkgame board",
    description:
      "Reads the puzzle on screen: the level and its objective, the board as text rows with a legend, turn and par, whether the player won or lost, the branching timeline, Foresight's verdict and shortest winning line, which powers and explainers are on, and the built-in levels. Includes short explanations of each concept for teaching the player.",
    inputSchema: objectInput({}, []),
    annotations: { readOnlyHint: true, idempotentHint: true },
    execute: () => Effect.runPromise(port.current.pipe(Effect.map((view) => textResult(stateOf(view))))),
  },
  {
    name: "forkgame_select_level",
    title: "Open a built-in level",
    description:
      "Opens one of the built-in levels from its first turn, as clicking its plate does. Returns the state once the level's session is open.",
    inputSchema: objectInput(
      {
        levelId: {
          type: "string",
          enum: levelIds,
          description: "The level's id, as listed in forkgame_get_state's levels.",
        },
      },
      ["levelId"]
    ),
    execute: decodeWith(SelectLevelInput, ({ levelId }) => selectLevel(port, levelId)),
  },
  {
    name: "forkgame_move",
    title: "Move, undo, redo or restart",
    description:
      "Plays one move (up, down, left, right or wait) on the turn on screen, or steps the timeline: undo goes to the previous turn, redo returns down the branch last left, restart goes back to the first turn. Returns the state after the game answers, with refused true when the game declined the move.",
    inputSchema: objectInput(
      {
        move: {
          type: "string",
          enum: MoveAction.literals,
          description: "The move to play or the timeline step to take.",
        },
      },
      ["move"]
    ),
    annotations: { destructiveHint: false },
    execute: decodeWith(MoveInput, ({ move }) => dispatch(port, move, moveMessages[move])),
  },
  {
    name: "forkgame_jump_timeline",
    title: "Jump to a timeline node",
    description:
      "Resumes any earlier turn in the branching timeline, as clicking its node does. Moves played from there start a new branch. Node ids come from forkgame_get_state's timeline.nodes.",
    inputSchema: objectInput(
      { nodeId: { type: "integer", minimum: 0, description: "The id of the timeline node to resume." } },
      ["nodeId"]
    ),
    execute: decodeWith(JumpInput, ({ nodeId }) => withView(port, (view) => jumpTo(port, view, nodeId))),
  },
  {
    name: "forkgame_toggle_powers",
    title: "Toggle Ghost Swarm, Show Path, Step Hint or the Code dialog",
    description:
      "ghosts toggles Ghost Swarm, the sampled futures drawn on the board. foresight toggles Show Path, Foresight's shortest winning line. stepHint plays the first move of that line. codeModal opens or closes the dialog showing the ForkScript game loop and search. Pass enabled to set ghosts, foresight or codeModal to a given state instead of flipping it.",
    inputSchema: objectInput({ power: { type: "string", enum: Power.literals }, enabled: wantedState }, ["power"]),
    execute: decodeWith(PowerInput, ({ enabled, power }) =>
      withView(port, (view) => powerOf(port, power, view, enabled))
    ),
  },
  {
    name: "forkgame_toggle_explain",
    title: "Show an explainer to the player",
    description:
      "guide toggles the ? Explain overlay that labels every pane. board, readout, foresight, powers and timeline open or close that pane's ? explainer. code opens or closes the Code dialog. Use it to point the player at what you are teaching. Pass open to set the state instead of flipping it.",
    inputSchema: objectInput({ target: { type: "string", enum: ExplainTarget.literals }, open: wantedState }, [
      "target",
    ]),
    execute: decodeWith(ExplainInput, ({ open, target }) =>
      withView(port, (view) => explainOf(port, target, view, open))
    ),
  },
]
