import { assert, describe, it } from "@effect/vitest"

import { BadgeIndices, addBadgeSheets, badgeLanding, badgeMaterials } from "../src/render/rack3d/badge-sheet.ts"
import { createTiltAxis } from "../src/render/rack3d/card-foil.ts"
import { cardGlsl, foilGlsl, studioGlsl } from "../src/render/rack3d/foil-glsl.ts"
import { cardWgsl, foilWgsl, studioWgsl } from "../src/render/rack3d/foil-wgsl.ts"
import { MatId, createMeshBuilder, VertexStrideFloats } from "../src/render/rack3d/geometry.ts"
import { badgeRects, LandscapeLayout, PortraitLayout, worldToAtlasUvFor } from "../src/render/rack3d/layout.ts"
import { add3, dot3, norm3, projectWorldPoint, scale3, sub3, vec3 } from "../src/render/rack3d/math3d.ts"
import { computeCameraMatrices, createCameraRig } from "../src/render/rack3d/scene.ts"

const vector = (data: Float32Array, offset: number) =>
  vec3(data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0)

describe("component sticker sheets", () => {
  it("uses the rack foil and the same environment sampling in both card pipelines", () => {
    for (const mobile of [false, true]) {
      assert.include(cardWgsl(mobile), foilWgsl)
      assert.include(cardWgsl(mobile), studioWgsl(mobile))
      assert.include(cardGlsl(mobile), foilGlsl)
      assert.include(cardGlsl(mobile), studioGlsl(mobile))
    }
  })

  it("clamps tilt and stops with the same critical damping across frame rates", () => {
    const slow = createTiltAxis()
    const fast = createTiltAxis()
    slow.aim(1)
    fast.aim(5)

    for (let i = 0; i < 30; i += 1) {
      const x = slow.step(1 / 30)

      for (let j = 0; j < 3; j += 1) {
        fast.step(1 / 120)
      }

      assert.approximately(fast.step(1 / 120), x, 0.0004)
      assert.isAtMost(x, 1)
    }

    assert.isFalse(slow.moving)
    assert.isFalse(fast.moving)
    fast.aim(-2)
    assert.strictEqual(fast.step(1), -1)
    assert.isFalse(fast.moving)
  })

  for (const layout of [LandscapeLayout, PortraitLayout]) {
    it(`preserves the print and lifts only the selected corner in ${layout.mode}`, () => {
      const flat = createMeshBuilder()
      const lifted = createMeshBuilder()
      addBadgeSheets(flat, layout)
      addBadgeSheets(lifted, layout, [{ badge: "effect", lift: 0.27, tilt: 0, travel: 0, landing: null }])
      const rest = flat.build()
      const curl = lifted.build()
      assert.strictEqual(rest.indexCount, BadgeIndices)
      assert.strictEqual(VertexStrideFloats, 12)
      assert.deepStrictEqual(rest.indices, curl.indices)
      const rects = badgeRects(layout)
      const materials = new Set<number>()
      let folded = 0
      let recessStart = 0

      for (let i = 0; i < rest.vertices.length; i += VertexStrideFloats) {
        const id = rest.vertices[i + 8] ?? -1

        if (id === MatId.badgeRecess) {
          if (rest.vertices[i + 6] === 0 && rest.vertices[i + 7] === 0) {
            recessStart = i
          }

          assert.deepStrictEqual(vector(rest.vertices, i), vector(rest.vertices, recessStart))
          continue
        }

        const rect = rects.find((r) => badgeMaterials[r.badge] === id)

        if (rect === undefined) {
          throw new Error("Unregistered badge material")
        }

        materials.add(id)
        const u = curl.vertices[i + 9] ?? 0
        const v = curl.vertices[i + 10] ?? 0
        const [tu, tv] = worldToAtlasUvFor(rect.x0 + u * (rect.x1 - rect.x0), rect.y0 + v * (rect.y1 - rect.y0), layout)
        assert.approximately(curl.vertices[i + 6] ?? 0, tu, 1e-6)
        assert.approximately(curl.vertices[i + 7] ?? 0, tv, 1e-6)
        const normal = vector(curl.vertices, i + 3)
        const axis = vector(rest.vertices, i + 3)
        assert.approximately(dot3(normal, normal), 1, 1e-6)
        const delta = sub3(vector(curl.vertices, i), vector(rest.vertices, i))

        if (id !== MatId.foilEffectHolo || u < 0.6 || v < 0.25) {
          assert.approximately(dot3(delta, delta), 0, 1e-8)
        }

        if (dot3(normal, axis) < 0) {
          assert.isAbove(dot3(delta, axis), 0.04)
          folded += 1
        }
      }

      assert.strictEqual(materials.size, 4)
      assert.isAbove(folded, 4)
    })

    it(`lands the visible die cut on the measured card slot after orbit in ${layout.mode}`, () => {
      const width = layout.mode === "landscape" ? 1440 : 390
      const height = 844
      const rig = { ...createCameraRig(layout), yaw: -0.2, pitch: -0.1 }
      const { invViewProjGl, viewProjGl } = computeCameraMatrices(rig, width, height, layout)
      const slot = { x: width * 0.6, y: 210, width: width * 0.22, height: 89 }
      const { center, right, up } = badgeLanding(invViewProjGl, width, height, slot)
      assert.approximately(dot3(norm3(right), norm3(up)), 0, 1e-4)

      for (const side of [-1, 1]) {
        const corner = add3(center, add3(scale3(right, (side * 87) / 180), scale3(up, 0.01 - side * 0.47)))
        const pixel = projectWorldPoint(viewProjGl, corner, width, height)
        assert.approximately(pixel.x, slot.x + ((1 + side) * slot.width) / 2, 0.01)
        assert.approximately(pixel.y, slot.y + ((1 + side) * slot.height) / 2, 0.01)
      }
    })
  }
})
