/**
 * @effect-diagnostics asyncFunction:off
 * Forkgame's guest programs: the code that runs inside the ForkScript VM.
 *
 * The host never imports these functions. `scripts/build-guest.ts` strips this file's types (keeping every line where
 * it is) and checks in each entry function's JavaScript as a string literal in `game.guest.bundle.ts`, which is what
 * the VMs run. No host compiler or minifier ever touches the guest code. That puts three rules on this file:
 *
 * - Each entry function (`gameUnit`, `driveSession`) is self-contained: helpers are declared inside it, and it
 *   references only its own parameters and the VM's globals (`Fx`, `JSON`, `Math`, and the host functions
 *   `exchange` and `cancelled`).
 * - Only types are imported or exported: none exist inside the VM.
 * - Cross-branch state lives in `Fx.shared` cells. Everything else is allocated inside the `Fx.handler`
 *   boundary, where ForkScript's copy-on-write worlds isolate it per branch.
 *
 * The game is two compilation units, built into two separate programs. `gameUnit` holds only the rules (`playLevel`)
 * and captures its first pause as a genuine root continuation. `driveSession` deserializes that continuation in the
 * interactive run and serves the host's commands, so its search and protocol code never ends up inside a portable
 * save token.
 */
import type { Continuation, FxGlobal } from "@forkscript-website/forkscript-runtime"
import type { GhostOutcome, GhostTrail, GuestBoard, Move, SearchStats } from "../domain/game-state.ts"
import type { PreparedLevel } from "../domain/level.ts"

declare const Fx: FxGlobal
/** Host function: hands the host a reply and waits for its next command. */
declare const exchange: (reply: unknown) => Promise<GuestCommand>
/** Host function: whether the host gave up on the search in progress. */
declare const cancelled: () => boolean

/** The bytes methods ForkScript's `Uint8Array` has (ES2026), which the host's TypeScript lib may not declare. */
interface GuestBytes {
  toBase64(options: { readonly alphabet: "base64url"; readonly omitPadding: boolean }): string
}
interface GuestBytesConstructor {
  fromBase64(text: string, options: { readonly alphabet: "base64url" }): Uint8Array
}
declare const Uint8Array: GuestBytesConstructor

/** A paused turn: the board it shows and the continuation that takes the next move. */
interface Paused {
  readonly board: GuestBoard
  readonly k: Continuation<Move | Inspect, Turn>
}
/** A finished timeline. */
interface Ended {
  readonly outcome: "win" | "dead" | "timeout"
  readonly reason: "goal" | "laser" | "pit" | "sentinel" | "out_of_turns"
  readonly moves: Array<Move>
  readonly board: GuestBoard
  readonly k?: undefined
}
type Turn = Paused | Ended
/** A no-turn request that proves a woken continuation belongs to this level. */
interface Inspect {
  readonly inspect: string
}

/** The commands the host sends the driver. */
export type GuestCommand =
  | { readonly op: "step"; readonly id: number; readonly child: number; readonly move: Move }
  | { readonly op: "search"; readonly id: number; readonly maxStates: number; readonly maxDepth: number }
  | { readonly op: "seal"; readonly id: number }
  | { readonly op: "close" }

/**
 * The rules unit. Runs the level to its first pause and returns that root continuation as a base64url sealed
 * continuation token.
 */
function gameUnit(level: PreparedLevel): string {
  const Tile = {
    Floor: ".",
    Wall: "#",
    Door: "D",
    Switch: "S",
    Crumble: "C",
    Pit: "X",
    Goal: "G",
    LaserNorth: "^",
    LaserSouth: "v",
    LaserEast: ">",
    LaserWest: "<",
  } as const

  const isSolidTile = (tile: string | undefined): boolean =>
    tile === Tile.Wall ||
    tile === Tile.LaserNorth ||
    tile === Tile.LaserSouth ||
    tile === Tile.LaserEast ||
    tile === Tile.LaserWest

  const isPushableFloor = (tile: string | undefined): boolean =>
    tile === Tile.Floor || tile === Tile.Switch || tile === Tile.Crumble

  const Game = Fx.define<{ nextMove(board: GuestBoard): Move | Inspect }>("Game")

  function playLevel(level: PreparedLevel): Ended {
    const grid = level.tiles.split("")
    const crates = level.boxes.slice()
    const history: Array<Move> = []
    const collapsed: Array<number> = []
    const width = level.width
    const delta: Record<Move, number> = { N: -width, S: width, E: 1, W: -1, WAIT: 0 }
    let player = level.start
    let turnsLeft = level.maxTurns

    function adjacent(from: number, step: number): number {
      const to = from + step
      const wrapsRow = Math.abs(step) === 1 && Math.floor(from / width) !== Math.floor(to / width)
      return to < 0 || to >= grid.length || wrapsRow ? -1 : to
    }

    function snapshotState(): GuestBoard {
      const turn = history.length
      const doorsOpen = level.switches.every((tile) => tile === player || crates.includes(tile))
      const beams: Array<number> = []
      for (const [origin, step] of level.emitters) {
        let tile = adjacent(origin, step)
        while (
          tile >= 0 &&
          grid[tile] !== Tile.Wall &&
          !(grid[tile] === Tile.Door && !doorsOpen) &&
          !crates.includes(tile)
        ) {
          if (!beams.includes(tile)) beams.push(tile)
          tile = adjacent(tile, step)
        }
      }
      const phases = level.patrols.map((patrol) => (turn + patrol.phase) % patrol.route.length)
      const sentinels = level.patrols.map((patrol, index) => patrol.route[phases[index] ?? 0] ?? -1)
      return {
        player,
        crates: crates.slice().sort((left, right) => left - right),
        pits: collapsed.slice().sort((left, right) => left - right),
        doorsOpen,
        beams,
        sentinels,
        phases,
        turn,
        turnsLeft,
      }
    }

    function applyMove(step: number, doorsOpen: boolean): void {
      const target = adjacent(player, step)
      if (step === 0 || target < 0) return
      const targetTile = grid[target]
      if (isSolidTile(targetTile)) return
      if (targetTile === Tile.Door && !doorsOpen) return

      const crateIndex = crates.indexOf(target)
      if (crateIndex >= 0) {
        const behind = adjacent(target, step)
        if (behind < 0 || !isPushableFloor(grid[behind]) || crates.includes(behind)) return
        crates[crateIndex] = behind
      }

      if (grid[player] === Tile.Crumble) {
        grid[player] = Tile.Pit
        collapsed.push(player)
      }
      player = target
    }

    function evaluateOutcome(board: GuestBoard, hitPatrol: boolean): Ended | null {
      const reason =
        grid[player] === Tile.Pit
          ? "pit"
          : board.beams.includes(player)
            ? "laser"
            : hitPatrol || board.sentinels.includes(player)
              ? "sentinel"
              : grid[player] === Tile.Goal
                ? "goal"
                : turnsLeft === 0
                  ? "out_of_turns"
                  : null
      if (reason === null) return null
      return {
        outcome: reason === "goal" ? "win" : reason === "out_of_turns" ? "timeout" : "dead",
        reason,
        moves: history,
        board,
      }
    }

    let board = snapshotState()
    while (turnsLeft > 0) {
      const move = Game.nextMove(board)
      if (typeof move === "object") {
        if (JSON.stringify(level) !== move.inspect) throw Error("Save belongs to a different level")
        continue
      }
      applyMove(delta[move], board.doorsOpen)
      const hitPatrol = board.sentinels.includes(player)
      history.push(move)
      turnsLeft--
      board = snapshotState()
      const ended = evaluateOutcome(board, hitPatrol)
      if (ended !== null) return ended
    }
    throw Error("A level needs at least one turn")
  }

  const captureTurn = Fx.handler(Game, {
    return: (ended: Ended): Turn => ended,
    nextMove: (board, k) => ({ board, k }),
  })
  const root = Fx.use(captureTurn).run(playLevel, level)
  if (root.k === undefined) throw Error("A level needs at least one turn")
  const bytes: unknown = root.k.toBytes()
  return (bytes as GuestBytes).toBase64({ alphabet: "base64url", omitPadding: true })
}

/**
 * The interactive driver: wakes the root continuation `token`, then serves the host's commands until it sends
 * `close`. Each timeline node keeps its own paused continuation, so a jump back is a lookup, never a replay.
 */
async function driveSession(level: PreparedLevel, token: string): Promise<null> {
  const AllMoves: ReadonlyArray<Move> = ["WAIT", "N", "S", "E", "W"]
  const CancelPollInterval = 32
  const MaxGhostTrails = 16
  const MaxNonWinGhosts = 15

  interface Entry {
    readonly node: Turn
    readonly moves: Array<Move>
    readonly trail: Array<number>
  }

  type MutableStats = { -readonly [K in Exclude<keyof SearchStats, "durationMs">]: SearchStats[K] }

  function search(root: Turn, maxStates: number, maxDepth: number) {
    const seen = Fx.shared(new Set<string>())
    const fingerprint = (board: GuestBoard) => JSON.stringify([board.player, board.crates, board.pits, board.phases])
    const stats: MutableStats = {
      statesExplored: 0,
      uniqueBoards: 1,
      prunedDuplicates: 0,
      deadEndsPruned: 0,
      truncated: false,
    }
    seen.value.add(fingerprint(root.board))
    const ghosts: Array<GhostTrail> = []

    function remember(entry: Entry, outcome: GhostOutcome) {
      const ghost: GhostTrail = { moves: entry.moves, outcome, trail: entry.trail }
      const match = ghosts.findIndex(
        (sample) =>
          sample.outcome === outcome &&
          sample.trail[1] === ghost.trail[1] &&
          sample.trail[sample.trail.length - 1] === ghost.trail[ghost.trail.length - 1]
      )
      if (match >= 0) {
        const existing = ghosts[match]
        if (existing !== undefined && ghost.moves.length > existing.moves.length) ghosts[match] = ghost
        return
      }
      if (outcome === "win") {
        ghosts.unshift(ghost)
        if (ghosts.length > MaxGhostTrails) ghosts.pop()
      } else if (ghosts.length < MaxNonWinGhosts) {
        ghosts.push(ghost)
      } else if (outcome === "dead" && !ghosts.some((sample) => sample.outcome === "dead")) {
        ghosts[MaxNonWinGhosts - 1] = ghost
      } else {
        let shortest = -1
        for (let index = 0; index < ghosts.length; index++) {
          const sample = ghosts[index]
          const currentShortest = shortest >= 0 ? ghosts[shortest] : undefined
          if (
            sample !== undefined &&
            sample.outcome === outcome &&
            (currentShortest === undefined || sample.moves.length < currentShortest.moves.length)
          ) {
            shortest = index
          }
        }
        const replacement = shortest >= 0 ? ghosts[shortest] : undefined
        if (replacement !== undefined && ghost.moves.length > replacement.moves.length) ghosts[shortest] = ghost
      }
    }

    const initial: Entry = { node: root, moves: [], trail: [root.board.player] }
    const queue: Array<Entry | null> = [initial]
    let solution: Array<Move> | null = null
    let interrupted = false
    if (root.k === undefined) {
      remember(initial, root.outcome)
      if (root.outcome === "win") solution = []
    } else {
      for (let head = 0; head < queue.length && solution === null; head++) {
        const entry = queue[head]
        queue[head] = null
        if (entry === undefined || entry === null || entry.node.k === undefined) continue
        const k = entry.node.k
        if (head % CancelPollInterval === CancelPollInterval - 1 && cancelled()) {
          interrupted = true
          if (head > 0) k.abort()
          break
        }
        if (entry.moves.length >= maxDepth || stats.statesExplored >= maxStates) {
          stats.truncated = true
          remember(entry, "frontier")
          if (head > 0) k.abort()
          break
        }
        stats.statesExplored++
        for (const move of AllMoves) {
          const node = k.resume(move)
          const next: Entry = {
            node,
            moves: entry.moves.concat(move),
            trail: entry.trail.concat(node.board.player),
          }
          if (node.k === undefined) {
            remember(next, node.outcome)
            if (node.outcome === "win") {
              solution = next.moves
              break
            }
            stats.deadEndsPruned++
          } else {
            const key = fingerprint(node.board)
            if (seen.value.has(key)) {
              node.k.abort()
              stats.prunedDuplicates++
            } else {
              seen.value.add(key)
              queue.push(next)
              remember(next, "live")
            }
          }
        }
        if (head > 0) k.abort()
      }
    }
    for (const entry of queue) {
      if (entry !== null && entry.node !== root && entry.node.k !== undefined) entry.node.k.abort()
    }
    if (interrupted) return { cancelled: true }
    stats.uniqueBoards = seen.value.size
    return { solvable: solution !== null, optimalMoves: solution, ghostPaths: ghosts, stats }
  }

  function describe(node: Turn) {
    return node.k === undefined
      ? { board: node.board, status: node.outcome, reason: node.reason, moves: node.moves }
      : { board: node.board, status: "playing", reason: null, moves: null }
  }

  const bytes = Uint8Array.fromBase64(token, { alphabet: "base64url" })
  const woken = Fx.deserialize<Move | Inspect, Turn>(bytes)
  const root = woken.resume({ inspect: JSON.stringify(level) })
  const nodes = new Map<number, Turn>([[0, root]])
  let reply: unknown = describe(root)
  while (true) {
    const command = await exchange(reply)
    if (command.op === "close") {
      for (const node of nodes.values()) if (node.k !== undefined) node.k.abort()
      return null
    }
    const node = nodes.get(command.id)
    try {
      if (node === undefined) reply = { error: "Unknown timeline node" }
      else if (command.op === "search") reply = search(node, command.maxStates, command.maxDepth)
      else if (command.op === "step") {
        if (node.k === undefined) reply = { error: "That timeline has ended" }
        else {
          const child = node.k.resume(command.move)
          nodes.set(command.child, child)
          reply = describe(child)
        }
      } else if (node.k === undefined) reply = { error: "Only a paused turn can be sealed" }
      else {
        const sealed: unknown = node.k.toBytes()
        reply = { token: (sealed as GuestBytes).toBase64({ alphabet: "base64url", omitPadding: true }) }
      }
    } catch (error) {
      reply = { error: String(error) }
    }
  }
}

/** The entry functions, by the names the programs in `game.guest.bundle.ts` call them. */
export interface GuestEntries {
  readonly gameUnit: typeof gameUnit
  readonly driveSession: typeof driveSession
}
