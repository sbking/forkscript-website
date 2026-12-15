import type { GhostOutcome, GhostTrail } from "#domain/game-state"
import { Motion } from "#domain/motion"

import { at, box, clamp, disk, glow, line, linear, mark, noise, ring, stroke, tau } from "./palette.ts"
import type { G, Point } from "./palette.ts"

export type Position = (tile: number) => Point

export const rails = (g: G, path: readonly number[], position: Position) => {
  g.save()
  g.lineJoin = "round"
  g.lineCap = "round"
  g.beginPath()

  for (const [i, tile] of path.entries()) {
    const [x, y] = position(tile)

    if (i === 0) {
      g.moveTo(x, y)
    } else {
      g.lineTo(x, y)
    }
  }

  stroke(g, "#858077", 13)
  stroke(g, "#18181b", 11)
  stroke(g, "#585456", 5)
  g.setLineDash([2, 6])
  stroke(g, "#b79362", 5)
  g.restore()

  for (const tile of path) {
    const [x, y] = position(tile)
    disk(g, x, y, 8, "#12151b")
    ring(g, x, y, 6, "#ab976a", 1.8)
    disk(g, x, y, 2, "#ffb66d")
  }
}

export const sparks = (g: G, x: number, y: number, time: number, count: number, continuous: boolean, tint: string) => {
  if (time < 0 || (!continuous && time > 530)) {
    return
  }

  g.save()

  for (let i = 0; i < count; i += 1) {
    const seed = 17.64 * i + x * 0.9
    const age = time / (245 + noise(seed + 1) * 280) + (continuous ? noise(seed + 4) : 0)

    if (!continuous && age > 1) {
      continue
    }

    const t = age % 1
    const a = continuous ? Math.PI / 2 + noise(seed + 2) * Math.PI : tau * noise(seed + 2)
    const radius = (9 + noise(seed + 3) * 36) * t
    const dx = Math.cos(a) * radius
    const dy = Math.sin(a) * radius
    g.globalAlpha = 1 - t * t
    line(g, x + dx, y + dy + t * t * 5, x + dx * 0.81, y + dy * 0.81 + t * t * 5, tint, 1.1 + noise(seed))
  }

  g.restore()
}

export const laser = (g: G, direction: Point, length: number, time: number, impact: boolean, cut: number) => {
  at(
    g,
    0,
    0,
    () => {
      const shoulder = linear(g, 0, -21, 0, 21, "#ff0a3d00", "#fb0a3032", "#ff082ad4", "#fb0a3032", "#ff0a3d00")
      box(g, 43, -21, length - 43, 42, 0, shoulder)
      line(g, 43, 0, length, 0, "#ac0023", 8.5)
      line(g, 43, 0, length, 0, "#fe103b", 6.8)
      line(g, 43, 0, length, 0, "#ff6d86", 4)
      line(g, 43, 0, length, 0, "#ffeced", 2 + 0.36 * Math.sin(time / 119))
      glow(g, 43, 0, 15, "#ffadadbd")

      if (impact) {
        glow(g, length, 0, 26, "#ff173bda")
        glow(g, length, 0, 10, "#ffe3caff")
        sparks(g, length, 0, time, 7, true, "#ff805c")
        sparks(g, length, 0, cut, 13, false, "#ffbf81")
        disk(g, length, 0, 2.6, "#fff5ca")
      }

      for (let i = 0; i < Math.floor(length / 25); i += 1) {
        const t = (time / 1900 + noise(i)) % 1
        const x = 43 + noise(i * 17) * (length - 43)
        const y = (t - 0.5) * 40
        disk(g, x, y, 1.2 * Math.sin(t * Math.PI), "#ff858a8b")
      }
    },
    Math.atan2(direction[1], direction[0])
  )
}

const endpoint = (g: G, outcome: GhostOutcome, time: number) => {
  if (outcome === "win") {
    glow(g, 0, 0, 36, "#2bffb360")
    ring(g, 0, 0, 23 + 1.3 * Math.sin(time / 280), "#07382d", 5)
    ring(g, 0, 0, 23 + 1.3 * Math.sin(time / 280), "#80ffbe", 2.4)

    return
  }

  if (outcome === "dead" || outcome === "timeout") {
    glow(g, 0, 0, 23, "#ff002c94")
    disk(g, 0, 0, 12, "#310b1a")
    ring(g, 0, 0, 12, "#ff687c", 1.6)
    mark(g, "M-6 -6 L6 6 M-6 6 L6 -6", null, "#ff7986", 3.6)

    return
  }

  disk(g, 0, 0, 7, "#101a29")
  ring(g, 0, 0, 5, "#d5e8fa", 1.7)
  disk(g, 0, 0, 2.2, "#c4e9fd")
}

const pathSegment = (g: G, from: Point, to: Point, time: number, route: boolean, start = 0, end = 0) => {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const length = Math.hypot(dx, dy)

  if (length === 0) {
    return
  }

  at(
    g,
    from[0],
    from[1],
    () => {
      g.lineCap = "round"
      g.lineJoin = "round"
      line(g, start, 0, length - end, 0, "#08101dd9", route ? 10 : 6)

      if (route) {
        line(g, start, 0, length - end, 0, "#169b79", 6)
        line(g, start, 0, length - end, 0, "#8dffce", 3.5)
      } else {
        g.setLineDash([6, 7])
        g.lineDashOffset = -(time / 48) % 13
        line(g, start, 0, length - end, 0, "#c7e9ffcf", 2.5)
        g.setLineDash([])
      }

      at(g, length * 0.51, 0, () => {
        if (!route) {
          g.scale(0.67, 0.67)
        }

        mark(g, "M -6 -8 L4 0 L-6 8", null, "#09161e", 8)
        mark(g, "M -6 -8 L4 0 L-6 8", null, route ? "#b4ffe2" : "#c6e7fa", 4)
      })
    },
    Math.atan2(dy, dx)
  )
}

const drawGhost = (
  g: G,
  trail: readonly number[],
  outcome: GhostOutcome,
  links: Set<string>,
  position: Position,
  time: number
) => {
  const [start] = trail
  const last = trail.at(-1)

  for (const [i, tile] of trail.entries()) {
    const previous = trail[i - 1]

    if (previous === undefined || previous === tile) {
      continue
    }

    const key = `${Math.min(previous, tile)}/${Math.max(previous, tile)}`

    if (links.has(key)) {
      continue
    }

    links.add(key)
    pathSegment(
      g,
      position(previous),
      position(tile),
      time,
      false,
      previous === start ? 33 : 0,
      tile === start || (outcome === "win" && tile === last) ? 24 : 0
    )
  }
}

const drawRoute = (g: G, path: readonly number[], position: Position, time: number) => {
  for (const [i, tile] of path.entries()) {
    const previous = path[i - 1]

    if (previous === undefined) {
      continue
    }

    if (tile === previous) {
      const [x, y] = position(tile)
      ring(g, x, y, 16, "#090d12", 6)
      ring(g, x, y, 16, "#75ffd3", 3)

      continue
    }

    pathSegment(g, position(previous), position(tile), time, true, i === 1 ? 36 : 0, i === path.length - 1 ? 23 : 0)
  }
}

export const futures = (
  g: G,
  ghosts: readonly GhostTrail[] | null,
  path: readonly number[] | null,
  position: Position,
  time: number
) => {
  const links = new Set<string>()
  const ends = new Map<number, GhostOutcome>()
  const routeTiles = new Set(path)
  const start = ghosts?.[0]?.trail[0]

  for (const { trail, outcome } of ghosts ?? []) {
    const last = trail.at(-1)

    if (last !== undefined && last !== start && (!ends.has(last) || outcome === "dead" || outcome === "win")) {
      ends.set(last, outcome)
    }

    drawGhost(g, trail, outcome, links, position, time)
  }

  if (path !== null) {
    drawRoute(g, path, position, time)
  }

  const finish = path?.at(-1)

  if (finish !== undefined) {
    ends.set(finish, "win")
  }

  for (const [tile, outcome] of ends) {
    if (routeTiles.has(tile) && outcome !== "win") {
      continue
    }

    const [x, y] = position(tile)
    at(g, x, y, () => {
      endpoint(g, outcome, time)
    })
  }
}

export const sweep = (g: G, width: number, height: number, time: number, forward: boolean) => {
  const amount = clamp(time / Motion.sweepMs)

  if (amount >= 1) {
    return
  }

  const x = (width + 140) * (forward ? amount : 1 - amount) - 70
  box(g, x - 70, 0, 140, height, 0, linear(g, x - 70, 0, x + 70, 0, "#ffd28200", "#ffda9528", "#ffd28200"))
  line(g, x, 0, x, height, "#ffe3af5c", 1.5)
}
