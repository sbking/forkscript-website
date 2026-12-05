import type { CableId, InputJackId, JackId, OutputJackId, PatchWiring } from "#domain/patchbay"
import { cablesOf, isCompatibleConnection } from "#domain/patchbay"

export interface Point2D {
  readonly x: number
  readonly y: number
}

export interface VerletNode {
  x: number
  y: number
  px: number
  py: number
}

export interface VerletRope {
  readonly id: CableId
  readonly nodes: VerletNode[]
  restLength: number
  initialized: boolean
}

export interface CableDragState {
  readonly cableId: CableId
  readonly from: OutputJackId
  readonly pointerX: number
  readonly pointerY: number
  readonly hoveredTarget: InputJackId | null
}

const nodeCount = 22

const gravity = 1580

const damping = 0.945

const constraintIterations = 14

export const createRope = (id: CableId): VerletRope => ({
  id,
  nodes: Array.from({ length: nodeCount }, () => ({ x: 0, y: 0, px: 0, py: 0 })),
  restLength: 10,
  initialized: false,
})

const seedRope = (rope: VerletRope, start: Point2D, end: Point2D, slack: number): void => {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const dist = Math.hypot(dx, dy)
  const totalLen = Math.max(dist * 1.15 + slack, 108)
  rope.restLength = totalLen / (rope.nodes.length - 1)
  const sag = Math.min(115, Math.max(38, slack + dist * 0.2))

  for (let i = 0; i < rope.nodes.length; i += 1) {
    const t = i / (rope.nodes.length - 1)
    const parabola = 4 * t * (1 - t)
    const x = start.x + dx * t
    const y = start.y + dy * t + sag * parabola
    const node = rope.nodes[i]

    if (node !== undefined) {
      node.x = x
      node.y = y
      node.px = x
      node.py = y
    }
  }

  rope.initialized = true
}

const solveRopeConstraints = (rope: VerletRope, start: Point2D, end: Point2D, floorY: number): void => {
  for (let iter = 0; iter < constraintIterations; iter += 1) {
    const [first] = rope.nodes
    const last = rope.nodes.at(-1)

    if (first !== undefined) {
      first.x = start.x
      first.y = start.y
    }

    if (last !== undefined) {
      last.x = end.x
      last.y = end.y
    }

    for (let i = 0; i < rope.nodes.length - 1; i += 1) {
      const a = rope.nodes[i]
      const b = rope.nodes[i + 1]

      if (a === undefined || b === undefined) {
        continue
      }

      const sx = b.x - a.x
      const sy = b.y - a.y
      const current = Math.hypot(sx, sy) || 0.0001
      const diff = (current - rope.restLength) / current

      if (i === 0) {
        b.x -= sx * diff
        b.y -= sy * diff
      } else if (i === rope.nodes.length - 2) {
        a.x += sx * diff
        a.y += sy * diff
      } else {
        a.x += sx * diff * 0.5
        a.y += sy * diff * 0.5
        b.x -= sx * diff * 0.5
        b.y -= sy * diff * 0.5
      }
    }

    for (let i = 1; i < rope.nodes.length - 1; i += 1) {
      const node = rope.nodes[i]

      if (node !== undefined && node.y > floorY) {
        node.y = floorY
      }
    }
  }
}

export const stepRope = (
  rope: VerletRope,
  start: Point2D,
  end: Point2D,
  dtSec: number,
  slack: number,
  floorY: number
): void => {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const dist = Math.hypot(dx, dy)
  const targetSeg = Math.max(dist * 1.14 + slack, 104) / (rope.nodes.length - 1)

  if (!rope.initialized) {
    seedRope(rope, start, end, slack)

    return
  }

  rope.restLength += (targetSeg - rope.restLength) * 0.25
  const clampedDt = Math.min(0.033, Math.max(0.004, dtSec))
  const gStep = gravity * clampedDt * clampedDt

  for (let i = 1; i < rope.nodes.length - 1; i += 1) {
    const node = rope.nodes[i]

    if (node === undefined) {
      continue
    }

    const vx = (node.x - node.px) * damping
    const vy = (node.y - node.py) * damping
    node.px = node.x
    node.py = node.y
    node.x += vx
    node.y += vy + gStep
  }

  solveRopeConstraints(rope, start, end, floorY)
}

export const impulseRope = (rope: VerletRope, strength: number): void => {
  for (let i = 2; i < rope.nodes.length - 2; i += 1) {
    const node = rope.nodes[i]

    if (node !== undefined) {
      const weight = Math.sin((i / (rope.nodes.length - 1)) * Math.PI)
      node.py -= strength * weight
    }
  }
}

interface CablePalette {
  readonly core: string
  readonly dark: string
  readonly light: string
  readonly weaveDark: string
  readonly weaveLight: string
  readonly plugBody: string
  readonly plugRim: string
}

const cablePalettes: Readonly<Record<CableId, CablePalette>> = {
  orange: {
    core: "#e87226",
    dark: "#8f3708",
    light: "#ffb472",
    weaveDark: "rgba(92, 30, 4, 0.44)",
    weaveLight: "rgba(255, 224, 186, 0.36)",
    plugBody: "#df681e",
    plugRim: "#ffbe84",
  },
  cyan: {
    core: "#22b8d4",
    dark: "#0a5a6e",
    light: "#9ef2ff",
    weaveDark: "rgba(8, 56, 72, 0.42)",
    weaveLight: "rgba(210, 250, 255, 0.38)",
    plugBody: "#1eaec9",
    plugRim: "#a6f4ff",
  },
}

const traceSpline = (ctx: CanvasRenderingContext2D, nodes: readonly VerletNode[], ox: number, oy: number): void => {
  const [first] = nodes

  if (first === undefined) {
    return
  }

  ctx.beginPath()
  ctx.moveTo(first.x + ox, first.y + oy)

  for (let i = 1; i < nodes.length - 1; i += 1) {
    const curr = nodes[i]
    const next = nodes[i + 1]

    if (curr === undefined || next === undefined) {
      continue
    }

    const mx = (curr.x + next.x) * 0.5 + ox
    const my = (curr.y + next.y) * 0.5 + oy
    ctx.quadraticCurveTo(curr.x + ox, curr.y + oy, mx, my)
  }

  const last = nodes.at(-1)

  if (last !== undefined) {
    ctx.lineTo(last.x + ox, last.y + oy)
  }
}

const drawBraidedCable = (ctx: CanvasRenderingContext2D, rope: VerletRope, palette: CablePalette): void => {
  const { nodes } = rope

  if (nodes.length < 3) {
    return
  }

  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  ctx.shadowColor = "rgba(0, 0, 0, 0.46)"
  ctx.shadowBlur = 14
  ctx.shadowOffsetX = 4
  ctx.shadowOffsetY = 12
  ctx.strokeStyle = "rgba(0, 0, 0, 0.28)"
  ctx.lineWidth = 9.5
  traceSpline(ctx, nodes, 2, 7)
  ctx.stroke()

  ctx.shadowColor = "transparent"
  ctx.shadowBlur = 0
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = 0

  ctx.strokeStyle = palette.dark
  ctx.lineWidth = 10.2
  traceSpline(ctx, nodes, 0, 0)
  ctx.stroke()

  ctx.strokeStyle = palette.core
  ctx.lineWidth = 8.4
  traceSpline(ctx, nodes, 0, -0.5)
  ctx.stroke()

  ctx.strokeStyle = palette.light
  ctx.lineWidth = 2.4
  traceSpline(ctx, nodes, -0.6, -2.1)
  ctx.stroke()

  for (let i = 1; i < nodes.length - 1; i += 1) {
    const prev = nodes[i - 1]
    const curr = nodes[i]
    const next = nodes[i + 1]

    if (prev === undefined || curr === undefined || next === undefined) {
      continue
    }

    const tx = next.x - prev.x
    const ty = next.y - prev.y
    const len = Math.hypot(tx, ty) || 1
    const nx = -ty / len
    const ny = tx / len
    const ux = tx / len
    const uy = ty / len

    for (let s = -1; s <= 1; s += 1) {
      const bx = curr.x + ux * s * 4.5
      const by = curr.y + uy * s * 4.5
      ctx.strokeStyle = (i + s) % 2 === 0 ? palette.weaveDark : palette.weaveLight
      ctx.lineWidth = 1.25
      ctx.beginPath()
      ctx.moveTo(bx - nx * 3.4 - ux * 1.8, by - ny * 3.4 - uy * 1.8)
      ctx.lineTo(bx + nx * 3.4 + ux * 1.8, by + ny * 3.4 + uy * 1.8)
      ctx.stroke()
    }
  }

  ctx.restore()
}

const drawPlugCap = (
  ctx: CanvasRenderingContext2D,
  center: Point2D,
  palette: CablePalette,
  dragging: boolean
): void => {
  ctx.save()

  ctx.shadowColor = "rgba(0, 0, 0, 0.55)"
  ctx.shadowBlur = dragging ? 16 : 8
  ctx.shadowOffsetY = dragging ? 9 : 4

  const outer = ctx.createRadialGradient(center.x - 3, center.y - 3, 1, center.x, center.y, 11.5)
  outer.addColorStop(0, palette.plugRim)
  outer.addColorStop(0.5, palette.plugBody)
  outer.addColorStop(1, palette.dark)

  ctx.fillStyle = outer
  ctx.beginPath()
  ctx.arc(center.x, center.y, dragging ? 12 : 10.2, 0, Math.PI * 2)
  ctx.fill()

  ctx.shadowColor = "transparent"
  ctx.strokeStyle = "rgba(255, 255, 255, 0.35)"
  ctx.lineWidth = 1.1
  ctx.stroke()

  ctx.fillStyle = "rgba(18, 22, 26, 0.82)"
  ctx.beginPath()
  ctx.arc(center.x, center.y, 3.6, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
}

const drawTargetRing = (
  ctx: CanvasRenderingContext2D,
  center: Point2D,
  hovered: boolean,
  clock: number,
  color: string
): void => {
  const pulse = 1 + 0.14 * Math.sin(clock * 0.01)
  const radius = (hovered ? 21 : 17.5) * pulse

  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = hovered ? 2.8 : 1.9
  ctx.globalAlpha = hovered ? 0.96 : 0.7
  ctx.beginPath()
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2)
  ctx.stroke()

  if (hovered) {
    ctx.fillStyle = color
    ctx.globalAlpha = 0.2
    ctx.beginPath()
    ctx.arc(center.x, center.y, radius, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()
}

export interface CableStageScene {
  readonly wiring: PatchWiring
  readonly jacks: ReadonlyMap<JackId, Point2D>
  readonly drag: CableDragState | null
  readonly selectedOutput: OutputJackId | null
  readonly clock: number
  readonly width: number
  readonly height: number
}

const cableEndPoint = (
  cableId: CableId,
  to: InputJackId | null,
  jacks: ReadonlyMap<JackId, Point2D>,
  drag: CableDragState | null
): Point2D | undefined => {
  if (drag !== null && drag.cableId === cableId) {
    return { x: drag.pointerX, y: drag.pointerY }
  }

  return to === null ? undefined : jacks.get(to)
}

export const renderCableStage = (
  ctx: CanvasRenderingContext2D,
  ropes: ReadonlyMap<CableId, VerletRope>,
  scene: CableStageScene,
  dtSec: number
): void => {
  ctx.clearRect(0, 0, scene.width, scene.height)

  const activeOutput = scene.drag?.from ?? scene.selectedOutput

  if (activeOutput !== null) {
    const ringColor = activeOutput === "code-out" ? "#ff9248" : "#3ce2ff"
    const inputs: readonly InputJackId[] = ["cap-in", "branch-in", "mc-in", "single-in"]

    for (const input of inputs) {
      if (!isCompatibleConnection(activeOutput, input)) {
        continue
      }

      const pos = scene.jacks.get(input)

      if (pos !== undefined) {
        drawTargetRing(ctx, pos, scene.drag?.hoveredTarget === input, scene.clock, ringColor)
      }
    }
  }

  const floorY = Math.max(120, scene.height - 8)

  for (const cable of cablesOf(scene.wiring)) {
    const rope = ropes.get(cable.id)
    const fromPos = scene.jacks.get(cable.from)

    if (rope === undefined || fromPos === undefined) {
      continue
    }

    const isDraggingThis = scene.drag !== null && scene.drag.cableId === cable.id
    const toPos = cableEndPoint(cable.id, cable.to, scene.jacks, scene.drag)

    if (toPos === undefined) {
      rope.initialized = false
      continue
    }

    const slack = cable.id === "orange" ? 16 : 20
    stepRope(rope, fromPos, toPos, dtSec, slack, floorY)

    const palette = cablePalettes[cable.id]
    drawBraidedCable(ctx, rope, palette)
    drawPlugCap(ctx, fromPos, palette, false)
    drawPlugCap(ctx, toPos, palette, isDraggingThis)
  }
}
