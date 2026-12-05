import type { CableId } from "#domain/patchbay"

import { ApronSin, ApronCos, ApronHingeY, apronSurfaceZ } from "./layout.ts"
import type { Vec3 } from "./math3d.ts"
import { dot3, cross3, len3, norm3, sub3, vec3 } from "./math3d.ts"

export interface VerletNode3D {
  x: number
  y: number
  z: number
  px: number
  py: number
  pz: number
}

export interface VerletRope3D {
  readonly id: CableId
  readonly nodes: VerletNode3D[]
  slopedPanel: boolean
  slopedStart: boolean
  slopedEnd: boolean
  restLength: number
  initialized: boolean
  lastStartX: number
  lastStartY: number
  lastStartZ: number
  lastEndX: number
  lastEndY: number
  lastEndZ: number
  settled: boolean
  accumulator: number
  quietSteps: number
}

export const RopeNodeCount = 18

export const RopeFixedDt = 1 / 120

export const RopePanelMinZ = 0.24

const MaxSubstepsPerFrame = 6

const GravityY = -26

const LinearDrag = 12.5

const DepthDrag = 15

const DepthSpring = 60

const ConstraintIterations = 28

const DefaultFloorMinY = -1.82

const StrainRelief = 0.6

const LengthChaseRate = 20

const ContactFriction = 0.55

export const RopeContactSkin = 0.004

const SleepSpeed = 0.05

const SleepWindowSteps = 30

const SeedMaxSteps = 120

const SettleMaxSteps = 240

const AnchorMoveWakeEps = 1e-4

const AnchorJumpDistance = 0.3

const LengthWakeEps = 1e-4

const FixedDtSq = RopeFixedDt * RopeFixedDt

const LinearDecay = Math.exp(-LinearDrag * RopeFixedDt)

const DepthDecay = Math.exp(-DepthDrag * RopeFixedDt)

const LengthChaseAlpha = 1 - Math.exp(-LengthChaseRate * RopeFixedDt)

export const createRope3D = (id: CableId): VerletRope3D => ({
  id,
  nodes: Array.from({ length: RopeNodeCount }, () => ({ x: 0, y: 0, z: 0.4, px: 0, py: 0, pz: 0.4 })),
  slopedPanel: false,
  slopedStart: false,
  slopedEnd: false,
  restLength: 0.12,
  initialized: false,
  lastStartX: 0,
  lastStartY: 0,
  lastStartZ: 0,
  lastEndX: 0,
  lastEndY: 0,
  lastEndZ: 0,
  settled: false,
  accumulator: 0,
  quietSteps: 0,
})

const pinNode = (node: VerletNode3D | undefined, at: Vec3): void => {
  if (node === undefined) {
    return
  }

  node.x = at.x
  node.y = at.y
  node.z = at.z
  node.px = at.x
  node.py = at.y
  node.pz = at.z
}

const pinRopeEndpoints = (rope: VerletRope3D, start: Vec3, end: Vec3): void => {
  pinNode(rope.nodes[0], start)
  pinNode(rope.nodes.at(-1), end)
}

const guideNode = (
  node: VerletNode3D | undefined,
  anchor: Vec3,
  reach: number,
  stiffness: number,
  sloped: boolean
): void => {
  if (node === undefined) {
    return
  }

  node.x += (anchor.x - node.x) * stiffness
  node.y += (anchor.y + (sloped ? ApronSin * reach : 0) - node.y) * stiffness
  node.z += (anchor.z + (sloped ? ApronCos : 1) * reach - node.z) * stiffness
}

const applyStrainRelief = (rope: VerletRope3D, start: Vec3, end: Vec3): void => {
  const lastIdx = rope.nodes.length - 1
  const seg = rope.restLength

  guideNode(rope.nodes[1], start, seg, StrainRelief, rope.slopedStart)
  guideNode(rope.nodes[lastIdx - 1], end, seg, StrainRelief, rope.slopedEnd)
  guideNode(rope.nodes[2], start, seg * 1.82, 0.014, rope.slopedStart)
  guideNode(rope.nodes[lastIdx - 2], end, seg * 1.82, 0.014, rope.slopedEnd)
}

const panelLimit = (rope: VerletRope3D, y: number) =>
  rope.slopedPanel && y < ApronHingeY ? apronSurfaceZ(y) + RopePanelMinZ / ApronCos : RopePanelMinZ

const clampRopeBounds = (rope: VerletRope3D, floorMinY: number): void => {
  const lastIdx = rope.nodes.length - 1

  for (let i = 1; i < lastIdx; i += 1) {
    const node = rope.nodes[i]

    if (node === undefined) {
      continue
    }

    node.z = Math.max(node.z, panelLimit(rope, node.y))

    if (node.y < floorMinY) {
      node.y = floorMinY
    }
  }
}

const applyContactFriction = (rope: VerletRope3D, floorMinY: number): void => {
  const lastIdx = rope.nodes.length - 1

  for (let i = 1; i < lastIdx; i += 1) {
    const node = rope.nodes[i]

    if (node === undefined) {
      continue
    }

    node.pz = Math.max(node.pz, panelLimit(rope, node.py))
    node.py = Math.max(node.py, floorMinY)
    const onPanel = node.z <= panelLimit(rope, node.y) + RopeContactSkin
    const onFloor = node.y <= floorMinY + RopeContactSkin

    if (!onPanel && !onFloor) {
      continue
    }

    node.px = node.x - (node.x - node.px) * ContactFriction

    if (onPanel) {
      node.pz = Math.min(node.pz, node.z)
      node.py = node.y - (node.y - node.py) * ContactFriction
    }

    if (onFloor) {
      node.py = Math.min(node.py, node.y)
      node.pz = node.z - (node.z - node.pz) * ContactFriction
    }
  }
}

const solveRope3DConstraints = (rope: VerletRope3D, start: Vec3, end: Vec3, floorMinY: number): void => {
  const lastIdx = rope.nodes.length - 1
  const rest = rope.restLength

  for (let iter = 0; iter < ConstraintIterations; iter += 1) {
    pinRopeEndpoints(rope, start, end)
    applyStrainRelief(rope, start, end)
    const reverse = iter % 2 === 1

    for (let step = 0; step < lastIdx; step += 1) {
      const i = reverse ? lastIdx - 1 - step : step
      const a = rope.nodes[i]
      const b = rope.nodes[i + 1]

      if (a === undefined || b === undefined) {
        continue
      }

      const sx = b.x - a.x
      const sy = b.y - a.y
      const sz = b.z - a.z
      const current = Math.hypot(sx, sy, sz) || 0.0001
      const diff = (current - rest) / current

      if (i === 0) {
        b.x -= sx * diff
        b.y -= sy * diff
        b.z -= sz * diff
      } else if (i === lastIdx - 1) {
        a.x += sx * diff
        a.y += sy * diff
        a.z += sz * diff
      } else {
        a.x += sx * diff * 0.5
        a.y += sy * diff * 0.5
        a.z += sz * diff * 0.5
        b.x -= sx * diff * 0.5
        b.y -= sy * diff * 0.5
        b.z -= sz * diff * 0.5
      }
    }

    for (let i = 1; i < lastIdx; i += 1) {
      const a = rope.nodes[i - 1]
      const b = rope.nodes[i]
      const c = rope.nodes[i + 1]

      if (a && b && c) {
        const chord = Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z)
        const flex = 0.12 * Math.max(0, 1 - chord / (1.94 * rest))
        b.x += ((a.x + c.x) * 0.5 - b.x) * flex
        b.y += ((a.y + c.y) * 0.5 - b.y) * flex
        b.z += ((a.z + c.z) * 0.5 - b.z) * flex
      }
    }

    clampRopeBounds(rope, floorMinY)
  }

  pinRopeEndpoints(rope, start, end)
}

const relaxLengthWithoutImpulse = (rope: VerletRope3D, floorMinY: number): void => {
  const lastIdx = rope.nodes.length - 1
  const [first] = rope.nodes
  const last = rope.nodes.at(-1)

  if (first === undefined || last === undefined) {
    return
  }

  const start = vec3(first.x, first.y, first.z)
  const end = vec3(last.x, last.y, last.z)

  for (let i = 1; i < lastIdx; i += 1) {
    const node = rope.nodes[i]

    if (node !== undefined) {
      node.px = node.x - node.px
      node.py = node.y - node.py
      node.pz = node.z - node.pz
    }
  }

  solveRope3DConstraints(rope, start, end, floorMinY)

  for (let i = 1; i < lastIdx; i += 1) {
    const node = rope.nodes[i]

    if (node !== undefined) {
      node.px = node.x - node.px
      node.py = node.y - node.py
      node.pz = node.z - node.pz
    }
  }
}

const carryRopeWithAnchors = (
  rope: VerletRope3D,
  start: Vec3,
  end: Vec3,
  targetSeg: number,
  floorMinY: number
): void => {
  const lastIdx = rope.nodes.length - 1
  const sx = start.x - rope.lastStartX
  const sy = start.y - rope.lastStartY
  const sz = start.z - rope.lastStartZ
  const ex = end.x - rope.lastEndX
  const ey = end.y - rope.lastEndY
  const ez = end.z - rope.lastEndZ

  for (let i = 1; i < lastIdx; i += 1) {
    const node = rope.nodes[i]

    if (node === undefined) {
      continue
    }

    const t = i / lastIdx
    const dx = sx + (ex - sx) * t
    const dy = sy + (ey - sy) * t
    const dz = sz + (ez - sz) * t
    node.x += dx
    node.y += dy
    node.z += dz
    node.px += dx
    node.py += dy
    node.pz += dz
  }

  pinRopeEndpoints(rope, start, end)
  rope.restLength = targetSeg
  relaxLengthWithoutImpulse(rope, floorMinY)
}

const lerpAnchor = (from: Vec3, to: Vec3, u: number): Vec3 =>
  u >= 1 ? to : vec3(from.x + (to.x - from.x) * u, from.y + (to.y - from.y) * u, from.z + (to.z - from.z) * u)

const restPlaneZOf = (start: Vec3, end: Vec3, archZ: number): number =>
  Math.max(RopePanelMinZ + 0.14, Math.min(start.z, end.z) - 0.04 + archZ * 0.68)

const targetSegmentOf = (rope: VerletRope3D, start: Vec3, end: Vec3, slack: number): number => {
  const dist = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z)

  return Math.max(dist * 1.12 + slack, 1.32) / (rope.nodes.length - 1)
}

const freezeRope = (rope: VerletRope3D): void => {
  for (const node of rope.nodes) {
    node.px = node.x
    node.py = node.y
    node.pz = node.z
  }

  rope.settled = true
  rope.quietSteps = 0
  rope.accumulator = 0
}

const fixedStepRope3D = (
  rope: VerletRope3D,
  start: Vec3,
  end: Vec3,
  targetSeg: number,
  restPlaneZ: number,
  floorMinY: number
): void => {
  const lastIdx = rope.nodes.length - 1
  const nextRest = rope.restLength + (targetSeg - rope.restLength) * LengthChaseAlpha

  if (Math.abs(nextRest - rope.restLength) > 1e-7) {
    rope.restLength = nextRest
    relaxLengthWithoutImpulse(rope, floorMinY)
  }

  for (let i = 1; i < lastIdx; i += 1) {
    const node = rope.nodes[i]

    if (node === undefined) {
      continue
    }

    const vx = (node.x - node.px) * LinearDecay
    const vy = (node.y - node.py) * LinearDecay
    const vz = (node.z - node.pz) * DepthDecay

    node.px = node.x
    node.py = node.y
    node.pz = node.z
    node.x += vx
    node.y += vy + GravityY * FixedDtSq
    node.z += vz + (restPlaneZ - node.z) * DepthSpring * FixedDtSq
  }

  solveRope3DConstraints(rope, start, end, floorMinY)
  applyContactFriction(rope, floorMinY)

  let maxDisplacement = 0

  for (let i = 1; i < lastIdx; i += 1) {
    const node = rope.nodes[i]

    if (node !== undefined) {
      maxDisplacement = Math.max(maxDisplacement, Math.hypot(node.x - node.px, node.y - node.py, node.z - node.pz))
    }
  }

  const speed = maxDisplacement / RopeFixedDt
  const lengthSettled = Math.abs(targetSeg - rope.restLength) < LengthWakeEps

  rope.quietSteps = speed < SleepSpeed && lengthSettled ? rope.quietSteps + 1 : 0

  if (rope.quietSteps >= SleepWindowSteps) {
    freezeRope(rope)
  }
}

const rememberAnchors = (rope: VerletRope3D, start: Vec3, end: Vec3): void => {
  rope.lastStartX = start.x
  rope.lastStartY = start.y
  rope.lastStartZ = start.z
  rope.lastEndX = end.x
  rope.lastEndY = end.y
  rope.lastEndZ = end.z
}

const runUntilSettled = (
  rope: VerletRope3D,
  start: Vec3,
  end: Vec3,
  slack: number,
  archZ: number,
  floorMinY: number,
  maxSteps: number
): void => {
  const targetSeg = targetSegmentOf(rope, start, end, slack)
  const restPlaneZ = restPlaneZOf(start, end, archZ)
  rope.settled = false

  for (let step = 0; step < maxSteps && !rope.settled; step += 1) {
    fixedStepRope3D(rope, start, end, targetSeg, restPlaneZ, floorMinY)
  }

  rope.accumulator = 0
}

const seedRope3D = (
  rope: VerletRope3D,
  start: Vec3,
  end: Vec3,
  slack: number,
  archZ: number,
  floorMinY: number
): void => {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const dz = end.z - start.z
  const dist = Math.hypot(dx, dy, dz)
  rope.restLength = targetSegmentOf(rope, start, end, slack)
  const sag = Math.min(0.62, Math.max(0.32, slack * 0.6 + dist * 0.15))
  const restPlaneZ = restPlaneZOf(start, end, archZ)

  for (let i = 0; i < rope.nodes.length; i += 1) {
    const t = i / (rope.nodes.length - 1)
    const parabola = 4 * t * (1 - t)
    const baseZ = start.z + dz * t

    pinNode(
      rope.nodes[i],
      vec3(
        start.x + dx * t,
        Math.max(floorMinY, start.y + dy * t - sag * parabola),
        Math.max(RopePanelMinZ, baseZ + (restPlaneZ - baseZ) * parabola)
      )
    )
  }

  rope.quietSteps = 0
  rope.initialized = true
  rememberAnchors(rope, start, end)
  runUntilSettled(rope, start, end, slack, archZ, floorMinY, SeedMaxSteps)
}

const wakeOnAnchorChange = (rope: VerletRope3D, start: Vec3, end: Vec3, targetSeg: number): void => {
  const anchorDelta =
    Math.hypot(start.x - rope.lastStartX, start.y - rope.lastStartY, start.z - rope.lastStartZ) +
    Math.hypot(end.x - rope.lastEndX, end.y - rope.lastEndY, end.z - rope.lastEndZ)

  if (anchorDelta > AnchorMoveWakeEps || Math.abs(targetSeg - rope.restLength) > LengthWakeEps) {
    rope.settled = false
  }
}

export const settleRope3D = (
  rope: VerletRope3D,
  start: Vec3,
  end: Vec3,
  slack: number,
  archZ: number,
  floorMinY = DefaultFloorMinY
): void => {
  if (!rope.initialized) {
    seedRope3D(rope, start, end, slack, archZ, floorMinY)
  }

  wakeOnAnchorChange(rope, start, end, targetSegmentOf(rope, start, end, slack))
  rememberAnchors(rope, start, end)

  if (rope.settled) {
    return
  }

  runUntilSettled(rope, start, end, slack, archZ, floorMinY, SettleMaxSteps)
  freezeRope(rope)
}

export const stepRope3D = (
  rope: VerletRope3D,
  start: Vec3,
  end: Vec3,
  dtSec: number,
  slack: number,
  archZ: number,
  floorMinY = DefaultFloorMinY
): void => {
  if (!rope.initialized) {
    seedRope3D(rope, start, end, slack, archZ, floorMinY)

    return
  }

  const targetSeg = targetSegmentOf(rope, start, end, slack)
  wakeOnAnchorChange(rope, start, end, targetSeg)

  const startJump = Math.hypot(start.x - rope.lastStartX, start.y - rope.lastStartY, start.z - rope.lastStartZ)
  const endJump = Math.hypot(end.x - rope.lastEndX, end.y - rope.lastEndY, end.z - rope.lastEndZ)
  const jumped = startJump > AnchorJumpDistance || endJump > AnchorJumpDistance

  if (jumped) {
    carryRopeWithAnchors(rope, start, end, targetSeg, floorMinY)
  }

  if (rope.settled) {
    rememberAnchors(rope, start, end)

    return
  }

  const fromStart = jumped ? start : vec3(rope.lastStartX, rope.lastStartY, rope.lastStartZ)
  const fromEnd = jumped ? end : vec3(rope.lastEndX, rope.lastEndY, rope.lastEndZ)
  rememberAnchors(rope, start, end)

  const restPlaneZ = restPlaneZOf(start, end, archZ)
  rope.accumulator = Math.min(rope.accumulator + Math.max(0, dtSec), RopeFixedDt * MaxSubstepsPerFrame)
  const substeps = Math.floor(rope.accumulator / RopeFixedDt)

  for (let k = 1; k <= substeps && !rope.settled; k += 1) {
    rope.accumulator -= RopeFixedDt
    const u = k / substeps
    fixedStepRope3D(
      rope,
      lerpAnchor(fromStart, start, u),
      lerpAnchor(fromEnd, end, u),
      targetSeg,
      restPlaneZ,
      floorMinY
    )
  }

  pinRopeEndpoints(rope, start, end)
}

export const impulseRope3D = (rope: VerletRope3D, dropSpeed: number, outwardSpeed: number): void => {
  rope.settled = false
  rope.quietSteps = 0
  const lastIdx = rope.nodes.length - 1

  for (let i = 1; i < lastIdx; i += 1) {
    const node = rope.nodes[i]

    if (node !== undefined) {
      const weight = Math.sin((i / lastIdx) * Math.PI)
      node.py += dropSpeed * weight * RopeFixedDt
      node.pz -= outwardSpeed * weight * RopeFixedDt
    }
  }
}

const catmullRom = (p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 => {
  const t2 = t * t
  const t3 = t2 * t

  const evalAxis = (a: number, b: number, c: number, d: number): number =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)

  return vec3(evalAxis(p0.x, p1.x, p2.x, p3.x), evalAxis(p0.y, p1.y, p2.y, p3.y), evalAxis(p0.z, p1.z, p2.z, p3.z))
}

export const sampleRopeSpline = (rope: VerletRope3D, sampleCount: number): Vec3[] => {
  const pts: Vec3[] = []
  const count = rope.nodes.length

  if (count < 2) {
    return pts
  }

  const alpha = rope.settled ? 1 : Math.min(1, Math.max(0, rope.accumulator / RopeFixedDt))

  const getNode = (idx: number): Vec3 => {
    const clamped = Math.max(0, Math.min(count - 1, idx))
    const node = rope.nodes[clamped]

    if (node === undefined) {
      return vec3(0, 0, 0.3)
    }

    return vec3(
      node.px + (node.x - node.px) * alpha,
      node.py + (node.y - node.py) * alpha,
      node.pz + (node.z - node.pz) * alpha
    )
  }

  for (let s = 0; s < sampleCount; s += 1) {
    const u = (s / Math.max(1, sampleCount - 1)) * (count - 1)
    const idx = Math.min(count - 2, Math.floor(u))
    const frac = u - idx
    pts.push(catmullRom(getNode(idx - 1), getNode(idx), getNode(idx + 1), getNode(idx + 2), frac))
  }

  return pts
}

const unitClamp = (v: number) => Math.max(0, Math.min(1, v))

export const closestCablePoints = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => {
  const u = sub3(b, a)
  const v = sub3(d, c)
  const w = sub3(a, c)
  const uu = dot3(u, u)
  const uv = dot3(u, v)
  const vv = dot3(v, v)
  const uw = dot3(u, w)
  const vw = dot3(v, w)
  const det = uu * vv - uv * uv
  const guess = det > 1e-12 ? unitClamp((uv * vw - vv * uw) / det) : 0
  const t = unitClamp((guess * uv + vw) / Math.max(vv, 1e-12))
  const s = unitClamp((t * uv - uw) / Math.max(uu, 1e-12))
  const delta = vec3(w.x + s * u.x - t * v.x, w.y + s * u.y - t * v.y, w.z + s * u.z - t * v.z)

  return { s, t, delta, distance: len3(delta) }
}

const moveCablePoint = (path: Vec3[], i: number, n: Vec3, amount: number) => {
  const p = path[i]

  if (p && amount !== 0) {
    path[i] = vec3(p.x + n.x * amount, p.y + n.y * amount, p.z + n.z * amount)
  }
}

const disjointCableBounds = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, gap: number) =>
  Math.max(a.x, b.x) + gap < Math.min(c.x, d.x) ||
  Math.max(c.x, d.x) + gap < Math.min(a.x, b.x) ||
  Math.max(a.y, b.y) + gap < Math.min(c.y, d.y) ||
  Math.max(c.y, d.y) + gap < Math.min(a.y, b.y)

export const separateCableCapsules = (inner: Vec3[], outer: Vec3[], spacing: number): void => {
  for (let pass = 0; pass < 20; pass += 1) {
    let corrected = false

    for (let i = 0; i + 1 < inner.length; i += 1) {
      for (let j = 0; j + 1 < outer.length; j += 1) {
        const a = inner[i]
        const b = inner[i + 1]
        const c = outer[j]
        const d = outer[j + 1]

        if (!a || !b || !c || !d || disjointCableBounds(a, b, c, d, spacing)) {
          continue
        }

        const { s, t, delta, distance } = closestCablePoints(a, b, c, d)

        if (distance >= spacing - 0.00001) {
          continue
        }

        const insideA = i === 0 ? 0 : 1 - s
        const insideB = i + 2 === inner.length ? 0 : s
        const outsideC = j === 0 ? 0 : 1 - t
        const outsideD = j + 2 === outer.length ? 0 : t
        const weight = (insideA ** 2 + insideB ** 2) * 0.25 + outsideC ** 2 + outsideD ** 2

        if (weight < 0.0001) {
          continue
        }

        const n =
          distance > 0.00001 ? norm3(vec3(-delta.x, -delta.y, Math.max(0.24 * distance, -delta.z))) : vec3(0, 0, 1)

        const shift = Math.min(2 * spacing, (spacing - distance + 0.00002) / weight)
        moveCablePoint(inner, i, n, -0.25 * insideA * shift)
        moveCablePoint(inner, i + 1, n, -0.25 * insideB * shift)
        moveCablePoint(outer, j, n, outsideC * shift)
        moveCablePoint(outer, j + 1, n, outsideD * shift)
        corrected = true
      }
    }

    if (!corrected) {
      return
    }
  }
}

export const resolveRopeContact = (
  inner: VerletRope3D,
  outer: VerletRope3D,
  spacing: number,
  reducedMotion: boolean
): boolean => {
  const paths: [Vec3[], Vec3[]] = [[...inner.nodes], [...outer.nodes]]
  separateCableCapsules(paths[0], paths[1], spacing)
  let moving = false

  for (const [rope, path] of [
    [inner, paths[0]],
    [outer, paths[1]],
  ] as const) {
    for (const [i, p] of path.entries()) {
      const node = rope.nodes[i]

      if (!node || node === p) {
        continue
      }

      node.px += p.x - node.x
      node.py += p.y - node.y
      node.pz += p.z - node.z
      node.x = p.x
      node.y = p.y
      node.z = p.z

      if (!reducedMotion) {
        rope.settled = false
        rope.quietSteps = 0
        moving = true
      }
    }
  }

  return moving
}

export interface TubeFrame {
  readonly center: Vec3
  readonly normal: Vec3
  readonly binormal: Vec3
  readonly arcLength: number
}

export const computeTubeFrames = (points: readonly Vec3[]): readonly TubeFrame[] => {
  const frames: TubeFrame[] = []

  if (points.length < 2) {
    return frames
  }

  let prevNormal = vec3(0, 0, 1)
  let arcLength = 0

  for (let i = 0; i < points.length; i += 1) {
    const curr = points[i]

    if (curr === undefined) {
      continue
    }

    const prev = points[Math.max(0, i - 1)] ?? curr
    const next = points[Math.min(points.length - 1, i + 1)] ?? curr

    if (i > 0) {
      arcLength += len3(sub3(curr, prev))
    }

    const tangent = norm3(sub3(next, prev))
    let binormal = cross3(tangent, prevNormal)

    if (len3(binormal) < 1e-4) {
      binormal = cross3(tangent, vec3(0, 1, 0))
    }

    binormal = norm3(binormal)
    const normal = norm3(cross3(binormal, tangent))
    prevNormal = normal

    frames.push({
      center: curr,
      normal,
      binormal,
      arcLength,
    })
  }

  return frames
}

export const CableShadowPoints = 9

export const writeCableShadow = (data: Float32Array, offset: number, spline: readonly Vec3[], radius: number): void => {
  for (let i = 0; i < CableShadowPoints; i += 1) {
    const pt = spline[Math.round((i * (spline.length - 1)) / (CableShadowPoints - 1))]
    const j = offset + i * 4
    data[j] = pt?.x ?? 0
    data[j + 1] = pt?.y ?? 0
    data[j + 2] = pt?.z ?? 0
    data[j + 3] = pt === undefined ? 0 : radius
  }
}
