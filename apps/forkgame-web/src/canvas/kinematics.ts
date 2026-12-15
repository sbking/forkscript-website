import { EmitterDirection, MoveDelta } from "#domain/board"
import type { BoardState, Move } from "#domain/game-state"
import { Tile } from "#domain/level"
import { Motion } from "#domain/motion"
import type { StageScene } from "#domain/stage"

import type { Position } from "./effects-art.ts"
import type { PawnPose } from "./entity-art.ts"
import { clamp, mix } from "./palette.ts"
import type { Point } from "./palette.ts"

const easeOut = (t: number) => 1 - (1 - t) ** 3

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

const arc = (t: number) => Math.sin(Math.PI * clamp(t))

const between = (from: Point, to: Point, t: number): Point => [mix(from[0], to[0], t), mix(from[1], to[1], t)]

const lunge = (t: number) => {
  if (t < Motion.lungeImpactMs) {
    return easeOut(t / Motion.lungeImpactMs)
  }

  return (1 - clamp((t - Motion.lungeImpactMs) / (Motion.lungeMs - Motion.lungeImpactMs))) ** 2
}

export const playerPose = (scene: StageScene, position: Position, facing: Move, elapsed: number, time: number) => {
  const { board, cue, reason, status } = scene
  const from = cue.from?.player ?? board.player
  const moved = from !== board.player
  const step = cue.kind === "step"
  const wait = cue.move === "WAIT"
  const bump = step && !moved && !wait
  const duration = step ? Motion.stepMs : Motion.snapMs
  const t = clamp(elapsed / duration)
  const [x, y] = between(position(from), position(board.player), easeOut(t))
  const [dx, dy] = MoveDelta[facing]
  const force = bump ? lunge(elapsed) : 0
  const breath = wait ? arc(elapsed / (2 * Motion.waitBreathMs)) : 0
  const hop = step && moved ? arc(t) : 0
  const contact = elapsed - (moved ? Motion.terminalMovedMs : Motion.terminalStillMs)
  const death = status === "dead" ? easeInOut(clamp(contact / 320)) : 0
  const terminal = reason === "pit" ? 0.08 : 0.72

  const pose: PawnPose = {
    facing,
    lift: 5 * hop + 1.9 * breath,
    stretch: 1 + 0.075 * hop + 0.051 * breath + 0.009 * Math.sin(time / 530) - 0.085 * force,
    scale: mix(1, terminal, death),
    time,
  }

  return { x: x + dx * force * 12, y: y + dy * force * 12, pose, contact, death, force }
}

export const cratePosition = (scene: StageScene, tile: number, position: Position, elapsed: number): Point => {
  const { board, cue } = scene
  const { from } = cue
  const destination = position(tile)

  if (from === null) {
    return destination
  }

  const [dx, dy] = MoveDelta[cue.move ?? "WAIT"]

  if (from.crates.includes(tile)) {
    if (from.player === board.player && board.player + dy * board.width + dx === tile) {
      const kick = arc((elapsed - Motion.crateNudgeDelayMs) / Motion.crateNudgeMs) * 2.9

      return [destination[0] + dx * kick, destination[1] + dy * kick]
    }

    return destination
  }

  const moved = board.crates.filter((id) => !from.crates.includes(id))
  const origin = from.crates.filter((id) => !board.crates.includes(id))[moved.indexOf(tile)]
  const duration = cue.kind === "step" ? Motion.pushMs : Motion.snapMs

  return between(position(origin ?? tile), destination, easeOut(clamp(elapsed / duration)))
}

export const sentinelPosition = (
  scene: StageScene,
  tile: number,
  index: number,
  route: readonly number[],
  position: Position,
  elapsed: number
) => {
  const { board, cue } = scene
  const from = cue.from?.sentinels[index] ?? tile
  const next = route[((board.phases[index] ?? 0) + 1) % route.length] ?? tile
  const target = position(tile)
  const start = position(from)
  const future = position(next)
  const duration = cue.kind === "step" ? Motion.sentinelMs : Motion.snapMs
  const t = clamp(elapsed / duration)

  const heading: Point =
    t < 0.9 && from !== tile
      ? [target[0] - start[0], target[1] - start[1]]
      : [future[0] - target[0], future[1] - target[1]]

  const [x, y] = between(start, target, easeInOut(t))

  return { x, y, heading }
}

export const doorOpening = ({ board, cue }: StageScene, elapsed: number) => {
  if (!cue.from || board.doorsOpen === cue.from.doorsOpen) {
    return Number(board.doorsOpen)
  }

  const step = cue.kind === "step"
  const t = step ? (elapsed - Motion.doorDelayMs) / Motion.doorMs : elapsed / Motion.snapDoorMs
  const opening = easeInOut(clamp(t))

  return board.doorsOpen ? opening : 1 - opening
}

const obstruction = (board: BoardState, origin: number, [dx, dy]: Point) => {
  let column = (origin % board.width) + dx
  let row = Math.floor(origin / board.width) + dy
  let length = 50

  while (column >= 0 && row >= 0 && column < board.width && row < board.grid.length) {
    const tile = row * board.width + column
    const symbol = board.grid[row]?.[column]

    if (board.crates.includes(tile)) {
      return { length: length + 10, stop: "crate" }
    }

    if (symbol === Tile.Door && !board.doorsOpen) {
      return { length: length + 20, stop: "door" }
    }

    if (!board.beams.includes(tile)) {
      return { length, stop: "wall" }
    }

    column += dx
    row += dy
    length += 100
  }

  return { length, stop: "edge" }
}

export const beamSegments = (scene: StageScene, elapsed: number) => {
  const { board, cue } = scene
  const [dx, dy] = MoveDelta[cue.move ?? "WAIT"]

  return board.grid
    .join("")
    .split("")
    .flatMap((symbol, origin) => {
      const direction = EmitterDirection.get(symbol)

      if (!direction) {
        return []
      }

      const next = obstruction(board, origin, direction)
      const previous = cue.from ? obstruction(cue.from, origin, direction) : next
      const axial = dx * direction[0] + dy * direction[1] !== 0
      const portal = previous.stop === "door" || next.stop === "door"
      const delay = Motion.beamCutDelayMs + (portal ? Motion.beamDoorDelayMs : 0)
      const t = axial ? elapsed / Motion.pushMs : (elapsed - delay) / Motion.beamCutMs
      const length = mix(previous.length, next.length, easeOut(clamp(t)))
      const cut = previous.length > next.length ? elapsed - delay : -1

      return [{ origin, direction, length, impact: next.stop !== "edge", cut }]
    })
}
