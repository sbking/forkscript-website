import { Option } from "effect"

import { EmitterDirection, MoveDelta } from "#domain/board"
import type { Move } from "#domain/game-state"
import { patrolRoute, Tile } from "#domain/level"
import { Motion } from "#domain/motion"
import type { StageScene } from "#domain/stage"

import { casing, falloff, inside, rim } from "./casing.ts"
import type { Aperture } from "./casing.ts"
import { futures, laser, rails, sparks, sweep } from "./effects-art.ts"
import type { Position } from "./effects-art.ts"
import { crate, pawn, sentinel } from "./entity-art.ts"
import { beamSegments, cratePosition, doorOpening, playerPose, sentinelPosition } from "./kinematics.ts"
import { at, box, clamp, glow, mark, ring, stroke } from "./palette.ts"
import type { G } from "./palette.ts"
import { door, emitter, foundation, fracture, pit, plate, recess, seal } from "./tile-art.ts"

export interface TileHit {
  readonly c: number
  readonly r: number
  readonly tile: number
}

export interface BoardRenderer {
  readonly render: (scene: StageScene, hover: number, now: number) => void
  readonly tileAt: (clientX: number, clientY: number) => TileHit | undefined
  readonly resize: () => void
}

interface Camera {
  readonly aperture: Aperture
  readonly scale: number
  readonly offsetX: number
  readonly offsetY: number
  readonly columns: number
  readonly rows: number
  readonly position: Position
}

const fit = (canvas: HTMLCanvasElement, { board, editing }: StageScene): Camera => {
  const columns = board.width
  const rows = board.grid.length

  const extent = board.grid
    .join("")
    .split("")
    .flatMap((symbol, i) => (symbol === Tile.Wall && !editing ? [] : [i]))

  const cols = extent.map((id) => id % columns)
  const lines = extent.map((id) => Math.floor(id / columns))
  const left = Math.min(...cols)
  const top = Math.min(...lines)
  const lip = editing ? 2 : 12
  const w = (Math.max(...cols) + 1 - left) * 100 + lip * 2
  const h = (Math.max(...lines) + 1 - top) * 100 + lip * 2
  const aperture = { x: left * 100 - lip, y: top * 100 - lip, w, h }
  const margin = rim + 12
  const scale = Math.min(canvas.width / (w + 2 * margin), canvas.height / (h + 2 * margin + 8))
  const offsetX = Math.round(canvas.width / 2 - (aperture.x + w / 2) * scale)
  const offsetY = Math.round(canvas.height / 2 - (aperture.y + h / 2 + 4) * scale)
  const position: Position = (tile) => [(tile % columns) * 100 + 50, Math.floor(tile / columns) * 100 + 50]

  return { aperture, scale, offsetX, offsetY, columns, rows, position }
}

const transform = (g: G, camera: Camera) => {
  const { scale, offsetX, offsetY } = camera
  g.setTransform(scale, 0, 0, scale, offsetX, offsetY)
}

const context = (canvas: HTMLCanvasElement) => Option.getOrThrow(Option.fromNullishOr(canvas.getContext("2d")))

const stonework = (canvas: HTMLCanvasElement, scene: StageScene, camera: Camera) => {
  const slab = canvas.ownerDocument.createElement("canvas")
  slab.width = canvas.width
  slab.height = canvas.height
  const g = context(slab)
  const { board, level } = scene
  const { aperture, position } = camera

  const solid = (r: number, c: number) => {
    const tile = board.grid[r]?.[c] ?? Tile.Wall

    return tile === Tile.Wall || EmitterDirection.get(tile) !== undefined
  }

  transform(g, camera)
  casing(g, aperture)
  inside(g, aperture)

  for (const [r, row] of board.grid.entries()) {
    for (let c = 0; c < row.length; c += 1) {
      const symbol = row.charAt(c)
      at(g, c * 100 + 50, r * 100 + 50, () => {
        foundation(g, symbol, r * board.width + c)

        if (!solid(r, c)) {
          recess(g, solid(r - 1, c), solid(r, c - 1))
        }
      })
    }
  }

  falloff(g, aperture)

  for (const { path } of level.tracks ?? []) {
    rails(
      g,
      path.map(([r, c]) => r * board.width + c),
      position
    )
  }

  return slab
}

const floorMechanisms = (g: G, scene: StageScene, camera: Camera, time: number, elapsed: number) => {
  const { board, cue } = scene
  const open = doorOpening(scene, elapsed)
  const tiles = board.grid.join("")

  for (let id = 0; id < tiles.length; id += 1) {
    const symbol = tiles.charAt(id)

    if (symbol === Tile.Floor || symbol === Tile.Wall) {
      continue
    }

    const [x, y] = camera.position(id)
    const occupied = board.player === id || board.crates.includes(id)
    at(g, x, y, () => {
      const direction = EmitterDirection.get(symbol)

      if (direction) {
        emitter(g, direction)
      }

      if (symbol === Tile.Goal) {
        seal(g, time)
      }

      if (symbol === Tile.Switch) {
        const before = cue.from?.crates.includes(id) === true || cue.from?.player === id
        const onset = board.crates.includes(id) ? Motion.pushSettleMs : Motion.stepContactMs
        const delay = occupied ? onset : Motion.plateReleaseMs
        plate(g, elapsed < delay ? before : occupied, time)
      }

      if (symbol === Tile.Door) {
        const horizontal = tiles[id - 1] === Tile.Wall || tiles[id + 1] === Tile.Wall
        door(g, open, horizontal)
      }

      if (symbol === Tile.Crumble) {
        fracture(g, id, occupied)
      }

      if (symbol === Tile.Pit) {
        const fresh = cue.kind === "step" && cue.from?.pits.includes(id) === false
        const age = elapsed - Motion.crumbleDelayMs

        if (fresh && age < 0) {
          foundation(g, Tile.Crumble, id)
          fracture(g, id, true)

          return
        }

        pit(g)

        if (fresh) {
          sparks(g, 0, 0, age, 28, false, "#ca9d68")
        }
      }
    })
  }
}

const drawPatrols = (g: G, scene: StageScene, position: Position, elapsed: number, time: number, contact: number) => {
  const { board, level, reason } = scene

  for (const [index, tile] of board.sentinels.entries()) {
    const path = level.tracks?.[index]?.path ?? []
    const route = patrolRoute(path, board.width)
    const sprite = sentinelPosition(scene, tile, index, route, position, elapsed)
    const bite = tile === board.player && reason === "sentinel" ? clamp(contact / Motion.sentinelClampMs) : 0
    at(g, sprite.x, sprite.y, () => {
      sentinel(g, sprite.heading, time, bite)
    })
  }
}

const actors = (g: G, scene: StageScene, camera: Camera, facing: Move, elapsed: number, time: number) => {
  const { board, cue, reason, status } = scene
  const { position } = camera
  const player = playerPose(scene, position, facing, elapsed, time)
  const { x, y, contact, death, pose } = player
  const [dx, dy] = MoveDelta[facing]
  const terrain = board.grid.join("")

  for (const tile of board.crates) {
    const [cx, cy] = cratePosition(scene, tile, position, elapsed)
    at(g, cx, cy, () => {
      crate(g, terrain[tile] === Tile.Switch)
    })
  }

  if (cue.move !== null && cue.from && cue.move !== "WAIT") {
    if (cue.from.player === board.player) {
      sparks(g, x + dx * 38, y + dy * 38, elapsed - Motion.lungeImpactMs, 8, false, "#e9c48b")
    } else if (cue.from.crates.includes(board.player)) {
      sparks(g, x + dx * 47, y + dy * 47, elapsed - Motion.pushSettleMs, 7, false, "#cca170")
    }
  }

  if (cue.move === "WAIT" && elapsed < Motion.waitRingMs) {
    const progress = elapsed / Motion.waitRingMs
    ring(g, x, y, 29 + 20 * progress, "#ffdc91", 2 * (1 - progress))
  }

  if (status === "win") {
    sparks(g, x, y, contact, 32, false, "#8dffd4")
  }

  if (status === "dead" && reason !== "pit") {
    sparks(g, x, y, contact, 24, false, "#f86d59")
  }

  if (board.player >= 0) {
    at(g, x, y, () => {
      g.globalAlpha = 1 - death * 0.64
      pawn(g, pose)
    })
  }

  drawPatrols(g, scene, position, elapsed, time, contact)

  if (death > 0 && reason !== "sentinel") {
    at(g, x, y, () => {
      glow(g, 0, 0, 27, "#df00285c")
      mark(g, "M-10 -10 L10 10 M-10 10 L10 -10", null, "#2a070c", 7)
      mark(g, "M-10 -10 L10 10 M-10 10 L10 -10", null, "#ff8391", 3.5)
    })
  }
}

export const createBoardRenderer = (g: G): BoardRenderer => {
  const { canvas } = g
  let camera: Camera | undefined
  let slab: HTMLCanvasElement | undefined
  let key = ""
  let sequence = -1
  let start = 0
  let facing: Move = "S"

  const resize = () => {
    const { width, height } = canvas.getBoundingClientRect()
    const density = Math.min(globalThis.devicePixelRatio ?? 1, 3)
    canvas.width = Math.round(Math.max(1, width) * density)
    canvas.height = Math.round(Math.max(1, height) * density)
    slab = undefined
  }

  const tileAt = (clientX: number, clientY: number): TileHit | undefined => {
    if (!camera) {
      return undefined
    }

    const rect = canvas.getBoundingClientRect()
    const { columns, rows, scale, offsetX, offsetY } = camera
    const c = Math.floor((((clientX - rect.left) * canvas.width) / rect.width - offsetX) / scale / 100)
    const r = Math.floor((((clientY - rect.top) * canvas.height) / rect.height - offsetY) / scale / 100)

    if (c < 0 || r < 0 || c >= columns || r >= rows) {
      return undefined
    }

    return { c, r, tile: r * columns + c }
  }

  const render = (scene: StageScene, hover: number, time: number) => {
    const { board, cue, level, editing } = scene
    const next = `${editing}:${board.grid.join("/")}:${level.tracks?.map((track) => track.path.join("-")).join("/")}`

    if (!slab || !camera || key !== next) {
      camera = fit(canvas, scene)
      slab = stonework(canvas, scene, camera)
      key = next
    }

    if (sequence !== cue.seq) {
      start = time
      sequence = cue.seq

      if (cue.kind === "snap") {
        facing = "S"
      }

      if (cue.move !== null && cue.move !== "WAIT") {
        facing = cue.move
      }
    }

    const elapsed = cue.kind === "snap" ? Number.POSITIVE_INFINITY : time - start
    const { aperture, position } = camera
    g.clearRect(0, 0, canvas.width, canvas.height)
    g.drawImage(slab, 0, 0)
    g.save()
    transform(g, camera)
    inside(g, aperture)
    floorMechanisms(g, scene, camera, time, elapsed)

    if (hover >= 0) {
      const [x, y] = position(hover)
      box(g, x - 47, y - 47, 94, 94, 4, "#fee0a01c")
      stroke(g, "#ffe0a9bd", 1.9)
    }

    for (const beam of beamSegments(scene, elapsed)) {
      const [x, y] = position(beam.origin)
      at(g, x, y, () => {
        laser(g, beam.direction, beam.length, time, beam.impact, beam.cut)
      })
    }

    actors(g, scene, camera, facing, elapsed, time)

    if (scene.softlock) {
      const [x, y] = position(board.player)
      g.setLineDash([6, 6])
      ring(g, x, y, 45, "#ffbb54", 2)
      g.setLineDash([])
    }

    futures(g, scene.ghosts, scene.insight, position, time)

    if (cue.kind === "rewind" || cue.kind === "forward") {
      at(g, aperture.x, aperture.y, () => {
        sweep(g, aperture.w, aperture.h, elapsed, cue.kind === "forward")
      })
    }

    g.restore()
  }

  resize()

  return { render, resize, tileAt }
}
