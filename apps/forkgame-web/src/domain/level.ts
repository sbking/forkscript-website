import { Effect, Result, Schema } from "effect"

import { InvalidLevelError } from "./game-state.ts"

export const LevelIdSchema = Schema.String.check(
  Schema.makeFilter((id: string) => /^[a-z0-9][a-z0-9-]{0,39}$/u.test(id) || "Expected a lowercase level id")
).pipe(Schema.brand("LevelId"))

export type LevelId = typeof LevelIdSchema.Type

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

export const TileSymbolSchema = Schema.Literals([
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

export type TileSymbol = typeof TileSymbolSchema.Type

const PatrolWalkableTiles: ReadonlySet<string> = new Set([Tile.Floor, Tile.Crumble, Tile.Switch, Tile.Goal])

const tilePattern = /^[#.GBSD<>^vCX@]+$/u

export const CoordinateSchema = Schema.Tuple([Schema.Int, Schema.Int])

export type Coordinate = typeof CoordinateSchema.Type

export const PatrolTrackSchema = Schema.Struct({
  path: Schema.Array(CoordinateSchema),
  phase: Schema.optionalKey(Schema.Int),
})

export type PatrolTrack = typeof PatrolTrackSchema.Type

const levelFields = {
  id: LevelIdSchema,
  name: Schema.String,
  par: Schema.NullOr(Schema.Int),
  maxTurns: Schema.Int,
  grid: Schema.Array(Schema.String),
  tracks: Schema.optionalKey(Schema.Array(PatrolTrackSchema)),
}

const patrolIssue = (grid: readonly string[], tracks: readonly PatrolTrack[]): string | undefined => {
  for (const { path, phase = 0 } of tracks) {
    if (path.length < 2 || path.length > 64 || phase < 0 || phase >= 2 * (path.length - 1)) {
      return "Invalid patrol period"
    }

    for (const [index, [row, column]] of path.entries()) {
      const tile = grid[row]?.[column]
      const previous = path[index - 1]

      if (
        tile === undefined ||
        !PatrolWalkableTiles.has(tile) ||
        (previous !== undefined && Math.abs(row - previous[0]) + Math.abs(column - previous[1]) !== 1)
      ) {
        return "Invalid patrol track"
      }
    }
  }

  return undefined
}

const levelIssues = (level: {
  readonly maxTurns: number
  readonly grid: readonly string[]
  readonly tracks?: readonly PatrolTrack[]
}): string | undefined => {
  const { grid, maxTurns } = level
  const width = grid[0]?.length ?? 0

  if (
    grid.length < 6 ||
    grid.length > 8 ||
    width < 6 ||
    width > 8 ||
    !grid.every((row) => row.length === width && tilePattern.test(row))
  ) {
    return "Expected a rectangular 6–8 tile grid"
  }

  const tiles = grid.join("")

  if (tiles.split(Tile.Player).length !== 2 || tiles.split(Tile.Goal).length !== 2) {
    return "Expected one player and one goal"
  }

  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1 || maxTurns > 256) {
    return "Expected 1–256 turns"
  }

  return patrolIssue(grid, level.tracks ?? [])
}

export const LevelDraftSchema = Schema.Struct(levelFields)

export type LevelDraft = typeof LevelDraftSchema.Type

export const LevelSchema = LevelDraftSchema.check(Schema.makeFilter(levelIssues))

export type Level = typeof LevelSchema.Type

export const decodeLevel = (input: typeof LevelDraftSchema.Encoded): Effect.Effect<Level, InvalidLevelError> =>
  Schema.decodeEffect(LevelSchema)(input).pipe(
    Effect.mapError((issue) => new InvalidLevelError({ message: firstLine(issue.message) }))
  )

export const checkLevel = (input: typeof LevelDraftSchema.Encoded): Result.Result<Level, string> =>
  Result.mapError(Schema.decodeResult(LevelSchema)(input), (issue) => firstLine(issue.message))

const firstLine = (message: string) =>
  message
    .split("\n")
    .find((line) => line.trim() !== "")
    ?.trim() ?? message

export const PreparedLevelSchema = Schema.Struct({
  width: Schema.Int,
  tiles: Schema.String,
  start: Schema.Int,
  boxes: Schema.Array(Schema.Int),
  switches: Schema.Array(Schema.Int),
  emitters: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
  patrols: Schema.Array(Schema.Struct({ route: Schema.Array(Schema.Int), phase: Schema.Int })),
  maxTurns: Schema.Int,
})

export type PreparedLevel = typeof PreparedLevelSchema.Type

const emitterStep = (tile: string, width: number) => {
  if (tile === Tile.LaserEast) {
    return 1
  }

  if (tile === Tile.LaserWest) {
    return -1
  }

  if (tile === Tile.LaserNorth) {
    return -width
  }

  return tile === Tile.LaserSouth ? width : undefined
}

export const patrolRoute = (path: readonly Coordinate[], width: number): readonly number[] => {
  const route = path.map(([row, column]) => row * width + column)

  return [...route, ...route.slice(1, -1).toReversed()]
}

export const prepareLevel = (level: Level): PreparedLevel => {
  const width = level.grid[0]?.length ?? 0
  const tiles = level.grid.join("")
  const where = (symbol: string) => tiles.split("").flatMap((tile, index) => (tile === symbol ? [index] : []))

  return {
    width,
    tiles: tiles.replaceAll(/[@B]/gu, Tile.Floor),
    start: tiles.indexOf(Tile.Player),
    boxes: where(Tile.Crate),
    switches: where(Tile.Switch),
    emitters: tiles.split("").flatMap((tile, index) => {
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
  readonly grid: readonly string[]
  readonly tracks?: readonly PatrolTrack[]
}): Level => Schema.decodeSync(LevelSchema)(level)

export const BuiltinLevels = [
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
] as const satisfies readonly Level[]

export const CustomLevelId: LevelId = LevelIdSchema.make("custom")

export const findBuiltin = (id: string): Level | undefined => BuiltinLevels.find((level) => level.id === id)

const sameLevel = (left: LevelDraft, right: LevelDraft): boolean =>
  JSON.stringify(Schema.encodeSync(LevelDraftSchema)(left)) ===
  JSON.stringify(Schema.encodeSync(LevelDraftSchema)(right))

export const isBuiltin = (level: LevelDraft): boolean => {
  const original = findBuiltin(level.id)

  return original !== undefined && sameLevel(original, level)
}

const objectives = new Map(
  Object.entries({
    "first-step": "Slide the iron crate south to block the ruby beam, then step onto the emerald vault seal.",
    "bridge-burn":
      "Cracked flagstones collapse into pits behind you — position the crate to shield the beam without stranding your exit.",
    counterweight:
      "Rest the crate on the brass pressure plate to unlatch the vault door while staying clear of both beams.",
    crossfire: "Use both crates to break the intersecting beams and cross the crumbling stone to the emerald seal.",
    "the-sentinel":
      "Hold the pressure plate to open the door, then time your steps — or press Space to wait — past the clockwork sentinel.",
    "paradox-vault":
      "Weigh down both pressure plates to unlock the vault, break the crossfire, and slip past the patrolling sentinel.",
  })
)

export const levelObjective = (level: Level): string =>
  (isBuiltin(level) ? objectives.get(level.id) : undefined) ??
  "Reach the emerald vault seal within the turn limit while avoiding ruby beams, pits, and sentinels."
