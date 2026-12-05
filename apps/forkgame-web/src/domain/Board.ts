import { Effect } from "effect"

import { type BoardState, GameVmError, type GuestBoard, type Move } from "./GameState.ts"
import { type LevelShape, patrolRoute, type PreparedLevel, Tile } from "./Level.ts"

/** The arrow each move shows in the timeline and solution tape. */
export const MoveGlyph: Readonly<Record<Move, string>> = { N: "↑", S: "↓", E: "→", W: "←", WAIT: "•" }

/** The unit step of each move, as `[dColumn, dRow]`. */
export const MoveDelta: Readonly<Record<Move, readonly [number, number]>> = {
  N: [0, -1],
  S: [0, 1],
  E: [1, 0],
  W: [-1, 0],
  WAIT: [0, 0],
}

/** The direction each laser emitter fires in, as `[dColumn, dRow]`. */
export const EmitterDirection: Readonly<Record<string, readonly [number, number]>> = {
  [Tile.LaserEast]: [1, 0],
  [Tile.LaserWest]: [-1, 0],
  [Tile.LaserNorth]: [0, -1],
  [Tile.LaserSouth]: [0, 1],
}

/**
 * A board the rules reported, with its terrain laid back under it: the level's tiles, with every collapsed bridge
 * (a pit the player made) as `X`. The original Forkgame host drew its boards the same way, so a save sealed by any
 * version of the rules draws the same.
 *
 * A woken save runs whatever rules it sealed, so the board is checked before it touches the terrain: every tile it
 * names (player, crates, pits, beams, sentinels) must lie on the level, and the level's rows come from the level
 * alone. A board that names a tile off the level fails with a `GameVmError` instead of growing the grid.
 */
export const boardOfGuest = (level: PreparedLevel, board: GuestBoard): Effect.Effect<BoardState, GameVmError> =>
  Effect.suspend(() => {
    const size = level.tiles.length
    const { width } = level
    if (!Number.isInteger(width) || width <= 0 || size === 0 || size % width !== 0) {
      return Effect.fail(new GameVmError({ message: `The level's ${size} tiles don't fill rows of ${width}` }))
    }
    const named: ReadonlyArray<readonly [string, ReadonlyArray<number>]> = [
      ["player", [board.player]],
      ["crate", board.crates],
      ["pit", board.pits],
      ["beam", board.beams],
      ["sentinel", board.sentinels],
    ]
    for (const [part, tiles] of named) {
      const outside = tiles.find((tile) => !Number.isInteger(tile) || tile < 0 || tile >= size)
      if (outside !== undefined) {
        return Effect.fail(
          new GameVmError({
            message: `The game VM reported a ${part} at tile ${outside}, off a level of ${size} tiles`,
          })
        )
      }
    }
    const terrain = level.tiles.split("")
    for (const tile of board.pits) terrain[tile] = Tile.Pit
    const rows = size / width
    const grid: Array<string> = []
    for (let row = 0; row < rows; row++) grid.push(terrain.slice(row * width, (row + 1) * width).join(""))
    return Effect.succeed({ grid, width, ...board })
  })

/**
 * The opening board of a level computed on the host. Only the editor uses it, to paint a level no VM has run yet;
 * play always shows the boards the ForkScript rules report.
 */
export const previewBoard = (level: LevelShape): BoardState => {
  const grid = level.grid
  const width = grid[0]!.length
  const height = grid.length
  const tiles = grid.join("")
  const where = (symbol: string) => Array.from(tiles).flatMap((tile, index) => (tile === symbol ? [index] : []))
  const crates = where(Tile.Crate)
  const switches = where(Tile.Switch)
  const player = tiles.indexOf(Tile.Player)
  const terrain = tiles.replace(/[@B]/g, Tile.Floor)
  const doorsOpen = switches.every((tile) => tile === player || crates.includes(tile))
  const beams: Array<number> = []
  for (let origin = 0; origin < terrain.length; origin++) {
    const direction = EmitterDirection[terrain[origin]!]
    if (direction === undefined) continue
    let column = (origin % width) + direction[0]
    let row = Math.floor(origin / width) + direction[1]
    while (column >= 0 && column < width && row >= 0 && row < height) {
      const tile = row * width + column
      if (terrain[tile] === Tile.Wall || (terrain[tile] === Tile.Door && !doorsOpen) || crates.includes(tile)) break
      if (!beams.includes(tile)) beams.push(tile)
      column += direction[0]
      row += direction[1]
    }
  }
  const rows: Array<string> = []
  for (let offset = 0; offset < terrain.length; offset += width) rows.push(terrain.slice(offset, offset + width))
  const tracks = level.tracks ?? []
  const routes = tracks.map((track) => patrolRoute(track.path, width))
  const phases = tracks.map((track, index) => (track.phase ?? 0) % routes[index]!.length)
  return {
    grid: rows,
    width,
    player,
    crates,
    pits: [],
    doorsOpen,
    beams,
    sentinels: routes.map((route, index) => route[phases[index]!]!),
    phases,
    turn: 0,
    turnsLeft: level.maxTurns,
  }
}

/** The switches held down on a board: by the player or by a crate. */
export const pressedSwitches = (board: BoardState): ReadonlySet<number> => {
  const pressed = new Set<number>()
  board.grid.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const tile = r * board.width + c
      if (row[c] === Tile.Switch && (board.player === tile || board.crates.includes(tile))) pressed.add(tile)
    }
  })
  return pressed
}

/** What one step changed, for its sounds and its animation. */
export interface StepDiff {
  readonly moved: boolean
  readonly waited: boolean
  readonly bumped: boolean
  readonly pushed: boolean
  readonly pushFailed: boolean
  readonly crumbled: number
  readonly switchOn: boolean
  readonly switchOff: boolean
  readonly doorOpened: boolean
  readonly doorClosed: boolean
}

/** Compares two boards the rules reported, one move apart. */
export const diffBoards = (previous: BoardState, next: BoardState, move: Move): StepDiff => {
  const before = pressedSwitches(previous)
  const after = pressedSwitches(next)
  const moved = next.player !== previous.player
  const gone = previous.crates.filter((tile) => !next.crates.includes(tile))
  const came = next.crates.filter((tile) => !previous.crates.includes(tile))
  const pushed = gone.length === 1 && came.length === 1
  const [dc, dr] = MoveDelta[move]
  const width = previous.width
  const column = previous.player % width
  const row = Math.floor(previous.player / width)
  const target = (row + dr) * width + (column + dc)
  const bumped = !moved && move !== "WAIT"
  return {
    moved,
    waited: move === "WAIT",
    bumped,
    pushed,
    pushFailed: bumped && previous.crates.includes(target),
    crumbled: next.pits.filter((tile) => !previous.pits.includes(tile)).length,
    switchOn: [...after].some((tile) => !before.has(tile)),
    switchOff: [...before].some((tile) => !after.has(tile)),
    doorOpened: !previous.doorsOpen && next.doorsOpen,
    doorClosed: previous.doorsOpen && !next.doorsOpen,
  }
}

/** The move that takes the player from their tile towards `tile`, along its row or column; `WAIT` on the player. */
export const moveToward = (board: BoardState, tile: number): Move | undefined => {
  const width = board.width
  const pc = board.player % width
  const pr = Math.floor(board.player / width)
  const c = tile % width
  const r = Math.floor(tile / width)
  if (tile === board.player) return "WAIT"
  if (r === pr) return c > pc ? "E" : "W"
  if (c === pc) return r > pr ? "S" : "N"
  return undefined
}
