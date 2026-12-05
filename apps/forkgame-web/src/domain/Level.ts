import { Effect, Result, Schema } from "effect"

import { InvalidLevelError } from "./GameState.ts"

/** A level's stable id, as it appears in `?level=` links and best-score records. */
export const LevelId = Schema.String.check(
  Schema.makeFilter((id: string) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id) || "Expected a lowercase level id")
).pipe(Schema.brand("LevelId"))
export type LevelId = typeof LevelId.Type

/** Named tile constants for every character that may appear on a level grid. */
export const Tile = {
  Wall: "#",
  Floor: ".",
  Goal: "G",
  Crate: "B",
  Switch: "S",
  Door: "D",
  LaserWest: "<",
  LaserEast: ">",
  LaserNorth: "^",
  LaserSouth: "v",
  Crumble: "C",
  Pit: "X",
  Player: "@",
} as const

/** Every tile a level grid may hold. `Tile.Player` and `Tile.Crate` start over floor. */
export const TileSymbol = Schema.Literals([
  Tile.Wall,
  Tile.Floor,
  Tile.Goal,
  Tile.Crate,
  Tile.Switch,
  Tile.Door,
  Tile.LaserWest,
  Tile.LaserEast,
  Tile.LaserNorth,
  Tile.LaserSouth,
  Tile.Crumble,
  Tile.Pit,
  Tile.Player,
])
export type TileSymbol = typeof TileSymbol.Type

const PatrolWalkableTiles: ReadonlySet<string> = new Set([Tile.Floor, Tile.Crumble, Tile.Switch, Tile.Goal])

const tilePattern = /^[#.GBSD<>^vCX@]+$/

/** A `[row, column]` tile coordinate. */
export const Coordinate = Schema.Tuple([Schema.Int, Schema.Int])
export type Coordinate = typeof Coordinate.Type

/** A patrol walks `path` forwards then backwards, without repeating endpoints, starting `phase` steps in. */
export const PatrolTrack = Schema.Struct({
  path: Schema.Array(Coordinate),
  phase: Schema.optionalKey(Schema.Int),
})
export type PatrolTrack = typeof PatrolTrack.Type

const levelFields = {
  id: LevelId,
  name: Schema.String,
  par: Schema.NullOr(Schema.Int),
  maxTurns: Schema.Int,
  grid: Schema.Array(Schema.String),
  tracks: Schema.optionalKey(Schema.Array(PatrolTrack)),
}

/** The checks the ForkScript rules rely on: one rectangular 6–8 tile grid, one player, one goal, and walkable patrols. */
const levelIssues = (level: {
  readonly maxTurns: number
  readonly grid: ReadonlyArray<string>
  readonly tracks?: ReadonlyArray<PatrolTrack>
}): string | undefined => {
  const { grid, maxTurns } = level
  const width = grid[0]?.length ?? 0
  if (
    grid.length < 6 ||
    grid.length > 8 ||
    width < 6 ||
    width > 8 ||
    !grid.every((row) => row.length === width && tilePattern.test(row))
  )
    return "Expected a rectangular 6–8 tile grid"
  const tiles = grid.join("")
  if (tiles.split(Tile.Player).length !== 2 || tiles.split(Tile.Goal).length !== 2) {
    return "Expected one player and one goal"
  }
  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1 || maxTurns > 256) return "Expected 1–256 turns"
  for (const { path, phase = 0 } of level.tracks ?? []) {
    if (path.length < 2 || path.length > 64 || phase < 0 || phase >= 2 * (path.length - 1)) {
      return "Invalid patrol period"
    }
    for (let index = 0; index < path.length; index++) {
      const [row, column] = path[index]!
      const tile = grid[row]?.[column]
      const previous = path[index - 1]
      if (
        tile === undefined ||
        !PatrolWalkableTiles.has(tile) ||
        (previous !== undefined && Math.abs(row - previous[0]) + Math.abs(column - previous[1]) !== 1)
      )
        return "Invalid patrol track"
    }
  }
  return undefined
}

/** A level's fields without the rules: what the editor holds while a level is half painted. */
export const LevelShape = Schema.Struct(levelFields)
export type LevelShape = typeof LevelShape.Type

/** A playable level: the Schema checks every rule the ForkScript game unit assumes. */
export const Level = LevelShape.check(Schema.makeFilter(levelIssues))
export type Level = typeof Level.Type

/** Decodes an untrusted level (a custom one from a link or the editor), failing with the first broken rule. */
export const decodeLevel = (input: unknown): Effect.Effect<Level, InvalidLevelError> =>
  Schema.decodeUnknownEffect(Level)(input).pipe(
    Effect.mapError((error) => new InvalidLevelError({ message: firstLine(error.message) }))
  )

/** Checks a level synchronously, for a pure `update`: the level, or the first broken rule. */
export const checkLevel = (input: unknown): Result.Result<Level, string> =>
  Result.mapError(Schema.decodeUnknownResult(Level)(input), (error) => firstLine(error.message))

const firstLine = (message: string) =>
  message
    .split("\n")
    .find((line) => line.trim() !== "")
    ?.trim() ?? message

/** The level as the ForkScript rules unit reads it: flat tiles, start, crates, switches, emitters and patrol routes. */
export const PreparedLevel = Schema.Struct({
  width: Schema.Int,
  tiles: Schema.String,
  start: Schema.Int,
  boxes: Schema.Array(Schema.Int),
  switches: Schema.Array(Schema.Int),
  emitters: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
  patrols: Schema.Array(Schema.Struct({ route: Schema.Array(Schema.Int), phase: Schema.Int })),
  maxTurns: Schema.Int,
})
export type PreparedLevel = typeof PreparedLevel.Type

const emitterStep = (tile: string, width: number): number | undefined =>
  tile === Tile.LaserEast
    ? 1
    : tile === Tile.LaserWest
      ? -1
      : tile === Tile.LaserNorth
        ? -width
        : tile === Tile.LaserSouth
          ? width
          : undefined

/** Patrol routes walk forwards, then back, without repeating either endpoint. */
export const patrolRoute = (path: ReadonlyArray<Coordinate>, width: number): ReadonlyArray<number> => {
  const route = path.map(([row, column]) => row * width + column)
  return [...route, ...route.slice(1, -1).reverse()]
}

/** Flattens a validated level into the guest's input. Pure: the same level always prepares to the same input. */
export const prepareLevel = (level: Level): PreparedLevel => {
  const width = level.grid[0]!.length
  const tiles = level.grid.join("")
  const where = (symbol: string) => Array.from(tiles).flatMap((tile, index) => (tile === symbol ? [index] : []))
  return {
    width,
    tiles: tiles.replace(/[@B]/g, Tile.Floor),
    start: tiles.indexOf(Tile.Player),
    boxes: where(Tile.Crate),
    switches: where(Tile.Switch),
    emitters: Array.from(tiles).flatMap((tile, index) => {
      const step = emitterStep(tile, width)
      return step === undefined ? [] : [[index, step] as const]
    }),
    patrols: (level.tracks ?? []).map(({ path, phase = 0 }) => ({ route: patrolRoute(path, width), phase })),
    maxTurns: level.maxTurns,
  }
}

const builtin = (level: {
  readonly id: string
  readonly name: string
  readonly par: number
  readonly maxTurns: number
  readonly grid: ReadonlyArray<string>
  readonly tracks?: ReadonlyArray<PatrolTrack>
}): Level => Schema.decodeSync(Level)(level)

/** The six built-in levels, each proven solvable at its par by the ForkScript Foresight search. */
export const BuiltinLevels: ReadonlyArray<Level> = [
  builtin({
    id: "first-step",
    name: "First Step",
    par: 5,
    maxTurns: 12,
    grid: ["#######", "#.@####", "#.B..##", "#>...##", "####G##", "#######"],
  }),
  builtin({
    id: "bridge-burn",
    name: "Bridge Burn",
    par: 9,
    maxTurns: 18,
    grid: ["#######", "####@##", "##.C.##", "##BC###", "#>...##", "####.G#", "#######"],
  }),
  builtin({
    id: "counterweight",
    name: "Counterweight",
    par: 10,
    maxTurns: 18,
    grid: ["#######", "####@##", "##...##", "##B..##", "#>S..##", "##.#D##", "##^G.##"],
  }),
  builtin({
    id: "crossfire",
    name: "Crossfire",
    par: 8,
    maxTurns: 18,
    grid: ["#####v##", "#.@##.##", "#.....##", "##B.B.##", "#>...C.#", "######G#"],
  }),
  builtin({
    id: "the-sentinel",
    name: "The Sentinel",
    par: 12,
    maxTurns: 18,
    grid: ["#######", "####@##", "##...##", "##B..##", "#>S..##", "####D##", "####.G#", "###..##"],
    tracks: [
      {
        path: [
          [7, 3],
          [7, 4],
          [6, 4],
        ],
        phase: 1,
      },
    ],
  }),
  builtin({
    id: "paradox-vault",
    name: "Paradox Vault",
    par: 16,
    maxTurns: 22,
    grid: ["#####v##", "#..@#.##", "#.....##", "#.B.BS##", "#>.S.C.#", "######D#", "#####G.#", "#####..#"],
    tracks: [
      {
        path: [
          [7, 5],
          [7, 6],
          [6, 6],
        ],
        phase: 1,
      },
    ],
  }),
]

/** The id custom levels play under. */
export const CustomLevelId: LevelId = LevelId.make("custom")

/** The built-in level with this id, if any. */
export const findBuiltin = (id: string): Level | undefined => BuiltinLevels.find((level) => level.id === id)

const sameLevel = (left: LevelShape, right: LevelShape): boolean =>
  JSON.stringify(Schema.encodeSync(LevelShape)(left)) === JSON.stringify(Schema.encodeSync(LevelShape)(right))

/**
 * Whether a level is one of the built-in levels, id and content both. A custom level that borrows a built-in id is
 * still custom: it never plays, seals or records a best under that level's name.
 */
export const isBuiltin = (level: LevelShape): boolean => {
  const builtin = findBuiltin(level.id)
  return builtin !== undefined && sameLevel(builtin, level)
}
