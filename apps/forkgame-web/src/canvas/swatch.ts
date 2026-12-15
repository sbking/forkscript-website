import { EmitterDirection } from "#domain/board"
import { Tile } from "#domain/level"

import { crate, pawn, sentinel } from "./entity-art.ts"
import { door, emitter, foundation, fracture, pit, plate, seal } from "./tile-art.ts"

export const paintSwatch = (canvas: HTMLCanvasElement, symbol: string) => {
  const g = canvas.getContext("2d")

  if (!g) {
    return
  }

  canvas.width = 100
  canvas.height = 100
  g.translate(50, 50)
  foundation(g, symbol, 17)

  if (symbol === Tile.Crate) {
    crate(g, false)
  }

  if (symbol === Tile.Player) {
    pawn(g, { facing: "S", time: 0, lift: 0, stretch: 1, scale: 1 })
  }

  if (symbol === Tile.Goal) {
    seal(g, 0)
  }

  if (symbol === Tile.Door) {
    door(g, 0, true)
  }

  if (symbol === Tile.Switch) {
    plate(g, false, 0)
  }

  if (symbol === Tile.Crumble) {
    fracture(g, 17, false)
  }

  if (symbol === Tile.Pit) {
    pit(g)
  }

  if (symbol === "patrol") {
    sentinel(g, [0, 1], 0, 0)
  }

  const direction = EmitterDirection.get(symbol)

  if (direction) {
    emitter(g, direction)
  }
}
