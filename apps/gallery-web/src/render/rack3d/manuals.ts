import { addFlatQuad, MatId } from "./geometry.ts"
import type { MeshWriter, RgbColor } from "./geometry.ts"
import { RackWorld } from "./layout.ts"
import { intersectRayBox, projectWorldPoint, sub3, vec3 } from "./math3d.ts"
import type { Ray3, ScreenBox, Vec3 } from "./math3d.ts"

export const deckY = (z: number) => RackWorld.chassisHalfH + 0.025 - z * 0.06

export const manuals = [
  { id: "owner-manual", x: 2.69, z: -3.24, angle: -0.138, width: 2.97, length: 5.56, thickness: 0.156 },
  { id: "service-manual", x: 5.76, z: -3.15, angle: 0.135, width: 2.96, length: 5.32, thickness: 0.122 },
] as const

type Book = (typeof manuals)[number]

export type ManualId = Book["id"]

const placement = (book: Book, ownerLift: number, serviceLift: number, slide = 0) => {
  const owner = book.id === "owner-manual"
  const lift = owner ? ownerLift : serviceLift
  const c = Math.cos(book.angle)
  const s = Math.sin(book.angle)
  const cx = book.x - slide
  const cz = book.z
  const slope = owner ? 0.249 + 0.26 * serviceLift : -0.074
  const rise = 0.214 * lift
  const base = (owner ? 0.012 : 0.086) + 0.092 * lift

  const point = (u: number, v: number, h: number) => {
    const across = (u - 0.5) * book.width
    const along = (v - 0.5) * book.length
    const z = cz + along * c + across * s

    return vec3(cx + across * c - along * s, deckY(z) + base + slope * u + rise * (1 - v) + h, z)
  }

  const local = (p: Vec3) => {
    const x = p.x - cx
    const z = p.z - cz
    const u = 0.5 + (x * c + z * s) / book.width
    const v = 0.5 + (z * c - x * s) / book.length

    return vec3(u, v, p.y - deckY(p.z) - base - slope * u - rise * (1 - v))
  }

  return { point, local, lift }
}

export const pickManual = (ray: Ray3, ownerLift: number, serviceLift: number) => {
  let nearest = Infinity
  let result: ManualId | null = null

  for (const book of manuals) {
    const { local } = placement(book, ownerLift, serviceLift)
    const origin = local(ray.origin)
    const dir = sub3(local(ray.dir), local(vec3(0, 0, 0)))
    const t = intersectRayBox({ origin, dir }, vec3(0, 0, 0), vec3(1, 1, book.thickness))

    if (t !== null && t < nearest) {
      nearest = t
      result = book.id
    }
  }

  return result
}

export const manualBounds = (
  book: Book,
  viewProj: Float32Array,
  width: number,
  height: number,
  ownerLift: number,
  serviceLift: number
): ScreenBox => {
  const { point } = placement(book, ownerLift, serviceLift)

  const corners = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ] as const

  const pixels = corners.flatMap(([u, v]) =>
    [0, book.thickness].map((h) => projectWorldPoint(viewProj, point(u, v, h), width, height))
  )

  const xs = pixels.map((p) => p.x)
  const ys = pixels.map((p) => p.y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const right = Math.max(...xs)
  const bottom = Math.max(...ys)

  return { left, top, width: right - left, height: bottom - top, cx: (left + right) / 2, cy: (top + bottom) / 2 }
}

const profile = [
  [0, -0.032],
  [0.008, -0.009],
  [0.023, 0.004],
  [0.051, -0.009],
  [0.065, 0],
  [0.34, 0.008],
  [0.61, -0.002],
  [0.86, 0],
  [0.964, 0.018],
  [0.992, 0.013],
  [1, 0.004],
] as const

export const addManuals = (ob: MeshWriter, tb: MeshWriter, ownerLift: number, serviceLift: number, slide: number) => {
  const ownerFrame = placement(manuals[0], ownerLift, serviceLift, slide)

  for (const book of manuals) {
    const { point, lift } = placement(book, ownerLift, serviceLift, slide)
    const owner = book.id === "owner-manual"
    const stock: RgbColor = owner ? [0.83, 0.75, 0.61] : [0.15, 0.17, 0.19]
    const paper: RgbColor = [0.87, 0.79, 0.67]
    const offset = owner ? 0 : 0.5
    const h = book.thickness

    const cover: MeshWriter = owner
      ? ob
      : {
          ...ob,
          pushVertex: (x, y, z, nx, ny, nz, u, v, mat) => {
            const local = ownerFrame.local(vec3(x, y, z))

            return ob.pushVertex(x, y, z, nx, ny, nz, u, v, mat, [local.x, local.y, ownerLift])
          },
        }

    const shadow = (u: number, v: number) => {
      const p = point(u, v, 0)

      return vec3(p.x, deckY(p.z) + 0.007, p.z)
    }

    const penumbra = 0.047 + 0.018 * lift
    addFlatQuad(
      tb,
      shadow(-penumbra, 1 + penumbra),
      shadow(1 + penumbra, 1 + penumbra),
      shadow(1 + penumbra, -penumbra),
      shadow(-penumbra, -penumbra),
      MatId.contactShadow,
      [0.73 - 0.28 * lift, 0, 0]
    )
    addFlatQuad(ob, point(0, 0, 0), point(1, 0, 0), point(1, 1, 0), point(0, 1, 0), MatId.cartridgeShell, stock)

    for (const [i, [u, dh]] of profile.entries()) {
      const prev = profile[i - 1]

      if (!prev) {
        continue
      }

      const [a, da] = prev
      const top = (x: number, v: number, d: number) => point(x, v, h + d)
      addFlatQuad(
        cover,
        top(a, 1, da),
        top(u, 1, dh),
        top(u, 0, dh),
        top(a, 0, da),
        MatId.manualCover,
        [1, 1, 1],
        "unit",
        { x0: offset + 0.005 + 0.49 * a, x1: offset + 0.005 + 0.49 * u, y0: 0, y1: 1 }
      )

      for (const v of [0, 1]) {
        addFlatQuad(ob, point(a, v, 0), point(u, v, 0), top(u, v, dh), top(a, v, da), MatId.pageEdges, paper)
      }
    }

    addFlatQuad(
      ob,
      point(0, 0, 0),
      point(0, 1, 0),
      point(0, 1, h - 0.032),
      point(0, 0, h - 0.032),
      MatId.cartridgeShell,
      stock
    )
    addFlatQuad(
      ob,
      point(1, 1, 0),
      point(1, 0, 0),
      point(1, 0, h + 0.004),
      point(1, 1, h + 0.004),
      MatId.pageEdges,
      paper
    )
  }
}
