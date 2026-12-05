/**
 * The high-DPI Canvas2D renderer for Forkgame boards.
 *
 * It draws exactly what the VM reported (the terrain grid with the player, crates, beams, sentinels and doors over
 * it) and only adds motion between two reported boards. It never decides a rule. Time is the stage's clock, which
 * the stage advances from animation frames, so every tween, particle and pulse runs on one timeline.
 */
import { EmitterDirection, MoveDelta, pressedSwitches } from "../domain/Board.ts"
import type { BoardState, DeathReason, GhostTrail, Move, Outcome } from "../domain/GameState.ts"
import { type LevelShape, patrolRoute } from "../domain/Level.ts"
import { Motion } from "../domain/Motion.ts"
import type { StageScene } from "../domain/Stage.ts"

type G = CanvasRenderingContext2D
type Vec = readonly [number, number]

const TAU = Math.PI * 2

const K = {
  slabTop: "#272b31",
  slabBot: "#1c1f24",
  trench: "#0c0e10",
  floorA: "#5b5750",
  floorB: "#4c4842",
  sandA: "#84796a",
  sandB: "#6d6355",
  brassHi: "#f6dd9c",
  brassA: "#ddb868",
  brassB: "#b58a3b",
  brassLo: "#7c5c25",
  brassDeep: "#4a3512",
  copper: "#cc7438",
  copperHi: "#ffb26e",
  copperLo: "#6a391b",
  verm: "#ff4d2e",
  emerald: "#37d6a0",
  gold: "#f0cf7a",
  ivoryLo: "#cdc4b0",
  amber: "#f2a23a",
  crimson: "#ff3b4a",
} as const

const GhostColor: Readonly<Record<GhostTrail["outcome"], string>> = {
  win: "#4dffb8",
  dead: "#ff3b4a",
  timeout: "#f2a23a",
  live: "#a9c1e6",
  frontier: "#c4b5ff",
}

type Ease = (t: number) => number
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const easeOut: Ease = (t) => 1 - (1 - t) ** 3
const easeIn: Ease = (t) => t * t * t
const easeInOut: Ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
const easeBack: Ease = (t) => 1 + 2.3 * (t - 1) ** 3 + 1.3 * (t - 1) ** 2
const rnd = (seed: number) => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

interface Tween {
  readonly from: number
  readonly to: number
  readonly t0: number
  readonly dur: number
  readonly ease: Ease
}
const tween = (from: number, to: number, t0: number, dur: number, ease: Ease = easeOut): Tween => ({
  from,
  to,
  t0,
  dur,
  ease,
})
const still = (v: number): Tween => ({ from: v, to: v, t0: 0, dur: 0, ease: easeOut })
const tv = (tw: Tween, now: number) =>
  now >= tw.t0 + tw.dur ? tw.to : now <= tw.t0 ? tw.from : lerp(tw.from, tw.to, tw.ease((now - tw.t0) / tw.dur))

function rr(g: G, x: number, y: number, w: number, h: number, radius: number) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2))
  g.beginPath()
  g.moveTo(x + r, y)
  g.lineTo(x + w - r, y)
  g.quadraticCurveTo(x + w, y, x + w, y + r)
  g.lineTo(x + w, y + h - r)
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  g.lineTo(x + r, y + h)
  g.quadraticCurveTo(x, y + h, x, y + h - r)
  g.lineTo(x, y + r)
  g.quadraticCurveTo(x, y, x + r, y)
  g.closePath()
}

// ---------------------------------------------------------------- tile art (shared by board and palette swatches)

function drawFloor(g: G, x: number, y: number, T: number, seed: number, sandy: boolean) {
  g.fillStyle = K.trench
  g.fillRect(x, y, T, T)
  const i = Math.max(1, T * 0.025)
  const r = T * 0.07
  const fill = g.createLinearGradient(0, y, 0, y + T)
  fill.addColorStop(0, sandy ? K.sandA : K.floorA)
  fill.addColorStop(1, sandy ? K.sandB : K.floorB)
  g.fillStyle = fill
  rr(g, x + i, y + i, T - 2 * i, T - 2 * i, r)
  g.fill()
  for (let n = 0; n < 18; n++) {
    g.fillStyle = n % 2 ? "rgba(255,255,255,.055)" : "rgba(0,0,0,.1)"
    g.fillRect(
      x + i + 2 + rnd(seed * 31 + n) * (T - 2 * i - 6),
      y + i + 2 + rnd(seed * 17 + n * 3.1) * (T - 2 * i - 6),
      1.2,
      1.2
    )
  }
  g.fillStyle = "rgba(255,255,255,.1)"
  g.fillRect(x + i + r, y + i, T - 2 * i - 2 * r, 1)
  g.fillStyle = "rgba(0,0,0,.25)"
  g.fillRect(x + i + r, y + T - i - 1, T - 2 * i - 2 * r, 1)
}

function drawWall(g: G, x: number, y: number, T: number) {
  g.fillStyle = "rgba(255,255,255,.022)"
  rr(g, x + 1.5, y + 1.5, T - 3, T - 3, T * 0.05)
  g.fill()
  g.fillStyle = "rgba(255,255,255,.05)"
  g.fillRect(x + 4, y + 1.5, T - 8, 1)
  g.fillStyle = "rgba(0,0,0,.3)"
  g.fillRect(x + 4, y + T - 2.5, T - 8, 1)
}

function drawEmitterBody(g: G, x: number, y: number, T: number, d: Vec) {
  g.save()
  g.translate(x + T / 2, y + T / 2)
  g.rotate(Math.atan2(d[1], d[0]))
  const b = T * 0.33
  const body = g.createLinearGradient(0, -b, 0, b)
  body.addColorStop(0, "#444a53")
  body.addColorStop(1, "#2a2e35")
  g.fillStyle = "rgba(0,0,0,.4)"
  rr(g, -b - 1, -b + 2, 2 * b + 2, 2 * b + 2, T * 0.09)
  g.fill()
  g.fillStyle = body
  rr(g, -b, -b, 2 * b, 2 * b, T * 0.08)
  g.fill()
  g.strokeStyle = "rgba(255,255,255,.14)"
  g.lineWidth = 1
  rr(g, -b + 0.5, -b + 0.5, 2 * b - 1, 2 * b - 1, T * 0.08)
  g.stroke()
  for (let i = -2; i <= 2; i++) {
    g.fillStyle = "rgba(0,0,0,.45)"
    g.fillRect(-b + T * 0.07, i * T * 0.095 - 1, T * 0.2, 2)
  }
  g.fillStyle = "#17191d"
  rr(g, b - T * 0.05, -T * 0.12, T * 0.22, T * 0.24, T * 0.03)
  g.fill()
  g.fillStyle = "#6a2416"
  g.beginPath()
  g.arc(T * 0.43, 0, T * 0.065, 0, TAU)
  g.fill()
  g.restore()
}

function drawSwitch(g: G, x: number, y: number, T: number, pressed: boolean, now: number) {
  const cx = x + T / 2
  const cy = y + T / 2
  const pulse = 0.5 + 0.5 * Math.sin(now * 0.004 + x)
  g.fillStyle = "#17191c"
  g.beginPath()
  g.arc(cx, cy, T * 0.36, 0, TAU)
  g.fill()
  g.strokeStyle = "rgba(0,0,0,.5)"
  g.lineWidth = 1
  g.stroke()
  const ring = g.createLinearGradient(cx - T * 0.3, cy - T * 0.3, cx + T * 0.3, cy + T * 0.3)
  ring.addColorStop(0, pressed ? "#ffc98f" : K.copperHi)
  ring.addColorStop(0.5, K.copper)
  ring.addColorStop(1, K.copperLo)
  g.strokeStyle = ring
  g.lineWidth = T * 0.07
  g.beginPath()
  g.arc(cx, cy, T * 0.285, 0, TAU)
  g.stroke()
  for (let i = 0; i < 4; i++) {
    const a = (i * TAU) / 4 + TAU / 8
    g.fillStyle = "#17191c"
    g.beginPath()
    g.arc(cx + Math.cos(a) * T * 0.285, cy + Math.sin(a) * T * 0.285, T * 0.02, 0, TAU)
    g.fill()
  }
  g.save()
  g.globalCompositeOperation = "lighter"
  const glow = g.createRadialGradient(cx, cy, 0, cx, cy, T * (pressed ? 0.62 : 0.4))
  const a = pressed ? 0.75 : 0.22 + pulse * 0.16
  glow.addColorStop(0, `rgba(255,150,70,${a})`)
  glow.addColorStop(0.45, `rgba(255,110,40,${a * 0.42})`)
  glow.addColorStop(1, "rgba(255,90,30,0)")
  g.fillStyle = glow
  g.beginPath()
  g.arc(cx, cy, T * 0.62, 0, TAU)
  g.fill()
  g.restore()
  const plate = g.createRadialGradient(cx - T * 0.04, cy - T * 0.05, 0, cx, cy, T * 0.2)
  if (pressed) {
    plate.addColorStop(0, "#fff0d2")
    plate.addColorStop(1, "#ff9a4a")
  } else {
    plate.addColorStop(0, "#a85a2a")
    plate.addColorStop(1, "#5b2f15")
  }
  g.fillStyle = plate
  g.beginPath()
  g.arc(cx, cy + (pressed ? T * 0.012 : 0), T * (pressed ? 0.185 : 0.2), 0, TAU)
  g.fill()
  g.strokeStyle = pressed ? "rgba(255,240,200,.7)" : "rgba(255,170,110,.35)"
  g.lineWidth = 1
  g.stroke()
}

function drawGoal(g: G, x: number, y: number, T: number, now: number) {
  const cx = x + T / 2
  const cy = y + T / 2
  const pulse = 0.5 + 0.5 * Math.sin(now * 0.003)
  const pad = g.createLinearGradient(0, y, 0, y + T)
  pad.addColorStop(0, "#12614b")
  pad.addColorStop(1, "#0b3d31")
  g.fillStyle = "#07231c"
  rr(g, x + T * 0.07, y + T * 0.07, T * 0.86, T * 0.86, T * 0.1)
  g.fill()
  g.fillStyle = pad
  rr(g, x + T * 0.1, y + T * 0.1, T * 0.8, T * 0.8, T * 0.08)
  g.fill()
  g.strokeStyle = "rgba(240,207,122,.55)"
  g.lineWidth = Math.max(1, T * 0.02)
  rr(g, x + T * 0.1, y + T * 0.1, T * 0.8, T * 0.8, T * 0.08)
  g.stroke()
  g.save()
  g.globalCompositeOperation = "lighter"
  const glow = g.createRadialGradient(cx, cy, 0, cx, cy, T * 0.78)
  glow.addColorStop(0, `rgba(90,255,190,${0.5 + pulse * 0.25})`)
  glow.addColorStop(0.5, `rgba(55,214,160,${0.16 + pulse * 0.1})`)
  glow.addColorStop(1, "rgba(55,214,160,0)")
  g.fillStyle = glow
  g.beginPath()
  g.arc(cx, cy, T * 0.78, 0, TAU)
  g.fill()
  g.restore()
  g.save()
  g.translate(cx, cy)
  g.rotate(now * 0.0005)
  g.strokeStyle = K.gold
  g.lineWidth = Math.max(1.5, T * 0.035)
  const d = T * 0.25
  g.beginPath()
  g.moveTo(0, -d)
  g.lineTo(d, 0)
  g.lineTo(0, d)
  g.lineTo(-d, 0)
  g.closePath()
  g.stroke()
  g.rotate(-now * 0.0011)
  const e = T * (0.1 + pulse * 0.015)
  const core = g.createLinearGradient(0, -e, 0, e)
  core.addColorStop(0, "#eafff6")
  core.addColorStop(1, "#58f0b8")
  g.fillStyle = core
  g.beginPath()
  g.moveTo(0, -e)
  g.lineTo(e, 0)
  g.lineTo(0, e)
  g.lineTo(-e, 0)
  g.closePath()
  g.fill()
  g.restore()
  for (let i = 0; i < 4; i++) {
    const a = now * 0.0009 + (i * TAU) / 4
    const r = T * (0.33 + 0.03 * Math.sin(now * 0.002 + i))
    g.fillStyle = `rgba(255,236,170,${0.5 + 0.4 * Math.sin(now * 0.005 + i * 2)})`
    g.fillRect(cx + Math.cos(a) * r - 1, cy + Math.sin(a) * r - 1, 2, 2)
  }
}

const SHARDS: ReadonlyArray<ReadonlyArray<Vec>> = (() => {
  const P: ReadonlyArray<Vec> = [
    [0, 0],
    [0.42, 0],
    [0.78, 0],
    [1, 0],
    [1, 0.36],
    [1, 0.72],
    [1, 1],
    [0.6, 1],
    [0.24, 1],
    [0, 1],
    [0, 0.62],
    [0, 0.3],
  ]
  const A: Vec = [0.36, 0.34]
  const B: Vec = [0.66, 0.3]
  const C: Vec = [0.56, 0.6]
  const D: Vec = [0.28, 0.68]
  return [
    [P[0]!, P[1]!, A, P[11]!],
    [P[1]!, P[2]!, B, A],
    [P[2]!, P[3]!, P[4]!, B],
    [P[4]!, P[5]!, C, B],
    [P[5]!, P[6]!, P[7]!, C],
    [P[7]!, P[8]!, D, C],
    [P[8]!, P[9]!, P[10]!, D],
    [P[10]!, P[11]!, A, D],
    [A, B, C, D],
  ]
})()

function shardPoint([u0, v0]: Vec, x: number, y: number, T: number, seed: number): Vec {
  const u = seed & 1 ? 1 - u0 : u0
  const v = seed & 2 ? 1 - v0 : v0
  const i = T * 0.04
  return [x + i + u * (T - 2 * i), y + i + v * (T - 2 * i)]
}

function drawCrumble(g: G, x: number, y: number, T: number, seed: number, stress: boolean, now: number) {
  const jitter = stress ? Math.sin(now * 0.05) * T * 0.006 : 0
  g.save()
  g.translate(jitter, 0)
  g.lineJoin = "round"
  for (const shard of SHARDS) {
    g.beginPath()
    shard.forEach((p, i) => {
      const [px, py] = shardPoint(p, x, y, T, seed)
      if (i) g.lineTo(px, py)
      else g.moveTo(px, py)
    })
    g.closePath()
    g.strokeStyle = "rgba(20,14,8,.78)"
    g.lineWidth = Math.max(1.2, T * 0.028)
    g.stroke()
    g.save()
    g.translate(0.8, 0.8)
    g.strokeStyle = "rgba(255,240,215,.12)"
    g.lineWidth = 1
    g.stroke()
    g.restore()
  }
  if (stress) {
    g.globalCompositeOperation = "lighter"
    g.fillStyle = `rgba(242,162,58,${0.07 + 0.05 * Math.sin(now * 0.012)})`
    g.fillRect(x + T * 0.04, y + T * 0.04, T * 0.92, T * 0.92)
  }
  g.restore()
}

function drawPit(g: G, x: number, y: number, T: number, seed: number, alpha = 1) {
  g.save()
  g.globalAlpha = alpha
  const n = 7
  const pts: Array<Vec> = []
  const i = T * 0.07
  const s = T - 2 * i
  for (let side = 0; side < 4; side++) {
    for (let k = 0; k < n; k++) {
      const t = k / n
      const j = (rnd(seed * 13 + side * 7 + k) - 0.5) * T * 0.07
      if (side === 0) pts.push([x + i + t * s, y + i + j])
      if (side === 1) pts.push([x + i + s + j, y + i + t * s])
      if (side === 2) pts.push([x + i + s - t * s, y + i + s + j])
      if (side === 3) pts.push([x + i + j, y + i + s - t * s])
    }
  }
  g.beginPath()
  pts.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py)))
  g.closePath()
  g.fillStyle = "#050607"
  g.fill()
  g.save()
  g.clip()
  const wall = g.createLinearGradient(0, y, 0, y + T * 0.5)
  wall.addColorStop(0, "#2a2620")
  wall.addColorStop(0.35, "#14120f")
  wall.addColorStop(1, "rgba(5,6,7,0)")
  g.fillStyle = wall
  g.fillRect(x, y, T, T * 0.5)
  const sideShade = g.createLinearGradient(x, 0, x + T * 0.3, 0)
  sideShade.addColorStop(0, "rgba(34,30,25,.9)")
  sideShade.addColorStop(1, "rgba(5,6,7,0)")
  g.fillStyle = sideShade
  g.fillRect(x, y, T * 0.3, T)
  g.restore()
  g.strokeStyle = "rgba(0,0,0,.85)"
  g.lineWidth = Math.max(1, T * 0.02)
  g.stroke()
  g.restore()
}

function drawDoor(g: G, x: number, y: number, T: number, open: number, horiz: boolean) {
  g.save()
  g.translate(x + T / 2, y + T / 2)
  if (!horiz) g.rotate(Math.PI / 2)
  const h = T * 0.8
  const jamb = T * 0.09
  const half = T / 2
  const travel = half - jamb
  const lw = jamb + travel * (1 - open)
  // threshold
  g.save()
  g.beginPath()
  g.rect(-half + jamb, -h / 2, T - 2 * jamb, h)
  g.clip()
  g.fillStyle = "#1a1c1f"
  g.fillRect(-half, -h / 2, T, h)
  for (let i = -8; i < 9; i++) {
    g.fillStyle = i % 2 ? "rgba(242,162,58,.3)" : "rgba(0,0,0,.25)"
    g.beginPath()
    g.moveTo(i * T * 0.12, -h / 2)
    g.lineTo(i * T * 0.12 + T * 0.12, -h / 2)
    g.lineTo(i * T * 0.12 + T * 0.12 - h * 0.25, -h / 2 + h * 0.13)
    g.lineTo(i * T * 0.12 - h * 0.25, -h / 2 + h * 0.13)
    g.closePath()
    g.fill()
    g.beginPath()
    g.moveTo(i * T * 0.12, h / 2)
    g.lineTo(i * T * 0.12 + T * 0.12, h / 2)
    g.lineTo(i * T * 0.12 + T * 0.12 + h * 0.25, h / 2 - h * 0.13)
    g.lineTo(i * T * 0.12 + h * 0.25, h / 2 - h * 0.13)
    g.closePath()
    g.fill()
  }
  g.restore()
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -half : half - lw
    const seam = side < 0 ? -half + lw : half - lw
    g.save()
    g.fillStyle = "rgba(0,0,0,.4)"
    g.fillRect(x0, -h / 2 + T * 0.05, lw, h)
    g.beginPath()
    g.rect(x0, -h / 2, lw, h)
    g.clip()
    const steel = g.createLinearGradient(0, -h / 2, 0, h / 2)
    steel.addColorStop(0, "#7a828d")
    steel.addColorStop(0.5, "#59606b")
    steel.addColorStop(1, "#383d45")
    g.fillStyle = steel
    g.fillRect(x0, -h / 2, lw, h)
    g.fillStyle = "rgba(255,255,255,.2)"
    g.fillRect(x0, -h / 2, lw, 1.5)
    g.fillStyle = "rgba(0,0,0,.35)"
    g.fillRect(x0, h / 2 - 2, lw, 2)
    // hazard band along the leading edge
    const bw = T * 0.075
    const bx = side < 0 ? seam - bw : seam
    g.save()
    g.beginPath()
    g.rect(bx, -h / 2, bw, h)
    g.clip()
    g.fillStyle = "#1b1c1e"
    g.fillRect(bx, -h / 2, bw, h)
    g.fillStyle = K.amber
    for (let k = -4; k < 12; k++) {
      g.beginPath()
      const yy = -h / 2 + k * T * 0.11
      g.moveTo(bx, yy)
      g.lineTo(bx + bw, yy - bw)
      g.lineTo(bx + bw, yy - bw + T * 0.055)
      g.lineTo(bx, yy + T * 0.055)
      g.closePath()
      g.fill()
    }
    g.restore()
    // bolts
    for (const by of [-h * 0.34, h * 0.34]) {
      const bxx = seam - side * T * 0.2
      g.fillStyle = "#2b2f35"
      g.beginPath()
      g.arc(bxx, by, T * 0.028, 0, TAU)
      g.fill()
      g.fillStyle = "rgba(255,255,255,.3)"
      g.beginPath()
      g.arc(bxx - 0.6, by - 0.6, T * 0.012, 0, TAU)
      g.fill()
    }
    // vault wheel, split across the seam
    const brass = g.createRadialGradient(seam - T * 0.03, -T * 0.04, 0, seam, 0, T * 0.17)
    brass.addColorStop(0, K.brassHi)
    brass.addColorStop(1, K.brassB)
    g.fillStyle = "rgba(0,0,0,.35)"
    g.beginPath()
    g.arc(seam, T * 0.02, T * 0.17, 0, TAU)
    g.fill()
    g.fillStyle = brass
    g.beginPath()
    g.arc(seam, 0, T * 0.16, 0, TAU)
    g.fill()
    g.strokeStyle = K.brassDeep
    g.lineWidth = Math.max(1, T * 0.02)
    g.stroke()
    g.fillStyle = "#2a2217"
    g.beginPath()
    g.arc(seam, 0, T * 0.075, 0, TAU)
    g.fill()
    g.strokeStyle = K.brassLo
    g.lineWidth = Math.max(1.5, T * 0.03)
    for (let k = 0; k < 4; k++) {
      const a = (k * TAU) / 4 + TAU / 8 + open * 2.4 * side
      g.beginPath()
      g.moveTo(seam + Math.cos(a) * T * 0.075, Math.sin(a) * T * 0.075)
      g.lineTo(seam + Math.cos(a) * T * 0.15, Math.sin(a) * T * 0.15)
      g.stroke()
    }
    g.restore()
    g.strokeStyle = "rgba(0,0,0,.65)"
    g.lineWidth = 1
    g.strokeRect(x0 + 0.5, -h / 2 + 0.5, lw - 1, h - 1)
    // jamb block and status lamp
    const jx = side < 0 ? -half : half - jamb
    g.fillStyle = "#23272c"
    g.fillRect(jx, -half + T * 0.04, jamb, T - T * 0.08)
    g.fillStyle = "rgba(255,255,255,.1)"
    g.fillRect(jx, -half + T * 0.04, jamb, 1)
    g.save()
    g.shadowColor = open > 0.5 ? K.emerald : K.verm
    g.shadowBlur = T * 0.12
    g.fillStyle = open > 0.5 ? "#7dffcf" : "#ff6a4d"
    g.beginPath()
    g.arc(jx + jamb / 2, -half + T * 0.1, T * 0.025, 0, TAU)
    g.fill()
    g.beginPath()
    g.arc(jx + jamb / 2, half - T * 0.1, T * 0.025, 0, TAU)
    g.fill()
    g.restore()
  }
  g.restore()
}

function drawCrate(g: G, cx: number, cy: number, T: number, lit: boolean) {
  const s = T * 0.74
  const h = s / 2
  const lift = T * 0.05
  const r = T * 0.065
  g.save()
  g.translate(cx, cy)
  if (lit) {
    g.save()
    g.globalCompositeOperation = "lighter"
    const glow = g.createRadialGradient(0, 0, T * 0.2, 0, 0, T * 0.66)
    glow.addColorStop(0, "rgba(255,140,60,.5)")
    glow.addColorStop(1, "rgba(255,110,40,0)")
    g.fillStyle = glow
    g.beginPath()
    g.arc(0, 0, T * 0.66, 0, TAU)
    g.fill()
    g.restore()
  }
  g.fillStyle = "rgba(0,0,0,.42)"
  rr(g, -h - 1.5, -h + T * 0.09, s + 3, s + T * 0.01, r)
  g.fill()
  g.fillStyle = K.brassDeep
  rr(g, -h, -h + lift, s, s, r)
  g.fill()
  g.fillStyle = "rgba(255,220,150,.12)"
  g.fillRect(-h + r, h + lift - 1.5, s - 2 * r, 1)
  const top = g.createLinearGradient(-h, -h - lift, h, h - lift)
  top.addColorStop(0, K.brassHi)
  top.addColorStop(0.4, K.brassA)
  top.addColorStop(1, K.brassB)
  g.fillStyle = top
  rr(g, -h, -h - lift, s, s, r)
  g.fill()
  g.save()
  rr(g, -h, -h - lift, s, s, r)
  g.clip()
  for (let i = 0; i < 16; i++) {
    g.fillStyle = i % 2 ? "rgba(255,255,255,.085)" : "rgba(70,45,10,.1)"
    g.fillRect(-h, -h - lift + ((i + rnd(i + 3) * 0.7) * s) / 16, s, 1)
  }
  g.restore()
  g.strokeStyle = "rgba(255,246,208,.7)"
  g.lineWidth = 1
  rr(g, -h + 0.5, -h - lift + 0.5, s - 1, s - 1, r)
  g.stroke()
  const i = s * 0.2
  g.strokeStyle = "rgba(80,54,14,.75)"
  g.lineWidth = Math.max(1.5, T * 0.03)
  rr(g, -h + i, -h - lift + i, s - 2 * i, s - 2 * i, T * 0.03)
  g.stroke()
  g.strokeStyle = "rgba(255,240,190,.38)"
  g.lineWidth = 1
  rr(g, -h + i + 1.5, -h - lift + i + 1.5, s - 2 * i - 1, s - 2 * i - 1, T * 0.03)
  g.stroke()
  const m = h - s * 0.1
  for (const [rx, ry] of [
    [-m, -m],
    [m, -m],
    [-m, m],
    [m, m],
  ] as const) {
    g.fillStyle = K.brassLo
    g.beginPath()
    g.arc(rx, ry - lift, T * 0.024, 0, TAU)
    g.fill()
    g.fillStyle = "rgba(255,246,208,.75)"
    g.beginPath()
    g.arc(rx - 0.6, ry - lift - 0.6, T * 0.01, 0, TAU)
    g.fill()
  }
  g.restore()
}

interface PawnStyle {
  readonly alpha?: number
  readonly rot?: number
  readonly sx?: number
  readonly sy?: number
  readonly ring?: string
  readonly hot?: string
}

function drawPawn(g: G, cx: number, cy: number, T: number, facing: Move, o: PawnStyle = {}) {
  g.save()
  g.translate(cx, cy)
  g.globalAlpha *= o.alpha ?? 1
  g.fillStyle = "rgba(0,0,0,.4)"
  g.beginPath()
  g.ellipse(0, T * 0.12, T * 0.3, T * 0.2, 0, 0, TAU)
  g.fill()
  if (o.rot !== undefined) g.rotate(o.rot)
  g.scale(o.sx ?? 1, o.sy ?? 1)
  const base = g.createLinearGradient(0, -T * 0.3, 0, T * 0.34)
  base.addColorStop(0, "#30353c")
  base.addColorStop(1, "#101215")
  g.fillStyle = base
  g.beginPath()
  g.arc(0, T * 0.03, T * 0.31, 0, TAU)
  g.fill()
  g.strokeStyle = o.ring ?? K.brassA
  g.lineWidth = Math.max(1.5, T * 0.035)
  g.beginPath()
  g.arc(0, T * 0.03, T * 0.285, 0, TAU)
  g.stroke()
  const d = MoveDelta[facing]
  if (d[0] || d[1]) {
    const px = d[0] * T * 0.27
    const py = T * 0.03 + d[1] * T * 0.27
    const w = T * 0.075
    g.fillStyle = K.brassHi
    g.beginPath()
    g.moveTo(px + d[0] * T * 0.115, py + d[1] * T * 0.115)
    g.lineTo(px - d[1] * w, py + d[0] * w)
    g.lineTo(px + d[1] * w, py - d[0] * w)
    g.closePath()
    g.fill()
  }
  const body = g.createRadialGradient(-T * 0.06, -T * 0.11, T * 0.02, 0, -T * 0.03, T * 0.22)
  body.addColorStop(0, o.hot ?? "#fffdf6")
  body.addColorStop(1, o.hot ?? K.ivoryLo)
  g.fillStyle = body
  g.beginPath()
  g.arc(0, -T * 0.035, T * 0.205, 0, TAU)
  g.fill()
  g.strokeStyle = "rgba(40,30,15,.35)"
  g.lineWidth = 1
  g.stroke()
  g.fillStyle = o.hot ?? "#fffdf6"
  g.beginPath()
  g.arc(0, -T * 0.105, T * 0.105, 0, TAU)
  g.fill()
  g.strokeStyle = "rgba(120,104,78,.55)"
  g.stroke()
  g.fillStyle = "rgba(255,255,255,.9)"
  g.beginPath()
  g.arc(-T * 0.03, -T * 0.135, T * 0.03, 0, TAU)
  g.fill()
  g.restore()
}

function drawSentinel(g: G, cx: number, cy: number, T: number, hd: Vec, walk: number, now: number) {
  g.save()
  g.translate(cx, cy)
  g.fillStyle = "rgba(0,0,0,.42)"
  g.beginPath()
  g.ellipse(0, T * 0.1, T * 0.33, T * 0.24, 0, 0, TAU)
  g.fill()
  g.rotate(Math.atan2(hd[1], hd[0]))
  for (const [lx, ly, phase] of [
    [0.16, -0.25, 0],
    [-0.17, -0.25, 0.5],
    [0.16, 0.25, 0.5],
    [-0.17, 0.25, 0],
  ] as const) {
    const o = Math.sin((walk + phase) * TAU) * T * 0.055
    g.fillStyle = "#0f1114"
    rr(g, lx * T + o - T * 0.08, ly * T - T * 0.05, T * 0.16, T * 0.1, T * 0.035)
    g.fill()
    g.fillStyle = "rgba(255,255,255,.1)"
    g.fillRect(lx * T + o - T * 0.05, ly * T - T * 0.05, T * 0.1, 1)
  }
  const hull: ReadonlyArray<Vec> = [
    [0.32, 0],
    [0.18, -0.22],
    [-0.2, -0.22],
    [-0.31, -0.1],
    [-0.31, 0.1],
    [-0.2, 0.22],
    [0.18, 0.22],
  ]
  const steel = g.createLinearGradient(0, -T * 0.22, 0, T * 0.22)
  steel.addColorStop(0, "#4a515c")
  steel.addColorStop(1, "#22262c")
  g.beginPath()
  hull.forEach(([hx, hy], i) => (i ? g.lineTo(hx * T, hy * T) : g.moveTo(hx * T, hy * T)))
  g.closePath()
  g.fillStyle = steel
  g.fill()
  g.strokeStyle = "rgba(255,255,255,.22)"
  g.lineWidth = 1
  g.stroke()
  g.strokeStyle = "rgba(0,0,0,.5)"
  g.lineWidth = Math.max(1, T * 0.02)
  for (const sx of [-0.12, 0.03]) {
    g.beginPath()
    g.moveTo(sx * T, -T * 0.21)
    g.lineTo(sx * T, T * 0.21)
    g.stroke()
  }
  g.fillStyle = "#16181b"
  g.beginPath()
  g.arc(-T * 0.045, 0, T * 0.06, 0, TAU)
  g.fill()
  g.save()
  g.shadowColor = K.verm
  g.shadowBlur = T * 0.22
  g.fillStyle = K.verm
  rr(g, T * 0.11, -T * 0.115, T * 0.085, T * 0.23, T * 0.035)
  g.fill()
  g.restore()
  g.fillStyle = "#ffe9df"
  g.beginPath()
  g.arc(T * 0.152, Math.sin(now * 0.007) * T * 0.07, T * 0.026, 0, TAU)
  g.fill()
  g.restore()
}

/** Paints one palette swatch: a tile of the editor's palette, drawn with the board's own art. */
export function paintSwatch(canvas: HTMLCanvasElement, symbol: string) {
  const size = canvas.clientWidth || 34
  const d = Math.min(window.devicePixelRatio || 1, 3)
  canvas.width = canvas.height = Math.round(size * d)
  const g = canvas.getContext("2d")
  if (g === null) return
  g.setTransform(d, 0, 0, d, 0, 0)
  g.fillStyle = K.slabTop
  g.fillRect(0, 0, size, size)
  if (symbol === "#") return drawWall(g, 0, 0, size)
  const emit = EmitterDirection[symbol]
  if (emit !== undefined) {
    drawEmitterBody(g, 0, 0, size, emit)
    g.fillStyle = K.verm
    g.beginPath()
    g.arc(size / 2 + emit[0] * size * 0.43, size / 2 + emit[1] * size * 0.43, size * 0.07, 0, TAU)
    g.fill()
    return
  }
  drawFloor(g, 0, 0, size, 3, symbol === "C" || symbol === "X")
  if (symbol === "B") drawCrate(g, size / 2, size / 2, size, false)
  if (symbol === "S") drawSwitch(g, 0, 0, size, false, 400)
  if (symbol === "D") drawDoor(g, 0, 0, size, 0, true)
  if (symbol === "G") drawGoal(g, 0, 0, size, 0)
  if (symbol === "C") drawCrumble(g, 0, 0, size, 0, false, 0)
  if (symbol === "X") drawPit(g, 0, 0, size, 2)
  if (symbol === "@") drawPawn(g, size / 2, size / 2, size, "S")
}

// ---------------------------------------------------------------- renderer

interface Lunge {
  readonly dx: number
  readonly dy: number
  readonly t0: number
  readonly dur: number
}
interface CrateSprite {
  tile: number
  x: Tween
  y: Tween
  nudge: Lunge | null
}
interface SentinelSprite {
  x: Tween
  y: Tween
  moveAt: number
  hd: Vec
}
interface BeamSprite {
  readonly origin: number
  readonly d: Vec
  readonly n: number
  readonly stop: "edge" | "crate" | "door" | "wall"
  readonly target: number
  readonly len: Tween
  readonly cut: number
}
interface Ring {
  readonly x: number
  readonly y: number
  readonly t0: number
  readonly dur: number
  readonly r0: number
  readonly r1: number
  readonly color: string
  readonly w: number
}
interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  readonly max: number
  readonly size: number
  readonly color: string
  readonly t0: number
  readonly drag: number
  readonly glow?: boolean
}
type PawnState = "alive" | "dead" | "won" | "timeout"

/** A tile under the pointer. */
export interface TileHit {
  readonly c: number
  readonly r: number
  readonly tile: number
}

/** A canvas showing one board, animated between the boards it is given. */
export interface BoardRenderer {
  /** Brings the canvas up to `scene` and draws one frame at the stage's clock `now`. */
  readonly render: (scene: StageScene, hover: number, now: number) => void
  /** The tile under a client point, if any. */
  readonly tileAt: (clientX: number, clientY: number) => TileHit | undefined
  /** Re-measures the canvas after its box changed. */
  readonly resize: () => void
}

const sameTrail = (a: ReadonlyArray<number> | null, b: ReadonlyArray<number> | null) =>
  a === b || (a !== null && b !== null && a.length === b.length && a.every((tile, index) => tile === b[index]))

const sameInts = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
  a.length === b.length && a.every((value, index) => value === b[index])

/** Boards compared by value: mount args may arrive as fresh copies every frame. */
const sameBoard = (a: BoardState, b: BoardState) =>
  a === b ||
  (a.player === b.player &&
    a.turn === b.turn &&
    a.doorsOpen === b.doorsOpen &&
    sameInts(a.crates, b.crates) &&
    sameInts(a.pits, b.pits) &&
    sameInts(a.sentinels, b.sentinels) &&
    a.grid.join("") === b.grid.join(""))

const ghostKey = (ghosts: ReadonlyArray<GhostTrail> | null) =>
  ghosts === null ? "" : ghosts.map((ghost) => `${ghost.outcome}:${ghost.trail.join(",")}`).join("|")

export function createBoardRenderer(canvas: HTMLCanvasElement): BoardRenderer {
  const g = canvas.getContext("2d")!
  let dpr = 1
  let cw = 300
  let ch = 300
  let T = 64
  let ox = 0
  let oy = 0
  let W = 7
  let H = 6
  let view = { c0: 0, r0: 0, cols: 7, rows: 6, m: 0 }
  let level: LevelShape | null = null
  let levelKey = ""
  let board: BoardState | null = null
  let routes: ReadonlyArray<ReadonlyArray<number>> = []
  let staticCv: HTMLCanvasElement | null = null
  let staticKey = ""
  let editing = false
  let hover = -1
  let softlock = false
  let insight: ReadonlyArray<number> | null = null
  let ghosts: ReadonlyArray<GhostTrail> | null = null
  let ghostsKey = ""
  let ghostT0 = 0
  let ghostMarks: Array<number> = []
  let cueSeq = -1
  let clock = 0
  let lastFrame = -1
  const P = {
    x: still(0),
    y: still(0),
    facing: "S" as Move,
    lunge: null as Lunge | null,
    state: "alive" as PawnState,
    reason: null as DeathReason | null,
    at: 0,
    fx: true,
    waitAt: -1e9,
    moveAt: -1e9,
  }
  let crates: Array<CrateSprite> = []
  let sents: Array<SentinelSprite> = []
  let beams: Array<BeamSprite> = []
  let door = still(0)
  let shatter = new Map<number, number>()
  let particles: Array<Particle> = []
  let rings: Array<Ring> = []
  let shakeAt = -1e9
  let shakeAmp = 0
  let rewindAt = -1e9
  let rewindDir = -1

  const rc = (tile: number): Vec => [tile % W, Math.floor(tile / W)]
  const px = (c: number) => ox + (c + 0.5) * T
  const py = (r: number) => oy + (r + 0.5) * T
  const terrain = (c: number, r: number) => (c < 0 || r < 0 || c >= W || r >= H ? "#" : board!.grid[r]![c]!)
  const solid = (c: number, r: number) => {
    const t = terrain(c, r)
    return t === "#" || EmitterDirection[t] !== undefined
  }

  // In play the camera frames the playable tiles plus a lip of the surrounding wall; the editor shows the whole grid.
  function layout() {
    view = { c0: 0, r0: 0, cols: W, rows: H, m: 0 }
    if (!editing && level !== null) {
      let c0 = W
      let r0 = H
      let c1 = -1
      let r1 = -1
      level.grid.forEach((row, r) => {
        for (let c = 0; c < W; c++) {
          if (row[c] !== "#") {
            c0 = Math.min(c0, c)
            c1 = Math.max(c1, c)
            r0 = Math.min(r0, r)
            r1 = Math.max(r1, r)
          }
        }
      })
      if (c1 >= 0) view = { c0, r0, cols: c1 - c0 + 1, rows: r1 - r0 + 1, m: 0.36 }
    }
    const pad = Math.min(cw, ch) < 430 ? 16 : 34
    const vw = view.cols + 2 * view.m
    const vh = view.rows + 2 * view.m
    T = Math.max(20, Math.floor(Math.min((cw - 2 * pad) / vw, (ch - 2 * pad) / vh, 96)))
    ox = Math.round((cw - vw * T) / 2 + (view.m - view.c0) * T)
    oy = Math.round((ch - vh * T) / 2 + (view.m - view.r0) * T)
    staticKey = ""
  }

  function slab() {
    const edge = Math.round(T * 0.13)
    return {
      x: ox + (view.c0 - view.m) * T - edge,
      y: oy + (view.r0 - view.m) * T - edge,
      w: (view.cols + 2 * view.m) * T + 2 * edge,
      h: (view.rows + 2 * view.m) * T + 2 * edge,
      r: T * 0.13,
    }
  }

  function resize() {
    const rect = canvas.getBoundingClientRect()
    dpr = Math.min(window.devicePixelRatio || 1, 3)
    cw = Math.max(60, rect.width)
    ch = Math.max(60, rect.height)
    canvas.width = Math.round(cw * dpr)
    canvas.height = Math.round(ch * dpr)
    layout()
  }

  function segments(b: BoardState) {
    const list: Array<Omit<BeamSprite, "len" | "cut">> = []
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        const d = EmitterDirection[b.grid[r]![c]!]
        if (d === undefined) continue
        let n = 0
        let cc = c + d[0]
        let r2 = r + d[1]
        while (cc >= 0 && cc < W && r2 >= 0 && r2 < H && b.beams.includes(r2 * W + cc)) {
          n++
          cc += d[0]
          r2 += d[1]
        }
        const inside = cc >= 0 && cc < W && r2 >= 0 && r2 < H
        const stop = !inside
          ? "edge"
          : b.crates.includes(r2 * W + cc)
            ? "crate"
            : b.grid[r2]![cc] === "D"
              ? "door"
              : "wall"
        list.push({ origin: r * W + c, d, n, stop, target: n + (stop === "crate" ? 0.13 : stop === "door" ? 0.09 : 0) })
      }
    }
    return list
  }

  function setLevel(next: LevelShape) {
    level = next
    W = next.grid[0]!.length
    H = next.grid.length
    routes = (next.tracks ?? []).map((track) => patrolRoute(track.path, W))
    insight = null
    ghosts = null
    ghostsKey = ""
    softlock = false
    hover = -1
    board = null
    layout()
  }

  function terminal(status: Outcome, reason: DeathReason | null, now: number, delay: number) {
    P.reason = reason
    P.state = status === "dead" ? "dead" : status === "win" ? "won" : status === "timeout" ? "timeout" : "alive"
    P.at = now + delay
    P.fx = P.state === "alive"
  }

  function snap(b: BoardState, status: Outcome, reason: DeathReason | null, rewind: "back" | "forward" | null) {
    const now = clock
    const smooth = rewind !== null && board !== null && board.width === b.width
    const old = { crates, sents, beams }
    board = b
    const [pc, pr] = rc(Math.max(0, b.player))
    P.x = smooth ? tween(tv(P.x, now), pc, now, Motion.snapMs) : still(pc)
    P.y = smooth ? tween(tv(P.y, now), pr, now, Motion.snapMs) : still(pr)
    P.lunge = null
    P.waitAt = -1e9
    terminal(status, reason, now, -1e6)
    P.fx = true
    const pool = old.crates.slice()
    crates = b.crates.map((tile) => {
      const [c, r] = rc(tile)
      let best = -1
      let bd = 1e9
      if (smooth) {
        pool.forEach((cr, i) => {
          const d = Math.abs(tv(cr.x, now) - c) + Math.abs(tv(cr.y, now) - r)
          if (d < bd) {
            bd = d
            best = i
          }
        })
      }
      if (best < 0) return { tile, x: still(c), y: still(r), nudge: null }
      const [from] = pool.splice(best, 1)
      return {
        tile,
        x: tween(tv(from!.x, now), c, now, Motion.snapMs),
        y: tween(tv(from!.y, now), r, now, Motion.snapMs),
        nudge: null,
      }
    })
    sents = b.sentinels.map((tile, i) => {
      const [c, r] = rc(tile)
      const prev = smooth ? old.sents[i] : undefined
      return {
        x: prev ? tween(tv(prev.x, now), c, now, Motion.snapMs) : still(c),
        y: prev ? tween(tv(prev.y, now), r, now, Motion.snapMs) : still(r),
        moveAt: -1e9,
        hd: prev ? prev.hd : [1, 0],
      }
    })
    door = smooth ? tween(tv(door, now), b.doorsOpen ? 1 : 0, now, Motion.snapDoorMs) : still(b.doorsOpen ? 1 : 0)
    beams = segments(b).map((seg) => {
      const prev = smooth ? old.beams.find((beam) => beam.origin === seg.origin) : undefined
      return {
        ...seg,
        len: prev ? tween(tv(prev.len, now), seg.target, now, Motion.pushMs) : still(seg.target),
        cut: -1e9,
      }
    })
    shatter = new Map()
    particles = []
    rings = []
    if (rewind !== null) {
      rewindAt = now
      rewindDir = rewind === "forward" ? 1 : -1
    }
    staticKey = ""
  }

  function step(prev: BoardState, next: BoardState, move: Move, status: Outcome, reason: DeathReason | null) {
    const now = clock
    const d = MoveDelta[move]
    const [pc, pr] = rc(prev.player)
    const [nc, nr] = rc(next.player)
    board = next
    const moved = next.player !== prev.player
    if (move !== "WAIT") P.facing = move
    P.lunge = null
    if (moved) {
      P.x = tween(tv(P.x, now), nc, now, Motion.stepMs, easeBack)
      P.y = tween(tv(P.y, now), nr, now, Motion.stepMs, easeBack)
      P.moveAt = now
    } else if (move === "WAIT") {
      P.waitAt = now
      rings.push({
        x: px(pc),
        y: py(pr),
        t0: now,
        dur: Motion.waitRingMs,
        r0: T * 0.3,
        r1: T * 0.52,
        color: "221,184,104",
        w: 1.5,
      })
    } else {
      P.lunge = { dx: d[0], dy: d[1], t0: now, dur: Motion.lungeMs }
      const tc = pc + d[0]
      const tr = pr + d[1]
      const hit = tc >= 0 && tc < W && tr >= 0 && tr < H ? crates.find((cr) => cr.tile === tr * W + tc) : undefined
      if (hit !== undefined) {
        hit.nudge = { dx: d[0], dy: d[1], t0: now + Motion.crateNudgeDelayMs, dur: Motion.crateNudgeMs }
      }
      const ex = px(pc) + d[0] * T * (hit ? 0.9 : 0.5)
      const ey = py(pr) + d[1] * T * (hit ? 0.9 : 0.5)
      for (let i = 0; i < 7; i++) {
        particles.push({
          x: ex + (rnd(now + i) - 0.5) * T * (d[1] ? 0.5 : 0.08),
          y: ey + (rnd(now + i * 3) - 0.5) * T * (d[0] ? 0.5 : 0.08),
          vx: -d[0] * (20 + rnd(i) * 40) + (rnd(i + 5) - 0.5) * 30,
          vy: -d[1] * (20 + rnd(i + 2) * 40) + (rnd(i + 8) - 0.5) * 30,
          life: 0,
          max: 260 + rnd(i + 1) * 160,
          size: 1.5 + rnd(i + 4) * 1.5,
          color: "205,196,176",
          t0: now + Motion.lungeImpactMs,
          drag: 3,
        })
      }
    }
    const gone = prev.crates.filter((t) => !next.crates.includes(t))
    const came = next.crates.filter((t) => !prev.crates.includes(t))
    const mover = gone.length === 1 && came.length === 1 ? crates.find((cr) => cr.tile === gone[0]) : undefined
    if (mover !== undefined) {
      const [c2, r2] = rc(came[0]!)
      mover.tile = came[0]!
      mover.x = tween(tv(mover.x, now), c2, now, Motion.pushMs)
      mover.y = tween(tv(mover.y, now), r2, now, Motion.pushMs)
      mover.nudge = null
      for (let i = 0; i < 5; i++) {
        particles.push({
          x: px(c2) - d[0] * T * 0.8 + (rnd(i + now) - 0.5) * T * 0.5,
          y: py(r2) - d[1] * T * 0.8 + T * 0.3 + (rnd(i * 2 + now) - 0.5) * T * 0.2,
          vx: -d[0] * 30 + (rnd(i) - 0.5) * 20,
          vy: -d[1] * 30 - 10,
          life: 0,
          max: 320,
          size: 1.6,
          color: "190,170,130",
          t0: now + i * 18,
          drag: 3,
        })
      }
    } else if (gone.length || came.length) {
      crates = next.crates.map((tile) => {
        const [c, r] = rc(tile)
        return { tile, x: still(c), y: still(r), nudge: null }
      })
    }
    for (const tile of next.pits) if (!prev.pits.includes(tile)) shatter.set(tile, now + Motion.crumbleDelayMs)
    const doorChanged = prev.doorsOpen !== next.doorsOpen
    if (doorChanged) {
      door = tween(tv(door, now), next.doorsOpen ? 1 : 0, now + Motion.doorDelayMs, Motion.doorMs, easeInOut)
    }
    beams = segments(next).map((seg) => {
      const old = beams.find((beam) => beam.origin === seg.origin)
      const from = old ? tv(old.len, now) : seg.target
      const along =
        mover !== undefined && ((seg.d[0] === d[0] && seg.d[1] === d[1]) || (seg.d[0] === -d[0] && seg.d[1] === -d[1]))
      const doorDelay = doorChanged && (seg.stop === "door" || old?.stop === "door") ? Motion.beamDoorDelayMs : 0
      return {
        ...seg,
        len: along
          ? tween(from, seg.target, now, Motion.pushMs)
          : tween(from, seg.target, now + Motion.beamCutDelayMs + doorDelay, Motion.beamCutMs),
        cut: from > seg.target + 0.2 ? now + Motion.beamCutDelayMs + doorDelay : (old?.cut ?? -1e9),
      }
    })
    sents.forEach((s, i) => {
      const [c, r] = rc(next.sentinels[i]!)
      const [c0, r0] = rc(prev.sentinels[i]!)
      if (c !== c0 || r !== r0) s.hd = [Math.sign(c - c0), Math.sign(r - r0)]
      s.x = tween(tv(s.x, now), c, now, Motion.sentinelMs, easeInOut)
      s.y = tween(tv(s.y, now), r, now, Motion.sentinelMs, easeInOut)
      s.moveAt = now
    })
    terminal(status, reason, now, moved ? Motion.terminalMovedMs : Motion.terminalStillMs)
  }

  // -------------------------------------------------------------- static layer

  const key = () => `${T}|${dpr}|${cw}|${ch}|${ox}|${oy}|${view.m}|${board!.grid.join("").replace(/X/g, "C")}`

  function buildStatic() {
    staticKey = key()
    staticCv ??= document.createElement("canvas")
    staticCv.width = canvas.width
    staticCv.height = canvas.height
    const s = staticCv.getContext("2d")!
    s.setTransform(dpr, 0, 0, dpr, 0, 0)
    s.clearRect(0, 0, cw, ch)
    const { h: bh, r: br, w: bw, x: bx, y: by } = slab()
    s.save()
    s.shadowColor = "rgba(0,0,0,.65)"
    s.shadowBlur = T * 0.55
    s.shadowOffsetY = T * 0.16
    s.fillStyle = K.slabBot
    rr(s, bx, by, bw, bh, br)
    s.fill()
    s.restore()
    s.fillStyle = "#0e1012"
    rr(s, bx, by + T * 0.07, bw, bh, br)
    s.fill()
    const face = s.createLinearGradient(0, by, 0, by + bh)
    face.addColorStop(0, K.slabTop)
    face.addColorStop(1, K.slabBot)
    s.fillStyle = face
    rr(s, bx, by, bw, bh, br)
    s.fill()
    s.save()
    rr(s, bx, by, bw, bh, br)
    s.clip()
    for (let r = -1; r <= H; r++) {
      for (let c = -1; c <= W; c++) {
        const t = terrain(c, r)
        const x = ox + c * T
        const y = oy + r * T
        const emit = EmitterDirection[t]
        if (t === "#") drawWall(s, x, y, T)
        else if (emit !== undefined) {
          drawWall(s, x, y, T)
          drawEmitterBody(s, x, y, T, emit)
        } else drawFloor(s, x, y, T, r * W + c, t === "C" || t === "X")
      }
    }
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        if (solid(c, r)) continue
        const x = ox + c * T
        const y = oy + r * T
        if (solid(c, r - 1)) {
          const f = Math.round(T * 0.1)
          s.fillStyle = "#101214"
          s.fillRect(x, y, T, f)
          s.fillStyle = "rgba(255,255,255,.1)"
          s.fillRect(x, y, T, 1)
          const shade = s.createLinearGradient(0, y + f, 0, y + f + T * 0.24)
          shade.addColorStop(0, "rgba(0,0,0,.36)")
          shade.addColorStop(1, "rgba(0,0,0,0)")
          s.fillStyle = shade
          s.fillRect(x, y + f, T, T * 0.24)
        }
        if (solid(c - 1, r)) {
          const shade = s.createLinearGradient(x, 0, x + T * 0.22, 0)
          shade.addColorStop(0, "rgba(0,0,0,.24)")
          shade.addColorStop(1, "rgba(0,0,0,0)")
          s.fillStyle = shade
          s.fillRect(x, y, T * 0.22, T)
        }
        if (solid(c + 1, r)) {
          s.fillStyle = "rgba(255,255,255,.05)"
          s.fillRect(x + T - 1, y, 1, T)
        }
        if (solid(c, r + 1)) {
          s.fillStyle = "rgba(255,255,255,.07)"
          s.fillRect(x, y + T - 1, T, 1)
        }
      }
    }
    s.restore()
    s.strokeStyle = "rgba(255,255,255,.09)"
    s.lineWidth = 1
    rr(s, bx + 0.5, by + 0.5, bw - 1, bh - 1, br)
    s.stroke()
  }

  // -------------------------------------------------------------- dynamic layers

  function drawWires(now: number, lit: ReadonlySet<number>) {
    const switches: Array<Vec> = []
    const doors: Array<Vec> = []
    board!.grid.forEach((row, r) => {
      for (let c = 0; c < W; c++) {
        if (row[c] === "S") switches.push([c, r])
        if (row[c] === "D") doors.push([c, r])
      }
    })
    if (!switches.length || !doors.length) return
    g.save()
    g.lineJoin = "round"
    g.lineCap = "round"
    switches.forEach(([sc, sr], si) =>
      doors.forEach(([dc, dr]) => {
        const on = lit.has(sr * W + sc)
        const lane = (si - (switches.length - 1) / 2) * T * 0.08
        const runY = oy + (sr + 0.87) * T + lane
        const pts: Array<Vec> = [
          [px(sc), py(sr)],
          [px(sc), runY],
        ]
        if (dc !== sc) pts.push([px(dc) + lane, runY])
        pts.push([px(dc) + lane, py(dr)])
        const trace = () => {
          g.beginPath()
          pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
        }
        trace()
        g.strokeStyle = "#0b0c0e"
        g.lineWidth = Math.max(4, T * 0.085)
        g.stroke()
        trace()
        g.strokeStyle = on ? "#ff9a4d" : "#7d4a27"
        g.lineWidth = Math.max(1.5, T * 0.03)
        g.stroke()
        if (on) {
          g.save()
          g.globalCompositeOperation = "lighter"
          trace()
          g.strokeStyle = "rgba(255,140,60,.28)"
          g.lineWidth = T * 0.12
          g.stroke()
          let total = 0
          const lens: Array<number> = []
          for (let i = 1; i < pts.length; i++) {
            const l = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1])
            lens.push(l)
            total += l
          }
          for (let k = 0; k < 3; k++) {
            let at = ((now * 0.00045 + k / 3) % 1) * total
            let i = 0
            while (i < lens.length - 1 && at > lens[i]!) {
              at -= lens[i]!
              i++
            }
            const f = lens[i] ? at / lens[i]! : 0
            const x = lerp(pts[i]![0], pts[i + 1]![0], f)
            const y = lerp(pts[i]![1], pts[i + 1]![1], f)
            g.fillStyle = "rgba(255,225,180,.95)"
            g.beginPath()
            g.arc(x, y, Math.max(1.6, T * 0.03), 0, TAU)
            g.fill()
          }
          g.restore()
        }
      })
    )
    g.restore()
  }

  const doorAxis = (c: number, r: number) =>
    (solid(c - 1, r) && solid(c + 1, r)) || !(solid(c, r - 1) && solid(c, r + 1))

  function drawTerrain(now: number, lit: ReadonlySet<number>) {
    const open = tv(door, now)
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        const t = board!.grid[r]![c]
        const x = ox + c * T
        const y = oy + r * T
        const tile = r * W + c
        if (t === "S") drawSwitch(g, x, y, T, lit.has(tile), now)
        else if (t === "G") drawGoal(g, x, y, T, now)
        else if (t === "C")
          drawCrumble(g, x, y, T, tile, !editing && board!.player === tile && P.state === "alive", now)
        else if (t === "X") {
          const t0 = shatter.get(tile)
          if (t0 === undefined) {
            drawPit(g, x, y, T, tile)
            continue
          }
          const e = now - t0
          if (e < 0) {
            drawCrumble(g, x, y, T, tile, true, now)
            continue
          }
          drawPit(g, x, y, T, tile, clamp(e / 120, 0, 1))
          if (e > 620) {
            shatter.delete(tile)
            continue
          }
          SHARDS.forEach((shard, i) => {
            const p = clamp((e - rnd(tile + i * 7) * 130) / 400, 0, 1)
            if (p >= 1) return
            const pts = shard.map((q) => shardPoint(q, x, y, T, tile))
            const mx = pts.reduce((a, q) => a + q[0], 0) / pts.length
            const my = pts.reduce((a, q) => a + q[1], 0) / pts.length
            const k = easeIn(p)
            g.save()
            g.translate(lerp(mx, lerp(mx, x + T / 2, 0.35), k), my + k * T * 0.2)
            g.rotate((rnd(tile * 3 + i) - 0.5) * 2.2 * k)
            g.scale(1 - 0.6 * k, 1 - 0.6 * k)
            g.globalAlpha = 1 - k
            g.beginPath()
            pts.forEach(([qx, qy], n) => (n ? g.lineTo(qx - mx, qy - my) : g.moveTo(qx - mx, qy - my)))
            g.closePath()
            g.fillStyle = `rgb(${Math.round(lerp(122, 40, k))},${Math.round(lerp(112, 36, k))},${Math.round(lerp(96, 30, k))})`
            g.fill()
            g.strokeStyle = "rgba(20,14,8,.8)"
            g.lineWidth = 1
            g.stroke()
            g.restore()
          })
        } else if (t === "D") drawDoor(g, x, y, T, editing ? (board!.doorsOpen ? 1 : 0) : open, doorAxis(c, r))
      }
    }
  }

  function drawRails(now: number) {
    if (!routes.length || !board!.sentinels.length) return
    g.save()
    routes.forEach((route, i) => {
      const phase = board!.phases[i]
      if (phase === undefined) return
      const half = route.length / 2 + 1
      const path = route.slice(0, half)
      g.beginPath()
      path.forEach((tile, n) => {
        const [c, r] = rc(tile)
        if (n) g.lineTo(px(c), py(r))
        else g.moveTo(px(c), py(r))
      })
      g.strokeStyle = "rgba(0,0,0,.45)"
      g.lineWidth = Math.max(3, T * 0.07)
      g.lineJoin = "round"
      g.lineCap = "round"
      g.stroke()
      g.setLineDash([T * 0.05, T * 0.09])
      g.strokeStyle = "rgba(255,77,46,.5)"
      g.lineWidth = Math.max(1.5, T * 0.025)
      g.stroke()
      g.setLineDash([])
      for (const tile of [path[0]!, path[path.length - 1]!]) {
        const [c, r] = rc(tile)
        g.fillStyle = "rgba(255,77,46,.6)"
        g.beginPath()
        g.arc(px(c), py(r), T * 0.04, 0, TAU)
        g.fill()
      }
      // telegraph: where this patrol stands after your next move
      const here = route[phase]!
      const there = route[(phase + 1) % route.length]!
      const [c0, r0] = rc(here)
      const [c1, r1] = rc(there)
      const dx = c1 - c0
      const dy = r1 - r0
      const pulse = 0.55 + 0.45 * Math.sin(now * 0.008)
      const x = ox + c1 * T
      const y = oy + r1 * T
      const m = T * 0.1
      const l = T * 0.2
      g.fillStyle = `rgba(255,77,46,${0.08 + pulse * 0.07})`
      g.fillRect(x + m, y + m, T - 2 * m, T - 2 * m)
      g.strokeStyle = `rgba(255,96,64,${0.55 + pulse * 0.4})`
      g.lineWidth = Math.max(2, T * 0.035)
      g.lineCap = "square"
      for (const [qx, qy, sx, sy] of [
        [x + m, y + m, 1, 1],
        [x + T - m, y + m, -1, 1],
        [x + m, y + T - m, 1, -1],
        [x + T - m, y + T - m, -1, -1],
      ] as const) {
        g.beginPath()
        g.moveTo(qx + sx * l, qy)
        g.lineTo(qx, qy)
        g.lineTo(qx, qy + sy * l)
        g.stroke()
      }
      if (P.state !== "alive" && !editing) return
      const sentinel = sents[i]
      if (sentinel === undefined) return
      const sx0 = tv(sentinel.x, now)
      const sy0 = tv(sentinel.y, now)
      g.lineCap = "round"
      g.lineJoin = "round"
      for (let k = 0; k < 3; k++) {
        const f = 0.42 + ((now * 0.0011 + k / 3) % 1) * 0.5
        const a = Math.sin(((now * 0.0011 + k / 3) % 1) * Math.PI)
        const ax = ox + (sx0 + 0.5 + dx * f) * T
        const ay = oy + (sy0 + 0.5 + dy * f) * T
        const w = T * 0.1
        g.strokeStyle = `rgba(255,120,90,${a * 0.95})`
        g.lineWidth = Math.max(2, T * 0.04)
        g.beginPath()
        g.moveTo(ax - dx * w - dy * w, ay - dy * w - dx * w)
        g.lineTo(ax, ay)
        g.lineTo(ax - dx * w + dy * w, ay - dy * w + dx * w)
        g.stroke()
      }
    })
    g.restore()
  }

  function drawBeams(now: number) {
    g.save()
    g.globalCompositeOperation = "lighter"
    g.lineCap = "butt"
    for (const beam of beams) {
      const [c, r] = rc(beam.origin)
      const [dx, dy] = beam.d
      const len = Math.max(0, tv(beam.len, now))
      const x0 = px(c) + dx * T * 0.5
      const y0 = py(r) + dy * T * 0.5
      const x1 = x0 + dx * len * T
      const y1 = y0 + dy * len * T
      const hum = 0.86 + 0.14 * Math.sin(now * 0.045 + beam.origin) * Math.sin(now * 0.013)
      const lens = g.createRadialGradient(x0, y0, 0, x0, y0, T * 0.3)
      lens.addColorStop(0, "rgba(255,220,200,.95)")
      lens.addColorStop(0.3, "rgba(255,90,50,.6)")
      lens.addColorStop(1, "rgba(255,60,30,0)")
      g.fillStyle = lens
      g.beginPath()
      g.arc(x0, y0, T * 0.3, 0, TAU)
      g.fill()
      if (len < 0.02) continue
      const line = (w: number, color: string) => {
        g.strokeStyle = color
        g.lineWidth = w
        g.beginPath()
        g.moveTo(x0, y0)
        g.lineTo(x1, y1)
        g.stroke()
      }
      line(T * 0.42 * hum, "rgba(255,50,20,.07)")
      line(T * 0.2 * hum, "rgba(255,60,28,.2)")
      line(Math.max(3, T * 0.085) * hum, "rgba(255,84,44,.85)")
      line(Math.max(1.2, T * 0.028), "rgba(255,240,228,.95)")
      const motes = Math.max(2, Math.round(len * 3))
      for (let i = 0; i < motes; i++) {
        const f = (now * 0.0006 * (1 + (i % 3) * 0.3) + rnd(i + beam.origin)) % 1
        const o = Math.sin(now * 0.011 + i * 2.4) * T * 0.07
        g.fillStyle = `rgba(255,200,170,${0.5 + 0.4 * Math.sin(now * 0.02 + i)})`
        g.beginPath()
        g.arc(x0 + dx * f * len * T - dy * o, y0 + dy * f * len * T + dx * o, Math.max(1, T * 0.016), 0, TAU)
        g.fill()
      }
      if (beam.stop !== "edge") {
        const flare = g.createRadialGradient(x1, y1, 0, x1, y1, T * 0.3)
        flare.addColorStop(0, "rgba(255,245,230,.95)")
        flare.addColorStop(0.25, "rgba(255,120,60,.6)")
        flare.addColorStop(1, "rgba(255,60,30,0)")
        g.fillStyle = flare
        g.beginPath()
        g.arc(x1, y1, T * (0.22 + 0.08 * hum), 0, TAU)
        g.fill()
        const frame = Math.floor(now / 45)
        const burstFactor = now - beam.cut < 260 ? 2 : 1
        g.lineWidth = Math.max(1, T * 0.014)
        g.lineCap = "round"
        for (let i = 0; i < 5 * burstFactor; i++) {
          const a = Math.atan2(-dy, -dx) + (rnd(frame * 7.3 + i * 2.1 + beam.origin) - 0.5) * 3
          const far = T * (0.07 + rnd(frame * 3.7 + i) * 0.13 * burstFactor)
          const near = far * (0.35 + rnd(frame + i * 5) * 0.4)
          g.strokeStyle = `rgba(255,214,176,${0.35 + rnd(frame * 1.3 + i) * 0.6})`
          g.beginPath()
          g.moveTo(x1 + Math.cos(a) * near, y1 + Math.sin(a) * near)
          g.lineTo(x1 + Math.cos(a) * far, y1 + Math.sin(a) * far)
          g.stroke()
        }
        g.lineCap = "butt"
      }
    }
    g.restore()
  }

  function deadMark(x: number, y: number, now: number, color = "255,77,46") {
    const a = 0.6 + 0.3 * Math.sin(now * 0.006)
    g.save()
    g.translate(x, y)
    g.strokeStyle = `rgba(${color},${a})`
    g.lineWidth = Math.max(2, T * 0.04)
    g.lineCap = "round"
    g.setLineDash([T * 0.09, T * 0.08])
    g.lineDashOffset = now * 0.01
    g.beginPath()
    g.arc(0, 0, T * 0.3, 0, TAU)
    g.stroke()
    g.setLineDash([])
    const k = T * 0.12
    g.beginPath()
    g.moveTo(-k, -k)
    g.lineTo(k, k)
    g.moveTo(k, -k)
    g.lineTo(-k, k)
    g.stroke()
    g.restore()
  }

  function burst(x: number, y: number, color: string, count: number, speed: number, t0: number) {
    for (let i = 0; i < count; i++) {
      const a = rnd(i * 3.3 + x) * TAU
      const v = (40 + rnd(i * 1.7 + y) * 150) * speed
      particles.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 20,
        life: 0,
        max: 420 + rnd(i + 9) * 520,
        size: 1.4 + rnd(i + 2) * 2.4,
        color,
        t0,
        drag: 2.2,
        glow: true,
      })
    }
  }

  function drawPlayer(now: number) {
    if (board!.player < 0) return
    let x = px(tv(P.x, now))
    let y = py(tv(P.y, now))
    let sx = 1
    let sy = 1
    const m = (now - P.moveAt) / Motion.stepMs
    if (m >= 0 && m < 1) {
      const k = Math.sin(m * Math.PI) * 0.1
      const d = MoveDelta[P.facing]
      sx = 1 + (d[0] ? k : -k * 0.6)
      sy = 1 + (d[1] ? k : -k * 0.6)
    }
    if (P.lunge !== null) {
      const p = (now - P.lunge.t0) / P.lunge.dur
      if (p >= 1) P.lunge = null
      else {
        const k = Math.sin(Math.min(1, p * 1.25) * Math.PI) * T * 0.17 * (1 - p * 0.3)
        x += P.lunge.dx * k
        y += P.lunge.dy * k
        const q = Math.sin(p * Math.PI) * 0.08
        sx -= Math.abs(P.lunge.dx) * q
        sy -= Math.abs(P.lunge.dy) * q
      }
    }
    const w = (now - P.waitAt) / Motion.waitBreathMs
    if (w >= 0 && w < 1) {
      const k = Math.sin(w * Math.PI) * 0.07
      sx += k
      sy -= k
    }
    const e = now - P.at
    if (P.state === "alive" || e < 0) return drawPawn(g, x, y, T, P.facing, { sx, sy })
    if (!P.fx) {
      P.fx = true
      if (P.state === "dead") {
        shakeAt = now
        shakeAmp = T * 0.09
        if (P.reason === "laser") {
          burst(x, y, "255,120,70", 26, 1.1, now)
          burst(x, y, "70,64,58", 16, 0.5, now + 60)
          rings.push({ x, y, t0: now, dur: 380, r0: T * 0.2, r1: T * 0.9, color: "255,90,50", w: 3 })
        }
        if (P.reason === "pit") burst(x, y, "132,121,106", 14, 0.5, now + 120)
        if (P.reason === "sentinel") {
          burst(x, y, "255,77,46", 22, 1.2, now)
          rings.push({ x, y, t0: now, dur: 300, r0: T * 0.15, r1: T * 0.7, color: "255,77,46", w: 4 })
        }
      }
      if (P.state === "won") {
        burst(x, y, "90,255,190", 34, 1.3, now)
        burst(x, y, "240,207,122", 30, 1.0, now + 40)
        burst(x, y, "255,255,240", 14, 1.7, now)
        for (let i = 0; i < 3; i++) {
          rings.push({
            x,
            y,
            t0: now + i * 130,
            dur: 760,
            r0: T * 0.25,
            r1: T * (1.2 + i * 0.45),
            color: i % 2 ? "240,207,122" : "90,255,190",
            w: 2.2,
          })
        }
      }
    }
    if (P.state === "won") {
      const hop = e < 420 ? Math.sin((e / 420) * Math.PI) : 0
      g.save()
      g.globalCompositeOperation = "lighter"
      const halo = g.createRadialGradient(x, y, T * 0.1, x, y, T * 0.75)
      halo.addColorStop(0, "rgba(120,255,205,.5)")
      halo.addColorStop(1, "rgba(120,255,205,0)")
      g.fillStyle = halo
      g.beginPath()
      g.arc(x, y, T * 0.75, 0, TAU)
      g.fill()
      g.restore()
      return drawPawn(g, x, y - hop * T * 0.16, T, P.facing, {
        sx: 1 + hop * 0.08,
        sy: 1 + hop * 0.08,
        ring: K.emerald,
      })
    }
    if (P.state === "timeout") {
      drawPawn(g, x, y, T, P.facing, { alpha: 0.45, ring: "#6b717b" })
      return deadMark(x, y, now, "160,168,180")
    }
    if (P.reason === "laser") {
      if (e < 150) {
        return drawPawn(g, x, y, T, P.facing, {
          hot: e < 75 ? "#ffffff" : "#ffb48f",
          sx: 1 + e / 900,
          sy: 1 + e / 900,
          ring: "#ff8a5c",
        })
      }
      g.fillStyle = "rgba(8,6,5,.6)"
      g.beginPath()
      g.ellipse(x, y + T * 0.04, T * 0.3, T * 0.24, 0, 0, TAU)
      g.fill()
    } else if (P.reason === "pit") {
      if (e < 400) {
        const k = easeIn(e / 400)
        return drawPawn(g, x, y + k * T * 0.1, T, P.facing, {
          sx: 1 - k * 0.85,
          sy: 1 - k * 0.85,
          rot: k * 2.6,
          alpha: 1 - k * 0.7,
        })
      }
    } else if (e < 220) {
      const k = e / 220
      return drawPawn(g, x, y, T, P.facing, {
        sx: 1 + k * 0.35,
        sy: 1 + k * 0.35,
        alpha: 1 - k,
        hot: "#ff8a70",
        ring: K.verm,
      })
    }
    deadMark(x, y, now)
  }

  function drawEntities(now: number) {
    const lit = pressedSwitches(board!)
    const list: Array<readonly [number, () => void]> = []
    for (const cr of crates) {
      let x = px(tv(cr.x, now))
      let y = py(tv(cr.y, now))
      if (cr.nudge !== null) {
        const p = (now - cr.nudge.t0) / cr.nudge.dur
        if (p >= 1) cr.nudge = null
        else if (p > 0) {
          const k = Math.sin(p * Math.PI) * T * 0.055 * (1 - p * 0.5)
          x += cr.nudge.dx * k
          y += cr.nudge.dy * k
        }
      }
      list.push([y, () => drawCrate(g, x, y, T, lit.has(cr.tile))])
    }
    sents.forEach((s, i) => {
      const x = px(tv(s.x, now))
      const y = py(tv(s.y, now))
      const walk = clamp((now - s.moveAt) / Motion.sentinelMs, 0, 1)
      const route = routes[i]
      const phase = board!.phases[i]
      let hd = s.hd
      if (route !== undefined && phase !== undefined && walk >= 1) {
        const [c0, r0] = rc(route[phase]!)
        const [c1, r1] = rc(route[(phase + 1) % route.length]!)
        hd = [c1 - c0, r1 - r0]
      }
      list.push([y + 0.5, () => drawSentinel(g, x, y, T, hd, walk < 1 ? walk * 2 : 0, now)])
    })
    list.push([py(tv(P.y, now)) + 0.25, () => drawPlayer(now)])
    list.sort((a, b) => a[0] - b[0]).forEach((item) => item[1]())
  }

  function drawInsight(now: number) {
    if (insight === null || insight.length < 2) return
    const off = T * 0.085
    const path: Array<readonly [number, number, number, number]> = []
    const stay = new Map<number, number>()
    for (let i = 1; i < insight.length; i++) {
      const [c0, r0] = rc(insight[i - 1]!)
      const [c1, r1] = rc(insight[i]!)
      if (c0 === c1 && r0 === r1) {
        stay.set(insight[i]!, (stay.get(insight[i]!) ?? 0) + 1)
        continue
      }
      const dx = c1 - c0
      const dy = r1 - r0
      path.push([px(c0) - dy * off, py(r0) + dx * off, dx, dy], [px(c1) - dy * off, py(r1) + dx * off, dx, dy])
    }
    g.save()
    g.lineCap = "round"
    g.lineJoin = "round"
    if (path.length) {
      const trace = () => {
        g.beginPath()
        path.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
      }
      trace()
      g.strokeStyle = "rgba(4,22,16,.55)"
      g.lineWidth = Math.max(5, T * 0.11)
      g.stroke()
      g.save()
      g.globalCompositeOperation = "lighter"
      trace()
      g.strokeStyle = "rgba(55,214,160,.2)"
      g.lineWidth = T * 0.26
      g.stroke()
      g.restore()
      trace()
      g.setLineDash([T * 0.15, T * 0.12])
      g.lineDashOffset = -now * 0.035
      g.strokeStyle = "#8dffd0"
      g.lineWidth = Math.max(2.2, T * 0.05)
      g.stroke()
      g.setLineDash([])
      for (let i = 0; i < path.length; i += 2) {
        const [x0, y0, dx, dy] = path[i]!
        const [x1, y1] = path[i + 1]!
        const mx = (x0 + x1) / 2
        const my = (y0 + y1) / 2
        const w = T * 0.1
        g.fillStyle = "#0b2a20"
        g.beginPath()
        g.arc(mx, my, w * 1.25, 0, TAU)
        g.fill()
        g.strokeStyle = K.gold
        g.lineWidth = Math.max(2, T * 0.04)
        g.beginPath()
        g.moveTo(mx - dx * w * 0.5 - dy * w * 0.7, my - dy * w * 0.5 - dx * w * 0.7)
        g.lineTo(mx + dx * w * 0.6, my + dy * w * 0.6)
        g.lineTo(mx - dx * w * 0.5 + dy * w * 0.7, my - dy * w * 0.5 + dx * w * 0.7)
        g.stroke()
      }
      const [ex, ey] = path[path.length - 1]!
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.006)
      g.strokeStyle = `rgba(141,255,208,${0.5 + pulse * 0.5})`
      g.lineWidth = Math.max(2, T * 0.035)
      g.beginPath()
      g.arc(ex, ey, T * (0.36 + pulse * 0.05), 0, TAU)
      g.stroke()
    }
    for (const [tile, n] of stay) {
      const [c, r] = rc(tile)
      const x = px(c)
      const y = py(r)
      g.strokeStyle = K.gold
      g.lineWidth = Math.max(2, T * 0.035)
      g.setLineDash([T * 0.07, T * 0.09])
      g.lineDashOffset = now * 0.02
      g.beginPath()
      g.arc(x, y, T * 0.41, 0, TAU)
      g.stroke()
      g.setLineDash([])
      const dots = Math.min(n, 5)
      for (let i = 0; i < dots; i++) {
        g.fillStyle = K.gold
        g.beginPath()
        g.arc(x + (i - (dots - 1) / 2) * T * 0.11, y - T * 0.41, T * 0.04, 0, TAU)
        g.fill()
        g.strokeStyle = "#0b2a20"
        g.lineWidth = 1
        g.stroke()
      }
    }
    g.restore()
  }

  function drawGhosts(now: number) {
    if (ghosts === null || !ghosts.length) return
    const all = ghosts
    const D = 185
    const stagger = 26
    const hold = 1500
    const longest = Math.max(1, ...all.map((gh) => gh.trail.length - 1))
    const total = longest * D + all.length * stagger + hold
    const t = (now - ghostT0) % total
    const loop = Math.floor((now - ghostT0) / total)
    g.save()
    g.lineCap = "round"
    g.lineJoin = "round"
    // faint explorers first, then the timelines that end: crimson deaths, the emerald win on top
    const rank = (gh: GhostTrail) => (gh.outcome === "win" ? 2 : gh.outcome === "dead" ? 1 : 0)
    const order = all.map((_, i) => i).sort((a, b) => rank(all[a]!) - rank(all[b]!))
    for (const i of order) {
      const gh = all[i]!
      const color = GhostColor[gh.outcome]
      const n = gh.trail.length - 1
      const lt = t - i * stagger
      if (lt < 0 || n < 1) continue
      const dead = gh.outcome === "dead"
      const win = gh.outcome === "win"
      const bold = dead || win
      const spread = win ? 0 : dead ? 0.16 : 0.42
      const jx = (rnd(i * 3.7 + 1) - 0.5) * T * spread
      const jy = (rnd(i * 5.3 + 2) - 0.5) * T * spread
      const at = (k: number): Vec => {
        const [c, r] = rc(gh.trail[k]!)
        return [px(c) + jx, py(r) + jy]
      }
      const p = Math.min(n, lt / D)
      const k = Math.min(n - 1, Math.floor(p))
      const f = easeInOut(clamp(p - k, 0, 1))
      const a = at(k)
      const b = at(k + 1)
      const x = lerp(a[0], b[0], f)
      const y = lerp(a[1], b[1], f)
      const done = p >= n
      const te = lt - n * D
      // Exploring branches stay readable beside the bold endings: brighter heads, and trails that linger.
      let alpha = bold ? 0.95 : 0.78
      if (done) {
        alpha = win
          ? 0.85 + 0.15 * Math.sin(now * 0.008)
          : dead
            ? Math.max(0, 0.95 * (1 - te / 380))
            : Math.max(0.3, 0.78 - te / 700)
      }
      g.beginPath()
      const s0 = at(0)
      g.moveTo(s0[0], s0[1])
      for (let j = 1; j <= k; j++) {
        const q = at(j)
        g.lineTo(q[0], q[1])
      }
      g.lineTo(x, y)
      g.strokeStyle = color
      g.globalAlpha = win ? 0.55 : dead ? 0.62 : done ? 0.24 : 0.46
      g.lineWidth = Math.max(1.4, T * (win ? 0.032 : dead ? 0.034 : 0.026))
      g.stroke()
      if (alpha > 0.01) {
        const grow = done && dead ? 1 + (te / 380) * 0.9 : 1
        const rad = T * (bold ? 0.2 : 0.15) * grow
        if (bold) {
          g.globalAlpha = alpha * 0.55
          g.fillStyle = "#0c0e10"
          g.beginPath()
          g.arc(x, y, rad, 0, TAU)
          g.fill()
        }
        g.globalAlpha = alpha * (bold ? 0.5 : 0.24)
        g.fillStyle = color
        g.beginPath()
        g.arc(x, y, rad, 0, TAU)
        g.fill()
        g.globalAlpha = alpha
        g.strokeStyle = color
        g.lineWidth = Math.max(1.4, T * (bold ? 0.036 : 0.026))
        g.stroke()
        g.globalAlpha = alpha * 0.9
        g.beginPath()
        g.arc(x, y - rad * 0.36, rad * 0.5, 0, TAU)
        g.stroke()
      }
      if (done && ghostMarks[i] !== loop) {
        ghostMarks[i] = loop
        if (dead) {
          burst(x, y, "255,59,74", 12, 0.6, now)
          rings.push({ x, y, t0: now, dur: 420, r0: T * 0.15, r1: T * 0.6, color: "255,59,74", w: 2.5 })
        }
        if (win) {
          burst(x, y, "90,255,190", 16, 0.8, now)
          rings.push({ x, y, t0: now, dur: 620, r0: T * 0.2, r1: T * 0.95, color: "90,255,190", w: 2.5 })
        }
      }
      if (done && dead) {
        g.globalAlpha = clamp(te / 200, 0, 1) * 0.9
        g.strokeStyle = K.crimson
        g.lineWidth = Math.max(2, T * 0.045)
        const q = T * 0.085
        g.beginPath()
        g.moveTo(x - q, y - q)
        g.lineTo(x + q, y + q)
        g.moveTo(x + q, y - q)
        g.lineTo(x - q, y + q)
        g.stroke()
      }
    }
    g.restore()
  }

  function drawParticles(now: number, dt: number) {
    g.save()
    rings = rings.filter((ring) => now < ring.t0 + ring.dur)
    for (const ring of rings) {
      const p = (now - ring.t0) / ring.dur
      if (p < 0) continue
      g.globalCompositeOperation = "lighter"
      g.strokeStyle = `rgba(${ring.color},${(1 - p) * 0.9})`
      g.lineWidth = ring.w * (1 - p * 0.6)
      g.beginPath()
      g.arc(ring.x, ring.y, lerp(ring.r0, ring.r1, easeOut(p)), 0, TAU)
      g.stroke()
    }
    const s = dt / 1000
    particles = particles.filter((q) => q.life < q.max)
    for (const q of particles) {
      if (now < q.t0) continue
      q.life += dt
      q.x += q.vx * s
      q.y += q.vy * s
      const drag = Math.exp(-q.drag * s)
      q.vx *= drag
      q.vy = q.vy * drag + 60 * s
      const a = clamp(1 - q.life / q.max, 0, 1)
      g.globalCompositeOperation = q.glow ? "lighter" : "source-over"
      g.fillStyle = `rgba(${q.color},${a})`
      g.beginPath()
      g.arc(q.x, q.y, q.size * (0.5 + a * 0.5), 0, TAU)
      g.fill()
    }
    g.restore()
  }

  function drawOverlays(now: number) {
    const area = slab()
    const { h: bh, w: bw, x: bx, y: by } = area
    const e = now - rewindAt
    if (e >= 0 && e < Motion.sweepMs) {
      const p = e / Motion.sweepMs
      const x = rewindDir < 0 ? bx + bw * (1 - easeOut(p)) : bx + bw * easeOut(p)
      const a = 1 - p
      g.save()
      g.beginPath()
      g.rect(bx, by, bw, bh)
      g.clip()
      g.globalCompositeOperation = "lighter"
      const sweep = g.createLinearGradient(x, 0, x - rewindDir * T * 2.4, 0)
      sweep.addColorStop(0, `rgba(240,207,122,${0.4 * a})`)
      sweep.addColorStop(1, "rgba(240,207,122,0)")
      g.fillStyle = sweep
      g.fillRect(Math.min(x, x - rewindDir * T * 2.4), by, T * 2.4, bh)
      g.fillStyle = `rgba(255,244,214,${0.85 * a})`
      g.fillRect(x - 1, by, 2, bh)
      for (let i = 0; i < 6; i++) {
        g.fillStyle = `rgba(240,207,122,${0.1 * a})`
        g.fillRect(bx, by + rnd(i + Math.floor(e / 40)) * bh, bw, 1.5)
      }
      g.restore()
    }
    if (!editing && (P.state === "dead" || P.state === "timeout") && now >= P.at) {
      const a = clamp((now - P.at) / 300, 0, 1) * (P.state === "dead" ? 0.3 : 0.4)
      const cx = px(tv(P.x, now))
      const cy = py(tv(P.y, now))
      g.save()
      g.beginPath()
      g.rect(bx, by, bw, bh)
      g.clip()
      const vg = g.createRadialGradient(cx, cy, T * 0.8, cx, cy, Math.max(bw, bh))
      vg.addColorStop(0, "rgba(0,0,0,0)")
      vg.addColorStop(1, P.state === "dead" ? `rgba(60,6,2,${a * 2})` : `rgba(10,12,14,${a * 2})`)
      g.fillStyle = vg
      g.fillRect(bx, by, bw, bh)
      g.restore()
    }
    if (softlock && !editing) {
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0045)
      g.save()
      g.strokeStyle = `rgba(242,140,58,${0.35 + pulse * 0.5})`
      g.lineWidth = 2
      g.shadowColor = "rgba(255,90,40,.9)"
      g.shadowBlur = 8 + pulse * 14
      rr(g, bx + 1, by + 1, bw - 2, bh - 2, area.r)
      g.stroke()
      g.restore()
    }
    if (editing) {
      g.save()
      g.strokeStyle = "rgba(240,207,122,.16)"
      g.lineWidth = 1
      g.beginPath()
      for (let c = 0; c <= W; c++) {
        g.moveTo(ox + c * T + 0.5, oy)
        g.lineTo(ox + c * T + 0.5, oy + H * T)
      }
      for (let r = 0; r <= H; r++) {
        g.moveTo(ox, oy + r * T + 0.5)
        g.lineTo(ox + W * T, oy + r * T + 0.5)
      }
      g.stroke()
      g.restore()
    }
    if (hover >= 0 && hover < W * H) {
      const [c, r] = rc(hover)
      const x = ox + c * T
      const y = oy + r * T
      const m = T * 0.07
      const l = T * 0.2
      g.save()
      g.strokeStyle = editing ? "rgba(240,207,122,.95)" : "rgba(241,235,221,.7)"
      g.lineWidth = 2
      g.lineCap = "square"
      if (editing) {
        g.fillStyle = "rgba(240,207,122,.12)"
        g.fillRect(x, y, T, T)
      }
      for (const [qx, qy, sx, sy] of [
        [x + m, y + m, 1, 1],
        [x + T - m, y + m, -1, 1],
        [x + m, y + T - m, 1, -1],
        [x + T - m, y + T - m, -1, -1],
      ] as const) {
        g.beginPath()
        g.moveTo(qx + sx * l, qy)
        g.lineTo(qx, qy)
        g.lineTo(qx, qy + sy * l)
        g.stroke()
      }
      g.restore()
    }
  }

  function frame(now: number) {
    const dt = lastFrame < 0 ? 16 : Math.min(50, Math.max(0, now - lastFrame))
    lastFrame = now
    if (board === null || canvas.width < 2) return
    if (staticKey !== key()) buildStatic()
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, cw, ch)
    const st = now - shakeAt
    g.save()
    if (st < 280) {
      const k = shakeAmp * (1 - st / 280)
      g.translate(Math.sin(now * 0.11) * k, Math.cos(now * 0.14) * k)
    }
    g.drawImage(staticCv!, 0, 0, cw, ch)
    const lit = pressedSwitches(board)
    drawWires(now, lit)
    drawTerrain(now, lit)
    drawRails(now)
    drawBeams(now)
    drawEntities(now)
    drawInsight(now)
    drawGhosts(now)
    drawParticles(now, dt)
    drawOverlays(now)
    g.restore()
  }

  /** Brings the renderer's state up to a scene: a new level, a new cue, or a board edited in place. */
  function sync(scene: StageScene) {
    const nextLevelKey = `${scene.editing}|${scene.level.grid.join("/")}|${JSON.stringify(scene.level.tracks ?? [])}`
    if (nextLevelKey !== levelKey || editing !== scene.editing) {
      levelKey = nextLevelKey
      editing = scene.editing
      setLevel(scene.level)
      cueSeq = -1
    }
    if (scene.cue.seq !== cueSeq || board === null) {
      cueSeq = scene.cue.seq
      const { cue } = scene
      if (cue.kind === "step" && cue.from !== null && cue.move !== null && board !== null) {
        step(cue.from, scene.board, cue.move, scene.status, scene.reason)
      } else {
        snap(
          scene.board,
          scene.status,
          scene.reason,
          cue.kind === "rewind" ? "back" : cue.kind === "forward" ? "forward" : null
        )
      }
    } else if (board !== null && !sameBoard(scene.board, board)) {
      // The same cue with a new board object: the editor repainted a tile, so cut to it.
      snap(scene.board, scene.status, scene.reason, null)
    }
    if (!sameTrail(insight, scene.insight))
      insight = scene.insight !== null && scene.insight.length > 1 ? scene.insight : null
    const nextGhostsKey = ghostKey(scene.ghosts)
    if (nextGhostsKey !== ghostsKey) {
      ghostsKey = nextGhostsKey
      ghosts = scene.ghosts
      ghostT0 = clock
      ghostMarks = []
    }
    softlock = scene.softlock
  }

  resize()

  return {
    render: (scene, nextHover, now) => {
      clock = now
      sync(scene)
      hover = nextHover
      frame(now)
    },
    resize,
    tileAt: (clientX, clientY) => {
      const rect = canvas.getBoundingClientRect()
      const c = Math.floor((clientX - rect.left - ox) / T)
      const r = Math.floor((clientY - rect.top - oy) / T)
      return c < 0 || r < 0 || c >= W || r >= H ? undefined : { c, r, tile: r * W + c }
    },
  }
}
