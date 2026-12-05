import { assert, describe, it } from "@effect/vitest"

import type { Vec3 } from "../src/render/rack3d/math3d.ts"
import { vec3 } from "../src/render/rack3d/math3d.ts"
import type { VerletRope3D } from "../src/render/rack3d/verlet3d.ts"
import {
  createRope3D,
  impulseRope3D,
  RopeContactSkin,
  RopeFixedDt,
  RopePanelMinZ,
  sampleRopeSpline,
  settleRope3D,
  stepRope3D,
} from "../src/render/rack3d/verlet3d.ts"

const FloorMinY = -1.82

const Slack = 0.22

const ArchZ = 0.26

const PlugTop = 0.52

const PulledOut = 0.52

const SeatRate = 24

const Start = vec3(-1.48, -1.24, PlugTop)

const Jack = vec3(-0.66, -1.24, PlugTop)

const RaisedDrag = vec3(-0.2, 0.4, PlugTop + PulledOut)

const FrameRates = [30, 60, 120, 144, 240] as const

interface Trace {
  readonly settledAt: number | null
  readonly sag: readonly number[]
  readonly energy: readonly number[]
  readonly times: readonly number[]
  readonly minZ: number
  readonly minY: number
  readonly frozenMidAir: boolean
}

const sagOf = (rope: VerletRope3D): number => Math.min(...rope.nodes.map((node) => node.y))

const kineticOf = (rope: VerletRope3D): number =>
  rope.nodes.reduce(
    (sum, node) =>
      sum + ((node.x - node.px) ** 2 + (node.y - node.py) ** 2 + (node.z - node.pz) ** 2) / RopeFixedDt ** 2,
    0
  )

const maxNodeDistance = (a: VerletRope3D, b: VerletRope3D): number =>
  Math.max(
    ...a.nodes.map((node, i) => {
      const other = b.nodes[i]

      return other === undefined ? Infinity : Math.hypot(node.x - other.x, node.y - other.y, node.z - other.z)
    })
  )

const equilibriumAt = (start: Vec3, end: Vec3, slack = Slack, floorMinY = FloorMinY): VerletRope3D => {
  const rope = createRope3D("cyan")
  settleRope3D(rope, start, end, slack, ArchZ, floorMinY)
  settleRope3D(rope, start, end, slack, ArchZ, floorMinY)

  return rope
}

const settledAtDrag = (hz: number, drag: Vec3): VerletRope3D => {
  const rope = createRope3D("cyan")

  for (let frame = 0; frame < hz * 4 && !rope.settled; frame += 1) {
    stepRope3D(rope, Start, drag, 1 / hz, Slack, ArchZ, FloorMinY)
  }

  return rope
}

const glideTo = (rope: VerletRope3D, hz: number, from: Vec3, to: Vec3, seconds: number): void => {
  const frames = Math.round(seconds * hz)

  for (let frame = 1; frame <= frames; frame += 1) {
    const u = frame / frames
    const e = u * u * (3 - 2 * u)
    const at = vec3(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e, from.z + (to.z - from.z) * e)
    stepRope3D(rope, Start, at, 1 / hz, Slack, ArchZ, FloorMinY)
  }
}

const releaseIntoJack = (rope: VerletRope3D, hz: number, seconds: number, reference: VerletRope3D): Trace => {
  const dt = 1 / hz
  const sag: number[] = []
  const energy: number[] = []
  const times: number[] = []
  let pull = PulledOut
  let settledAt: number | null = null
  let minZ = Infinity
  let minY = Infinity
  let frozenMidAir = false

  impulseRope3D(rope, 0.9, 0)

  for (let frame = 1; frame <= Math.round(seconds * hz); frame += 1) {
    pull *= Math.exp(-SeatRate * dt)
    stepRope3D(rope, Start, vec3(Jack.x, Jack.y, PlugTop + pull), dt, Slack, ArchZ, FloorMinY)
    const t = frame * dt
    times.push(t)
    sag.push(sagOf(rope))
    energy.push(kineticOf(rope))

    for (const node of rope.nodes) {
      minZ = Math.min(minZ, node.z)
      minY = Math.min(minY, node.y)
    }

    if (rope.settled) {
      settledAt ??= t
      frozenMidAir ||= maxNodeDistance(rope, reference) > 0.01
    } else {
      settledAt = null
    }
  }

  return { settledAt, sag, energy, times, minZ, minY, frozenMidAir }
}

const anchorsAt = (y: number): readonly [Vec3, Vec3] => [vec3(-1.48, y, PlugTop), vec3(-0.66, y, PlugTop)]

const windowPeaks = (trace: Trace, width: number, count: number): readonly number[] =>
  Array.from({ length: count }, (_, w) =>
    Math.max(
      0,
      ...trace.energy.filter(
        (_energy, i) => (trace.times[i] ?? 0) > w * width && (trace.times[i] ?? 0) <= (w + 1) * width
      )
    )
  )

describe("Rack3D patch cable physics", () => {
  it("drops from a raised drag to the same catenary at 30, 60, 120, 144, and 240 Hz without freezing mid-air", () => {
    const reference = equilibriumAt(Start, Jack)
    const finals: VerletRope3D[] = []

    for (const hz of FrameRates) {
      const rope = settledAtDrag(hz, RaisedDrag)
      assert.isTrue(rope.settled, `${hz}Hz rope rests under the dragged plug`)
      assert.isAbove(sagOf(rope), sagOf(reference) + 0.05, `${hz}Hz raised cable starts well above its jack sag`)

      const trace = releaseIntoJack(rope, hz, 1.5, reference)

      assert.isFalse(trace.frozenMidAir, `${hz}Hz rope never sleeps away from equilibrium`)
      assert.isNotNull(trace.settledAt, `${hz}Hz rope comes to rest within 1.5s`)
      assert.isAtMost(trace.settledAt ?? Infinity, 1, `${hz}Hz settle time`)
      assert.isBelow(maxNodeDistance(rope, reference), 0.01, `${hz}Hz final shape matches the catenary`)
      finals.push(rope)
    }

    for (const rope of finals) {
      assert.isBelow(maxNodeDistance(rope, finals[1] ?? rope), 5e-3)
    }
  })

  it("follows the same motion curve at every frame rate while the cable is falling", () => {
    const sampleAt = [0.1, 0.2, 0.3, 0.5] as const

    const curves = FrameRates.map((hz) => {
      const rope = settledAtDrag(hz, RaisedDrag)
      glideTo(rope, hz, RaisedDrag, vec3(Jack.x, Jack.y, PlugTop + PulledOut), 0.3)
      const trace = releaseIntoJack(rope, hz, 0.6, equilibriumAt(Start, Jack))

      return sampleAt.map((at) => trace.sag[trace.times.findIndex((t) => t >= at - 1e-9)] ?? 0)
    })

    const baseline = curves[1] ?? []

    for (const curve of curves) {
      for (const [i, value] of curve.entries()) {
        assert.approximately(value, baseline[i] ?? 0, 0.02)
      }
    }
  })

  it("settles a dragged-and-released cable smoothly with decaying energy and no rebound", () => {
    for (const hz of [60, 120, 144] as const) {
      const reference = equilibriumAt(Start, Jack)
      const rope = settledAtDrag(hz, RaisedDrag)
      glideTo(rope, hz, RaisedDrag, vec3(Jack.x, Jack.y, PlugTop + PulledOut), 0.3)
      const trace = releaseIntoJack(rope, hz, 1.5, reference)
      const eq = sagOf(reference)

      assert.isNotNull(trace.settledAt, `${hz}Hz settles`)
      assert.isAtMost(trace.settledAt ?? Infinity, 1, `${hz}Hz settles within 1s of release`)

      const peaks = windowPeaks(trace, 0.1, 10)
      const peakIndex = peaks.indexOf(Math.max(...peaks))

      for (let w = peakIndex + 1; w < peaks.length; w += 1) {
        assert.isAtMost(peaks[w] ?? 0, (peaks[w - 1] ?? 0) * 1.1 + 1e-3, `${hz}Hz energy window ${w} decays`)
      }

      const lowest = Math.min(...trace.sag)
      assert.isBelow(eq - lowest, 0.05, `${hz}Hz undershoot below the rest sag`)

      let crossings = 0
      let side = 0

      for (const value of trace.sag) {
        const offset = value - eq
        let next = side

        if (offset > 0.005) {
          next = 1
        } else if (offset < -0.005) {
          next = -1
        }

        if (side !== 0 && next !== side) {
          crossings += 1
        }

        side = next
      }

      assert.isAtMost(crossings, 2, `${hz}Hz rest-sag crossings`)
    }
  })

  it("never clips behind the panel or through the floor and rests on contact without rebounding", () => {
    const rope = createRope3D("orange")
    const [highStart, highEnd] = anchorsAt(-0.9)

    for (let frame = 0; frame < 240; frame += 1) {
      stepRope3D(rope, highStart, highEnd, 1 / 120, Slack, ArchZ, FloorMinY)
    }

    assert.isTrue(rope.settled)
    assert.isAbove(sagOf(rope), FloorMinY + 0.3)

    const sagTrack: number[] = []

    for (let frame = 1; frame <= 144 * 1.5; frame += 1) {
      const [start, end] = anchorsAt(-0.9 - 0.7 * Math.min(1, frame / 22))
      stepRope3D(rope, start, end, 1 / 144, Slack, ArchZ, FloorMinY)
      sagTrack.push(sagOf(rope))
    }

    const floorHit = sagTrack.findIndex((y) => y <= FloorMinY + RopeContactSkin)
    assert.isAtLeast(floorHit, 0)
    assert.isAtLeast(Math.min(...sagTrack), FloorMinY - 1e-9)

    for (let i = floorHit + 1; i < sagTrack.length; i += 1) {
      assert.isBelow((sagTrack[i] ?? 0) - (sagTrack[i - 1] ?? 0), 0.01)
    }

    assert.isTrue(rope.settled)

    const hanging = createRope3D("cyan")

    for (let frame = 0; frame < 480; frame += 1) {
      stepRope3D(hanging, Start, Jack, 1 / 120, 0.9, ArchZ, FloorMinY)
    }

    assert.isTrue(hanging.settled)
    const restingDepth = Math.max(...hanging.nodes.map((node) => node.z))
    impulseRope3D(hanging, 0, -60)
    let deepest = 0
    let panelContacts = 0

    for (let frame = 0; frame < 144 * 1.5; frame += 1) {
      stepRope3D(hanging, Start, Jack, 1 / 144, 0.9, ArchZ, FloorMinY)

      for (const node of hanging.nodes) {
        assert.isAtLeast(node.z, RopePanelMinZ - 1e-9)
        deepest = Math.max(deepest, node.z)
        panelContacts += node.z <= RopePanelMinZ + RopeContactSkin ? 1 : 0
      }
    }

    assert.isAbove(panelContacts, 0)
    assert.isBelow(deepest, restingDepth + 0.15)
    assert.isTrue(hanging.settled)

    for (const point of [...sampleRopeSpline(rope, 52), ...sampleRopeSpline(hanging, 52)]) {
      assert.isAtLeast(point.z, RopePanelMinZ - 0.02)
      assert.isAtLeast(point.y, FloorMinY - 0.02)
    }
  })

  it("exits each plug barrel along +Z before curving under gravity", () => {
    const rope = equilibriumAt(Start, Jack)
    const [anchor, first] = rope.nodes
    const last = rope.nodes.at(-1)
    const beforeLast = rope.nodes.at(-2)

    if (anchor === undefined || first === undefined || last === undefined || beforeLast === undefined) {
      assert.fail("rope nodes missing")
    }

    const exitStart = Math.hypot(first.x - anchor.x, first.y - anchor.y) / Math.max(1e-6, first.z - anchor.z)
    const exitEnd = Math.hypot(beforeLast.x - last.x, beforeLast.y - last.y) / Math.max(1e-6, beforeLast.z - last.z)

    assert.isBelow(exitStart, 0.6)
    assert.isBelow(exitEnd, 0.6)
    assert.isBelow(sagOf(rope), Start.y - 0.15)
  })

  it("caps catch-up work after a stalled tab instead of exploding", () => {
    const rope = settledAtDrag(60, RaisedDrag)
    stepRope3D(rope, Start, Jack, 5, Slack, ArchZ, FloorMinY)

    for (const node of rope.nodes) {
      assert.isTrue(Number.isFinite(node.x) && Number.isFinite(node.y) && Number.isFinite(node.z))
    }

    assert.isBelow(rope.accumulator, RopeFixedDt)
    assert.isBelow(kineticOf(rope), 200)
  })
})
