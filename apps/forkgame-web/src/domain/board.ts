import { Effect } from "effect"

import { GameVmError } from "./game-state.ts"
import type { BoardState, GuestBoard, Move } from "./game-state.ts"
import { patrolRoute, Tile } from "./level.ts"
import type { LevelDraft, PreparedLevel } from "./level.ts"

export const MoveGlyph: Readonly<Record<Move, string>> = { N: "↑", S: "↓", E: "→", W: "←", WAIT: "•" }

export const MoveDelta: Readonly<Record<Move, readonly [number, number]>> = {
  N: [0, -1],
  S: [0, 1],
  E: [1, 0],
  W: [-1, 0],
  WAIT: [0, 0],
}

export const EmitterDirection = new Map<string, readonly [number, number]>([
  [Tile.LaserEast, MoveDelta.E],
  [Tile.LaserWest, MoveDelta.W],
  [Tile.LaserNorth, MoveDelta.N],
  [Tile.LaserSouth, MoveDelta.S],
])

export const boardOfGuest = (level: PreparedLevel, board: GuestBoard): Effect.Effect<BoardState, GameVmError> =>
  Effect.suspend(() => {
    const size = level.tiles.length
    const { width } = level

    if (!Number.isInteger(width) || width <= 0 || size === 0 || size % width !== 0) {
      return Effect.fail(new GameVmError({ message: `The level's ${size} tiles don't fill rows of ${width}` }))
    }

    const named: readonly (readonly [string, readonly number[]])[] = [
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

    for (const tile of board.pits) {
      terrain[tile] = Tile.Pit
    }

    const rows = size / width
    const grid: string[] = []

    for (let row = 0; row < rows; row += 1) {
      grid.push(terrain.slice(row * width, (row + 1) * width).join(""))
    }

    return Effect.succeed({ grid, width, ...board })
  })

export const previewBoard = (level: LevelDraft): BoardState => {
  const { grid } = level
  const width = grid[0]?.length ?? 0
  const height = grid.length
  const tiles = grid.join("")
  const where = (symbol: string) => tiles.split("").flatMap((tile, index) => (tile === symbol ? [index] : []))
  const crates = where(Tile.Crate)
  const switches = where(Tile.Switch)
  const player = tiles.indexOf(Tile.Player)
  const terrain = tiles.replaceAll(/[@B]/gu, Tile.Floor)
  const doorsOpen = switches.every((tile) => tile === player || crates.includes(tile))
  const beams: number[] = []

  for (let origin = 0; origin < terrain.length; origin += 1) {
    const direction = EmitterDirection.get(terrain.charAt(origin))

    if (direction === undefined) {
      continue
    }

    let column = (origin % width) + direction[0]
    let row = Math.floor(origin / width) + direction[1]

    while (column >= 0 && column < width && row >= 0 && row < height) {
      const tile = row * width + column

      if (terrain[tile] === Tile.Wall || (terrain[tile] === Tile.Door && !doorsOpen) || crates.includes(tile)) {
        break
      }

      if (!beams.includes(tile)) {
        beams.push(tile)
      }

      column += direction[0]
      row += direction[1]
    }
  }

  const rows: string[] = []

  for (let offset = 0; offset < terrain.length; offset += width) {
    rows.push(terrain.slice(offset, offset + width))
  }

  const tracks = level.tracks ?? []
  const routes = tracks.map((track) => patrolRoute(track.path, width))
  const phases = routes.map((route, index) => (tracks[index]?.phase ?? 0) % route.length)

  return {
    grid: rows,
    width,
    player,
    crates,
    pits: [],
    doorsOpen,
    beams,
    sentinels: routes.map((route, index) => route[phases[index] ?? 0] ?? 0),
    phases,
    turn: 0,
    turnsLeft: level.maxTurns,
  }
}

export const pressedSwitches = (board: BoardState): ReadonlySet<number> => {
  const pressed = new Set<number>()

  for (const [r, row] of board.grid.entries()) {
    for (let c = 0; c < row.length; c += 1) {
      const tile = r * board.width + c

      if (row[c] === Tile.Switch && (board.player === tile || board.crates.includes(tile))) {
        pressed.add(tile)
      }
    }
  }

  return pressed
}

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

export const diffBoards = (previous: BoardState, next: BoardState, move: Move): StepDiff => {
  const before = pressedSwitches(previous)
  const after = pressedSwitches(next)
  const moved = next.player !== previous.player
  const gone = previous.crates.filter((tile) => !next.crates.includes(tile))
  const came = next.crates.filter((tile) => !previous.crates.includes(tile))
  const pushed = gone.length === 1 && came.length === 1
  const [dc, dr] = MoveDelta[move]
  const { width } = previous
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

export const moveToward = (board: BoardState, tile: number): Move | undefined => {
  const { width } = board
  const pc = board.player % width
  const pr = Math.floor(board.player / width)
  const c = tile % width
  const r = Math.floor(tile / width)

  if (tile === board.player) {
    return "WAIT"
  }

  if (r === pr) {
    return c > pc ? "E" : "W"
  }

  if (c === pc) {
    return r > pr ? "S" : "N"
  }

  return undefined
}
