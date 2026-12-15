import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Option, Result, Schema } from "effect"

import { boardOfGuest, previewBoard } from "#domain/board"
import type { GuestBoard } from "#domain/game-state"
import { BuiltinLevels, checkLevel, decodeLevel, LevelSchema, prepareLevel } from "#domain/level"
import type { Level } from "#domain/level"
import { decodeCustomLevel, encodeCustomLevel } from "#domain/seal-token"

import { levelKeyOf, levelOfRoute, searchOfLevel } from "../src/routes.ts"
import { routeAt } from "./fixtures.ts"
import { required } from "./required.ts"

const { 0: first, 4: sentinel } = BuiltinLevels

const problem = (input: typeof LevelSchema.Encoded): string =>
  Result.match(checkLevel(input), { onFailure: (message) => message, onSuccess: () => "valid" })

describe("Level schema", () => {
  it("accepts the six built-in levels, with their ids and pars", () => {
    assert.deepStrictEqual(
      BuiltinLevels.map((level): [string, number | null] => [level.id, level.par]),
      [
        ["first-step", 5],
        ["bridge-burn", 9],
        ["counterweight", 10],
        ["crossfire", 8],
        ["the-sentinel", 12],
        ["paradox-vault", 16],
      ]
    )

    for (const level of BuiltinLevels) {
      assert.isTrue(Schema.is(LevelSchema)(level), level.id)
    }
  })

  it("rejects a grid that isn't a rectangle of 6–8 known tiles", () => {
    assert.strictEqual(problem({ ...first, grid: first.grid.slice(0, 5) }), "Expected a rectangular 6–8 tile grid")
    assert.strictEqual(
      problem({ ...first, grid: [...first.grid.slice(0, 5), "#####"] }),
      "Expected a rectangular 6–8 tile grid"
    )
    assert.strictEqual(
      problem({ ...first, grid: first.grid.map((row, index) => (index === 2 ? "#.B.Q##" : row)) }),
      "Expected a rectangular 6–8 tile grid"
    )
  })

  it("rejects a level without exactly one player and one goal", () => {
    assert.strictEqual(
      problem({ ...first, grid: first.grid.map((row) => row.replace("G", "#")) }),
      "Expected one player and one goal"
    )
    assert.strictEqual(
      problem({ ...first, grid: first.grid.map((row, index) => (index === 3 ? "#>.@.##" : row)) }),
      "Expected one player and one goal"
    )
  })

  it("rejects a turn limit outside 1–256", () => {
    assert.strictEqual(problem({ ...first, maxTurns: 0 }), "Expected 1–256 turns")
    assert.strictEqual(problem({ ...first, maxTurns: 300 }), "Expected 1–256 turns")
    assert.strictEqual(problem({ ...first, maxTurns: 1 }), "valid")
  })

  it("rejects patrols that cross walls, jump tiles or start outside their period", () => {
    const track = required(required(sentinel.tracks)[0])
    assert.strictEqual(
      problem({
        ...sentinel,
        tracks: [
          {
            path: [
              [0, 0],
              [0, 1],
            ],
          },
        ],
      }),
      "Invalid patrol track"
    )
    assert.strictEqual(
      problem({
        ...sentinel,
        tracks: [
          {
            path: [
              [7, 3],
              [6, 4],
            ],
          },
        ],
      }),
      "Invalid patrol track"
    )
    assert.strictEqual(problem({ ...sentinel, tracks: [{ ...track, phase: 4 }] }), "Invalid patrol period")
    assert.strictEqual(problem({ ...sentinel, tracks: [{ path: [[7, 3]] }] }), "Invalid patrol period")
    assert.strictEqual(problem({ ...sentinel, tracks: [{ ...track, phase: 3 }] }), "valid")
  })

  it("rejects an id that isn't a lowercase slug", () => {
    assert.match(problem({ ...first, id: "First Step" }), /lowercase level id/u)
  })

  it.effect("decodes an untrusted level into a typed failure", () =>
    Effect.gen(function* verifyDecodesAnUntrustedLevelIntoATypedFailure() {
      const error = yield* Effect.flip(decodeLevel({ ...first, maxTurns: -1 }))
      assert.strictEqual(error._tag, "InvalidLevelError")
      assert.strictEqual(error.message, "Expected 1–256 turns")
      assert.deepStrictEqual(yield* decodeLevel(first), first)
    })
  )
})

describe("Level preparation", () => {
  it("flattens a level into the guest's input", () => {
    const prepared = prepareLevel(first)
    assert.strictEqual(prepared.width, 7)
    assert.strictEqual(prepared.start, 9)
    assert.deepStrictEqual(prepared.boxes, [16])
    assert.deepStrictEqual(prepared.emitters, [[22, 1]])
    assert.notInclude(prepared.tiles, "@")
    assert.notInclude(prepared.tiles, "B")
    assert.strictEqual(prepared.maxTurns, 12)
  })

  it("walks patrol routes forwards then back, starting at their phase", () => {
    const prepared = prepareLevel(sentinel)
    assert.deepStrictEqual(prepared.patrols, [{ route: [52, 53, 46, 53], phase: 1 }])
    const preview = previewBoard(sentinel)
    assert.deepStrictEqual(preview.sentinels, [53])
    assert.deepStrictEqual(preview.crates, [23])
    assert.strictEqual(preview.player, 11)
  })
})

describe("Level links", () => {
  it("round-trips a custom level through its link parameter", () => {
    const custom: Level = Schema.decodeSync(LevelSchema)({ ...first, id: "custom", name: "Custom", par: null })
    const param = encodeCustomLevel(custom)
    assert.match(param, /^[A-Za-z0-9_-]+$/u)
    assert.deepStrictEqual(Option.getOrThrow(decodeCustomLevel(param)), custom)
    assert.isTrue(Option.isNone(decodeCustomLevel("not-a-level")))
  })

  it("names levels in routes by id, and custom levels by their encoding", () => {
    assert.strictEqual(levelOfRoute(routeAt("/")).id, "first-step")
    assert.strictEqual(levelOfRoute(routeAt("/?level=crossfire")).id, "crossfire")
    assert.strictEqual(levelOfRoute(routeAt("/?level=nope")).id, "first-step")
    const custom: Level = Schema.decodeSync(LevelSchema)({ ...first, id: "custom", name: "Custom", par: 5 })
    const search = searchOfLevel(custom)
    assert.deepStrictEqual(levelOfRoute(routeAt(`/editor?custom=${search.custom}`)), custom)
    assert.deepStrictEqual(searchOfLevel(first), { level: "first-step" })
    assert.notStrictEqual(levelKeyOf(custom), levelKeyOf(first))
  })
})

const builtinAt = (index: number): Level => required(BuiltinLevels[index % BuiltinLevels.length])

const AnyIndex = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))

const tilesOf = (level: Level, symbol: string) =>
  level.grid.flatMap((row, r) => row.split("").flatMap((tile, c) => (tile === symbol ? [[r, c] as const] : [])))

const paint = (level: Level, [row, column]: readonly [number, number], symbol: string) =>
  level.grid.map((line, r) => (r === row ? line.slice(0, column) + symbol + line.slice(column + 1) : line))

describe("Level schema properties: one broken constraint, one named problem", () => {
  it.prop("the turn limit alone decides validity", [AnyIndex, Schema.Int], ([index, maxTurns]) => {
    const level = builtinAt(index)
    assert.strictEqual(
      problem({ ...level, maxTurns }),
      maxTurns >= 1 && maxTurns <= 256 ? "valid" : "Expected 1–256 turns"
    )
  })

  it.prop(
    "an unknown tile, a short row, or a missing row breaks the rectangle",
    [AnyIndex, AnyIndex, Schema.Literals(["Q", "?", " ", "x"])],
    ([index, at, symbol]) => {
      const level = builtinAt(index)
      const row = at % level.grid.length
      const column = at % required(level.grid[0]).length
      assert.strictEqual(
        problem({ ...level, grid: paint(level, [row, column], symbol) }),
        "Expected a rectangular 6–8 tile grid"
      )
      const short = level.grid.map((line, r) => (r === row ? line.slice(1) : line))
      assert.strictEqual(problem({ ...level, grid: short }), "Expected a rectangular 6–8 tile grid")

      if (level.grid.length === 6) {
        assert.strictEqual(
          problem({ ...level, grid: level.grid.toSpliced(row, 1) }),
          "Expected a rectangular 6–8 tile grid"
        )
      }
    }
  )

  it.prop("a second player or a second goal on any floor tile is refused", [AnyIndex, AnyIndex], ([index, at]) => {
    const level = builtinAt(index)
    const floors = tilesOf(level, ".")
    const floor = required(floors[at % floors.length])

    for (const symbol of ["@", "G"]) {
      assert.strictEqual(problem({ ...level, grid: paint(level, floor, symbol) }), "Expected one player and one goal")
    }
  })

  it.prop("a patrol phase outside its period is refused, and one inside it is kept", [Schema.Int], ([phase]) => {
    const sentinelTrack = required(required(sentinel.tracks)[0])
    const period = 2 * (sentinelTrack.path.length - 1)
    assert.strictEqual(
      problem({ ...sentinel, tracks: [{ ...sentinelTrack, phase }] }),
      phase >= 0 && phase < period ? "valid" : "Invalid patrol period"
    )
  })

  it.prop("a patrol step onto a wall is refused", [AnyIndex], ([at]) => {
    const walls = tilesOf(sentinel, "#")
    const wall = required(walls[at % walls.length])
    const [row, column] = wall
    const neighbour: readonly [number, number] = row > 0 ? [row - 1, column] : [row + 1, column]
    assert.strictEqual(problem({ ...sentinel, tracks: [{ path: [neighbour, wall] }] }), "Invalid patrol track")
  })
})

describe("Boards the rules report", () => {
  const prepared = prepareLevel(first)
  const opening = previewBoard(first)

  const guest: GuestBoard = {
    player: opening.player,
    crates: opening.crates,
    pits: [],
    doorsOpen: opening.doorsOpen,
    beams: opening.beams,
    sentinels: opening.sentinels,
    phases: opening.phases,
    turn: 0,
    turnsLeft: first.maxTurns,
  }

  const rows = first.grid.length

  it.effect("lays the level's terrain under a board, one row per level row, with pits as X", () =>
    Effect.gen(function* verifyLaysTheLevelSTerrainUnderABoardOneRowPerLeve() {
      const pit = prepared.width + 1
      const board = yield* boardOfGuest(prepared, { ...guest, pits: [pit] })
      assert.strictEqual(board.grid.length, rows)
      assert.isTrue(board.grid.every((row) => row.length === prepared.width))
      assert.strictEqual(required(board.grid[1])[1], "X")
      assert.strictEqual(board.grid.join("").length, prepared.tiles.length)
    })
  )

  it.effect("rejects a tile off the level instead of growing the grid", () =>
    Effect.gen(function* verifyRejectsATileOffTheLevelInsteadOfGrowingTheGr() {
      const size = prepared.tiles.length

      for (const pit of [size, size + 40, 10_000, -1]) {
        const exit = yield* Effect.exit(boardOfGuest(prepared, { ...guest, pits: [pit] }))
        assert.isTrue(Exit.isFailure(exit), String(pit))
        const error = yield* Effect.flip(boardOfGuest(prepared, { ...guest, pits: [pit] }))
        assert.strictEqual(error._tag, "GameVmError")
        assert.include(error.message, `pit at tile ${pit}`)
      }

      for (const off of [{ player: size }, { crates: [size + 1] }, { beams: [size * 2] }, { sentinels: [-3] }]) {
        const error = yield* Effect.flip(boardOfGuest(prepared, { ...guest, ...off }))
        assert.strictEqual(error._tag, "GameVmError", JSON.stringify(off))
      }

      assert.strictEqual((yield* boardOfGuest(prepared, guest)).grid.length, rows)
    })
  )
})
