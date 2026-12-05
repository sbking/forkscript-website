import { assert, describe, it } from "@effect/vitest"

import { defaultWiring } from "#domain/patchbay"

import { MatId, StudioKeyLightDir, VertexStrideFloats } from "../src/render/rack3d/geometry.ts"
import type { RackLayoutSpec } from "../src/render/rack3d/layout.ts"
import { LandscapeLayout, PortraitLayout } from "../src/render/rack3d/layout.ts"
import {
  ApronReceiverNormal,
  buildDynamicHardwareMeshes,
  createDynamicHardwareState,
  hardwareShadowFootprint,
  VerticalReceiverNormal,
} from "../src/render/rack3d/scene.ts"

interface ShadowQuad {
  readonly uv: readonly (readonly [number, number])[]
  readonly normal: readonly [number, number, number]
  readonly halfW: number
  readonly halfH: number
  readonly signedHeight: number
}

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))

  return t * t * (3 - 2 * t)
}

const shaderShift = (quad: ShadowQuad) => {
  const [nx, ny, nz] = quad.normal
  const length = Math.hypot(nx, ny, nz)
  const n = [nx / length, ny / length, nz / length] as const
  const light = StudioKeyLightDir
  const height = Math.abs(quad.signedHeight)
  const facing = n[0] * light.x + n[1] * light.y + n[2] * light.z
  const along = n[2] * light.y - n[1] * light.z

  return { x: (-light.x * height) / facing, y: (-along * height) / facing }
}

const shaderShade = (quad: ShadowQuad, px: number, py: number) => {
  const height = Math.abs(quad.signedHeight)
  const shift = shaderShift(quad)
  const short = Math.min(quad.halfW, quad.halfH)
  const radius = quad.signedHeight >= 0 ? short : Math.min(0.04, short)
  const nearX = Math.min(Math.max(px, -quad.halfW + radius), quad.halfW - radius)
  const nearY = Math.min(Math.max(py, -quad.halfH + radius), quad.halfH - radius)
  const along = ((px - nearX) * shift.x + (py - nearY) * shift.y) / Math.max(shift.x ** 2 + shift.y ** 2, 0.00001)
  const t = Math.min(1, Math.max(0, along))
  const qx = Math.abs(px - t * shift.x) - quad.halfW + radius
  const qy = Math.abs(py - t * shift.y) - quad.halfH + radius
  const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius
  const blur = 0.022 + 0.25 * height

  return 1 - smoothstep(-blur, blur, d)
}

const uvAt = (vertices: Float32Array, vertex: number) => {
  const at = vertex * VertexStrideFloats

  return [vertices[at + 6] ?? 0, vertices[at + 7] ?? 0] as const
}

const shadowQuadsOf = (vertices: Float32Array, vertexCount: number): ShadowQuad[] => {
  const quads: ShadowQuad[] = []
  let i = 0

  while (i < vertexCount) {
    const base = i * VertexStrideFloats

    if (Math.round(vertices[base + 8] ?? -1) !== MatId.hardwareShadow) {
      i += 1
      continue
    }

    const uv = [uvAt(vertices, i), uvAt(vertices, i + 1), uvAt(vertices, i + 2), uvAt(vertices, i + 3)]

    quads.push({
      uv,
      normal: [vertices[base + 3] ?? 0, vertices[base + 4] ?? 0, vertices[base + 5] ?? 0],
      halfW: vertices[base + 9] ?? 0,
      halfH: vertices[base + 10] ?? 0,
      signedHeight: vertices[base + 11] ?? 0,
    })
    i += 4
  }

  return quads
}

const sceneFor = (layout: RackLayoutSpec) =>
  ({
    layoutMode: layout.mode,
    programId: "maze",
    wiring: defaultWiring,
    budgetLimit: 40,
    samples: 24,
    singleBias: "high",
    audioEnabled: true,
    selectedOutput: null,
    hoveredCartridge: null,
    launchingCartridge: null,
    hoveredTraceId: null,
    selectedTraceId: null,
    failure: null,
    run: null,
    drag: null,
    clock: 120,
    reducedMotion: true,
  }) as const

const maxPerimeterShade = (quad: ShadowQuad) => {
  const us = quad.uv.map(([u]) => u)
  const vs = quad.uv.map(([, v]) => v)
  const x0 = Math.min(...us)
  const x1 = Math.max(...us)
  const y0 = Math.min(...vs)
  const y1 = Math.max(...vs)
  let worst = 0

  for (let k = 0; k <= 64; k += 1) {
    const s = k / 64
    const x = x0 + (x1 - x0) * s
    const y = y0 + (y1 - y0) * s
    worst = Math.max(worst, shaderShade(quad, x, y0), shaderShade(quad, x, y1))
    worst = Math.max(worst, shaderShade(quad, x0, y), shaderShade(quad, x1, y))
  }

  return worst
}

describe("hardware contact shadows", () => {
  it("project away from the upper-right studio key on both vertical panels and the tilted apron", () => {
    const vertical = hardwareShadowFootprint(0.1, 0.1, 0.3, VerticalReceiverNormal)
    const apron = hardwareShadowFootprint(0.1, 0.1, 0.3, ApronReceiverNormal)

    assert.isBelow(vertical.shift.x, 0)
    assert.isBelow(vertical.shift.y, 0)
    assert.isBelow(apron.shift.x, 0)
    assert.isBelow(apron.shift.y, 0)
    assert.isBelow(vertical.rect.x0, -0.1 + vertical.shift.x)
    assert.isAbove(vertical.rect.x1, 0.1)
    assert.isBelow(apron.rect.y0, -0.1 + apron.shift.y)
    assert.isAbove(apron.rect.y1, 0.1)
  })

  for (const layout of [LandscapeLayout, PortraitLayout]) {
    it(`fades to zero inside every ${layout.mode} shadow quad without clipping`, () => {
      const meshes = buildDynamicHardwareMeshes(createDynamicHardwareState(), sceneFor(layout), 0.016, layout)
      const quads = shadowQuadsOf(meshes.transparent.vertices, meshes.transparent.vertexCount)
      const apronQuads = quads.filter((quad) => quad.normal[1] > 0.2)

      assert.isAbove(quads.length, 12)

      if (layout.mode === "landscape") {
        assert.isAbove(apronQuads.length, 3)
      }

      for (const quad of quads) {
        const shift = shaderShift(quad)
        const center = shaderShade(quad, shift.x * 0.5, shift.y * 0.5)

        assert.isAbove(center, 0.5)
        assert.isBelow(maxPerimeterShade(quad), 1e-6)
      }
    })
  }
})
