import {
  ApronHingeY,
  ApronLipZ,
  ApronSin,
  ApronCos,
  DeskY,
  cartridgeStickerUvRect,
  LandscapeLayout,
  PostitRect,
  PocketTilt,
  PocketLipHeight,
  pocketHoverOffset,
  pocketPoint,
  noteMountZ,
  worldToAtlasUvFor,
} from "./layout.ts"
import type { CartridgeLayout, RackLayoutSpec, Rect2D } from "./layout.ts"
import type { Vec3 } from "./math3d.ts"
import { add3, cross3, norm3, scale3, sub3, vec3 } from "./math3d.ts"
import type { TubeFrame } from "./verlet3d.ts"

export const MobileGlassIndices = 6

const DomeColumns = 24

const DomeRows = 20

export const DesktopGlassIndices = DomeColumns * DomeRows * 6

export const VertexStrideFloats = 12

export const VertexStrideBytes = VertexStrideFloats * 4

export const MatId = {
  darkAnodized: 0,
  darkAtlas: 1,
  brushedAluAtlas: 2,
  brushedAluPlain: 3,
  chrome: 4,
  crimsonAnodized: 5,
  silverKnurl: 6,
  cartridgeShell: 7,
  keycapLegend: 8,
  goldPin: 9,
  cableBraid: 10,
  plugBody: 11,
  emissiveLed: 12,
  crtGlass: 13,
  hardwareShadow: 14,
  cartridgeSticker: 15,
  turnedCrown: 16,
  oiledWood: 17,
  epoxyDark: 18,
  paperTop: 19,
  paperNext: 20,
  paperStock: 21,
  contactShadow: 22,
  ledSpill: 23,
  deskMat: 24,
  ledEpoxyLit: 25,
  ledBezel: 26,
  plaqueMetal: 27,
  foilEffectHolo: 28,
  foilEffectUiChrome: 29,
  foilPsychoCopper: 30,
  foilAlchemySecurity: 31,
  badgeRecess: 32,
} as const

export type MatIdValue = (typeof MatId)[keyof typeof MatId]

export type RgbColor = readonly [number, number, number]

export interface MeshData {
  readonly prefix?: MeshData | undefined
  readonly head?: MeshData | undefined
  readonly tailUnchanged?: boolean | undefined
  readonly vertices: Float32Array
  readonly indices: Uint32Array
  readonly vertexCount: number
  readonly indexCount: number
}

export type HardwareDetail = "full" | "mobile"

export interface MeshBuilder {
  detail: HardwareDetail
  readonly pushVertex: (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    matId: MatIdValue,
    color: RgbColor
  ) => number
  readonly pushTri: (a: number, b: number, c: number) => void
  readonly pushQuad: (a: number, b: number, c: number, d: number) => void
  readonly build: (prefix?: MeshData, head?: MeshData, tailUnchanged?: boolean) => MeshData
  readonly append: (mesh: MeshData, translation?: Vec3) => void
  readonly reset: (prefix?: Pick<MeshData, "vertexCount" | "indexCount">) => void
}

export const createMeshBuilder = (
  initialVertices = 4096,
  initialIndices = 8192,
  detail: HardwareDetail = "full"
): MeshBuilder => {
  let vBuf = new Float32Array(initialVertices * VertexStrideFloats)
  let iBuf = new Uint32Array(initialIndices)
  let vCount = 0
  let iCount = 0

  const ensureVertices = (needed: number) => {
    if (needed * VertexStrideFloats <= vBuf.length) {
      return
    }

    const next = new Float32Array(Math.max(vBuf.length * 2, needed * VertexStrideFloats))
    next.set(vBuf)
    vBuf = next
  }

  const ensureIndices = (needed: number) => {
    if (needed <= iBuf.length) {
      return
    }

    const next = new Uint32Array(Math.max(iBuf.length * 2, needed))
    next.set(iBuf)
    iBuf = next
  }

  const pushVertex = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    matId: MatIdValue,
    color: RgbColor
  ): number => {
    ensureVertices(vCount + 1)
    const base = vCount * VertexStrideFloats
    vBuf[base] = x
    vBuf[base + 1] = y
    vBuf[base + 2] = z
    vBuf[base + 3] = nx
    vBuf[base + 4] = ny
    vBuf[base + 5] = nz
    vBuf[base + 6] = u
    vBuf[base + 7] = v
    vBuf[base + 8] = matId
    const [cr, cg, cb] = color
    vBuf[base + 9] = cr
    vBuf[base + 10] = cg
    vBuf[base + 11] = cb
    const idx = vCount
    vCount += 1

    return idx
  }

  const pushTri = (a: number, b: number, c: number): void => {
    ensureIndices(iCount + 3)
    iBuf[iCount] = a
    iBuf[iCount + 1] = b
    iBuf[iCount + 2] = c
    iCount += 3
  }

  const pushQuad = (a: number, b: number, c: number, d: number): void => {
    pushTri(a, b, c)
    pushTri(a, c, d)
  }

  const build = (prefix?: MeshData, head?: MeshData, tailUnchanged?: boolean): MeshData => ({
    prefix,
    head,
    tailUnchanged,
    vertices: vBuf.subarray(0, vCount * VertexStrideFloats),
    indices: iBuf.subarray(0, iCount),
    vertexCount: vCount,
    indexCount: iCount,
  })

  const reset: MeshBuilder["reset"] = (prefix) => {
    vCount = prefix?.vertexCount ?? 0
    iCount = prefix?.indexCount ?? 0
  }

  const append: MeshBuilder["append"] = (mesh, translation) => {
    ensureVertices(vCount + mesh.vertexCount)
    ensureIndices(iCount + mesh.indexCount)
    const base = vCount * VertexStrideFloats
    vBuf.set(mesh.vertices, base)

    if (translation !== undefined) {
      for (let i = base; i < base + mesh.vertices.length; i += VertexStrideFloats) {
        vBuf[i] = (vBuf[i] ?? 0) + translation.x
        vBuf[i + 1] = (vBuf[i + 1] ?? 0) + translation.y
        vBuf[i + 2] = (vBuf[i + 2] ?? 0) + translation.z
      }
    }

    for (const index of mesh.indices) {
      iBuf[iCount] = index + vCount
      iCount += 1
    }

    vCount += mesh.vertexCount
  }

  return { detail, pushVertex, pushTri, pushQuad, build, reset, append }
}

export type MeshWriter = Pick<MeshBuilder, "detail" | "pushVertex" | "pushQuad" | "pushTri">

export const apronBuilder = (mb: MeshWriter): MeshWriter => ({
  detail: mb.detail,
  pushQuad: mb.pushQuad,
  pushTri: mb.pushTri,
  pushVertex: (x, y, z, nx, ny, nz, u, v, mat, color) =>
    mb.pushVertex(
      x,
      ApronHingeY + (y - ApronHingeY) * ApronCos + z * ApronSin,
      ApronLipZ - (y - ApronHingeY) * ApronSin + z * ApronCos,
      nx,
      ny * ApronCos + nz * ApronSin,
      -ny * ApronSin + nz * ApronCos,
      u,
      v,
      mat,
      color
    ),
})

const WhiteColor: RgbColor = [1, 1, 1]

export const addFlatQuad = (
  mb: MeshWriter,
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
  p3: Vec3,
  matId: MatIdValue,
  color: RgbColor,
  uvMode: "atlas" | "unit" = "unit",
  uvRect: Rect2D | null = null,
  layout: RackLayoutSpec = LandscapeLayout
): void => {
  const n = norm3(cross3(sub3(p1, p0), sub3(p2, p0)))

  const uvFor = (p: Vec3, corner: 0 | 1 | 2 | 3): readonly [number, number] => {
    if (uvMode === "atlas") {
      return worldToAtlasUvFor(p.x, p.y, layout)
    }

    if (uvRect !== null) {
      if (corner === 0) {
        return [uvRect.x0, uvRect.y1]
      }

      if (corner === 1) {
        return [uvRect.x1, uvRect.y1]
      }

      if (corner === 2) {
        return [uvRect.x1, uvRect.y0]
      }

      return [uvRect.x0, uvRect.y0]
    }

    if (corner === 0) {
      return [0, 1]
    }

    if (corner === 1) {
      return [1, 1]
    }

    if (corner === 2) {
      return [1, 0]
    }

    return [0, 0]
  }

  const uv0 = uvFor(p0, 0)
  const uv1 = uvFor(p1, 1)
  const uv2 = uvFor(p2, 2)
  const uv3 = uvFor(p3, 3)

  const i0 = mb.pushVertex(p0.x, p0.y, p0.z, n.x, n.y, n.z, uv0[0], uv0[1], matId, color)
  const i1 = mb.pushVertex(p1.x, p1.y, p1.z, n.x, n.y, n.z, uv1[0], uv1[1], matId, color)
  const i2 = mb.pushVertex(p2.x, p2.y, p2.z, n.x, n.y, n.z, uv2[0], uv2[1], matId, color)
  const i3 = mb.pushVertex(p3.x, p3.y, p3.z, n.x, n.y, n.z, uv3[0], uv3[1], matId, color)
  mb.pushQuad(i0, i1, i2, i3)
}

export const addBeveledBox = (
  mb: MeshWriter,
  options: {
    readonly x0: number
    readonly y0: number
    readonly x1: number
    readonly y1: number
    readonly z0: number
    readonly z1: number
    readonly bevel: number
    readonly frontMat: MatIdValue
    readonly sideMat: MatIdValue
    readonly color: RgbColor
    readonly sideColor?: RgbColor
    readonly openTop?: boolean
    readonly atlasFront?: boolean
    readonly layout?: RackLayoutSpec
  }
): void => {
  const { x0, y0, x1, y1, z0, z1, frontMat, sideMat, color } = options
  const sideCol = options.sideColor ?? color
  const b = Math.min(options.bevel, (x1 - x0) * 0.25, (y1 - y0) * 0.25, (z1 - z0) * 0.45)
  const zm = z1 - b
  const ix0 = x0 + b
  const ix1 = x1 - b
  const iy0 = y0 + b
  const iy1 = y1 - b
  const uvMode = options.atlasFront === true ? "atlas" : "unit"
  const layout = options.layout ?? LandscapeLayout

  if (frontMat === MatId.brushedAluAtlas || frontMat === MatId.darkAtlas) {
    const corner = (x: number, y: number, u: number, v: number): number => {
      const [au, av] = worldToAtlasUvFor(x, y, layout)

      return mb.pushVertex(x, y, z1, 0, 0, 1, au, av, frontMat, [u, v, (x1 - x0) / (y1 - y0)])
    }

    mb.pushQuad(corner(ix0, iy0, 0, 0), corner(ix1, iy0, 1, 0), corner(ix1, iy1, 1, 1), corner(ix0, iy1, 0, 1))
  } else {
    addFlatQuad(
      mb,
      vec3(ix0, iy0, z1),
      vec3(ix1, iy0, z1),
      vec3(ix1, iy1, z1),
      vec3(ix0, iy1, z1),
      frontMat,
      color,
      uvMode,
      null,
      layout
    )
  }

  if (b > 1e-4) {
    addFlatQuad(
      mb,
      vec3(x0, y1, zm),
      vec3(ix0, iy1, z1),
      vec3(ix1, iy1, z1),
      vec3(x1, y1, zm),
      sideMat,
      sideCol,
      "unit"
    )
    addFlatQuad(
      mb,
      vec3(ix0, iy0, z1),
      vec3(x0, y0, zm),
      vec3(x1, y0, zm),
      vec3(ix1, iy0, z1),
      sideMat,
      sideCol,
      "unit"
    )
    addFlatQuad(
      mb,
      vec3(x0, y0, zm),
      vec3(ix0, iy0, z1),
      vec3(ix0, iy1, z1),
      vec3(x0, y1, zm),
      sideMat,
      sideCol,
      "unit"
    )
    addFlatQuad(
      mb,
      vec3(ix1, iy0, z1),
      vec3(x1, y0, zm),
      vec3(x1, y1, zm),
      vec3(ix1, iy1, z1),
      sideMat,
      sideCol,
      "unit"
    )
  }

  if (options.openTop !== true) {
    addFlatQuad(mb, vec3(x0, y1, z0), vec3(x0, y1, zm), vec3(x1, y1, zm), vec3(x1, y1, z0), sideMat, sideCol, "unit")
  }

  addFlatQuad(mb, vec3(x0, y0, zm), vec3(x0, y0, z0), vec3(x1, y0, z0), vec3(x1, y0, zm), sideMat, sideCol, "unit")
  addFlatQuad(mb, vec3(x0, y0, z0), vec3(x0, y0, zm), vec3(x0, y1, zm), vec3(x0, y1, z0), sideMat, sideCol, "unit")
  addFlatQuad(mb, vec3(x1, y0, zm), vec3(x1, y0, z0), vec3(x1, y1, z0), vec3(x1, y1, zm), sideMat, sideCol, "unit")
}

const rectCorners = (rect: Rect2D, z: number) =>
  [vec3(rect.x0, rect.y0, z), vec3(rect.x1, rect.y0, z), vec3(rect.x1, rect.y1, z), vec3(rect.x0, rect.y1, z)] as const

export const addRectSlope = (
  mb: MeshWriter,
  outer: Rect2D,
  inner: Rect2D,
  outerZ: number,
  innerZ: number,
  mat: MatIdValue,
  color: RgbColor
): void => {
  const a = rectCorners(outer, outerZ)
  const b = rectCorners(inner, innerZ)

  for (const i of [0, 1, 2, 3] as const) {
    const next = i === 3 ? 0 : i + 1
    addFlatQuad(mb, a[i], a[next] ?? a[0], b[next] ?? b[0], b[i], mat, color)
  }
}

export const addCrtHood = (mb: MeshWriter, bezel: Rect2D, glass: Rect2D): void => {
  const profile = [
    { rect: bezel, inset: 0, z: 0.03, radius: 0.008, value: 0.1 },
    { rect: bezel, inset: 0.016, z: 0.2, radius: 0.095, value: 0.14 },
    { rect: bezel, inset: 0.038, z: 0.28, radius: 0.14, value: 0.18 },
    { rect: bezel, inset: 0.064, z: 0.284, radius: 0.18, value: 0.135 },
    { rect: glass, inset: 0.035, z: 0.18, radius: 0.27, value: 0.15 },
    { rect: glass, inset: 0.091, z: -0.12, radius: 0.36, value: 0.11 },
    { rect: glass, inset: 0.1, z: -0.25, radius: 0.38, value: 0.053 },
  ]

  let previous: Vec3[] = []

  for (const { rect, inset, z, radius, value } of profile) {
    const ring: Vec3[] = []

    for (let corner = 0; corner < 4; corner += 1) {
      const cx = corner === 0 || corner === 3 ? rect.x1 - inset - radius : rect.x0 + inset + radius
      const cy = corner < 2 ? rect.y1 - inset - radius : rect.y0 + inset + radius

      for (let i = 0; i <= 8; i += 1) {
        const angle = ((corner + i / 8) * Math.PI) / 2
        ring.push(vec3(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), z))
      }
    }

    for (let i = 0; i < previous.length; i += 1) {
      const j = (i + 1) % previous.length

      const a = previous[i]
      const b = previous[j]
      const c = ring[j]
      const d = ring[i]

      if (a && b && c && d) {
        addFlatQuad(mb, a, b, c, d, MatId.darkAnodized, [value, value * 1.045, value * 1.09])
      }
    }

    previous = ring
  }
}

export const addBeveledFrame = (
  mb: MeshWriter,
  outer: Rect2D,
  inner: Rect2D,
  zOuter: number,
  zInner: number,
  zBack: number,
  matId: MatIdValue,
  color: RgbColor,
  openTop = false
): void => {
  addFlatQuad(
    mb,
    vec3(outer.x0, inner.y1, zOuter),
    vec3(outer.x1, inner.y1, zOuter),
    vec3(outer.x1, outer.y1, zOuter),
    vec3(outer.x0, outer.y1, zOuter),
    matId,
    color
  )
  addFlatQuad(
    mb,
    vec3(outer.x0, outer.y0, zOuter),
    vec3(outer.x1, outer.y0, zOuter),
    vec3(outer.x1, inner.y0, zOuter),
    vec3(outer.x0, inner.y0, zOuter),
    matId,
    color
  )
  addFlatQuad(
    mb,
    vec3(outer.x0, inner.y0, zOuter),
    vec3(inner.x0, inner.y0, zOuter),
    vec3(inner.x0, inner.y1, zOuter),
    vec3(outer.x0, inner.y1, zOuter),
    matId,
    color
  )
  addFlatQuad(
    mb,
    vec3(inner.x1, inner.y0, zOuter),
    vec3(outer.x1, inner.y0, zOuter),
    vec3(outer.x1, inner.y1, zOuter),
    vec3(inner.x1, inner.y1, zOuter),
    matId,
    color
  )

  addFlatQuad(
    mb,
    vec3(inner.x0, inner.y1, zInner),
    vec3(inner.x1, inner.y1, zInner),
    vec3(inner.x1, inner.y1, zOuter),
    vec3(inner.x0, inner.y1, zOuter),
    matId,
    color
  )
  addFlatQuad(
    mb,
    vec3(inner.x0, inner.y0, zOuter),
    vec3(inner.x1, inner.y0, zOuter),
    vec3(inner.x1, inner.y0, zInner),
    vec3(inner.x0, inner.y0, zInner),
    matId,
    color
  )
  addFlatQuad(
    mb,
    vec3(inner.x0, inner.y0, zInner),
    vec3(inner.x0, inner.y0, zOuter),
    vec3(inner.x0, inner.y1, zOuter),
    vec3(inner.x0, inner.y1, zInner),
    matId,
    color
  )
  addFlatQuad(
    mb,
    vec3(inner.x1, inner.y0, zOuter),
    vec3(inner.x1, inner.y0, zInner),
    vec3(inner.x1, inner.y1, zInner),
    vec3(inner.x1, inner.y1, zOuter),
    matId,
    color
  )

  if (!openTop) {
    addFlatQuad(
      mb,
      vec3(outer.x0, outer.y1, zBack),
      vec3(outer.x0, outer.y1, zOuter),
      vec3(outer.x1, outer.y1, zOuter),
      vec3(outer.x1, outer.y1, zBack),
      matId,
      color
    )
  }

  addFlatQuad(
    mb,
    vec3(outer.x0, outer.y0, zOuter),
    vec3(outer.x0, outer.y0, zBack),
    vec3(outer.x1, outer.y0, zBack),
    vec3(outer.x1, outer.y0, zOuter),
    matId,
    color
  )
  addFlatQuad(
    mb,
    vec3(outer.x0, outer.y0, zBack),
    vec3(outer.x0, outer.y0, zOuter),
    vec3(outer.x0, outer.y1, zOuter),
    vec3(outer.x0, outer.y1, zBack),
    matId,
    color
  )
  addFlatQuad(
    mb,
    vec3(outer.x1, outer.y0, zOuter),
    vec3(outer.x1, outer.y0, zBack),
    vec3(outer.x1, outer.y1, zBack),
    vec3(outer.x1, outer.y1, zOuter),
    matId,
    color
  )
}

export const addCylinderZ = (
  mb: MeshWriter,
  options: {
    readonly center: Vec3
    readonly rBottom: number
    readonly rTop: number
    readonly z0: number
    readonly z1: number
    readonly segments: number
    readonly matId: MatIdValue
    readonly color: RgbColor
    readonly capTop?: boolean
    readonly angleOffset?: number
  }
): void => {
  const { center, rBottom, rTop, z0, z1, segments, matId, color } = options
  const offset = options.angleOffset ?? 0
  const dz = Math.max(1e-5, z1 - z0)
  const slope = (rBottom - rTop) / dz
  const nLen = Math.hypot(1, slope)
  const nr = 1 / nLen
  const nz = slope / nLen

  for (let i = 0; i < segments; i += 1) {
    const a0 = offset + (i / segments) * Math.PI * 2
    const a1 = offset + ((i + 1) / segments) * Math.PI * 2
    const c0 = Math.cos(a0)
    const s0 = Math.sin(a0)
    const c1 = Math.cos(a1)
    const s1 = Math.sin(a1)

    const i0 = mb.pushVertex(
      center.x + c0 * rBottom,
      center.y + s0 * rBottom,
      z0,
      c0 * nr,
      s0 * nr,
      nz,
      i / segments,
      0,
      matId,
      color
    )

    const i1 = mb.pushVertex(
      center.x + c1 * rBottom,
      center.y + s1 * rBottom,
      z0,
      c1 * nr,
      s1 * nr,
      nz,
      (i + 1) / segments,
      0,
      matId,
      color
    )

    const i2 = mb.pushVertex(
      center.x + c1 * rTop,
      center.y + s1 * rTop,
      z1,
      c1 * nr,
      s1 * nr,
      nz,
      (i + 1) / segments,
      1,
      matId,
      color
    )

    const i3 = mb.pushVertex(
      center.x + c0 * rTop,
      center.y + s0 * rTop,
      z1,
      c0 * nr,
      s0 * nr,
      nz,
      i / segments,
      1,
      matId,
      color
    )

    mb.pushQuad(i0, i1, i2, i3)
  }

  if (options.capTop === true) {
    const centerIdx = mb.pushVertex(center.x, center.y, z1, 0, 0, 1, 0.5, 0.5, matId, color)

    for (let i = 0; i < segments; i += 1) {
      const a0 = offset + (i / segments) * Math.PI * 2
      const a1 = offset + ((i + 1) / segments) * Math.PI * 2

      const v0 = mb.pushVertex(
        center.x + Math.cos(a0) * rTop,
        center.y + Math.sin(a0) * rTop,
        z1,
        0,
        0,
        1,
        0.5 + 0.5 * Math.cos(a0),
        0.5 + 0.5 * Math.sin(a0),
        matId,
        color
      )

      const v1 = mb.pushVertex(
        center.x + Math.cos(a1) * rTop,
        center.y + Math.sin(a1) * rTop,
        z1,
        0,
        0,
        1,
        0.5 + 0.5 * Math.cos(a1),
        0.5 + 0.5 * Math.sin(a1),
        matId,
        color
      )

      mb.pushTri(centerIdx, v0, v1)
    }
  }
}

export const addRingZ = (
  mb: MeshWriter,
  center: Vec3,
  rInner: number,
  rOuter: number,
  z: number,
  segments: number,
  matId: MatIdValue,
  color: RgbColor,
  angleOffset = 0
): void => {
  for (let i = 0; i < segments; i += 1) {
    const a0 = angleOffset + (i / segments) * Math.PI * 2
    const a1 = angleOffset + ((i + 1) / segments) * Math.PI * 2
    const c0 = Math.cos(a0)
    const s0 = Math.sin(a0)
    const c1 = Math.cos(a1)
    const s1 = Math.sin(a1)

    const i0 = mb.pushVertex(center.x + c0 * rInner, center.y + s0 * rInner, z, 0, 0, 1, 0, 0, matId, color)
    const i1 = mb.pushVertex(center.x + c0 * rOuter, center.y + s0 * rOuter, z, 0, 0, 1, 1, 0, matId, color)
    const i2 = mb.pushVertex(center.x + c1 * rOuter, center.y + s1 * rOuter, z, 0, 0, 1, 1, 1, matId, color)
    const i3 = mb.pushVertex(center.x + c1 * rInner, center.y + s1 * rInner, z, 0, 0, 1, 0, 1, matId, color)
    mb.pushQuad(i0, i1, i2, i3)
  }
}

const crossRecessRadius = (angle: number) =>
  Math.min(0.026, 0.0055 / Math.max(0.0001, Math.min(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)))))

export const addScrew = (mb: MeshWriter, x: number, y: number, z: number): void => {
  const c = vec3(x, y, z)
  const washer: RgbColor = [0.16, 0.18, 0.21]
  const steel: RgbColor = [0.76, 0.79, 0.84]
  const darkSlot: RgbColor = [0.1, 0.11, 0.13]

  const mobile = mb.detail === "mobile"
  const segments = mobile ? 12 : 24
  addRingZ(mb, c, 0.047, 0.061, z + 0.002, mobile ? 12 : 14, MatId.darkAnodized, washer)
  addCylinderZ(mb, {
    center: c,
    rBottom: 0.05,
    rTop: 0.047,
    z0: z,
    z1: z + 0.015,
    segments,
    matId: MatId.chrome,
    color: steel,
    capTop: false,
  })
  addCylinderZ(mb, {
    center: c,
    rBottom: 0.047,
    rTop: 0.036,
    z0: z + 0.015,
    z1: z + 0.024,
    segments,
    matId: MatId.chrome,
    color: steel,
    capTop: false,
  })

  const point = (angle: number, radius: number, height: number) =>
    vec3(x + radius * Math.cos(angle), y + radius * Math.sin(angle), z + height)

  const phase = Math.PI / 12

  const floorCenter = mb.pushVertex(x, y, z + 0.009, 0, 0, 1, 0, 0, MatId.darkAnodized, darkSlot)

  for (let i = 0; i < segments; i += 1) {
    const a = (i * Math.PI) / (segments / 2)
    const b = ((i + 1) * Math.PI) / (segments / 2)
    const ra = crossRecessRadius(a)
    const rb = crossRecessRadius(b)
    const lipA = point(a + phase, ra, 0.024)
    const lipB = point(b + phase, rb, 0.024)
    const floorA = mobile ? lipA : point(a + phase, ra * 0.66, 0.009)
    const floorB = mobile ? lipB : point(b + phase, rb * 0.66, 0.009)
    addFlatQuad(mb, point(a + phase, 0.036, 0.024), point(b + phase, 0.036, 0.024), lipB, lipA, MatId.chrome, steel)

    if (!mobile) {
      addFlatQuad(mb, lipA, lipB, floorB, floorA, MatId.chrome, [0.35, 0.37, 0.4])
    }

    const va = mb.pushVertex(floorA.x, floorA.y, floorA.z, 0, 0, 1, 0, 0, MatId.darkAnodized, darkSlot)
    const vb = mb.pushVertex(floorB.x, floorB.y, floorB.z, 0, 0, 1, 0, 0, MatId.darkAnodized, darkSlot)
    mb.pushTri(floorCenter, va, vb)
  }
}

interface ProfilePoint {
  readonly y: number
  readonly z: number
}

const profileCurve = (profile: ProfilePoint[], a: ProfilePoint, b: ProfilePoint, end: ProfilePoint): void => {
  const start = profile.at(-1)

  if (!start) {
    return
  }

  for (let i = 1; i <= 12; i += 1) {
    const t = i / 12
    const u = 1 - t
    profile.push({
      y: u ** 3 * start.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t ** 3 * end.y,
      z: u ** 3 * start.z + 3 * u * u * t * a.z + 3 * u * t * t * b.z + t ** 3 * end.z,
    })
  }
}

const addRoundedTimber = (
  mb: MeshWriter,
  x: number,
  width: number,
  radius: number,
  profile: ProfilePoint[],
  toeFlare = 0
): void => {
  const wood: RgbColor = [1, 1, 1]
  const count = profile.length
  const centerY = profile.reduce((s, p) => s + p.y, 0) / count
  const centerZ = profile.reduce((s, p) => s + p.z, 0) / count
  const rings: number[][] = []

  for (const side of [-1, 1]) {
    for (let step = 0; step <= 5; step += 1) {
      const angle = ((side < 0 ? 5 - step : step) * Math.PI) / 10
      const ring: number[] = []

      for (const [i, point] of profile.entries()) {
        const prev = profile[(i + count - 1) % count] ?? point
        const next = profile[(i + 1) % count] ?? point
        const before = norm3(vec3(0, prev.z - point.z, point.y - prev.y))
        const after = norm3(vec3(0, point.z - next.z, next.y - point.y))
        const n = norm3(vec3(0, before.y + after.y, before.z + after.z))
        const inset = (radius * (1 - Math.cos(angle))) / Math.max(0.3, n.y * before.y + n.z * before.z)
        const height = point.y - n.y * inset
        const u = Math.max(0, Math.min(1, (-3 - height) / 2.9))
        const depth = Math.max(0, Math.min(1, (point.z + 1.3) / 1.6))
        const flare = side * toeFlare * u * u * (3 - 2 * u) * depth
        ring.push(
          mb.pushVertex(
            x + side * (width / 2 - radius + radius * Math.sin(angle)) + flare,
            height,
            point.z - n.z * inset,
            side * Math.sin(angle),
            n.y * Math.cos(angle),
            n.z * Math.cos(angle),
            0,
            0,
            MatId.oiledWood,
            wood
          )
        )
      }

      rings.push(ring)
    }
  }

  for (const [k, ring] of rings.entries()) {
    const next = rings[k + 1]
    const sign = k === 0 ? -1 : 1

    const center =
      k === 0 || !next
        ? mb.pushVertex(x + (sign * width) / 2, centerY, centerZ, sign, 0, 0, 0, 0, MatId.oiledWood, wood)
        : -1

    for (const [i, a] of ring.entries()) {
      const j = (i + 1) % count
      const b = ring[j] ?? a

      if (next) {
        mb.pushQuad(a, next[i] ?? a, next[j] ?? b, b)
      }

      if (center >= 0) {
        if (sign < 0) {
          mb.pushTri(center, a, b)
        } else {
          mb.pushTri(center, b, a)
        }
      }
    }
  }
}

export const addWoodCheek = (mb: MeshWriter, x: number, halfHeight: number, backZ = -6.6): void => {
  const floor = -halfHeight

  const profile: ProfilePoint[] = [
    { y: floor, z: backZ + 0.28 },
    { y: floor, z: 1.08 },
  ]

  const curve = (ay: number, az: number, by: number, bz: number, y: number, z: number) => {
    profileCurve(profile, { y: ay, z: az }, { y: by, z: bz }, { y, z })
  }

  curve(floor, 1.28, floor + 0.07, 1.37, floor + 0.24, 1.37)
  curve(floor + 0.57, 1.37, -5.52, 1.28, -5.22, 1.14)
  curve(-4.75, 0.93, -4.03, 0.64, -3.66, 0.52)
  curve(-3.36, 0.42, -3.19, 0.36, -2.8, 0.35)
  curve(-1.15, 0.31, 4.35, 0.38, halfHeight - 0.25, 0.39)
  curve(halfHeight + 0.01, 0.39, halfHeight + 0.12, 0.29, halfHeight + 0.14, 0.09)
  profile.push({ y: halfHeight + 0.5, z: backZ + 0.26 })
  curve(halfHeight + 0.52, backZ + 0.07, halfHeight + 0.46, backZ, halfHeight + 0.28, backZ)
  profile.push({ y: floor + 0.28, z: backZ })
  curve(floor + 0.13, backZ, floor, backZ + 0.1, floor, backZ + 0.28)
  profile.pop()
  addRoundedTimber(mb, x, 0.425, 0.075, profile, 0.108)
}

export const addSidecarCheek = (mb: MeshWriter, x: number, top: number, lean: (y: number) => number): void => {
  const floor = DeskY
  const backZ = -4.62
  const front = (y: number) => 0.9 + lean(y)

  const profile: ProfilePoint[] = [
    { y: floor, z: backZ + 0.28 },
    { y: floor, z: 1.08 },
  ]

  const curve = (ay: number, az: number, by: number, bz: number, y: number, z: number) => {
    profileCurve(profile, { y: ay, z: az }, { y: by, z: bz }, { y, z })
  }

  curve(floor, 1.28, floor + 0.07, 1.37, floor + 0.24, 1.37)
  curve(floor + 0.57, 1.37, floor + 0.82, 1.28, floor + 1.12, 1.12)
  curve(-4.6, 0.8, -3.5, 0.12, -2.95, -0.14)
  curve(-2.7, -0.27, -2.4, front(-2.4) + 0.02, -2, front(-2))
  curve(0.6, front(0.6), 3.4, front(3.4), top - 0.25, front(top - 0.25))
  curve(top - 0.06, front(top - 0.06), top, front(top) - 0.02, top, front(top) - 0.16)
  profile.push({ y: top, z: backZ + 0.24 })
  curve(top, backZ + 0.08, top - 0.08, backZ, top - 0.24, backZ)
  profile.push({ y: floor + 0.28, z: backZ })
  curve(floor + 0.13, backZ, floor, backZ + 0.1, floor, backZ + 0.28)
  profile.pop()
  addRoundedTimber(mb, x, 0.425, 0.075, profile, 0.108)
}

export interface PushButtonOptions {
  readonly rect: Rect2D
  readonly baseZ: number
  readonly travel: number
  readonly layout: RackLayoutSpec
  readonly bodyColor: RgbColor
  readonly bezelColor?: RgbColor | undefined
  readonly ledColor?: RgbColor | null | undefined
  readonly ledLit?: boolean | undefined
  readonly collarPad?: number | undefined
}

export const PushButtonIdleHeight = 0.215

export const PushButtonMinHeight = 0.028

const keycapContour = (x0: number, y0: number, x1: number, y1: number, z: number, r: number) =>
  [
    vec3(x0 + r, y0, z),
    vec3(x1 - r, y0, z),
    vec3(x1, y0 + r, z),
    vec3(x1, y1 - r, z),
    vec3(x1 - r, y1, z),
    vec3(x0 + r, y1, z),
    vec3(x0, y1 - r, z),
    vec3(x0, y0 + r, z),
  ] as const

export const addPushButton = (mb: MeshWriter, options: PushButtonOptions, transparent?: MeshWriter): void => {
  const { rect, baseZ, layout, bodyColor } = options
  const pad = options.collarPad ?? 0.024
  const wellDark: RgbColor = [0.03, 0.036, 0.046]
  const bezelCol: RgbColor = options.bezelColor ?? [0.13, 0.15, 0.185]

  const outer: Rect2D = {
    x0: rect.x0 - pad,
    y0: rect.y0 - pad,
    x1: rect.x1 + pad,
    y1: rect.y1 + pad,
  }

  const inner: Rect2D = {
    x0: rect.x0 - 0.008,
    y0: rect.y0 - 0.008,
    x1: rect.x1 + 0.008,
    y1: rect.y1 + 0.008,
  }

  const collar = { x0: inner.x0 - 0.006, x1: inner.x1 + 0.006, y0: inner.y0 - 0.006, y1: inner.y1 + 0.006 }
  addRectSlope(mb, outer, collar, baseZ + 0.002, baseZ + 0.024, MatId.cartridgeShell, bezelCol)
  addRectSlope(mb, collar, inner, baseZ + 0.024, baseZ + 0.003, MatId.cartridgeShell, wellDark)
  addFlatQuad(
    mb,
    vec3(inner.x0, inner.y0, baseZ + 0.003),
    vec3(inner.x1, inner.y0, baseZ + 0.003),
    vec3(inner.x1, inner.y1, baseZ + 0.003),
    vec3(inner.x0, inner.y1, baseZ + 0.003),
    MatId.cartridgeShell,
    wellDark
  )

  const clampedTravel = Math.max(0, Math.min(1, options.travel))
  const capTopZ = baseZ + PushButtonIdleHeight - clampedTravel * (PushButtonIdleHeight - PushButtonMinHeight)
  const capBaseZ = capTopZ - PushButtonIdleHeight - 0.004
  const capW = rect.x1 - rect.x0
  const capH = rect.y1 - rect.y0
  const skirtInset = Math.min(0.016, capW * 0.035, capH * 0.05)
  const bevel = Math.min(0.042, capW * 0.08, capH * 0.135, PushButtonIdleHeight * 0.42)
  const bx0 = rect.x0 + 0.004
  const bx1 = rect.x1 - 0.004
  const by0 = rect.y0 + 0.004
  const by1 = rect.y1 - 0.004
  const mx0 = bx0 + skirtInset
  const mx1 = bx1 - skirtInset
  const my0 = by0 + skirtInset
  const my1 = by1 - skirtInset
  const zm = capTopZ - bevel
  const tx0 = mx0 + bevel
  const tx1 = mx1 - bevel
  const ty0 = my0 + bevel
  const ty1 = my1 - bevel

  const wellAo = 1 - clampedTravel * 0.34
  const skirtCol: RgbColor = [bodyColor[0] * 0.68 * wellAo, bodyColor[1] * 0.68 * wellAo, bodyColor[2] * 0.72 * wellAo]

  const chamferCol: RgbColor = [
    Math.min(1, (bodyColor[0] * 1.22 + 0.05) * wellAo),
    Math.min(1, (bodyColor[1] * 1.22 + 0.05) * wellAo),
    Math.min(1, (bodyColor[2] * 1.24 + 0.06) * wellAo),
  ]

  const uvRect: Rect2D = {
    x0: worldToAtlasUvFor(rect.x0, rect.y1, layout)[0],
    y0: worldToAtlasUvFor(rect.x0, rect.y1, layout)[1],
    x1: worldToAtlasUvFor(rect.x1, rect.y0, layout)[0],
    y1: worldToAtlasUvFor(rect.x1, rect.y0, layout)[1],
  }

  const u = (x: number) => uvRect.x0 + ((x - tx0) / (tx1 - tx0)) * (uvRect.x1 - uvRect.x0)
  const v = (y: number) => uvRect.y0 + ((ty1 - y) / (ty1 - ty0)) * (uvRect.y1 - uvRect.y0)

  const legend = (face: Rect2D): void => {
    addFlatQuad(
      mb,
      vec3(face.x0, face.y0, capTopZ),
      vec3(face.x1, face.y0, capTopZ),
      vec3(face.x1, face.y1, capTopZ),
      vec3(face.x0, face.y1, capTopZ),
      MatId.keycapLegend,
      WhiteColor,
      "unit",
      { x0: u(face.x0), y0: v(face.y1), x1: u(face.x1), y1: v(face.y0) }
    )
  }

  const lower = keycapContour(bx0, by0, bx1, by1, capBaseZ, 0.035)
  const waist = keycapContour(mx0, my0, mx1, my1, zm, 0.029)
  const crown = keycapContour(tx0, ty0, tx1, ty1, capTopZ, 0)

  for (const i of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
    const j = (i + 1) % lower.length
    addFlatQuad(mb, lower[i], lower[j] ?? lower[0], waist[j] ?? waist[0], waist[i], MatId.cartridgeShell, skirtCol)
    addFlatQuad(mb, waist[i], waist[j] ?? waist[0], crown[j] ?? crown[0], crown[i], MatId.cartridgeShell, chamferCol)
  }

  const ledColor = options.ledColor ?? null

  legend({ x0: tx0, x1: tx1, y0: ty0, y1: ty1 })

  if (ledColor !== null) {
    const radius = Math.min((ty1 - ty0) * 0.105, 0.037)
    addLedDome(
      mb,
      vec3((tx0 + tx1) * 0.5, ty1 - radius * 1.55, capTopZ + 0.002),
      radius,
      ledColor,
      options.ledLit === true,
      transparent,
      { x0: tx0, x1: tx1, y0: ty0, y1: ty1 }
    )
  }
}

export const addJackSocket = (mb: MeshWriter, center: Vec3, radius: number): void => {
  const mobile = mb.detail === "mobile"
  const segments = mobile ? 16 : 28
  const chrome: RgbColor = [0.85, 0.88, 0.92]
  const bushing: RgbColor = [0.64, 0.68, 0.73]
  const bore: RgbColor = [0.03, 0.035, 0.045]

  const point = (angle: number, r: number, height: number) =>
    vec3(center.x + radius * r * Math.cos(angle), center.y + radius * r * Math.sin(angle), center.z + height)

  addRingZ(
    mb,
    center,
    radius * 0.87,
    radius * 1.11,
    center.z + 0.002,
    mobile ? 16 : 24,
    MatId.darkAnodized,
    [0.12, 0.13, 0.14]
  )

  for (let i = 0; i < 6; i += 1) {
    const a = Math.PI / 6 + (i * Math.PI) / 3
    const b = a + Math.PI / 3
    addFlatQuad(
      mb,
      point(a, 1.09, 0.004),
      point(b, 1.09, 0.004),
      point(b, 1.09, 0.052),
      point(a, 1.09, 0.052),
      MatId.chrome,
      bushing
    )
    addFlatQuad(
      mb,
      point(a, 1.09, 0.052),
      point(b, 1.09, 0.052),
      point(b, 0.99, 0.073),
      point(a, 0.99, 0.073),
      MatId.chrome,
      chrome
    )
  }

  addRingZ(mb, center, radius * 0.7, radius * 0.99, center.z + 0.073, 6, MatId.chrome, chrome, Math.PI / 6)

  const collar = (bottom: number, top: number, z0: number, z1: number, color: RgbColor) => {
    addCylinderZ(mb, {
      center,
      rBottom: radius * bottom,
      rTop: radius * top,
      z0: center.z + z0,
      z1: center.z + z1,
      segments,
      matId: MatId.chrome,
      color,
    })
  }

  collar(0.73, 0.73, 0.07, 0.126, bushing)

  for (const z0 of mobile ? [] : [0.074, 0.092, 0.11]) {
    collar(0.737, 0.79, z0, z0 + 0.005, bushing)
    collar(0.79, 0.737, z0 + 0.005, z0 + 0.013, chrome)
  }

  collar(0.73, 0.68, 0.126, 0.144, chrome)
  addRingZ(mb, center, radius * 0.525, radius * 0.68, center.z + 0.144, segments, MatId.chrome, chrome)

  for (let i = 0; i < segments; i += 1) {
    const a = (i / segments) * Math.PI * 2
    const b = ((i + 1) / segments) * Math.PI * 2
    addFlatQuad(
      mb,
      point(a, 0.525, 0.144),
      point(b, 0.525, 0.144),
      point(b, 0.438, 0.122),
      point(a, 0.438, 0.122),
      MatId.chrome,
      bushing
    )
    addFlatQuad(
      mb,
      point(a, 0.438, 0.122),
      point(b, 0.438, 0.122),
      point(b, 0.438, 0.009),
      point(a, 0.438, 0.009),
      MatId.darkAnodized,
      bore
    )
  }

  addCylinderZ(mb, {
    center,
    rBottom: radius * 0.445,
    rTop: radius * 0.445,
    z0: center.z,
    z1: center.z + 0.009,
    segments,
    matId: MatId.darkAnodized,
    color: bore,
    capTop: true,
  })
}

const pushSmoothFluteQuad = (
  mb: MeshWriter,
  options: {
    readonly p00: Vec3
    readonly p10: Vec3
    readonly p11: Vec3
    readonly p01: Vec3
    readonly a0: number
    readonly a1: number
    readonly nSlopeZ: number
    readonly matId: MatIdValue
    readonly color: RgbColor
  }
): void => {
  const { p00, p10, p11, p01, a0, a1, nSlopeZ, matId, color } = options
  const flatN = norm3(cross3(sub3(p10, p00), sub3(p01, p00)))
  const rad0 = norm3(vec3(Math.cos(a0), Math.sin(a0), nSlopeZ))
  const rad1 = norm3(vec3(Math.cos(a1), Math.sin(a1), nSlopeZ))
  const n0 = norm3(vec3(flatN.x * 0.42 + rad0.x * 0.58, flatN.y * 0.42 + rad0.y * 0.58, flatN.z * 0.42 + rad0.z * 0.58))
  const n1 = norm3(vec3(flatN.x * 0.42 + rad1.x * 0.58, flatN.y * 0.42 + rad1.y * 0.58, flatN.z * 0.42 + rad1.z * 0.58))

  const i0 = mb.pushVertex(p00.x, p00.y, p00.z, n0.x, n0.y, n0.z, 0, 0, matId, color)
  const i1 = mb.pushVertex(p10.x, p10.y, p10.z, n1.x, n1.y, n1.z, 1, 0, matId, color)
  const i2 = mb.pushVertex(p11.x, p11.y, p11.z, n1.x, n1.y, n1.z, 1, 1, matId, color)
  const i3 = mb.pushVertex(p01.x, p01.y, p01.z, n0.x, n0.y, n0.z, 0, 1, matId, color)
  mb.pushQuad(i0, i1, i2, i3)
}

const addMobileCrown = (
  mb: MeshWriter,
  center: Vec3,
  color: RgbColor,
  radius: number,
  z: number,
  pointer: number,
  steps: number
) => {
  const origin = mb.pushVertex(center.x, center.y, z - 0.006, 0, 0, 1, 0, 0, MatId.turnedCrown, color)

  for (let i = 0; i <= steps; i += 1) {
    const angle = (i * 2 * Math.PI) / steps

    const vertex = mb.pushVertex(
      center.x + radius * Math.cos(angle + pointer),
      center.y + radius * Math.sin(angle + pointer),
      z,
      0,
      0,
      1,
      Math.cos(angle),
      Math.sin(angle),
      MatId.turnedCrown,
      color
    )

    if (i !== 0) {
      mb.pushTri(origin, vertex - 1, vertex)
    }
  }
}

export const addKnurledKnob = (
  mb: MeshWriter,
  options: {
    readonly center: Vec3
    readonly radius: number
    readonly height: number
    readonly angleRad: number
    readonly tone: "crimson" | "silver"
    readonly dimmed: boolean
  }
): void => {
  const { center, radius, height, angleRad, tone, dimmed } = options
  const matId = tone === "crimson" ? MatId.crimsonAnodized : MatId.silverKnurl
  const dimFactor = dimmed ? 0.74 : 1

  const baseColor: RgbColor =
    tone === "crimson"
      ? [0.84 * dimFactor, 0.14 * dimFactor, 0.2 * dimFactor]
      : [0.84 * dimFactor, 0.87 * dimFactor, 0.91 * dimFactor]

  const skirtColor: RgbColor = [0.16, 0.18, 0.21]

  addCylinderZ(mb, {
    center,
    rBottom: radius * 1.08,
    rTop: radius * 1.02,
    z0: center.z,
    z1: center.z + 0.06,
    segments: mb.detail === "mobile" ? 32 : 36,
    matId: MatId.darkAnodized,
    color: skirtColor,
  })

  addRingZ(
    mb,
    center,
    radius * 0.93,
    radius * 1.02,
    center.z + 0.06,
    mb.detail === "mobile" ? 32 : 48,
    MatId.chrome,
    [0.36, 0.38, 0.41]
  )

  const flutes = 40
  const steps = flutes * 2
  const valleyRatio = tone === "crimson" ? 0.936 : 0.918
  const zSkirt0 = center.z + 0.055
  const zSkirt1 = center.z + height * 0.82
  const zCap = center.z + height
  const rCap = radius * 0.85

  for (let i = 0; i < steps; i += 1) {
    const a0 = Math.PI / 2 - angleRad + (i / steps) * Math.PI * 2
    const a1 = Math.PI / 2 - angleRad + ((i + 1) / steps) * Math.PI * 2
    const r0 = i % 2 === 0 ? radius : radius * valleyRatio
    const r1 = (i + 1) % 2 === 0 ? radius : radius * valleyRatio

    const p00 = vec3(center.x + Math.cos(a0) * r0, center.y + Math.sin(a0) * r0, zSkirt0)
    const p10 = vec3(center.x + Math.cos(a1) * r1, center.y + Math.sin(a1) * r1, zSkirt0)
    const p11 = vec3(center.x + Math.cos(a1) * (r1 * 0.97), center.y + Math.sin(a1) * (r1 * 0.97), zSkirt1)
    const p01 = vec3(center.x + Math.cos(a0) * (r0 * 0.97), center.y + Math.sin(a0) * (r0 * 0.97), zSkirt1)

    pushSmoothFluteQuad(mb, { p00, p10, p11, p01, a0, a1, nSlopeZ: 0.08, matId, color: baseColor })

    const c0 = vec3(center.x + Math.cos(a0) * rCap, center.y + Math.sin(a0) * rCap, zCap)
    const c1 = vec3(center.x + Math.cos(a1) * rCap, center.y + Math.sin(a1) * rCap, zCap)

    pushSmoothFluteQuad(mb, {
      p00: p01,
      p10: p11,
      p11: c1,
      p01: c0,
      a0,
      a1,
      nSlopeZ: 0.72,
      matId,
      color: baseColor,
    })
  }

  const pointer = Math.PI / 2 - angleRad

  if (mb.detail === "mobile") {
    addMobileCrown(mb, center, baseColor, rCap, zCap, pointer, steps)

    return
  }

  const count = steps
  const crown = (a: number, r: number, z: number) => vec3(center.x + r * Math.cos(a), center.y + r * Math.sin(a), z)
  const innerR = rCap * 0.29

  const crownVertex = (point: Vec3) =>
    mb.pushVertex(
      point.x,
      point.y,
      point.z,
      0,
      0,
      1,
      (point.x - center.x) / rCap,
      (point.y - center.y) / rCap,
      MatId.turnedCrown,
      baseColor
    )

  const crownCenter = crownVertex(vec3(center.x, center.y, zCap - 0.006))

  for (let i = 0; i < count; i += 1) {
    const a = pointer + ((i - 1) / count) * Math.PI * 2
    const b = a + (Math.PI * 2) / count
    const ca = crown(a, innerR, zCap - 0.005)
    const cb = crown(b, innerR, zCap - 0.005)
    const oa = crown(a, rCap, zCap)
    const ob = crown(b, rCap, zCap)
    const va = crownVertex(ca)
    const vb = crownVertex(cb)
    mb.pushTri(crownCenter, va, vb)

    if (i < 2) {
      const za = crown(a, innerR, zCap - 0.018)
      const zb = crown(b, innerR, zCap - 0.018)
      const ea = crown(a, rCap, zCap - 0.012)
      const eb = crown(b, rCap, zCap - 0.012)
      const inlay: RgbColor = [0.96, 0.95, 0.9]
      addFlatQuad(mb, za, ea, eb, zb, MatId.cartridgeShell, inlay)
      addFlatQuad(mb, ca, cb, zb, za, MatId.darkAnodized, skirtColor)

      if (i === 0) {
        addFlatQuad(mb, ca, za, ea, oa, matId, skirtColor)
      } else {
        addFlatQuad(mb, cb, ob, eb, zb, matId, skirtColor)
      }
    } else {
      mb.pushQuad(va, crownVertex(oa), crownVertex(ob), vb)
    }
  }
}

export const addToggleSwitch = (mb: MeshWriter, center: Vec3, tiltRad: number): void => {
  const chrome: RgbColor = [0.86, 0.89, 0.93]
  const darkRecess: RgbColor = [0.06, 0.07, 0.09]

  addCylinderZ(mb, {
    center,
    rBottom: 0.155,
    rTop: 0.145,
    z0: center.z,
    z1: center.z + 0.055,
    segments: 6,
    matId: MatId.chrome,
    color: chrome,
  })
  addRingZ(mb, center, 0.095, 0.145, center.z + 0.055, 6, MatId.chrome, chrome)
  addCylinderZ(mb, {
    center,
    rBottom: 0.1,
    rTop: 0.092,
    z0: center.z + 0.04,
    z1: center.z + 0.11,
    segments: 16,
    matId: MatId.chrome,
    color: chrome,
  })
  addCylinderZ(mb, {
    center,
    rBottom: 0.068,
    rTop: 0.068,
    z0: center.z + 0.06,
    z1: center.z + 0.112,
    segments: 12,
    matId: MatId.darkAnodized,
    color: darkRecess,
    capTop: true,
  })

  const leverLen = 0.27
  const dir = vec3(0, Math.sin(tiltRad), Math.cos(tiltRad))
  const right = vec3(1, 0, 0)
  const up = norm3(cross3(dir, right))
  const base = vec3(center.x, center.y, center.z + 0.09)
  const tip = add3(base, scale3(dir, leverLen))
  const segs = mb.detail === "mobile" ? 10 : 12
  const r0 = 0.036
  const r1 = 0.056

  for (let i = 0; i < segs; i += 1) {
    const a0 = (i / segs) * Math.PI * 2
    const a1 = ((i + 1) / segs) * Math.PI * 2
    const n0 = add3(scale3(right, Math.cos(a0)), scale3(up, Math.sin(a0)))
    const n1 = add3(scale3(right, Math.cos(a1)), scale3(up, Math.sin(a1)))

    const p00 = add3(base, scale3(n0, r0))
    const p10 = add3(base, scale3(n1, r0))
    const p11 = add3(tip, scale3(n1, r1))
    const p01 = add3(tip, scale3(n0, r1))

    const v0 = mb.pushVertex(p00.x, p00.y, p00.z, n0.x, n0.y, n0.z, 0, 0, MatId.chrome, chrome)
    const v1 = mb.pushVertex(p10.x, p10.y, p10.z, n1.x, n1.y, n1.z, 1, 0, MatId.chrome, chrome)
    const v2 = mb.pushVertex(p11.x, p11.y, p11.z, n1.x, n1.y, n1.z, 1, 1, MatId.chrome, chrome)
    const v3 = mb.pushVertex(p01.x, p01.y, p01.z, n0.x, n0.y, n0.z, 0, 1, MatId.chrome, chrome)
    mb.pushQuad(v0, v1, v2, v3)
  }

  const capBands = mb.detail === "mobile" ? 3 : 5
  let previousRing = 0

  for (let ring = 0; ring <= capBands; ring += 1) {
    const latitude = (ring / capBands) * Math.PI * 0.5
    let first = 0

    for (let i = 0; i <= segs; i += 1) {
      const phi = (i / segs) * Math.PI * 2
      const radial = add3(scale3(right, Math.cos(phi)), scale3(up, Math.sin(phi)))
      const normal = add3(scale3(radial, Math.cos(latitude)), scale3(dir, Math.sin(latitude)))
      const p = add3(tip, scale3(normal, r1))
      const k = mb.pushVertex(p.x, p.y, p.z, normal.x, normal.y, normal.z, 0, 0, MatId.chrome, chrome)

      if (i === 0) {
        first = k
      }

      if (ring > 0 && i > 0) {
        mb.pushQuad(previousRing + i - 1, previousRing + i, k, k - 1)
      }
    }

    previousRing = first
  }
}

const ledCircle = (segments: number) =>
  Array.from({ length: segments }, (_, i) => {
    const a = (2 * Math.PI * i) / segments

    return { x: Math.cos(a), y: Math.sin(a) }
  })

const LedCircles = { full: ledCircle(48), mobile: ledCircle(16) }

export const addLedDome = (
  mb: MeshWriter,
  center: Vec3,
  radius: number,
  color: RgbColor,
  lit: boolean,
  transparent?: MeshWriter,
  receiver?: Rect2D
): void => {
  const circle = LedCircles[mb.detail]
  const segments = circle.length
  const mobile = mb.detail === "mobile"
  const resin = lit ? MatId.ledEpoxyLit : MatId.epoxyDark

  const ring = (r: number, z: number, nr: number, nz: number, mat: MatIdValue, tint: RgbColor): number => {
    let first = 0

    for (const [i, axis] of circle.entries()) {
      const x = r * axis.x
      const y = r * axis.y

      const index = mb.pushVertex(
        center.x + radius * x,
        center.y + radius * y,
        center.z + radius * z,
        nr * axis.x,
        nr * axis.y,
        nz,
        x,
        y,
        mat,
        tint
      )

      if (i === 0) {
        first = index
      }
    }

    return first
  }

  const join = (lower: number, upper: number): void => {
    for (let i = 0; i < segments; i += 1) {
      const j = (i + 1) % segments
      mb.pushQuad(lower + i, lower + j, upper + j, upper + i)
    }
  }

  const bevel = (r0: number, z0: number, r1: number, z1: number, mat: MatIdValue, tint: RgbColor): void => {
    const span = Math.hypot(r0 - r1, z1 - z0)
    const nr = (z1 - z0) / span
    const nz = (r0 - r1) / span
    join(ring(r0, z0, nr, nz, mat, tint), ring(r1, z1, nr, nz, mat, tint))
  }

  if (mobile) {
    bevel(1.34, -0.05, 1.2, 0.32, MatId.ledBezel, [0.65, 0.68, 0.71])
    bevel(1.2, 0.32, 0.95, 0.35, MatId.darkAnodized, [0.14, 0.16, 0.19])
  } else {
    bevel(1.34, -0.05, 1.34, 0.16, MatId.darkAnodized, [0.22, 0.24, 0.27])
    bevel(1.34, 0.16, 1.23, 0.32, MatId.ledBezel, [0.65, 0.68, 0.71])
    bevel(1.23, 0.32, 1.16, 0.32, MatId.ledBezel, [0.77, 0.78, 0.8])
    bevel(1.16, 0.32, 1.09, 0.16, MatId.darkAnodized, [0.12, 0.14, 0.17])

    const lip: RgbColor = lit
      ? [0.36 + 0.5 * color[0], 0.38 + 0.5 * color[1], 0.4 + 0.5 * color[2]]
      : [0.57, 0.59, 0.62]

    bevel(1.09, 0.16, 1.01, 0.21, MatId.ledBezel, lip)
    bevel(1.01, 0.18, 1.01, 0.31, resin, color)
    bevel(1.01, 0.31, 0.96, 0.36, resin, color)
    bevel(0.96, 0.36, 0.9, 0.36, resin, color)
    bevel(0.9, 0.36, 0.9, 0.52, resin, color)
  }

  let previous = mobile ? ring(0.95, 0.35, 1, 0, resin, color) : ring(0.9, 0.52, 1, 0, resin, color)

  for (let i = 1; i < (mobile ? 2 : 8); i += 1) {
    const a = (Math.PI * i) / (mobile ? 4 : 16)
    const next = ring(0.9 * Math.cos(a), 0.52 + 0.9 * Math.sin(a), Math.cos(a), Math.sin(a), resin, color)
    join(previous, next)
    previous = next
  }

  const apex = mb.pushVertex(center.x, center.y, center.z + radius * 1.42, 0, 0, 1, 0, 0, resin, color)

  for (let i = 0; i < segments; i += 1) {
    mb.pushTri(previous + i, previous + ((i + 1) % segments), apex)
  }

  if (lit && transparent !== undefined) {
    const reach = 5.5 * radius
    const x0 = Math.max(center.x - reach, receiver?.x0 ?? -Infinity)
    const x1 = Math.min(center.x + reach, receiver?.x1 ?? Infinity)
    const y0 = Math.max(center.y - reach, receiver?.y0 ?? -Infinity)
    const y1 = Math.min(center.y + reach, receiver?.y1 ?? Infinity)

    const vertex = (x: number, y: number) =>
      transparent.pushVertex(
        x,
        y,
        center.z + radius * 0.33,
        0,
        0,
        1,
        (x - center.x) / radius,
        (y - center.y) / radius,
        MatId.ledSpill,
        color
      )

    transparent.pushQuad(vertex(x0, y0), vertex(x1, y0), vertex(x1, y1), vertex(x0, y1))
  }
}

export const addCurvedCrtDome = (mb: MeshWriter, rect: Rect2D, zEdge: number, bulge: number): void => {
  if (mb.detail === "mobile") {
    addFlatQuad(
      mb,
      vec3(rect.x0, rect.y0, zEdge),
      vec3(rect.x1, rect.y0, zEdge),
      vec3(rect.x1, rect.y1, zEdge),
      vec3(rect.x0, rect.y1, zEdge),
      MatId.crtGlass,
      [bulge / (rect.x1 - rect.x0), bulge / (rect.y1 - rect.y0), bulge]
    )

    return
  }

  const cols = DomeColumns
  const rows = DomeRows
  const w = rect.x1 - rect.x0
  const h = rect.y1 - rect.y0
  const grid: number[] = []

  for (let r = 0; r <= rows; r += 1) {
    const v = r / rows
    const ny = 1 - v * 2

    for (let c = 0; c <= cols; c += 1) {
      const u = c / cols
      const nx = u * 2 - 1
      const x = rect.x0 + u * w
      const y = rect.y1 - v * h
      const edgeX = 1 - nx * nx
      const edgeY = 1 - ny * ny
      const dome = edgeX * edgeY
      const z = zEdge + bulge * dome
      const dZdX = (-2 * edgeY * bulge * nx) / (w * 0.5)
      const dZdY = (-2 * edgeX * bulge * ny) / (h * 0.5)
      const normal = norm3(vec3(-dZdX, -dZdY, 1))
      const idx = mb.pushVertex(x, y, z, normal.x, normal.y, normal.z, u, v, MatId.crtGlass, WhiteColor)
      grid.push(idx)
    }
  }

  const stride = cols + 1

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = grid[r * stride + c]
      const b = grid[(r + 1) * stride + c]
      const d = grid[(r + 1) * stride + (c + 1)]
      const e = grid[r * stride + (c + 1)]

      if (a !== undefined && b !== undefined && d !== undefined && e !== undefined) {
        mb.pushQuad(a, b, d, e)
      }
    }
  }
}

export const addJackPlug = (mb: MeshWriter, base: Vec3, bodyColor: RgbColor, pullOutZ: number): void => {
  const mobile = mb.detail === "mobile"
  const segments = mobile ? 12 : 20
  const chrome: RgbColor = [0.88, 0.9, 0.94]
  const darkRubber: RgbColor = [0.1, 0.11, 0.13]
  const darkGroove: RgbColor = [0.055, 0.062, 0.075]
  const trimRing: RgbColor = [0.74, 0.78, 0.83]
  const zBase = base.z + 0.1 + pullOutZ

  if (pullOutZ > 0.04) {
    addCylinderZ(mb, {
      center: base,
      rBottom: 0.052,
      rTop: 0.06,
      z0: zBase - 0.25,
      z1: zBase - 0.16,
      segments: mobile ? 10 : 14,
      matId: MatId.chrome,
      color: chrome,
    })
    addCylinderZ(mb, {
      center: base,
      rBottom: 0.058,
      rTop: 0.058,
      z0: zBase - 0.16,
      z1: zBase - 0.135,
      segments: mobile ? 10 : 14,
      matId: MatId.darkAnodized,
      color: darkGroove,
    })
    addCylinderZ(mb, {
      center: base,
      rBottom: 0.06,
      rTop: 0.062,
      z0: zBase - 0.135,
      z1: zBase,
      segments: mobile ? 10 : 14,
      matId: MatId.chrome,
      color: chrome,
    })
  }

  addCylinderZ(mb, {
    center: base,
    rBottom: 0.093,
    rTop: 0.113,
    z0: zBase,
    z1: zBase + 0.052,
    segments,
    matId: MatId.chrome,
    color: chrome,
  })
  addCylinderZ(mb, {
    center: base,
    rBottom: 0.12,
    rTop: 0.12,
    z0: zBase + 0.052,
    z1: zBase + 0.105,
    segments,
    matId: MatId.plugBody,
    color: bodyColor,
  })

  const knurlFlutes = mobile ? 10 : 20
  const knurlSteps = knurlFlutes * 2
  const knurlZ0 = zBase + 0.105
  const knurlZ1 = zBase + 0.265
  const rOuterKnurl = 0.124
  const rInnerKnurl = 0.115

  for (let i = 0; i < knurlSteps; i += 1) {
    const a0 = (i / knurlSteps) * Math.PI * 2
    const a1 = ((i + 1) / knurlSteps) * Math.PI * 2
    const r0 = i % 2 === 0 ? rOuterKnurl : rInnerKnurl
    const r1 = (i + 1) % 2 === 0 ? rOuterKnurl : rInnerKnurl

    addFlatQuad(
      mb,
      vec3(base.x + Math.cos(a0) * r0, base.y + Math.sin(a0) * r0, knurlZ0),
      vec3(base.x + Math.cos(a1) * r1, base.y + Math.sin(a1) * r1, knurlZ0),
      vec3(base.x + Math.cos(a1) * r1, base.y + Math.sin(a1) * r1, knurlZ1),
      vec3(base.x + Math.cos(a0) * r0, base.y + Math.sin(a0) * r0, knurlZ1),
      MatId.plugBody,
      bodyColor
    )
  }

  addCylinderZ(mb, {
    center: base,
    rBottom: 0.12,
    rTop: 0.118,
    z0: zBase + 0.265,
    z1: zBase + 0.285,
    segments,
    matId: MatId.chrome,
    color: trimRing,
  })
  addCylinderZ(mb, {
    center: base,
    rBottom: 0.118,
    rTop: 0.093,
    z0: zBase + 0.285,
    z1: zBase + 0.345,
    segments,
    matId: MatId.plugBody,
    color: bodyColor,
    capTop: true,
  })

  const bootRings = mobile
    ? ([
        [0, 0.125],
        [0.12, 0.127],
        [0.22, 0.104],
        [0.3, 0.12],
        [0.44, 0.095],
        [0.52, 0.109],
        [0.66, 0.089],
        [0.75, 0.099],
        [1, 0.086],
      ] as const)
    : ([
        [0, 0.125],
        [0.12, 0.127],
        [0.18, 0.104],
        [0.23, 0.104],
        [0.26, 0.12],
        [0.35, 0.117],
        [0.39, 0.095],
        [0.44, 0.095],
        [0.47, 0.109],
        [0.57, 0.105],
        [0.6, 0.089],
        [0.66, 0.089],
        [0.7, 0.099],
        [0.82, 0.096],
        [1, 0.086],
      ] as const)

  let previous = 0

  for (const [t, radius] of bootRings) {
    const angle = 0.26 * t
    const cy = base.y - 0.04 * t * t
    const cz = zBase + 0.32 + 0.32 * t
    let first = 0

    for (let i = 0; i <= segments; i += 1) {
      const phi = (i / segments) * Math.PI * 2
      const nx = Math.cos(phi)
      const ny = Math.sin(phi) * Math.cos(angle)
      const nz = Math.sin(phi) * Math.sin(angle)

      const k = mb.pushVertex(
        base.x + nx * radius * 0.87,
        cy + ny * radius * 0.87,
        cz + nz * radius * 0.87,
        nx,
        ny,
        nz,
        i / segments,
        t,
        MatId.cartridgeShell,
        darkRubber
      )

      if (i === 0) {
        first = k
      }

      if (t > 0 && i > 0) {
        mb.pushQuad(previous + i - 1, previous + i, k, k - 1)
      }
    }

    previous = first
  }
}

export const addCableTube = (
  mb: MeshWriter,
  frames: readonly TubeFrame[],
  radius: number,
  color: RgbColor,
  radialSegs = 18
): void => {
  if (frames.length < 2) {
    return
  }

  const ringStarts: number[] = []

  const circle = Array.from({ length: radialSegs }, (_, i) => {
    const v = (i + 1) / radialSegs
    const angle = v * Math.PI * 2

    return { v, ca: Math.cos(angle), sa: Math.sin(angle) }
  })

  for (const frame of frames) {
    const startIdx = mb.pushVertex(
      frame.center.x + frame.normal.x * radius,
      frame.center.y + frame.normal.y * radius,
      frame.center.z + frame.normal.z * radius,
      frame.normal.x,
      frame.normal.y,
      frame.normal.z,
      frame.arcLength * 5.2,
      0,
      MatId.cableBraid,
      color
    )

    ringStarts.push(startIdx)

    for (const { v, ca, sa } of circle) {
      const nx = frame.normal.x * ca + frame.binormal.x * sa
      const ny = frame.normal.y * ca + frame.binormal.y * sa
      const nz = frame.normal.z * ca + frame.binormal.z * sa

      mb.pushVertex(
        frame.center.x + nx * radius,
        frame.center.y + ny * radius,
        frame.center.z + nz * radius,
        nx,
        ny,
        nz,
        frame.arcLength * 5.2,
        v,
        MatId.cableBraid,
        color
      )
    }
  }

  for (let i = 0; i < ringStarts.length - 1; i += 1) {
    const r0 = ringStarts[i]
    const r1 = ringStarts[i + 1]

    if (r0 === undefined || r1 === undefined) {
      continue
    }

    for (let s = 0; s < radialSegs; s += 1) {
      mb.pushQuad(r0 + s, r0 + s + 1, r1 + s + 1, r1 + s)
    }
  }
}

const DefaultCartridgeAccent: RgbColor = [0.42, 0.62, 0.85]

type XformFn = (lx: number, ly: number, lz: number) => Vec3

const addLocalBox = (
  mb: MeshWriter,
  xform: XformFn,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  z0: number,
  z1: number,
  mat: MatIdValue,
  col: RgbColor
): void => {
  addFlatQuad(mb, xform(x0, y0, z1), xform(x1, y0, z1), xform(x1, y1, z1), xform(x0, y1, z1), mat, col)
  addFlatQuad(mb, xform(x1, y0, z0), xform(x0, y0, z0), xform(x0, y1, z0), xform(x1, y1, z0), mat, col)
  addFlatQuad(mb, xform(x0, y1, z0), xform(x0, y1, z1), xform(x1, y1, z1), xform(x1, y1, z0), mat, col)
  addFlatQuad(mb, xform(x0, y0, z1), xform(x0, y0, z0), xform(x1, y0, z0), xform(x1, y0, z1), mat, col)
  addFlatQuad(mb, xform(x0, y0, z0), xform(x0, y0, z1), xform(x0, y1, z1), xform(x0, y1, z0), mat, col)
  addFlatQuad(mb, xform(x1, y0, z1), xform(x1, y0, z0), xform(x1, y1, z0), xform(x1, y1, z1), mat, col)
}

export const addCartridgePocket = (mb: MeshWriter, cart: CartridgeLayout): void => {
  const outer = cart.width / 2 + 0.014
  const depth = cart.depth / 2
  const bottom = -cart.height / 2
  const point = (x: number, y: number, z: number) => pocketPoint(cart.center, x, bottom + y, z)
  const lip: RgbColor = [0.036, 0.038, 0.043]
  const inner = depth + 0.03
  const nose = inner + 0.059

  addLocalBox(mb, point, -outer, -0.032, outer, 0, -depth - 0.038, nose, MatId.darkAnodized, lip)

  const section: readonly (readonly [number, number])[] = [
    [0, inner],
    [PocketLipHeight - 0.012, inner],
    [PocketLipHeight, inner + 0.012],
    [PocketLipHeight, nose - 0.019],
    [PocketLipHeight - 0.019, nose],
    [0, nose],
  ]

  for (const [i, a] of section.entries()) {
    const b = section[(i + 1) % section.length] ?? a
    addFlatQuad(
      mb,
      point(-outer, ...a),
      point(-outer, ...b),
      point(outer, ...b),
      point(outer, ...a),
      MatId.darkAnodized,
      lip
    )
  }

  for (const x of [-outer, outer]) {
    const indices = section.map(([y, z]) => {
      const p = point(x, y, z)

      return mb.pushVertex(p.x, p.y, p.z, Math.sign(x), 0, 0, 0, 0, MatId.darkAnodized, lip)
    })

    const [start] = indices

    if (start !== undefined) {
      for (let i = 2; i < indices.length; i += 1) {
        const a = indices[i - 1] ?? start
        const b = indices[i] ?? start
        mb.pushTri(start, x < 0 ? b : a, x < 0 ? a : b)
      }
    }
  }
}

const addCartridgePcbConnector = (
  mb: MeshWriter,
  xform: XformFn,
  hw: number,
  hh: number,
  hd: number,
  throatH: number
): void => {
  const throatDark: RgbColor = [0.032, 0.038, 0.048]
  const pcbGreen: RgbColor = [0.055, 0.165, 0.115]
  const gold: RgbColor = [0.72, 0.54, 0.26]
  const shellDark: RgbColor = [0.135, 0.155, 0.185]

  const tx0 = -hw + 0.088
  const tx1 = hw - 0.088
  const ty0 = -hh
  const ty1 = -hh + throatH
  const tz0 = -hd + 0.026
  const tz1 = hd - 0.026

  for (const x0 of [-hw, tx1]) {
    const x1 = x0 + 0.088

    const outer = [
      [x0, ty0],
      [x1, ty0],
      [x1, ty1],
      [x0, ty1],
    ] as const

    const bevel = 0.014

    const face = [
      [x0 + bevel, ty0 + bevel],
      [x1 - bevel, ty0 + bevel],
      [x1 - bevel, ty1],
      [x0 + bevel, ty1],
    ] as const

    for (const i of [0, 1, 2, 3] as const) {
      const j = (i + 1) % 4
      const o = outer[i]
      const n = outer[j] ?? outer[0]
      const fi = face[i]
      const fj = face[j] ?? face[0]
      addFlatQuad(
        mb,
        xform(...o, tz0),
        xform(...n, tz0),
        xform(...n, tz1),
        xform(...o, tz1),
        MatId.cartridgeShell,
        shellDark
      )
      addFlatQuad(
        mb,
        xform(...o, tz1),
        xform(...n, tz1),
        xform(...fj, hd - 0.009),
        xform(...fi, hd - 0.009),
        MatId.cartridgeShell,
        shellDark
      )
    }

    addFlatQuad(
      mb,
      xform(...face[0], hd - 0.009),
      xform(...face[1], hd - 0.009),
      xform(...face[2], hd - 0.009),
      xform(...face[3], hd - 0.009),
      MatId.cartridgeShell,
      shellDark
    )
    addFlatQuad(
      mb,
      xform(...outer[3], tz0),
      xform(...outer[2], tz0),
      xform(...outer[1], tz0),
      xform(...outer[0], tz0),
      MatId.cartridgeShell,
      shellDark
    )
  }

  addFlatQuad(
    mb,
    xform(tx0, ty0, tz0),
    xform(tx1, ty0, tz0),
    xform(tx1, ty1, tz0),
    xform(tx0, ty1, tz0),
    MatId.darkAnodized,
    throatDark
  )

  const pcbX0 = tx0 + 0.026
  const pcbX1 = tx1 - 0.026
  const pcbY0 = ty0 + 0.009
  const pcbY1 = ty1 + 0.015
  const pcbHz = 0.026

  addLocalBox(mb, xform, pcbX0, pcbY0, pcbX1, pcbY1, -pcbHz, pcbHz, MatId.darkAnodized, pcbGreen)

  const pinCount = 18
  const pinSpan = pcbX1 - pcbX0 - 0.04
  const pinW = (pinSpan / pinCount) * 0.58
  const pinY0 = pcbY0 - 0.001
  const pinY1 = ty1 - 0.012

  for (let p = 0; p < pinCount; p += 1) {
    const px = -pinSpan * 0.5 + ((p + 0.5) / pinCount) * pinSpan
    const px0 = px - pinW * 0.5
    const px1 = px + pinW * 0.5
    const platedZ = pcbHz + 0.002
    addFlatQuad(
      mb,
      xform(px0, pinY0, platedZ),
      xform(px1, pinY0, platedZ),
      xform(px1, pinY1, platedZ),
      xform(px0, pinY1, platedZ),
      MatId.goldPin,
      gold
    )
    addFlatQuad(
      mb,
      xform(px1, pinY0, -platedZ),
      xform(px0, pinY0, -platedZ),
      xform(px0, pinY1, -platedZ),
      xform(px1, pinY1, -platedZ),
      MatId.goldPin,
      gold
    )
    addFlatQuad(
      mb,
      xform(px0, pinY0, platedZ),
      xform(px0, pinY0, -platedZ),
      xform(px1, pinY0, -platedZ),
      xform(px1, pinY0, platedZ),
      MatId.goldPin,
      gold
    )
  }
}

const addCartridgeStickerWell = (
  mb: MeshWriter,
  xform: XformFn,
  index: number,
  hw: number,
  hh: number,
  hd: number,
  bodyBottomY: number,
  notchW: number,
  notchH: number,
  b: number
): void => {
  const shell: RgbColor = [0.132, 0.135, 0.143]
  const wellWall: RgbColor = [0.05, 0.052, 0.058]

  const sx0 = -hw + 0.078
  const sx1 = hw - 0.078
  const sy0 = bodyBottomY + 0.032
  const sy1 = hh - notchH - b - 0.008
  const wellZ = hd - 0.043
  const inset = 0.018

  const fx0 = -hw + b
  const fx1 = hw - b
  const fy0 = bodyBottomY + b * 0.4
  const fy1 = hh - b
  const notchX = hw - notchW - b
  const notchY = hh - notchH - b

  addFlatQuad(
    mb,
    xform(fx0, fy0, hd),
    xform(fx1, fy0, hd),
    xform(fx1, sy0, hd),
    xform(fx0, sy0, hd),
    MatId.cartridgeShell,
    shell
  )
  addFlatQuad(
    mb,
    xform(fx0, sy0, hd),
    xform(sx0, sy0, hd),
    xform(sx0, sy1, hd),
    xform(fx0, sy1, hd),
    MatId.cartridgeShell,
    shell
  )
  addFlatQuad(
    mb,
    xform(sx1, sy0, hd),
    xform(fx1, sy0, hd),
    xform(fx1, sy1, hd),
    xform(sx1, sy1, hd),
    MatId.cartridgeShell,
    shell
  )
  addFlatQuad(
    mb,
    xform(fx0, sy1, hd),
    xform(fx1, sy1, hd),
    xform(fx1, notchY, hd),
    xform(fx0, notchY, hd),
    MatId.cartridgeShell,
    shell
  )
  addFlatQuad(
    mb,
    xform(fx0, notchY, hd),
    xform(notchX, notchY, hd),
    xform(notchX, fy1, hd),
    xform(fx0, fy1, hd),
    MatId.cartridgeShell,
    shell
  )

  const outer = [
    [sx0, sy0],
    [sx1, sy0],
    [sx1, sy1],
    [sx0, sy1],
  ] as const

  const inner = [
    [sx0 + inset, sy0 + inset],
    [sx1 - inset, sy0 + inset],
    [sx1 - inset, sy1 - inset],
    [sx0 + inset, sy1 - inset],
  ] as const

  for (const i of [0, 1, 2, 3] as const) {
    const next = (i + 1) % 4
    addFlatQuad(
      mb,
      xform(...outer[i], hd),
      xform(...(outer[next] ?? outer[0]), hd),
      xform(...(inner[next] ?? inner[0]), wellZ),
      xform(...inner[i], wellZ),
      MatId.cartridgeShell,
      wellWall
    )
  }

  const uvRect = cartridgeStickerUvRect(index)
  addFlatQuad(
    mb,
    xform(sx0 + inset, sy0 + inset, wellZ),
    xform(sx1 - inset, sy0 + inset, wellZ),
    xform(sx1 - inset, sy1 - inset, wellZ),
    xform(sx0 + inset, sy1 - inset, wellZ),
    MatId.cartridgeSticker,
    WhiteColor,
    "unit",
    uvRect
  )
}

const addCartridgeTopSpineDetail = (
  mb: MeshWriter,
  xform: XformFn,
  options: {
    readonly hw: number
    readonly hh: number
    readonly hd: number
    readonly notchX: number
    readonly zf: number
    readonly accentRgb: RgbColor
  }
): void => {
  const { hw, hh, hd, notchX, zf, accentRgb } = options
  const inlayWell: RgbColor = [0.03, 0.032, 0.037]
  const spineRib: RgbColor = [0.078, 0.082, 0.09]
  const gripNotch: RgbColor = [0.024, 0.026, 0.03]
  const stripeX0 = -hw + 0.105
  const stripeX1 = notchX - 0.065
  const stripeZHalf = hd * 0.25

  addLocalBox(
    mb,
    xform,
    stripeX0 - 0.018,
    hh,
    stripeX1 + 0.018,
    hh + 0.005,
    -stripeZHalf - 0.016,
    stripeZHalf + 0.016,
    MatId.cartridgeShell,
    inlayWell
  )
  addLocalBox(
    mb,
    xform,
    stripeX0,
    hh + 0.004,
    stripeX1,
    hh + 0.012,
    -stripeZHalf,
    stripeZHalf,
    MatId.cartridgeShell,
    accentRgb
  )

  const ribX0 = -hw + 0.09
  const ribX1 = notchX - 0.05
  addLocalBox(mb, xform, ribX0, hh, ribX1, hh + 0.014, hd * 0.46, hd * 0.64, MatId.cartridgeShell, spineRib)
  addLocalBox(mb, xform, ribX0, hh, ribX1, hh + 0.014, -hd * 0.64, -hd * 0.46, MatId.cartridgeShell, spineRib)

  const centerX = (ribX0 + ribX1) * 0.5
  const notchHalfW = Math.min(0.11, (ribX1 - ribX0) * 0.16)
  addLocalBox(
    mb,
    xform,
    centerX - notchHalfW,
    hh - 0.002,
    centerX + notchHalfW,
    hh + 0.017,
    hd * 0.44,
    zf - 0.004,
    MatId.darkAnodized,
    gripNotch
  )
}

export const addCartridge = (
  mb: MeshWriter,
  options: {
    readonly index: number
    readonly center: Vec3
    readonly width: number
    readonly height: number
    readonly depth: number
    readonly lift: number
    readonly restTilt?: number
    readonly accentRgb?: RgbColor | undefined
    readonly overrideCenter?: Vec3
    readonly yaw?: number
    readonly overrideTiltX?: number
    readonly scaleX?: number
    readonly scaleY?: number
  }
): void => {
  const { index, center, width, height, depth, lift } = options
  const accentRgb: RgbColor = options.accentRgb ?? DefaultCartridgeAccent
  const sx = options.scaleX ?? 1
  const sy = options.scaleY ?? 1
  const hw = width * 0.5 * sx
  const hh = height * 0.5 * sy
  const hd = depth * 0.5
  const tilt = options.overrideTiltX ?? options.restTilt ?? PocketTilt
  const ct = Math.cos(tilt)
  const st = Math.sin(tilt)
  const yawCos = Math.cos(options.yaw ?? 0)
  const yawSin = Math.sin(options.yaw ?? 0)
  const hover = pocketHoverOffset(lift)
  const { x: cx, y: cy, z: cz } = options.overrideCenter ?? pocketPoint(center, 0, hover.up, hover.forward)

  const xform: XformFn = (lx: number, ly: number, lz: number): Vec3 => {
    const ry = ly * ct - lz * st
    const rz = ly * st + lz * ct

    return vec3(cx + lx * yawCos + rz * yawSin, cy + ry, cz + rz * yawCos - lx * yawSin)
  }

  const shell: RgbColor = [0.13, 0.133, 0.14]
  const shellBack: RgbColor = [0.12, 0.123, 0.13]
  const railColor: RgbColor = [0.14, 0.144, 0.152]
  const ribColor: RgbColor = [0.23, 0.234, 0.242]
  const grooveColor: RgbColor = [0.026, 0.027, 0.031]
  const b = 0.05
  const throatH = 0.115
  const bodyY0 = -hh + throatH
  const notchW = Math.min(0.19, hw * 0.24)
  const notchH = hh * 0.32
  const notchX = hw - notchW
  const notchY = hh - notchH
  const zf = hd - b

  const profile = (inset: number, z: number) =>
    [
      xform(-hw + inset, bodyY0 + inset * 0.4, z),
      xform(hw - inset, bodyY0 + inset * 0.4, z),
      xform(hw - inset, notchY - inset, z),
      xform(notchX - inset, notchY - inset, z),
      xform(notchX - inset, hh - inset, z),
      xform(-hw + inset, hh - inset, z),
    ] as const

  const back = profile(b, -hd)
  const backEdge = profile(0, -zf)
  const seamBottom = profile(0, -0.02)
  const seam = profile(0.009, -0.01)
  const seamTop = profile(0, 0)
  const frontEdge = profile(0, zf)
  const front = profile(b, hd)

  const join = (low: typeof back, high: typeof back, tint: RgbColor): void => {
    for (const i of [0, 1, 2, 3, 4, 5] as const) {
      const next = (i + 1) % low.length
      addFlatQuad(mb, low[i], low[next] ?? low[0], high[next] ?? high[0], high[i], MatId.cartridgeShell, tint)
    }
  }

  join(back, backEdge, shellBack)

  if (mb.detail === "mobile") {
    join(backEdge, frontEdge, shell)
  } else {
    join(backEdge, seamBottom, shellBack)
    join(seamBottom, seam, railColor)
    join(seam, seamTop, railColor)
    join(seamTop, frontEdge, shell)
  }

  join(frontEdge, front, railColor)
  const backLeft = xform(-hw + b, notchY - b, -hd)
  addFlatQuad(mb, back[1], back[0], backLeft, back[2], MatId.cartridgeShell, shellBack)
  addFlatQuad(mb, back[3], backLeft, back[5], back[4], MatId.cartridgeShell, shellBack)
  addCartridgeStickerWell(mb, xform, index, hw, hh, hd, bodyY0, notchW, notchH, b)

  if (mb.detail === "full") {
    addCartridgeTopSpineDetail(mb, xform, { hw, hh, hd, notchX, zf, accentRgb })
  } else {
    addLocalBox(
      mb,
      xform,
      -hw + 0.105,
      hh,
      notchX - 0.065,
      hh + 0.012,
      -hd * 0.25,
      hd * 0.25,
      MatId.cartridgeShell,
      accentRgb
    )
  }

  const ribX0 = -hw + 0.095
  const ribX1 = notchX - 0.045

  const ribCount = 5
  const ribPitch = (notchH - 0.02) / ribCount

  for (let r = 0; r < ribCount; r += 1) {
    const ry0 = hh - 0.058 - r * ribPitch
    const ry1 = ry0 + ribPitch * 0.56
    const crest = ry0 + ribPitch * 0.2
    addFlatQuad(
      mb,
      xform(ribX0, ry0 - ribPitch * 0.44, hd + 0.0005),
      xform(ribX1, ry0 - ribPitch * 0.44, hd + 0.0005),
      xform(ribX1, ry0, hd + 0.0005),
      xform(ribX0, ry0, hd + 0.0005),
      MatId.cartridgeShell,
      grooveColor
    )
    addFlatQuad(
      mb,
      xform(ribX0, ry0, hd),
      xform(ribX1, ry0, hd),
      xform(ribX1 - 0.012, crest, hd + 0.021),
      xform(ribX0 + 0.012, crest, hd + 0.021),
      MatId.cartridgeShell,
      railColor
    )
    addFlatQuad(
      mb,
      xform(ribX0 + 0.012, crest, hd + 0.021),
      xform(ribX1 - 0.012, crest, hd + 0.021),
      xform(ribX1, ry1, hd),
      xform(ribX0, ry1, hd),
      MatId.cartridgeShell,
      ribColor
    )

    if (mb.detail === "full") {
      addLocalBox(mb, xform, ribX0, ry0, ribX1, ry1, -hd - 0.02, -hd, MatId.cartridgeShell, ribColor)
    }
  }

  if (mb.detail === "full" || lift > 0 || options.overrideCenter !== undefined) {
    addCartridgePcbConnector(mb, xform, hw, hh, hd, throatH)
  }
}

export const StudioKeyLightDir = norm3(vec3(0.36, 0.55, 0.9))

const PaperSize = PostitRect.x1 - PostitRect.x0

const PaperCenterX = (PostitRect.x0 + PostitRect.x1) / 2

const PaperCenterY = (PostitRect.y0 + PostitRect.y1) / 2

const PaperPageAngles = [-0.03, 0.021, -0.015, -0.044]

const PaperPageShiftX = [0, 0.024, -0.022, 0.014]

const PaperPageShiftY = [0, -0.012, 0.018, -0.014]

export const PaperTopZ = 0.056

export const PaperLayerGap = 0.013

const PaperCornerDepth = 0.27

const PaperRestRadius = 7.5

const PaperRollRadius = 0.065 * PaperSize

const PaperRestTheta = 0.6

const PaperHoverTheta = 2.25

const PaperRollTheta = 3.02

const PaperHoldTheta = 2.85

const PaperFlapTheta = 2

const PaperFlapRadius = 0.45 * PaperSize

const PaperFoldTurn = 0.72

const PaperBandU = 0.44

const PaperBandV = 0.15

const PaperOffU = 0.43

const PaperOffV = 0

const PaperReleaseStart = 0.7

const PaperMountSlope = noteMountZ(1) - noteMountZ(0)

const PaperSweepKnots: readonly (readonly [number, number, number])[] = [
  [0, 0, 0.6],
  [0.12, 0.12, 1.6],
  [0.45, 0.78, 1.5],
  [0.6, 0.95, 0.5],
  [0.72, 1, 0],
]

const paperStep = (value: number): number => {
  const t = Math.max(0, Math.min(1, value))

  return t * t * t * (10 + t * (-15 + t * 6))
}

export const paperSweepOf = (peel: number): number => {
  if (peel <= 0) {
    return 0
  }

  for (let k = 1; k < PaperSweepKnots.length; k += 1) {
    const [p0, q0, m0] = PaperSweepKnots[k - 1] ?? [0, 0, 0]
    const [p1, q1, m1] = PaperSweepKnots[k] ?? [1, 1, 0]

    if (peel <= p1) {
      const h = p1 - p0
      const u = (peel - p0) / h
      const u2 = u * u
      const u3 = u2 * u

      return (2 * u3 - 3 * u2 + 1) * q0 + (u3 - 2 * u2 + u) * h * m0 + (3 * u2 - 2 * u3) * q1 + (u3 - u2) * h * m1
    }
  }

  return 1
}

export const paperReleaseOf = (peel: number): number =>
  Math.max(0, Math.min(1, (peel - PaperReleaseStart) / (1 - PaperReleaseStart)))

export const paperSettleOf = (peel: number): number => paperStep((paperReleaseOf(peel) - 0.35) / 0.65)

export const paperPageOf = (noteIndex: number, layer: number): number => {
  const count = PaperPageAngles.length
  const index = Math.trunc(Number.isFinite(noteIndex) ? noteIndex : 0) + layer

  return ((index % count) + count) % count
}

export interface PaperPose {
  readonly cosA: number
  readonly sinA: number
  readonly shiftX: number
  readonly shiftY: number
  readonly baseZ: number
  readonly normalU: number
  readonly normalV: number
  readonly hinge: number
  readonly radius: number
  readonly thetaMax: number
  readonly glide: number
}

interface PaperFold {
  readonly normalU: number
  readonly normalV: number
  readonly hinge: number
  readonly radius: number
  readonly thetaMax: number
}

const paperFoldOf = (lift: number, peel: number): PaperFold => {
  const sweep = paperSweepOf(peel)
  const release = paperReleaseOf(peel)
  const curl = Math.max(0, Math.min(1.2, peel > 0 ? Math.max(lift, paperStep(peel / 0.1)) : lift))
  const turn = Math.PI / 4 + PaperFoldTurn * paperStep(sweep / 0.9)
  const normalU = Math.cos(turn)
  const normalV = Math.sin(turn)
  const corner = 1 - (PaperCornerDepth + 0.02 * curl) / Math.SQRT2
  const band = paperStep(release / 0.45)
  const pivotU = corner + (PaperBandU - corner) * sweep + (PaperOffU - PaperBandU) * band
  const pivotV = corner + (PaperBandV - corner) * sweep + (PaperOffV - PaperBandV) * band
  const radius = PaperRestRadius * (PaperRollRadius / PaperRestRadius) ** curl * (1 + 0.2 * sweep) * (1 + 0.5 * release)
  const hoverTheta = PaperRestTheta + (PaperHoverTheta - PaperRestTheta) * curl

  const thetaMax =
    hoverTheta +
    (PaperRollTheta - hoverTheta) * paperStep(sweep / 0.3) -
    (PaperRollTheta - PaperHoldTheta) * paperStep((sweep - 0.6) / 0.4) +
    0.25 * paperStep(release / 0.5)

  return { normalU, normalV, hinge: pivotU * normalU + pivotV * normalV, radius, thetaMax }
}

export const paperPoseOf = (layer: number, lift: number, peel: number, noteIndex = 0): PaperPose => {
  const page = paperPageOf(noteIndex, layer)
  const angle = PaperPageAngles[page] ?? 0

  const placement = {
    cosA: Math.cos(angle),
    sinA: Math.sin(angle),
    shiftX: PaperPageShiftX[page] ?? 0,
    shiftY: PaperPageShiftY[page] ?? 0,
  }

  if (layer <= 0) {
    const release = paperReleaseOf(peel)

    return { ...placement, ...paperFoldOf(lift, peel), baseZ: PaperTopZ, glide: release }
  }

  const depth = layer - paperSettleOf(peel)
  const rest = paperFoldOf(0, 0)
  const curl = Math.max(0, 1 - depth)

  return {
    ...placement,
    ...rest,
    hinge: curl > 0 ? rest.hinge : Number.POSITIVE_INFINITY,
    radius: rest.radius / Math.max(curl, 1e-6),
    baseZ: PaperTopZ - PaperLayerGap * depth,
    glide: 0,
  }
}

const paperLocalOf = (pose: PaperPose, u: number, v: number): Vec3 => {
  const free = Math.max(0, u * pose.normalU + v * pose.normalV - pose.hinge) * PaperSize
  const rolled = Math.min(free, pose.radius * pose.thetaMax)
  const theta = rolled / pose.radius
  const tail = free - rolled
  const spring = Math.min(tail, Math.max(0, theta - PaperFlapTheta) * PaperFlapRadius)
  const psi = theta - spring / PaperFlapRadius
  const straight = tail - spring

  const reach =
    pose.radius * Math.sin(theta) + PaperFlapRadius * (Math.sin(theta) - Math.sin(psi)) + straight * Math.cos(psi)

  const rise =
    pose.radius * (1 - Math.cos(theta)) + PaperFlapRadius * (Math.cos(psi) - Math.cos(theta)) + straight * Math.sin(psi)

  const pull = (free - reach) / PaperSize
  const x = (u - 0.5 - pose.normalU * pull) * PaperSize
  const y = (0.5 - v + pose.normalV * pull) * PaperSize
  const z = pose.baseZ + rise
  const g = pose.glide

  if (g <= 0) {
    return vec3(x * pose.cosA - y * pose.sinA + pose.shiftX, x * pose.sinA + y * pose.cosA + pose.shiftY, z)
  }

  const ease = g * g
  const bank = 0.5 * ease
  const twist = -0.38 * ease
  const pivot = -PaperSize / 2
  const bankX = pivot + (x - pivot) * Math.cos(bank) - z * Math.sin(bank)
  const bankZ = (x - pivot) * Math.sin(bank) + z * Math.cos(bank)
  const flyX = bankX * Math.cos(twist) - y * Math.sin(twist) + 7.5 * g ** 2.6
  const flyY = bankX * Math.sin(twist) + y * Math.cos(twist) + 1.3 * ease
  const flyZ = bankZ + 2.2 * g ** 1.5

  return vec3(
    flyX * pose.cosA - flyY * pose.sinA + pose.shiftX,
    flyX * pose.sinA + flyY * pose.cosA + pose.shiftY,
    flyZ
  )
}

const paperWorldOf = (local: Vec3): Vec3 => {
  const planeY = PaperCenterY + local.y * ApronCos

  return vec3(PaperCenterX + local.x, planeY + ApronSin * local.z, noteMountZ(planeY) + ApronCos * local.z)
}

export const paperPointOf = (pose: PaperPose, u: number, v: number): Vec3 => paperWorldOf(paperLocalOf(pose, u, v))

export const paperPoint = (u: number, v: number, layer: number, lift: number, peel: number, noteIndex = 0): Vec3 =>
  paperPointOf(paperPoseOf(layer, lift, peel, noteIndex), u, v)

export const paperHeightOf = (p: Vec3): number => (p.z - noteMountZ(p.y)) / ApronCos

const PaperShadowLift =
  (StudioKeyLightDir.z + -PaperMountSlope * StudioKeyLightDir.y) / (ApronCos - PaperMountSlope * ApronSin)

const PaperShadowSlideY = (StudioKeyLightDir.y - PaperShadowLift * ApronSin) / ApronCos

const addPaperShadowVertex = (mb: MeshWriter, pose: PaperPose, local: Vec3, u: number, v: number, fade: number) => {
  const height = Math.max(0, local.z - PaperTopZ)
  const spread = 0.058 + height * 0.22
  const outX = (u - 0.5) * 2 * spread
  const outY = (0.5 - v) * 2 * spread
  const padX = local.x - pose.shiftX + outX
  const padY = local.y - pose.shiftY + outY

  const inside =
    Math.abs(padX * pose.cosA + padY * pose.sinA) < PaperSize / 2 + 0.01 &&
    Math.abs(padY * pose.cosA - padX * pose.sinA) < PaperSize / 2 + 0.01

  const floorZ = inside ? PaperTopZ - PaperLayerGap + 0.004 : 0.003
  const t = Math.max(0, local.z - floorZ) / PaperShadowLift
  const p = paperWorldOf(vec3(local.x + outX - StudioKeyLightDir.x * t, local.y + outY - PaperShadowSlideY * t, floorZ))

  return mb.pushVertex(p.x, p.y, p.z, 0, ApronSin, ApronCos, u, v, MatId.contactShadow, [
    (0.5 * fade) / (1 + 1.6 * height),
    0,
    0,
  ])
}

export const PaperSheetColumns = 24

export const PaperSheetRows = 32

const PaperStockColors: readonly RgbColor[] = [
  [0.969, 0.89, 0.443],
  [0.965, 0.682, 0.769],
  [0.682, 0.91, 0.722],
  [0.62, 0.831, 0.933],
]

export const paperStockColorOf = (noteIndex: number, layer: number): RgbColor =>
  PaperStockColors[paperPageOf(noteIndex, layer) % PaperStockColors.length] ?? [0.969, 0.89, 0.443]

export const addPaperSheet = (
  mb: MeshWriter,
  layer: number,
  lift: number,
  peel: number,
  shadow: boolean,
  noteIndex = 0
): void => {
  const columns = PaperSheetColumns
  const rows = PaperSheetRows
  const material = [MatId.paperTop, MatId.paperNext, MatId.paperStock][layer] ?? MatId.paperStock
  const pose = paperPoseOf(layer, lift, peel, noteIndex)
  const fade = 1 - paperReleaseOf(peel)
  const stock = paperStockColorOf(noteIndex, layer)
  const step = 0.001
  let first = 0

  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= columns; i += 1) {
      const u = i / columns
      const v = j / rows
      const local = paperLocalOf(pose, u, v)
      let k = 0

      if (shadow) {
        k = addPaperShadowVertex(mb, pose, local, u, v, fade)
      } else {
        const p = paperWorldOf(local)
        const du = sub3(paperPointOf(pose, u + step, v), p)
        const dv = sub3(paperPointOf(pose, u, v + step), p)
        const n = norm3(cross3(dv, du))
        k = mb.pushVertex(p.x, p.y, p.z, n.x, n.y, n.z, u, v, material, stock)
      }

      if (i === 0 && j === 0) {
        first = k
      }

      if (i > 0 && j > 0) {
        const a = first + (j - 1) * (columns + 1) + i - 1
        mb.pushQuad(a, a + columns + 1, a + columns + 2, a + 1)
      }
    }
  }
}
