import {
  addBeveledBox,
  addBeveledFrame,
  addRectSlope,
  addCableTube,
  addCylinderZ,
  addFlatQuad,
  addLedDome,
  addScrew,
  MatId,
} from "./geometry.ts"
import type { MatIdValue, MeshWriter, RgbColor } from "./geometry.ts"
import { DeskY } from "./layout.ts"
import { intersectRayBox, len3, lerp3, sub3, vec3 } from "./math3d.ts"
import type { Ray3, Vec3 } from "./math3d.ts"
import { BoardHalfHeight, BoardHalfWidth, BoardZ, Passives, PcbParts, pcbSignals } from "./pcb-texture.ts"
import type { PcbBoardState } from "./pcb-texture.ts"
import { computeTubeFrames } from "./verlet3d.ts"

export type PcbPart = keyof typeof PcbParts | "door"

const Steel: RgbColor = [0.225, 0.239, 0.25]

const Chrome: RgbColor = [0.86, 0.87, 0.89]

const Brass: RgbColor = [0.799, 0.636, 0.428]

const Black: RgbColor = [0.105, 0.112, 0.123]

const Mint: RgbColor = [0.19, 1, 0.68]

const Amber: RgbColor = [1, 0.52, 0.08]

const PivotY = 5.35

const PivotZ = 6.62

const DoorLength = 10.65

export const DoorHalfWidth = 7.5

const DoorAngle = (107.5 * Math.PI) / 180

const StayAnchorY = -2.41

const StayDepth = DoorLength * 0.36

const StayBarrel = 3.53

const Sides = [-1, 1]

const rearWriter = (mb: MeshWriter): MeshWriter => ({
  detail: mb.detail,
  pushQuad: mb.pushQuad,
  pushTri: mb.pushTri,
  pushVertex: (x, y, z, nx, ny, nz, u, v, mat, color) => mb.pushVertex(-x, y, -z, -nx, ny, -nz, u, v, mat, color),
})

const box = (
  mb: MeshWriter,
  x: number,
  y: number,
  w: number,
  h: number,
  z0: number,
  z1: number,
  mat: MatIdValue,
  color: RgbColor,
  bevel = 0.025
) => {
  addBeveledBox(mb, {
    x0: x - w / 2,
    x1: x + w / 2,
    y0: y - h / 2,
    y1: y + h / 2,
    z0,
    z1,
    bevel,
    frontMat: mat,
    sideMat: mat,
    color,
  })
}

const turn = (
  mb: MeshWriter,
  x: number,
  y: number,
  r: number,
  z0: number,
  z1: number,
  mat: MatIdValue,
  color: RgbColor,
  segments = 24
) => {
  addCylinderZ(mb, { center: vec3(x, y, z0), rBottom: r, rTop: r, z0, z1, matId: mat, color, segments, capTop: true })
}

const face = (mb: MeshWriter, x: number, y: number, w: number, h: number, z: number) => {
  const a = x - w / 2
  const b = x + w / 2
  const c = y - h / 2
  const d = y + h / 2
  addFlatQuad(mb, vec3(a, c, z), vec3(b, c, z), vec3(b, d, z), vec3(a, d, z), MatId.pcbBoard, [1, 1, 1], "unit", {
    x0: 0.5 + a / (2 * BoardHalfWidth),
    x1: 0.5 + b / (2 * BoardHalfWidth),
    y0: 0.5 - d / (2 * BoardHalfHeight),
    y1: 0.5 - c / (2 * BoardHalfHeight),
  })
}

const mountingScrew = (mb: MeshWriter, x: number, y: number, z: number, scale: number) => {
  const screw: MeshWriter = {
    detail: mb.detail,
    pushQuad: mb.pushQuad,
    pushTri: mb.pushTri,
    pushVertex: (dx, dy, dz, nx, ny, nz, u, v, material, color) =>
      mb.pushVertex(x + dx * scale, y + dy * scale, z + dz * scale, nx, ny, nz, u, v, material, color),
  }

  addScrew(screw, 0, 0, 0)
}

const addLeads = (mb: MeshWriter, part: typeof PcbParts.u1 | typeof PcbParts.u2, side: number, vertical: boolean) => {
  const count = part === PcbParts.u1 ? 22 : 8
  const pitch = count === 22 ? 0.14 : 0.19
  const edge = (vertical ? part.h : part.w) / 2

  for (let i = 0; i < count; i += 1) {
    const offset = (i - (count - 1) / 2) * pitch

    const point = (distance: number, t: number, h: number) =>
      vec3(
        part.x + (vertical ? offset + t : side * (edge + distance)),
        part.y + (vertical ? side * (edge + distance) : offset + t),
        BoardZ + h
      )

    const pad = point(0.306, 0, 0)
    box(
      mb,
      pad.x,
      pad.y,
      vertical ? 0.081 : 0.225,
      vertical ? 0.225 : 0.081,
      BoardZ,
      BoardZ + 0.018,
      MatId.chrome,
      [0.52, 0.51, 0.48]
    )

    const profile = [
      [-0.02, part.depth * 0.58],
      [0.122, part.depth * 0.58],
      [0.159, part.depth * 0.51],
      [0.215, 0.069],
      [0.24, 0.052],
      [0.384, 0.052],
    ] as const

    for (const [j, [r, z]] of profile.entries()) {
      const next = profile[j + 1]

      if (!next) {
        continue
      }

      const [s, k] = next
      const a = point(r, -0.033, z)
      const b = point(r, 0.033, z)
      const c = point(s, 0.033, k)
      const d = point(s, -0.033, k)
      addFlatQuad(mb, a, b, c, d, MatId.chrome, Chrome)

      for (const sign of Sides) {
        const t = sign * 0.033
        addFlatQuad(
          mb,
          point(r, t, z),
          point(s, t, k),
          point(s, t, k - 0.026),
          point(r, t, z - 0.026),
          MatId.chrome,
          Chrome
        )
      }
    }
  }
}

const addSocket = (mb: MeshWriter) => {
  const { x, y, h, w, depth } = PcbParts.j1
  const slot = x + 0.965
  const top = BoardZ + depth
  const shell = MatId.cartridgeShell
  const lip: RgbColor = [0.18, 0.185, 0.19]
  box(mb, x, y, w, h, BoardZ, BoardZ + 0.105, shell, Black, 0.038)

  const display = (inset: number) => ({
    x0: x - w / 2 + inset,
    x1: slot - 0.34 - inset,
    y0: y - h / 2 + inset,
    y1: y + h / 2 - inset,
  })

  const rim = BoardZ + 0.39
  const glass = rim - 0.092
  addBeveledFrame(mb, display(0), display(0.106), rim, glass, BoardZ + 0.105, shell, [0.235, 0.252, 0.268])
  addRectSlope(mb, display(0.012), display(0.04), rim, rim + 0.032, MatId.darkAnodized, Steel)
  addRectSlope(mb, display(0.04), display(0.106), rim + 0.032, rim, shell, lip)
  face(mb, x - 0.37, y, 1.79, h - 0.21, glass)
  box(mb, slot, y, 0.68, h, BoardZ + 0.105, BoardZ + 0.17, shell, [0.018, 0.019, 0.022])

  for (const side of Sides) {
    box(mb, slot + side * 0.265, y, 0.15, h, BoardZ + 0.16, top, shell, lip, 0.032)
    box(mb, slot, y + side * (h / 2 - 0.081), 0.4, 0.162, BoardZ + 0.16, top, shell, lip)
  }

  for (let i = 0; i < 16; i += 1) {
    const cy = y + (i - 7.5) * 0.139
    box(mb, slot + 0.445, cy, 0.296, 0.07, BoardZ, BoardZ + 0.156, MatId.goldPin, Brass, 0.014)

    for (const side of Sides) {
      box(mb, slot + side * 0.161, cy, 0.074, 0.063, BoardZ + 0.17, top - 0.117, MatId.goldPin, Brass, 0.01)
    }
  }
}

const addPassives = (mb: MeshWriter) => {
  for (const { x, y, across, scale, ceramic } of Passives) {
    const body: RgbColor = ceramic ? [0.61, 0.445, 0.318] : [0.105, 0.112, 0.128]

    const component = (
      offset: number,
      length: number,
      width: number,
      height: number,
      mat: MatIdValue,
      tint: RgbColor
    ) => {
      box(
        mb,
        x + (across ? offset : 0),
        y + (across ? 0 : offset),
        scale * (across ? length : width),
        scale * (across ? width : length),
        BoardZ,
        BoardZ + height * scale,
        mat,
        tint,
        0.011
      )
    }

    component(0, 0.178, 0.12, 0.075, MatId.cartridgeShell, body)

    for (const end of Sides) {
      component(end * 0.106 * scale, 0.058, 0.134, 0.086, MatId.chrome, Chrome)
    }
  }
}

const addPackages = (mb: MeshWriter) => {
  const { x, y, w, h, depth } = PcbParts.u1
  const z = BoardZ + depth
  const shell = MatId.cartridgeShell
  const epoxy: RgbColor = [0.165, 0.164, 0.174]
  box(mb, x, y, w, h, BoardZ + 0.045, z - 0.074, shell, epoxy, 0.056)
  face(mb, x, y, w - 0.32, h - 0.32, z - 0.072)

  for (const side of Sides) {
    box(mb, x + side * (w / 2 - 0.092), y, 0.184, h - 0.074, z - 0.142, z, shell, epoxy, 0.041)
    box(mb, x, y + side * (h / 2 - 0.092), w - 0.368, 0.184, z - 0.142, z, shell, epoxy, 0.041)
    addLeads(mb, PcbParts.u1, side, false)
    addLeads(mb, PcbParts.u1, side, true)
    addLeads(mb, PcbParts.u2, side, false)
  }

  const { u2 } = PcbParts
  box(mb, u2.x, u2.y, u2.w, u2.h, BoardZ, BoardZ + u2.depth, shell, epoxy, 0.068)
  face(mb, u2.x, u2.y, u2.w - 0.18, u2.h - 0.18, BoardZ + u2.depth + 0.002)
  addSocket(mb)
  addPassives(mb)
}

const addCrystal = (mb: MeshWriter) => {
  const { x, y, w, h, depth } = PcbParts.y1
  const half = (w - h) / 2

  const rim = (radius: number, z: number) =>
    Array.from({ length: 34 }, (_, i) => {
      const a = ((i % 17) * Math.PI) / 16 + ((i < 17 ? -1 : 1) * Math.PI) / 2

      return vec3(x + (i < 17 ? half : -half) + radius * Math.cos(a), y + radius * Math.sin(a), BoardZ + z)
    })

  const shell = [
    [0.4, 0.036],
    [0.412, 0.082],
    [0.394, 0.105],
    [0.347, 0.105],
    [0.338, depth - 0.045],
    [0.325, depth - 0.014],
    [0.296, depth],
  ] as const

  let ring = rim(0.38, 0)

  for (const [radius, z] of shell) {
    const next = rim(radius, z)

    for (const [i, a] of ring.entries()) {
      const j = (i + 1) % ring.length
      addFlatQuad(mb, a, ring[j] ?? a, next[j] ?? a, next[i] ?? a, MatId.crystalCan, Chrome)
    }

    ring = next
  }

  const center = mb.pushVertex(x, y, BoardZ + depth, 0, 0, 1, 0.5, 0.5, MatId.crystalCan, Chrome)

  const edge = ring.map((p) =>
    mb.pushVertex(p.x, p.y, p.z, 0, 0, 1, 0.5 + (p.x - x) / w, 0.5 + (p.y - y) / h, MatId.crystalCan, Chrome)
  )

  for (const [i, a] of edge.entries()) {
    mb.pushTri(center, a, edge[(i + 1) % edge.length] ?? a)
  }

  box(mb, -3.19, y, 0.32, 0.21, BoardZ, BoardZ + 0.086, MatId.chrome, Chrome)
  box(mb, -3.19, y, 0.201, 0.22, BoardZ + 0.052, BoardZ + 0.103, MatId.cartridgeShell, Black)
}

const addTerminals = (mb: MeshWriter) => {
  addCrystal(mb)
  const jack = PcbParts.j2
  const z = BoardZ + jack.depth
  box(mb, jack.x, jack.y, jack.w, jack.h, BoardZ, BoardZ + 0.106, MatId.darkAnodized, Steel, 0.042)
  turn(mb, jack.x, jack.y, 0.635, BoardZ + 0.106, BoardZ + 0.161, MatId.goldPin, Brass, 48)

  const hex = (i: number, r: number, h: number) =>
    vec3(jack.x + r * Math.cos((i * Math.PI) / 3), jack.y + r * Math.sin((i * Math.PI) / 3), BoardZ + h)

  for (let i = 0; i < 6; i += 1) {
    const a = hex(i, 0.626, 0.385)
    const b = hex(i + 1, 0.626, 0.385)
    addFlatQuad(mb, hex(i, 0.626, 0.161), hex(i + 1, 0.626, 0.161), b, a, MatId.goldPin, Brass)
    addFlatQuad(mb, a, b, hex(i + 1, 0.57, 0.43), hex(i, 0.57, 0.43), MatId.goldPin, Brass)
    addFlatQuad(
      mb,
      hex(i, 0.57, 0.43),
      hex(i + 1, 0.57, 0.43),
      hex(i + 1, 0.31, 0.43),
      hex(i, 0.31, 0.43),
      MatId.goldPin,
      Brass
    )
  }

  turn(mb, jack.x, jack.y, 0.397, BoardZ + 0.43, z - 0.124, MatId.goldPin, Brass, 48)

  const thread = (step: number, offset: number, r: number) => {
    const angle = (step * Math.PI) / 24

    return vec3(
      jack.x + r * Math.cos(angle),
      jack.y + r * Math.sin(angle),
      BoardZ + 0.464 + (step * 0.078) / 48 + offset
    )
  }

  for (let i = 0; i < 48 * 5; i += 1) {
    for (const side of Sides) {
      const dz = side * 0.034
      addFlatQuad(
        mb,
        thread(i, 0, 0.456),
        thread(i + 1, 0, 0.456),
        thread(i + 1, dz, 0.395),
        thread(i, dz, 0.395),
        MatId.goldPin,
        Brass
      )
    }
  }

  turn(mb, jack.x, jack.y, 0.383, z - 0.125, z - 0.091, MatId.goldPin, [0.97, 0.811, 0.526], 48)
  turn(mb, jack.x, jack.y, 0.323, z - 0.091, z - 0.088, MatId.darkAnodized, Black, 48)
  turn(mb, jack.x, jack.y, 0.263, z - 0.088, z - 0.084, MatId.cartridgeShell, [0.94, 0.918, 0.847], 48)
  turn(mb, jack.x, jack.y, 0.102, z - 0.084, z, MatId.goldPin, Brass)
}

const addHarness = (mb: MeshWriter, side: number) => {
  const x = side * 4.7
  box(mb, 0, side * 3.69, 2.81, 0.48, BoardZ, 5.74, MatId.cartridgeShell, Black, 0.032)

  for (let pin = 0; pin < 10; pin += 1) {
    const px = (pin - 4.5) * 0.266

    for (const row of Sides) {
      const py = side * 3.69 + row * 0.119
      box(mb, px, py, 0.209, 0.21, 5.74, 5.82, MatId.darkAnodized, Black)
      box(mb, px, py, 0.066, 0.066, 5.82, 6.27, MatId.goldPin, Brass, 0.013)
    }
  }

  box(mb, x, 4.19, 1.83, 0.54, BoardZ, 5.92, MatId.cartridgeShell, Black)

  for (let i = 0; i < 12; i += 1) {
    const cx = x + (i - 5.5) * 0.124

    box(mb, cx, 4.04, 0.072, 0.075, 5.92, 5.953, MatId.chrome, Chrome, 0.009)

    const points = Array.from({ length: 17 }, (_, j) => {
      const t = j / 16

      return vec3(
        cx + side * 0.12 * t * t,
        4.21 + 1.025 * Math.sin(t * Math.PI * 0.65),
        5.9 + 0.51 * Math.sin(t * Math.PI) - 0.63 * t * t
      )
    })

    const color: RgbColor = i === 0 ? [0.3, 0.29, 0.27] : [0.637, 0.662, 0.682]
    addCableTube(mb, computeTubeFrames(points), 0.061, color, 8, MatId.cartridgeShell)
  }
}

export const addServiceBay = (writer: MeshWriter) => {
  const mb = rearWriter(writer)
  box(mb, 0, 0, 14.52, 10.6, 5.19, 5.25, MatId.darkAnodized, Black)

  for (const side of Sides) {
    box(mb, side * 7.62, 0, 0.8, 10.5, 5.25, 6.08, MatId.darkAnodized, Steel, 0.044)
    box(mb, side * 7.86, 0, 0.32, 10.5, 6.07, 6.6, MatId.darkAnodized, Steel, 0.044)
    box(mb, 0, side * 5.695, 16.04, 0.89, 5.25, 6.6, MatId.darkAnodized, Steel, 0.064)
    box(mb, side * 7.07, 0, 0.205, 9.76, 5.25, 5.64, MatId.brushedAluPlain, Steel)

    for (let i = 0; i < 19; i += 1) {
      const y = i * 0.54 - 4.86

      if (Math.abs(y - StayAnchorY) > 0.55) {
        box(mb, side * 7.154, y, 0.16, 0.092, 5.26, 6.065, MatId.darkAnodized, Steel)
      }
    }

    for (const sign of Sides) {
      const x = side * 6.4
      const y = sign * 4.53
      turn(mb, x, y, 0.213, 5.25, 5.42, MatId.goldPin, Brass, 6)
      turn(mb, x, y, 0.194, BoardZ, 5.646, MatId.goldPin, Brass, 6)
      turn(mb, x, y, 0.135, 5.646, 5.68, MatId.chrome, Chrome)
      mountingScrew(mb, x, y, 5.68, 2.25)
      mountingScrew(mb, side * 7.64, sign * 5.71, 6.6, 1.83)
    }

    addHarness(mb, side)

    const foot = (y: number) => vec3(side * 7.42, y, 6.09)
    addRod(mb, foot(DeskY), foot(-6.17), 0.448, MatId.cartridgeShell, [0.145, 0.153, 0.168])
    addRod(mb, foot(-6.17), foot(-6.13), 0.415, MatId.darkAnodized, Steel)
  }

  box(mb, 0, 0, BoardHalfWidth * 2, BoardHalfHeight * 2, 5.42, BoardZ, MatId.cartridgeShell, [0.16, 0.25, 0.14], 0.018)
  face(mb, 0, 0, BoardHalfWidth * 2 - 0.035, BoardHalfHeight * 2 - 0.035, BoardZ + 0.002)
  addPackages(mb)
  addTerminals(mb)
}

export const hoodPoint = (x: number, y: number, z: number, open: number): Vec3 => {
  const angle = open * DoorAngle
  const c = Math.cos(angle)
  const s = Math.sin(angle)

  return vec3(x, PivotY + y * c + z * s, PivotZ - y * s + z * c)
}

const hoodWriter = (mb: MeshWriter, angle: number): MeshWriter => {
  const c = Math.cos(angle)
  const s = Math.sin(angle)

  return {
    detail: mb.detail,
    pushQuad: mb.pushQuad,
    pushTri: mb.pushTri,
    pushVertex: (x, y, z, nx, ny, nz, u, v, mat, color) =>
      mb.pushVertex(
        x,
        PivotY + y * c + z * s,
        PivotZ - y * s + z * c,
        nx,
        ny * c + nz * s,
        -ny * s + nz * c,
        u,
        v,
        mat,
        color
      ),
  }
}

const addRod = (mb: MeshWriter, a: Vec3, b: Vec3, r: number, mat: MatIdValue, color: RgbColor) => {
  addCableTube(mb, computeTubeFrames([a, b]), r, color, 16, mat)
}

const addHinge = (mb: MeshWriter, x: number) => {
  const pin = (offset: number) => vec3(x + offset, PivotY - 0.055, PivotZ + 0.045)
  addRod(mb, pin(-0.76), pin(0.76), 0.103, MatId.darkAnodized, Black)

  for (const center of [-0.49, 0, 0.49]) {
    addRod(mb, pin(center - 0.226), pin(center + 0.226), 0.151, MatId.darkAnodized, [0.205, 0.22, 0.235])
  }
}

const AgedBrass: RgbColor = [0.648, 0.481, 0.298]

const addClevis = (mb: MeshWriter, p: Vec3) => {
  for (const cheek of Sides) {
    box(mb, p.x + cheek * 0.153, p.y, 0.086, 0.34, p.z - 0.162, p.z + 0.144, MatId.goldPin, AgedBrass, 0.021)
  }

  addRod(mb, vec3(p.x - 0.222, p.y, p.z), vec3(p.x + 0.222, p.y, p.z), 0.094, MatId.chrome, Chrome)
}

export const stayPose = (side: number, open: number) => {
  const base = vec3(side * 6.96, StayAnchorY, 5.925)
  const mount = vec3(side * 6.78, -StayDepth, -0.225)
  const tip = hoodPoint(mount.x, mount.y, mount.z, open)
  const length = len3(sub3(tip, base))

  return { base, mount, tip, length, barrel: StayBarrel, stroke: (length - StayBarrel) / 2 }
}

const addStay = (mb: MeshWriter, lid: MeshWriter, side: number, open: number) => {
  const { base, mount, tip, length, barrel, stroke } = stayPose(side, open)
  box(mb, base.x, base.y, 0.428, 0.978, 5.63, 5.78, MatId.goldPin, AgedBrass, 0.036)

  for (const end of Sides) {
    const y = base.y + end * 0.335
    turn(mb, base.x, y, 0.105, 5.779, 5.797, MatId.darkAnodized, Black, 12)
    mountingScrew(mb, base.x, y, 5.797, 1.56)
  }

  box(lid, mount.x, mount.y, 0.46, 0.65, -0.11, 0, MatId.goldPin, AgedBrass)
  addClevis(mb, base)
  addClevis(lid, mount)

  const along = (distance: number) => lerp3(base, tip, distance / length)
  const highlight: RgbColor = [0.984, 0.811, 0.531]
  const shoulder = barrel + stroke
  addRod(mb, base, along(barrel), 0.105, MatId.goldPin, AgedBrass)
  addRod(mb, along(barrel), along(shoulder), 0.083, MatId.goldPin, Brass)
  addRod(mb, along(shoulder), tip, 0.061, MatId.goldPin, highlight)

  for (const [end, radius] of [
    [barrel, 0.126],
    [shoulder, 0.1],
  ] as const) {
    addRod(mb, along(end - 0.09), along(end), radius, MatId.goldPin, highlight)
    addRod(mb, along(end), along(end + 0.032), radius * 0.86, MatId.darkAnodized, Black)
  }

  addRod(mb, along(length - 0.16), tip, 0.099, MatId.goldPin, Brass)
}

const addHood = (mb: MeshWriter, open: number, lining: RgbColor) => {
  const lid = hoodWriter(mb, open * DoorAngle)
  const half = DoorLength / 2
  box(lid, 0, -half, DoorHalfWidth * 2, DoorLength, 0.064, 0.14, MatId.brushedAluPlain, Steel, 0.032)
  const underside = hoodWriter(mb, open * DoorAngle - Math.PI)
  box(underside, 0, half, DoorHalfWidth * 2, DoorLength, -0.064, 0, MatId.brushedAluPlain, lining, 0.028)
  box(
    underside,
    0,
    DoorLength - 0.068,
    DoorHalfWidth * 2 - 0.09,
    0.132,
    0,
    0.061,
    MatId.brushedAluPlain,
    [0.56, 0.575, 0.58]
  )

  for (const side of Sides) {
    box(
      underside,
      side * (DoorHalfWidth - 0.078),
      half,
      0.125,
      DoorLength - 0.288,
      0,
      0.063,
      MatId.brushedAluPlain,
      Steel
    )
    turn(underside, side * (DoorHalfWidth - 0.49), DoorLength - 0.49, 0.117, 0, 0.018, MatId.darkAnodized, Black)
    mountingScrew(underside, side * (DoorHalfWidth - 0.49), DoorLength - 0.49, 0.018, 1.58)
    addHinge(mb, side * 5.98)
    addStay(mb, lid, side, open)
  }
}

export const addServiceHardware = (
  opaque: MeshWriter,
  transparent: MeshWriter,
  open: number,
  state?: PcbBoardState
) => {
  const mb = rearWriter(opaque)
  const tb = rearWriter(transparent)
  const { frozen, forked, alarm, webhook } = pcbSignals(state)
  const lining: RgbColor = frozen ? [0.246, 0.235, 0.224] : Steel
  addHood(mb, open, forked ? [0.22, 0.246, 0.241] : lining)

  for (const sx of Sides) {
    for (const sy of Sides) {
      addLedDome(
        mb,
        vec3(sx * 1.577, PcbParts.u1.y + sy * 1.577, BoardZ + PcbParts.u1.depth + 0.003),
        0.032,
        forked ? Mint : Amber,
        frozen || forked,
        tb
      )
    }
  }

  addLedDome(mb, vec3(-3.19, PcbParts.y1.y, BoardZ + 0.104), 0.078, Amber, alarm, tb)
  addLedDome(mb, vec3(PcbParts.j2.x + 0.92, PcbParts.j2.y, BoardZ + 0.01), 0.081, Mint, webhook, tb)
}

export const pickServiceHardware = (ray: Ray3, open: number): PcbPart | null => {
  const { origin, dir } = ray
  const o = vec3(-origin.x, origin.y, -origin.z)
  const d = vec3(-dir.x, dir.y, -dir.z)
  const s = Math.sin(DoorAngle * open)
  const c = Math.cos(DoorAngle * open)
  const local = (x: number, y: number, z: number) => vec3(x, y * c - z * s, y * s + z * c)
  const doorRay = { origin: local(o.x, o.y - PivotY, o.z - PivotZ), dir: local(d.x, d.y, d.z) }
  const door = intersectRayBox(doorRay, vec3(-DoorHalfWidth, -DoorLength, 0), vec3(DoorHalfWidth, 0, 0.14))
  let best: PcbPart | null = door === null ? null : "door"
  let nearest = door ?? Infinity

  for (const key of ["u1", "u2", "j1", "y1", "j2"] as const) {
    const { x, y, w, h, depth } = PcbParts[key]

    const hit = intersectRayBox(
      { origin: o, dir: d },
      vec3(x - w / 2, y - h / 2, BoardZ),
      vec3(x + w / 2, y + h / 2, BoardZ + depth)
    )

    if (hit !== null && hit < nearest) {
      best = key
      nearest = hit
    }
  }

  return best
}
