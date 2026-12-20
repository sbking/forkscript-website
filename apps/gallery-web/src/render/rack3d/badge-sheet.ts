import { BadgeSchema } from "#domain/badges"
import type { Badge } from "#domain/badges"

import { smootherStep } from "./controls.ts"
import { MatId, createMeshBuilder } from "./geometry.ts"
import type { MeshBuilder, MeshData, MeshWriter } from "./geometry.ts"
import { ApronCos, ApronSin, BadgeFaceZ, apronPoint, badgeRects, worldToAtlasUvFor } from "./layout.ts"
import type { RackLayoutSpec } from "./layout.ts"
import type { Vec3 } from "./math3d.ts"
import { add3, cross3, dot3, lerp3, norm3, scale3, screenRay, sub3, vec3 } from "./math3d.ts"

export const badgeMaterials = {
  effect: MatId.foilEffectHolo,
  "effect-ui": MatId.foilEffectUiChrome,
  psychoscript: MatId.foilPsychoCopper,
  alchemy: MatId.foilAlchemySecurity,
} as const satisfies Record<Badge, number>

export interface BadgeLanding {
  readonly center: Vec3
  readonly right: Vec3
  readonly up: Vec3
}

export interface BadgePose {
  readonly badge: Badge
  readonly lift: number
  readonly tilt: number
  readonly travel: number
  readonly landing: BadgeLanding | null
}

export const badgeLanding = (
  inverse: Float32Array,
  width: number,
  height: number,
  slot: Pick<DOMRect, "x" | "y" | "width" | "height">
): BadgeLanding => {
  const x = slot.x + slot.width / 2
  const y = slot.y + slot.height * (0.5 + 1 / 94)
  const axis = screenRay(inverse, width / 2, height / 2, width, height).dir

  const point = (px: number, py: number) => {
    const ray = screenRay(inverse, px, py, width, height)

    return add3(ray.origin, scale3(ray.dir, 2 / dot3(axis, ray.dir)))
  }

  const center = point(x, y)

  return {
    center,
    right: sub3(point(x + (slot.width * 180) / 174, y), center),
    up: sub3(point(x, y - (slot.height * 100) / 94), center),
  }
}

const columns = 24

const rows = 14

const axisX = 0.8

const axisY = 0.6

const badgeFrame = (mount: BadgeLanding, pose: BadgePose | undefined) => {
  const travel = pose?.travel ?? 0
  const release = smootherStep(travel / 0.4)
  const flight = smootherStep((travel - 0.2) / 0.61)
  const arc = Math.sin(Math.PI * flight)
  const target = pose?.landing ?? mount
  const normal = norm3(cross3(target.right, target.up))
  const center = add3(lerp3(mount.center, target.center, flight), scale3(normal, 2.45 * arc))
  const right = lerp3(mount.right, target.right, flight)
  const up = lerp3(mount.up, target.up, flight)
  const size = 1 + arc * 0.64
  const horizontal = scale3(add3(right, scale3(up, arc * 0.27)), size)
  const vertical = scale3(sub3(up, scale3(right, arc * 0.08)), size)
  const lift = (pose?.lift ?? 0) * (1 - release)
  const peel = lift * 0.76 + release
  const bend = 2.48 - 1.95 * release
  const curl = 1 - smootherStep((travel - 0.31) / 0.49)
  const tilt = (pose?.tilt ?? 0) * lift

  return {
    center,
    horizontal,
    vertical,
    peel,
    flight,
    bend,
    curl,
    tilt,
    normal: norm3(cross3(horizontal, vertical)),
  }
}

const addRecess = (mb: MeshWriter, mount: BadgeLanding, peel: number, flight: number, aspect: number) => {
  const normal = norm3(cross3(mount.right, mount.up))
  const center = sub3(mount.center, scale3(normal, 0.009))

  const corner = (u: number, v: number) => {
    const p =
      peel === 0 && flight === 0 ? center : add3(center, add3(scale3(mount.right, u - 0.5), scale3(mount.up, v - 0.5)))

    return mb.pushVertex(p.x, p.y, p.z, normal.x, normal.y, normal.z, u, v, MatId.badgeRecess, [peel, flight, aspect])
  }

  mb.pushQuad(corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1))
}

const SheetIndices = (1 + columns * rows) * 6

export const BadgeIndices = BadgeSchema.literals.length * SheetIndices

type BadgeRect = ReturnType<typeof badgeRects>[number]

const flatSheets = new WeakMap<RackLayoutSpec, Map<Badge, MeshData>>()

const addSheet = (mb: MeshWriter, layout: RackLayoutSpec, rect: BadgeRect, pose?: BadgePose): void => {
  const desktop = layout.mode === "landscape"
  const width = rect.x1 - rect.x0
  const height = rect.y1 - rect.y0
  const aspect = width / height
  const cx = (rect.x0 + rect.x1) / 2
  const cy = (rect.y0 + rect.y1) / 2

  const mount = {
    center: desktop ? apronPoint(cx, cy, BadgeFaceZ) : vec3(cx, cy, BadgeFaceZ),
    right: vec3(width, 0, 0),
    up: desktop ? vec3(0, height * ApronCos, -height * ApronSin) : vec3(0, height, 0),
  }

  const frame = badgeFrame(mount, pose)
  addRecess(mb, mount, frame.peel, frame.flight, aspect)

  const { center, horizontal, vertical, normal } = frame
  const radial = norm3(add3(scale3(horizontal, axisX / aspect), scale3(vertical, axisY)))
  const extent = aspect * axisX + axisY
  const radius = 0.105
  const sheetHeight = Math.hypot(vertical.x, vertical.y, vertical.z)
  const mat = badgeMaterials[rect.badge]

  for (let j = 0; j <= rows; j += 1) {
    const v = 1 - (1 - j / rows) ** 1.3

    for (let i = 0; i <= columns; i += 1) {
      const u = 1 - (1 - i / columns) ** 1.3
      const free = Math.max(0, frame.peel * extent - (1 - u) * aspect * axisX - (1 - v) * axisY)
      const theta = Math.min(free / radius, frame.bend) * frame.curl
      const arc = Math.min(free, radius * frame.bend)
      const straight = free - arc
      const reach = theta > 0.00001 ? (arc * Math.sin(theta)) / theta + straight * Math.cos(theta) : free
      const rise = theta > 0.00001 ? (arc * (1 - Math.cos(theta))) / theta + straight * Math.sin(theta) : 0
      const dx = u - 0.5 + ((reach - free) * axisX) / aspect
      const dy = v - 0.5 + (reach - free) * axisY

      const point = add3(
        add3(center, scale3(horizontal, dx)),
        add3(scale3(vertical, dy), scale3(normal, rise * sheetHeight))
      )

      const n = sub3(scale3(normal, Math.cos(theta)), scale3(radial, Math.sin(theta)))
      const [tu, tv] = worldToAtlasUvFor(rect.x0 + u * width, rect.y0 + v * height, layout)
      const p = pose?.travel === 1 ? mount.center : point
      const index = mb.pushVertex(p.x, p.y, p.z, n.x, n.y, n.z, tu, tv, mat, [u, v, frame.tilt])

      if (i > 0 && j > 0) {
        mb.pushQuad(index - columns - 2, index - columns - 1, index, index - 1)
      }
    }
  }
}

export const addBadgeSheets = (mb: MeshBuilder, layout: RackLayoutSpec, poses?: readonly BadgePose[]): void => {
  let sheets = flatSheets.get(layout)

  if (sheets === undefined) {
    sheets = new Map()
    flatSheets.set(layout, sheets)
  }

  for (const rect of badgeRects(layout)) {
    const pose = poses?.find((p) => p.badge === rect.badge)

    if (pose !== undefined && (pose.lift !== 0 || pose.travel !== 0)) {
      addSheet(mb, layout, rect, pose)
      continue
    }

    let flat = sheets.get(rect.badge)

    if (flat === undefined) {
      const builder = createMeshBuilder(4 + (columns + 1) * (rows + 1), SheetIndices)

      addSheet(builder, layout, rect)
      flat = builder.build()
      sheets.set(rect.badge, flat)
    }

    mb.append(flat)
  }
}
