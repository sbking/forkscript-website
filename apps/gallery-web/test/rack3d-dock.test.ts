import { assert, describe, it } from "@effect/vitest"

import {
  addCartridge,
  addCartridgePocket,
  addPaperSheet,
  createMeshBuilder,
  MatId,
  paperPoint,
  VertexStrideFloats,
} from "../src/render/rack3d/geometry.ts"
import type { MeshData } from "../src/render/rack3d/geometry.ts"
import {
  PocketLipHeight,
  PocketTilt,
  PostitRect,
  cartridgeDockOf,
  LandscapeLayout,
  PortraitLayout,
} from "../src/render/rack3d/layout.ts"
import type { Vec3 } from "../src/render/rack3d/math3d.ts"
import { applyCssMatrix3d, cross3, dot3, projectWorldPoint, sub3, vec3 } from "../src/render/rack3d/math3d.ts"
import {
  buildStaticHardwareMesh,
  cartridgeFlightPose,
  cartridgeSeatSpeedOf,
  cartridgeSettleOffset,
  cartridgeSlotEntryProgress,
  computeCameraMatrices,
  createCameraRig,
  projectUiAnchors,
} from "../src/render/rack3d/scene.ts"

const vertex = (mesh: MeshData, i: number) => {
  const base = i * VertexStrideFloats

  return vec3(mesh.vertices[base] ?? 0, mesh.vertices[base + 1] ?? 0, mesh.vertices[base + 2] ?? 0)
}

const crosses = (eye: Vec3, target: Vec3, a: Vec3, b: Vec3, c: Vec3) => {
  const ray = sub3(target, eye)
  const ab = sub3(b, a)
  const ac = sub3(c, a)
  const h = cross3(ray, ac)
  const determinant = dot3(ab, h)

  if (Math.abs(determinant) < 1e-8) {
    return false
  }

  const s = sub3(eye, a)
  const u = dot3(s, h) / determinant
  const q = cross3(s, ab)
  const v = dot3(ray, q) / determinant
  const t = dot3(ac, q) / determinant

  return u >= 0 && v >= 0 && u + v <= 1 && t > 0 && t < 1 - 1e-6
}

const blockedBy = (mesh: MeshData, eye: Vec3, point: Vec3) => {
  for (let i = 0; i < mesh.indexCount; i += 3) {
    const { indices } = mesh

    if (
      crosses(
        eye,
        point,
        vertex(mesh, indices[i] ?? 0),
        vertex(mesh, indices[i + 1] ?? 0),
        vertex(mesh, indices[i + 2] ?? 0)
      )
    ) {
      return true
    }
  }

  return false
}

describe("Cartridge pocket seating", () => {
  it("pairs neighboring ROMs on five shelves above the walnut note panel", () => {
    const rows = [
      ["forkcheck", "forkgame"],
      ["forkrace", "forkprob"],
      ["forkdeck", "forkgen"],
      ["forkstory", "forkflow"],
      ["forkparse", "forksim"],
    ]

    for (const [i, ids] of rows.entries()) {
      const pair = LandscapeLayout.cartridges.slice(i * 2, i * 2 + 2)
      assert.deepEqual(
        pair.map((cart) => cart.id),
        ids
      )
      const [left, right] = pair
      assert.isDefined(left)
      assert.isDefined(right)
      assert.strictEqual(left.center.y, right.center.y)
      assert.isBelow(left.wellRect.x1, right.wellRect.x0)
      assert.closeTo(left.width / left.height, 4 / 3, 0.05)
      assert.isAbove(left.wellRect.y0, PostitRect.y1)
    }
  })

  it("frames the note with balanced walnut on every side of the lower slab", () => {
    const inner = LandscapeLayout.trayInnerRect
    const slabTop = LandscapeLayout.cartridges.at(-1)?.wellRect.y0 ?? 0
    const corners = [0, 1].flatMap((u) => [0, 1].map((v) => paperPoint(u, v, 0, 0, 0)))
    const left = Math.min(...corners.map((p) => p.x)) - inner.x0
    const right = inner.x1 - Math.max(...corners.map((p) => p.x))
    const bottom = Math.min(...corners.map((p) => p.y)) - inner.y0
    const top = slabTop - Math.max(...corners.map((p) => p.y))

    for (const margin of [left, right, bottom, top]) {
      assert.isAbove(margin, 0.3)
    }

    assert.isBelow(Math.abs(left - right), 0.1)
    assert.isBelow(Math.abs(top - bottom), 0.2)
  })

  it("keeps the projected controls on the four corners of the enlarged paper mesh", () => {
    const rig = createCameraRig()
    rig.yaw = 0.025

    for (const [width, height] of [
      [1440, 900],
      [1280, 800],
    ] as const) {
      const projection = computeCameraMatrices(rig, width, height).viewProjGl

      for (const lift of [0, 1]) {
        const { noteQuad } = projectUiAnchors(projection, width, height, [], LandscapeLayout, lift)
        assert.isNotNull(noteQuad)
        const builder = createMeshBuilder()
        addPaperSheet(builder, 0, lift, 0, false)
        const mesh = builder.build()
        let corners = 0

        for (let i = 0; i < mesh.vertexCount; i += 1) {
          const offset = i * VertexStrideFloats
          const u = mesh.vertices[offset + 6]
          const v = mesh.vertices[offset + 7]

          if ((u === 0 || u === 1) && (v === 0 || v === 1)) {
            const surface = projectWorldPoint(projection, vertex(mesh, i), width, height)
            const overlay = applyCssMatrix3d(256, 256, noteQuad, u * 256, v * 256)
            assert.isBelow(2 * Math.hypot(overlay.x - surface.x, overlay.y - surface.y), 1)
            corners += 1
          }
        }

        assert.strictEqual(corners, 4)
      }
    }
  })

  for (const layout of [LandscapeLayout, PortraitLayout]) {
    it(`shields each contact at rest and exposes the contacts on lift in ${layout.mode}`, () => {
      const [width, height] = layout.mode === "landscape" ? ([1440, 900] as const) : ([390, 844] as const)
      const { eye } = computeCameraMatrices(createCameraRig(layout), width, height, layout)

      for (const cart of layout.cartridges) {
        const pocket = createMeshBuilder()
        addCartridgePocket(pocket, cart)
        const hardware = pocket.build()

        for (const lift of [0, 1]) {
          const builder = createMeshBuilder()
          addCartridge(builder, { ...cart, lift })
          const mesh = builder.build()
          let contacts = 0
          let artworkCorners = 0

          for (let i = 0; i < mesh.vertexCount; i += 1) {
            const base = i * VertexStrideFloats
            const mat = mesh.vertices[base + 8]
            const frontNormal = mesh.vertices[base + 5] ?? 0

            if (mat === MatId.goldPin && frontNormal > 0.9) {
              contacts += 1
              assert.strictEqual(blockedBy(hardware, eye, vertex(mesh, i)), lift === 0, cart.id)
            }

            if (mat === MatId.cartridgeSticker) {
              artworkCorners += 1
              assert.isFalse(blockedBy(hardware, eye, vertex(mesh, i)), cart.id)
            }
          }

          assert.strictEqual(contacts, 18 * 4)
          assert.strictEqual(artworkCorners, 4)
        }
      }
    })

    it(`leaves the receiving bay open down to the seated cartridge in ${layout.mode}`, () => {
      const dock = cartridgeDockOf(layout)
      const hardware = buildStaticHardwareMesh(layout)
      const [cart] = layout.cartridges
      assert.isDefined(cart)
      const pose = cartridgeFlightPose(cart, 0, 1, 0, layout)
      const bottom = pose.overrideCenter.y - cart.height / 2
      assert.approximately(bottom, dock.lipY - dock.seatDepth, 1e-6)

      for (const x of [dock.x - cart.width / 2, dock.x, dock.x + cart.width / 2]) {
        for (const z of [dock.z - cart.depth / 2, dock.z, dock.z + cart.depth / 2]) {
          assert.isFalse(blockedBy(hardware, vec3(x, dock.lipY + 1, z), vec3(x, bottom + 0.001, z)))
        }
      }
    })

    it(`cradles each cartridge with only a low front lip in ${layout.mode}`, () => {
      for (const cart of layout.cartridges) {
        const pocket = createMeshBuilder()
        addCartridgePocket(pocket, cart)
        const mesh = pocket.build()

        for (let i = 0; i < mesh.vertexCount; i += 1) {
          const offset = sub3(vertex(mesh, i), cart.center)
          const rise = offset.y * Math.cos(PocketTilt) + offset.z * Math.sin(PocketTilt) + cart.height / 2
          assert.isAtMost(rise, PocketLipHeight + 1e-6, cart.id)
          assert.isAtMost(Math.abs(offset.x), cart.width / 2 + 0.02, cart.id)
        }
      }
    })

    it(`starts at the rendered hover position and lifts clear of the lip before pulling out in ${layout.mode}`, () => {
      const up = vec3(0, Math.cos(PocketTilt), Math.sin(PocketTilt))
      const forward = vec3(0, -Math.sin(PocketTilt), Math.cos(PocketTilt))

      for (const cart of layout.cartridges) {
        for (const lift of [0, 0.5, 1]) {
          const hover = createMeshBuilder()
          addCartridge(hover, { ...cart, lift })
          const launch = createMeshBuilder()
          addCartridge(launch, { ...cart, lift: 0, ...cartridgeFlightPose(cart, lift, 0, 0, layout) })
          assert.deepEqual(launch.build().vertices, hover.build().vertices)

          for (let i = 1; i <= 200; i += 1) {
            const pose = cartridgeFlightPose(cart, lift, i / 1000, 0, layout)
            const delta = sub3(pose.overrideCenter, cart.center)
            const along = dot3(delta, forward)

            if (along > 0.3) {
              break
            }

            assert.isBelow(Math.abs(delta.x), 3e-3, cart.id)
            assert.strictEqual(pose.yaw, 0)
            assert.strictEqual(pose.overrideTiltX, cart.restTilt)

            if (along > 0.04) {
              assert.isAbove(dot3(delta, up), PocketLipHeight + 0.02, cart.id)
            }
          }
        }
      }
    })

    it(`flies one continuous, stall-free curve and glides straight down into the slot in ${layout.mode}`, () => {
      const dock = cartridgeDockOf(layout)
      const steps = 2800
      const dt = 0.7 / steps

      for (const cart of layout.cartridges) {
        for (const lift of [0, 1]) {
          const entry = cartridgeSlotEntryProgress(cart, lift, layout)
          const entryPose = cartridgeFlightPose(cart, lift, entry, 0, layout)
          assert.approximately(entryPose.overrideCenter.y - cart.height / 2, dock.lipY, 1e-3, cart.id)
          let previous = cartridgeFlightPose(cart, lift, 0, 0, layout).overrideCenter
          let previousVelocity: Vec3 | null = null
          let maxJump = 0
          let minSpeed = Infinity
          let lastSpeed = 0

          for (let i = 1; i <= steps; i += 1) {
            const t = i / steps
            const pose = cartridgeFlightPose(cart, lift, t, 0, layout)
            const p = pose.overrideCenter
            const velocity = vec3((p.x - previous.x) / dt, (p.y - previous.y) / dt, (p.z - previous.z) / dt)
            const speed = Math.hypot(velocity.x, velocity.y, velocity.z)

            if (previousVelocity !== null) {
              const jump = sub3(velocity, previousVelocity)
              maxJump = Math.max(maxJump, Math.hypot(jump.x, jump.y, jump.z))
            }

            if (t > 0.12 && t < 0.999) {
              minSpeed = Math.min(minSpeed, speed)
            }

            if (t >= entry) {
              assert.approximately(p.x, dock.x, 1e-9, cart.id)
              assert.approximately(p.z, dock.z, 1e-9, cart.id)
              assert.strictEqual(pose.yaw, 0)
              assert.strictEqual(pose.overrideTiltX, 0)
            }

            previous = p
            previousVelocity = velocity
            lastSpeed = speed
          }

          assert.isBelow(maxJump, 2.5, cart.id)
          assert.isAbove(minSpeed, 2.5, cart.id)
          assert.approximately(lastSpeed, cartridgeSeatSpeedOf(cart, lift, layout), 0.1, cart.id)
        }
      }
    })

    it(`rebounds a hair above the seat and settles exactly in place in ${layout.mode}`, () => {
      for (const cart of layout.cartridges) {
        const seat = cartridgeFlightPose(cart, 1, 1, 0, layout).overrideCenter
        let peak = 0

        for (let ms = 0; ms <= 400; ms += 1) {
          const rise = cartridgeFlightPose(cart, 1, 1, ms, layout).overrideCenter.y - seat.y
          assert.isAtLeast(rise, 0)
          peak = Math.max(peak, rise)
        }

        assert.isAbove(peak, 0.01)
        assert.isBelow(peak, 0.03)
        assert.deepEqual(cartridgeFlightPose(cart, 1, 1, 400, layout).overrideCenter, seat)
        assert.strictEqual(cartridgeSettleOffset(cartridgeSeatSpeedOf(cart, 1, layout), 260), 0)
      }
    })
  }

  it("separates the companion walnut caddy cleanly from the main cheek with dual cheeks, zero top-cap overlap, and a 3D plaque", () => {
    const layout = LandscapeLayout
    const mainRightToeX = layout.chassisHalfW + 0.15 + 0.425 / 2 + 0.108
    const caddyLeftToeX = layout.trayInnerRect.x0 - 0.425 - 0.108
    assert.isAbove(caddyLeftToeX - mainRightToeX, 0.2)
    assert.isBelow(caddyLeftToeX - mainRightToeX, 0.5)
    assert.isAbove(layout.trayRect.y1 - layout.trayInnerRect.y1, 0.65)
    const mesh = buildStaticHardwareMesh(layout)
    const grains = new Set<number>()
    let leftCheek = 0
    let rightCheek = 0
    let plaqueVerts = 0
    let topCapQuads = 0

    for (let i = 0; i < mesh.vertexCount; i += 1) {
      const base = i * VertexStrideFloats
      const mat = mesh.vertices[base + 8]
      const x = mesh.vertices[base] ?? 0
      const y = mesh.vertices[base + 1] ?? 0
      const ny = mesh.vertices[base + 4] ?? 0
      const green = mesh.vertices[base + 10] ?? 0

      if (mat === MatId.plaqueMetal) {
        plaqueVerts += 1
        assert.isAbove(x, layout.trayInnerRect.x0)
        assert.isBelow(x, layout.trayInnerRect.x1)
        assert.isAbove(y, layout.trayInnerRect.y1)
        assert.isBelow(y, layout.trayRect.y1)
      }

      if (mat !== MatId.oiledWood) {
        continue
      }

      if (x >= layout.trayInnerRect.x0 - 0.04 && x <= layout.trayInnerRect.x1 + 0.04) {
        if (x > layout.trayInnerRect.x0 && x < layout.trayInnerRect.x1) {
          grains.add(green)
        }

        if (Math.abs(y - layout.trayRect.y1) < 1e-4 && ny > 0.9) {
          topCapQuads += 1
        }
      }

      if (x > mainRightToeX && x < layout.trayInnerRect.x0 - 0.05) {
        leftCheek += 1
        assert.strictEqual(green, 1)
      }

      if (x > layout.trayInnerRect.x1 + 0.05) {
        rightCheek += 1
        assert.strictEqual(green, 1)
      }
    }

    assert.strictEqual(grains.size, 2)
    assert.isTrue(grains.has(0) && grains.has(1))
    assert.isAbove(leftCheek, 0)
    assert.isAbove(rightCheek, 0)
    assert.strictEqual(plaqueVerts, 4)
    assert.strictEqual(topCapQuads, 4)
  })
})
