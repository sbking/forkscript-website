import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { works } from "#domain/catalog"
import type { PatchRun } from "#domain/patchbay"
import { defaultWiring, formatHandlerSnippet, resolvePatch } from "#domain/patchbay"

import { shouldApplyRackParallax } from "../src/components/rack3d-stage.ts"
import { handlerSources } from "../src/guest/patchbay.guest.bundle.ts"
import {
  CartridgeSeatLeadSec,
  CartridgeSeatReboundSec,
  createAudioSynth,
  planPaperPeelFoley,
} from "../src/render/audio-synth.ts"
import { CartridgeArtWindow } from "../src/render/rack3d/cartridge-art.ts"
import {
  CartridgeHoverGraceMs,
  CartridgeInsertDurationMs,
  CartridgeLockInDurationMs,
  CartridgeTotalLaunchMs,
  stepToggleThrow,
  createCartridgeHoverState,
  evaluateCartridgeLaunch,
  startRadialKnobDrag,
  stepCartridgeHover,
  stepRadialKnobDrag,
  unwrapAngleDelta,
} from "../src/render/rack3d/controls.ts"
import type { CrtTextureState } from "../src/render/rack3d/crt-texture.ts"
import {
  colorSingleRepatchPrompt,
  createCrtFrameMatcher,
  createCrtUploadTracker,
  crtGhostRect,
  crtTextureKey,
  mazeSingleRepatchPrompt,
  pickCrtTraceAtUv,
  raceSingleRepatchPrompt,
  traceBottomDetails,
} from "../src/render/rack3d/crt-texture.ts"
import {
  DesktopGlassIndices,
  addCartridge,
  addPaperSheet,
  paperHeightOf,
  paperPageOf,
  paperPoint,
  paperPoseOf,
  paperReleaseOf,
  paperSettleOf,
  PaperLayerGap,
  PaperSheetColumns,
  PaperSheetRows,
  PaperTopZ,
  addPushButton,
  addScrew,
  createMeshBuilder,
  MatId,
  VertexStrideFloats,
} from "../src/render/rack3d/geometry.ts"
import type { RackLayoutSpec } from "../src/render/rack3d/layout.ts"
import {
  Cartridges,
  chassisBottomY,
  badgeRects,
  cartridgeStickerCell,
  StickerAtlasWidth,
  StickerAtlasHeight,
  CodeCavityRect,
  CodeGlassZ,
  DeskY,
  jackById,
  Jacks,
  LandscapeLayout,
  PortraitLayout,
  RackWorld,
  worldToAtlasUvFor,
  cartridgeDockOf,
  ApronCos,
  ApronSin,
  apronPoint,
  ApronTilt,
  ApronHingeY,
  noteMountZ,
  postitActionLabel,
  PostitRect,
  resolveChassisFontPreset,
  woodFinishIndex,
} from "../src/render/rack3d/layout.ts"
import type { LiveCrtSession } from "../src/render/rack3d/live-crt.ts"
import {
  advanceLiveCrtSession,
  computeLiveCrtVisuals,
  createLiveCrtSession,
  currentZoomProgressOf,
  currentZoomVelocityOf,
  isGalleryRootHref,
  liveCrtFoleyCueOf,
  LiveCrtBootFallbackMs,
  LiveCrtBootMinMs,
  LiveCrtEjectMs,
  LiveCrtFadeOutMs,
  LiveCrtInsertMs,
  LiveCrtRevealHoldMs,
  LiveCrtTopBarDesktopPx,
  LiveCrtTopBarMobilePx,
  LiveCrtWarmupMs,
  liveCrtScenePose,
  liveCrtTopBarPx,
  LiveCrtZoomInMs,
  LiveCrtZoomOutMs,
  markLiveCrtIframeReady,
  planLiveCrtHistoryReturn,
  reconcileGalleryHistoryAfterReturn,
  requestLiveCrtReturn,
} from "../src/render/rack3d/live-crt.ts"
import { addManuals, deckY } from "../src/render/rack3d/manuals.ts"
import {
  applyCssMatrix3d,
  computeCssMatrix3d,
  intersectRayBox,
  intersectRayPlaneZ,
  intersectRaySphere,
  projectWorldPoint,
  screenRay,
  vec3,
} from "../src/render/rack3d/math3d.ts"
import type { AtlasPixelRect, PanelAtlasState } from "../src/render/rack3d/panel-atlas.ts"
import { panelAtlasDirtyRects, plainPatchSummary } from "../src/render/rack3d/panel-atlas.ts"
import { DoorHalfWidth, hoodPoint, stayPose } from "../src/render/rack3d/pcb-geometry.ts"
import { BoardZ, PcbParts, pcbSignals, signalColor } from "../src/render/rack3d/pcb-texture.ts"
import { getPostitHitZones, PostitNoteCount } from "../src/render/rack3d/postit-art.ts"
import {
  createRackBackdrop,
  createRackFramePacer,
  createUiAnchorProjector,
  rackDisplaySettings,
} from "../src/render/rack3d/renderer.ts"
import {
  buildDynamicHardwareMeshes,
  buildStaticHardwareMesh,
  cameraDollyOf,
  cartridgeFlightPose,
  cartridgeSeatSpeedOf,
  codeGlassRectOf,
  computeCameraMatrices,
  createCameraRig,
  createDynamicHardwareState,
  nearestCompatibleJack3D,
  ParallaxMaxPitch,
  ParallaxMaxYaw,
  pickScene3D,
  projectUiAnchors,
  selectNotePage,
  stepCameraRig,
} from "../src/render/rack3d/scene.ts"
import {
  closestCablePoints,
  separateCableCapsules,
  CableShadowPoints,
  writeCableShadow,
  computeTubeFrames,
  createRope3D,
  impulseRope3D,
  sampleRopeSpline,
  stepRope3D,
} from "../src/render/rack3d/verlet3d.ts"
import { PatchVm } from "../src/services/patch-vm.ts"

const noteTestRunWith = (clippedCount: number): PatchRun => ({
  request: {
    programId: "maze",
    handler: "branchAll",
    middleware: "budgetCap",
    budgetLimit: 47,
    samples: 24,
    seed: 42,
    singleBias: "high",
  },
  result: {
    programId: "maze",
    handler: "branchAll",
    middleware: "budgetCap",
    setupRuns: 1,
    forks: 8 + clippedCount,
    expansions: 8 + clippedCount,
    clippedCount,
    settledCount: 8,
    cleanupRuns: 1,
    traces: [],
  },
  elapsedMs: 1.2,
})

const boundsForLayout = (layout: RackLayoutSpec, viewProj: Float32Array, width: number, height: number) => {
  const hw = layout.chassisHalfW
  const hh = layout.chassisHalfH

  const corners = [
    vec3(-hw, chassisBottomY(layout), layout.chassisFrontZ),
    vec3(hw, chassisBottomY(layout), layout.chassisFrontZ),
    vec3(-hw, hh, layout.chassisFrontZ),
    vec3(hw, hh, layout.chassisFrontZ),
    vec3(-hw, chassisBottomY(layout), layout.chassisBackZ),
    vec3(hw, chassisBottomY(layout), layout.chassisBackZ),
    vec3(-hw, hh, layout.chassisBackZ),
    vec3(hw, hh, layout.chassisBackZ),
  ]

  if (layout.mode === "landscape") {
    for (const x of [-hw - 0.34, layout.trayRect.x1]) {
      for (const y of [-hh, hh]) {
        corners.push(vec3(x, y, 0.24))
      }
    }
  }

  if (layout.mode === "landscape") {
    for (const u of [0, 1]) {
      for (const v of [0, 1]) {
        corners.push(paperPoint(u, v, 0, 0, 0))
      }
    }

    corners.push(vec3(hw, hh + 0.43, layout.chassisBackZ))
  }

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity

  for (const corner of corners) {
    const pt = projectWorldPoint(viewProj, corner, width, height)
    minX = Math.min(minX, pt.x)
    maxX = Math.max(maxX, pt.x)
    minY = Math.min(minY, pt.y)
    maxY = Math.max(maxY, pt.y)
  }

  return { minX, maxX, minY, maxY }
}

describe("Rack3D math, physics, geometry, controls, and layouts", () => {
  it("maps each recessed ROM label to its own guarded artwork cell in either tray", () => {
    for (const layout of [LandscapeLayout, PortraitLayout]) {
      for (const cart of layout.cartridges) {
        const builder = createMeshBuilder()
        addCartridge(builder, { ...cart, lift: 0 })
        const { vertices, vertexCount } = builder.build()
        const cell = cartridgeStickerCell(cart.index)
        const corners = []

        for (let i = 0; i < vertexCount; i += 1) {
          const offset = i * VertexStrideFloats

          if (vertices[offset + 8] === MatId.cartridgeSticker) {
            const u = (vertices[offset + 6] ?? 0) * StickerAtlasWidth
            const v = (vertices[offset + 7] ?? 0) * StickerAtlasHeight
            assert.isAbove(u, cell.x)
            assert.isBelow(u, cell.x + cell.w)
            assert.isAbove(v, cell.y)
            assert.isBelow(v, cell.y + cell.h)
            const dy = (vertices[offset + 1] ?? 0) - cart.center.y
            const dz = (vertices[offset + 2] ?? 0) - cart.center.z
            const tilt = cart.restTilt ?? 0
            assert.approximately(dz * Math.cos(tilt) - dy * Math.sin(tilt), cart.depth / 2 - 0.043, 1e-5)
            corners.push({ u, v })
          }
        }

        assert.lengthOf(corners, 4)
        assert.isAbove((corners[1]?.u ?? 0) - (corners[0]?.u ?? 0), 490)
        assert.isAbove((corners[0]?.v ?? 0) - (corners[3]?.v ?? 0), 300)
      }
    }

    assert.isAtLeast(CartridgeArtWindow.x, 6)
    assert.isAtMost(CartridgeArtWindow.x + CartridgeArtWindow.w, 506)
    assert.isAtLeast(CartridgeArtWindow.y, 6)
    assert.isAtMost(CartridgeArtWindow.y + CartridgeArtWindow.h, 314)
    const artAspect = CartridgeArtWindow.w / CartridgeArtWindow.h
    assert.isAbove(artAspect, 2.2)
    assert.isBelow(artAspect, 2.45)
  })

  it("fits the full portrait sticker row between the pipeline and tray on the panel atlas", () => {
    const layout = PortraitLayout
    const strip = layout.pipelineRect
    assert.strictEqual(strip.x1, layout.trayRect.x1)

    for (const rect of badgeRects(layout)) {
      assert.isAbove(rect.y0, layout.trayRect.y1)
      assert.isBelow(rect.y1, strip.y0)
      assert.isBelow(worldToAtlasUvFor(rect.x1, rect.y0, layout)[1], 1)
    }
  })

  it("keeps both manuals in frame and pickable while hovering either cover", () => {
    const layout = LandscapeLayout

    for (const [owner, service] of [
      [0, 0],
      [1, 0],
      [0, 1],
    ] as const) {
      const mats = computeCameraMatrices(createCameraRig(layout), 1440, 900, layout)
      const { controls } = projectUiAnchors(mats.viewProjGl, 1440, 900, [], layout, 0, 0, owner, service)

      for (const id of ["owner-manual", "service-manual"] as const) {
        const box = controls.get(id)
        assert.isDefined(box)
        assert.isAbove(box.top, 12)
        assert.isAbove(box.height, 55)
        assert.isBelow(box.left + box.width, 1366)
        assert.deepStrictEqual(
          pickScene3D(mats.invViewProjGl, box.cx, box.cy, 1440, 900, [], layout, 0, 0, owner, service),
          { kind: id }
        )
      }
    }
  })

  it("seats the paper blocks above the metal deck and clear of the entire service hood arc", () => {
    const books = createMeshBuilder()
    const shadows = createMeshBuilder()
    addManuals(books, shadows, 0, 0, 0)
    const { vertices } = books.build()
    let rear = 0
    let contact = Infinity

    for (let i = 0; i < vertices.length; i += VertexStrideFloats) {
      const z = vertices[i + 2] ?? 0
      rear = Math.min(rear, z)
      contact = Math.min(contact, (vertices[i + 1] ?? 0) - deckY(z))
    }

    assert.isAbove(contact, 0)
    assert.isBelow(contact, 0.02)
    assert.equal(shadows.build().indexCount, 12)

    for (let step = 0; step <= 100; step += 1) {
      for (const y of [0, -10.65]) {
        for (const z of [0, 0.14]) {
          assert.isBelow(-hoodPoint(0, y, z, step / 100).z, rear - 0.2)
        }
      }
    }
  })

  it("projects four separate badge targets along the lower chassis", () => {
    for (const [layout, width, height] of [
      [LandscapeLayout, 1440, 900],
      [PortraitLayout, 390, 844],
      [PortraitLayout, 320, 568],
    ] as const) {
      const mats = computeCameraMatrices(createCameraRig(layout), width, height, layout)
      const { controls } = projectUiAnchors(mats.viewProjGl, width, height, [], layout)
      let right = 0

      for (const id of ["effect", "effect-ui", "psychoscript", "alchemy"] as const) {
        const box = controls.get(`badge-${id}`)

        if (box === undefined) {
          throw new Error(`Missing badge target ${id}`)
        }

        assert.isAbove(box.left, right)
        assert.isAbove(box.top, height * 0.6)
        assert.deepStrictEqual(pickScene3D(mats.invViewProjGl, box.cx, box.cy, width, height, [], layout), {
          kind: "badge",
          badge: id,
        })

        if (layout.mode === "portrait") {
          assert.isAtLeast(box.width, width * 0.17)
          assert.isAtLeast(box.height, 40)
        }

        assert.isAbove(box.width, 24)
        right = box.left + box.width
        assert.isBelow(right, width)
      }
    }
  })

  it("keeps the ALL and A* targets separate and ray-picks each projected button on both layouts", () => {
    for (const [layout, width, height] of [
      [LandscapeLayout, 1440, 900],
      [PortraitLayout, 390, 844],
      [PortraitLayout, 320, 568],
    ] as const) {
      const mats = computeCameraMatrices(createCameraRig(layout), width, height, layout)
      const { controls } = projectUiAnchors(mats.viewProjGl, width, height, [], layout)

      for (const mode of ["all", "astar"] as const) {
        const box = controls.get(`branch-${mode}`)

        if (box === undefined) {
          throw new Error(`Missing projected ${mode} button`)
        }

        assert.deepStrictEqual(pickScene3D(mats.invViewProjGl, box.cx, box.cy, width, height, [], layout), {
          kind: "branchMode",
          mode,
        })

        if (layout.mode === "portrait") {
          assert.isAtLeast(box.width, 40)
          assert.isAtLeast(box.height, 40)
        }
      }

      const all = controls.get("branch-all")
      const astar = controls.get("branch-astar")

      if (all !== undefined && astar !== undefined) {
        if (layout.mode === "portrait") {
          assert.isBelow(all.top + all.height, astar.top)
        } else {
          assert.isBelow(all.left + all.width, astar.left)
        }
      }
    }
  })

  it("projects all four corners of the recessed code screen with sub-pixel CSS matrix3d precision", () => {
    const rig = createCameraRig()
    rig.yaw = 0.016
    rig.pitch = -0.105
    const mats = computeCameraMatrices(rig, 1408, 845)

    const anchors = projectUiAnchors(
      mats.viewProjGl,
      1408,
      845,
      Cartridges.map(() => 0)
    )

    assert.isNotNull(anchors.codeQuad)

    if (anchors.codeQuad === null) {
      return
    }

    const css = computeCssMatrix3d(396, 293, anchors.codeQuad)

    assert.isTrue(css.startsWith("matrix3d("))

    const p0 = applyCssMatrix3d(396, 293, anchors.codeQuad, 0, 0)
    const p1 = applyCssMatrix3d(396, 293, anchors.codeQuad, 396, 0)
    const p2 = applyCssMatrix3d(396, 293, anchors.codeQuad, 396, 293)
    const p3 = applyCssMatrix3d(396, 293, anchors.codeQuad, 0, 293)

    assert.isBelow(Math.hypot(p0.x - anchors.codeQuad.tl.x, p0.y - anchors.codeQuad.tl.y), 1e-4)
    assert.isBelow(Math.hypot(p1.x - anchors.codeQuad.tr.x, p1.y - anchors.codeQuad.tr.y), 1e-4)
    assert.isBelow(Math.hypot(p2.x - anchors.codeQuad.br.x, p2.y - anchors.codeQuad.br.y), 1e-4)
    assert.isBelow(Math.hypot(p3.x - anchors.codeQuad.bl.x, p3.y - anchors.codeQuad.bl.y), 1e-4)
  })

  it("leaves each exposed magazine title independently selectable and mounts the note under the bottom slot", () => {
    const layout = LandscapeLayout
    assert.isAbove(layout.trayRect.x0, layout.chassisHalfW)
    const bottomSlot = layout.cartridges.at(-1)

    for (const u of [0, 1]) {
      for (const v of [0, 1]) {
        const corner = paperPoint(u, v, 0, 0, 0)
        assert.isAbove(corner.x, layout.trayRect.x0)
        assert.isBelow(corner.x, layout.trayRect.x1)
        assert.isBelow(corner.y, bottomSlot?.wellRect.y0 ?? 0)
        assert.isAbove(corner.y, layout.trayRect.y0)
        assert.isAbove(corner.z, noteMountZ(corner.y))
      }
    }

    assert.deepEqual(["walnut", "teak", "oak", "unknown"].map(woodFinishIndex), [0, 1, 2, 0])
    assert.deepEqual(
      ["din", "braun", "pvm", "te", "unknown", null].map((id) => resolveChassisFontPreset(id).id),
      ["din", "braun", "pvm", "te", "braun", "braun"]
    )
    const mats = computeCameraMatrices(createCameraRig(layout), 1440, 900, layout)

    for (const cart of layout.cartridges) {
      const selected = projectWorldPoint(
        mats.viewProjGl,
        vec3(cart.center.x, cart.wellRect.y1 - 0.1, cart.center.z + cart.depth * 0.5),
        1440,
        900
      )

      assert.deepStrictEqual(pickScene3D(mats.invViewProjGl, selected.x, selected.y, 1440, 900, []), {
        kind: "cartridge",
        workId: cart.id,
        index: cart.index,
      })
    }
  })

  it("anchors the paper at the adhesive edge and carries both UV endpoints through the curl", () => {
    assert.deepEqual(paperPoint(1, 0, 0, 0, 0), paperPoint(1, 0, 0, 1, 0.35))
    assert.isAbove(paperPoint(1, 1, 0, 1, 0.5).y, paperPoint(0, 1, 0, 0, 0.5).y)
    const mb = createMeshBuilder()
    addPaperSheet(mb, 0, 1, 0.55, false)
    const mesh = mb.build()
    const u = []
    const v = []

    for (let i = 0; i < mesh.vertexCount; i += 1) {
      u.push(mesh.vertices[i * VertexStrideFloats + 6] ?? -1)
      v.push(mesh.vertices[i * VertexStrideFloats + 7] ?? -1)
    }

    assert.deepEqual([Math.min(...u), Math.max(...u), Math.min(...v), Math.max(...v)], [0, 1, 0, 1])
    assert.isAbove(mesh.indexCount, 600)
  })

  it("carries toggle velocity through reversals and snaps both end stops in reduced motion", () => {
    const spring = { angle: -0.64, velocity: 0 }
    const angles = Array.from({ length: 120 }, () => stepToggleThrow(spring, true, 1 / 120, false))
    assert.isAbove(Math.max(...angles), 0.64)
    assert.strictEqual(spring.angle, 0.64)
    assert.strictEqual(stepToggleThrow(spring, false, 0.016, true), -0.64)
    assert.strictEqual(spring.velocity, 0)
  })

  it("mounts each aluminum module on the wedge while keeping the original silkscreen coordinates", () => {
    const mesh = buildStaticHardwareMesh(LandscapeLayout)
    const { vertices } = mesh
    const faces = new Set<string>()

    for (let i = 0; i < vertices.length; i += VertexStrideFloats) {
      if (vertices[i + 8] !== MatId.brushedAluAtlas || Math.abs((vertices[i + 4] ?? 0) - ApronSin) > 1e-5) {
        continue
      }

      const x = vertices[i] ?? 0
      const y = vertices[i + 1] ?? 0
      const localY = ApronHingeY + (y - ApronHingeY) / ApronCos
      const mod = LandscapeLayout.modules.find((m) => m.id !== "code" && x >= m.rect.x0 && x <= m.rect.x1)

      if (!mod) {
        continue
      }

      faces.add(mod.id)
      assert.closeTo(vertices[i + 2] ?? 0, apronPoint(x, localY, 0).z, 1e-5)
      assert.closeTo(vertices[i + 5] ?? 0, Math.cos(ApronTilt), 1e-5)
      const uv = worldToAtlasUvFor(x, localY, LandscapeLayout)
      assert.closeTo(vertices[i + 6] ?? 0, uv[0], 1e-5)
      assert.closeTo(vertices[i + 7] ?? 0, uv[1], 1e-5)
    }

    assert.deepEqual([...faces].toSorted(), ["branch", "cap", "mc", "single"])
  })

  it("intersects rays accurately and keeps cartridge hit-testing pinned to static resting wells", () => {
    const rig = createCameraRig()
    const mats = computeCameraMatrices(rig, 1408, 845)
    const zeroLifts = Cartridges.map(() => 0)
    const fullLifts = Cartridges.map(() => 1)

    const branchJack = Jacks.find((j) => j.id === "branch-in")
    assert.isDefined(branchJack)

    if (branchJack !== undefined) {
      const screenPt = projectWorldPoint(
        mats.viewProjGl,
        apronPoint(branchJack.center.x, branchJack.center.y, branchJack.center.z + 0.24),
        1408,
        845
      )

      const hit = pickScene3D(mats.invViewProjGl, screenPt.x, screenPt.y, 1408, 845, zeroLifts)
      assert.deepStrictEqual(hit, { kind: "jack", jackId: "branch-in" })
    }

    const flowCart = Cartridges.find((c) => c.id === "forkflow")
    assert.isDefined(flowCart)

    if (flowCart !== undefined) {
      const screenPt = projectWorldPoint(
        mats.viewProjGl,
        vec3(flowCart.center.x, flowCart.center.y, flowCart.center.z + flowCart.depth * 0.4),
        1408,
        845
      )

      const hitRest = pickScene3D(mats.invViewProjGl, screenPt.x, screenPt.y, 1408, 845, zeroLifts)
      const hitLifted = pickScene3D(mats.invViewProjGl, screenPt.x, screenPt.y, 1408, 845, fullLifts)
      assert.deepStrictEqual(hitRest, hitLifted)
      assert.strictEqual(hitRest.kind, "cartridge")

      if (hitRest.kind === "cartridge") {
        assert.strictEqual(hitRest.workId, "forkflow")
      }
    }

    const anchorsRest = projectUiAnchors(mats.viewProjGl, 1408, 845, zeroLifts)
    const anchorsLifted = projectUiAnchors(mats.viewProjGl, 1408, 845, fullLifts)
    assert.deepStrictEqual(anchorsRest.controls.get("cart-forkflow"), anchorsLifted.controls.get("cart-forkflow"))

    const codeCenter = vec3(
      (CodeCavityRect.x0 + CodeCavityRect.x1) * 0.5,
      (CodeCavityRect.y0 + CodeCavityRect.y1) * 0.5,
      CodeGlassZ
    )

    const codeScreen = projectWorldPoint(mats.viewProjGl, codeCenter, 1408, 845)
    const ray = screenRay(mats.invViewProjGl, codeScreen.x, codeScreen.y, 1408, 845)
    const planePt = intersectRayPlaneZ(ray, CodeGlassZ)
    assert.isNotNull(planePt)

    if (planePt !== null) {
      assert.isBelow(Math.hypot(planePt.x - codeCenter.x, planePt.y - codeCenter.y), 1e-2)
    }

    assert.isNotNull(intersectRayBox(ray, vec3(-10, -10, -1), vec3(10, 10, 1)))
    assert.isNotNull(intersectRaySphere(ray, codeCenter, 0.5))
  })

  it("seeds an 18-node cable at rest and drops it downward when a plug seats", () => {
    const rope = createRope3D("cyan")
    const start = vec3(-1.48, -1.24, 0.52)
    const end = vec3(-0.66, -1.24, 0.52)

    stepRope3D(rope, start, end, 1 / 60, 0.22, 0.26)
    assert.strictEqual(rope.nodes.length, 18)

    for (let step = 0; step < 60 && !rope.settled; step += 1) {
      stepRope3D(rope, start, end, 1 / 60, 0.22, 0.26)
    }

    assert.isTrue(rope.settled)
    const restMid = rope.nodes[9]?.y ?? 0

    impulseRope3D(rope, 0.9, 0)
    assert.isFalse(rope.settled)
    stepRope3D(rope, start, end, 1 / 60, 0.22, 0.26)
    assert.isBelow(rope.nodes[9]?.y ?? 0, restMid)

    for (let step = 0; step < 48 && !rope.settled; step += 1) {
      stepRope3D(rope, start, end, 1 / 60, 0.22, 0.26)
    }

    assert.isTrue(rope.settled)
    assert.approximately(rope.nodes[9]?.y ?? 0, restMid, 2e-3)

    for (const node of rope.nodes) {
      assert.isAtLeast(node.z, 0.24)
      assert.isTrue(Number.isFinite(node.x) && Number.isFinite(node.y) && Number.isFinite(node.z))
      assert.strictEqual(Math.hypot(node.x - node.px, node.y - node.py, node.z - node.pz), 0)
    }

    const spline = sampleRopeSpline(rope, 52)
    const frames = computeTubeFrames(spline)
    assert.strictEqual(frames.length, 52)
    assert.isAbove(frames.at(-1)?.arcLength ?? 0, 1)
  })

  it("rotates knobs radially across the -pi/+pi seam and respects the center dead zone", () => {
    const cwDelta = unwrapAngleDelta(Math.PI - 0.12, -Math.PI + 0.12)
    assert.isAbove(cwDelta, 0.2)
    assert.isBelow(cwDelta, 0.28)

    const ccwDelta = unwrapAngleDelta(-Math.PI + 0.12, Math.PI - 0.12)
    assert.isBelow(ccwDelta, -0.2)
    assert.isAbove(ccwDelta, -0.28)

    let drag = startRadialKnobDrag({
      id: "limit",
      centerX: 200,
      centerY: 200,
      pointerX: 200,
      pointerY: 160,
      startValue: 75,
    })

    const deadZoneStep = stepRadialKnobDrag(drag, 202, 202, { min: 40, max: 135, step: 1 })
    assert.isNull(deadZoneStep.emittedValue)
    drag = deadZoneStep.next

    const cwStep = stepRadialKnobDrag(drag, 240, 200, { min: 40, max: 135, step: 1 })
    assert.isNotNull(cwStep.emittedValue)
    assert.isAbove(cwStep.emittedValue ?? 0, 75)
    drag = cwStep.next

    const ccwStep = stepRadialKnobDrag(drag, 200, 160, { min: 40, max: 135, step: 1 })
    assert.strictEqual(ccwStep.emittedValue, 75)
  })

  it("applies cartridge hover leave hysteresis while switching immediately between adjacent cartridges", () => {
    let hover = createCartridgeHoverState()

    const enterA = stepCartridgeHover(hover, "forkcheck", 100)
    assert.isTrue(enterA.changed)
    assert.strictEqual(enterA.workId, "forkcheck")
    hover = enterA.next

    const briefEdgeMiss = stepCartridgeHover(hover, null, 120)
    assert.isFalse(briefEdgeMiss.changed)
    assert.strictEqual(briefEdgeMiss.workId, "forkcheck")
    hover = briefEdgeMiss.next

    const stillInGrace = stepCartridgeHover(hover, null, 120 + CartridgeHoverGraceMs - 10)
    assert.isFalse(stillInGrace.changed)
    assert.strictEqual(stillInGrace.workId, "forkcheck")
    hover = stillInGrace.next

    const switchDirect = stepCartridgeHover(hover, "forkgame", 160)
    assert.isTrue(switchDirect.changed)
    assert.strictEqual(switchDirect.workId, "forkgame")
    hover = switchDirect.next

    hover = stepCartridgeHover(hover, null, 200).next
    const expired = stepCartridgeHover(hover, null, 200 + CartridgeHoverGraceMs + 5)
    assert.isTrue(expired.changed)
    assert.isNull(expired.workId)
  })

  it("separates crossing cable capsules between vertices while keeping jack anchors pinned", () => {
    const inner = [-2, -1, 0, 1, 2].map((x) => vec3(x, 0, 0.8))
    const outer = [-2, -1, 0, 1, 2].map((y) => vec3(0.42, y + 0.27, 0.8))
    const anchors = [inner[0], inner.at(-1), outer[0], outer.at(-1)]
    const clearance = 2 * LandscapeLayout.cableRadius + 0.018
    separateCableCapsules(inner, outer, clearance)
    assert.deepEqual([inner[0], inner.at(-1), outer[0], outer.at(-1)], anchors)

    for (const [i, a] of inner.slice(0, -1).entries()) {
      for (const [j, c] of outer.slice(0, -1).entries()) {
        assert.isAtLeast(closestCablePoints(a, inner[i + 1] ?? a, c, outer[j + 1] ?? c).distance, clearance - 0.0001)
      }
    }
  })

  it("launches from the physical magazine pose, lands with a cushioned seat impact, and settles in the dock", () => {
    for (const layout of [LandscapeLayout, PortraitLayout]) {
      const [cart] = layout.cartridges
      assert.isDefined(cart)

      const start = cartridgeFlightPose(cart, 0, 0, 0, layout)
      assert.deepEqual(start.overrideCenter, cart.center)
      assert.strictEqual(start.overrideTiltX, cart.restTilt ?? 0)

      const at = (ms: number) => {
        const p = evaluateCartridgeLaunch(ms)
        const settle = Math.max(0, ms - CartridgeInsertDurationMs)

        return cartridgeFlightPose(cart, 0, p.insertProgress, settle, layout).overrideCenter
      }

      const seat = at(CartridgeInsertDurationMs)
      const impact = cartridgeSeatSpeedOf(cart, 0, layout)
      const before = at(CartridgeInsertDurationMs - 0.5)
      assert.approximately((before.y - seat.y) / 0.0005, impact, impact * 0.05)
      assert.isAbove(impact, 2)
      assert.isBelow(impact, 6)
      assert.isAbove(at(CartridgeInsertDurationMs + 30).y, seat.y)
      assert.isBelow(at(CartridgeInsertDurationMs + 30).y - seat.y, 0.03)

      for (let ms = CartridgeInsertDurationMs; ms <= CartridgeTotalLaunchMs + 200; ms += 2) {
        assert.isAtLeast(at(ms).y, seat.y)
      }

      assert.deepEqual(at(CartridgeTotalLaunchMs + 200), seat)
      assert.deepEqual(at(CartridgeInsertDurationMs + CartridgeLockInDurationMs + 400), seat)
    }
  })

  it("drives cartridge slot insertion, CRT lock-in, expansion phases, and live handler tab snippets", () => {
    assert.strictEqual(evaluateCartridgeLaunch(120).phase, "inserting")
    assert.strictEqual(evaluateCartridgeLaunch(CartridgeInsertDurationMs + 10).phase, "lockin")
    assert.strictEqual(
      evaluateCartridgeLaunch(CartridgeInsertDurationMs + CartridgeLockInDurationMs + 10).phase,
      "expanding"
    )
    assert.strictEqual(evaluateCartridgeLaunch(CartridgeTotalLaunchMs).phase, "done")

    const capOdds = formatHandlerSnippet("cap", handlerSources.cap, {
      programId: "odds",
      budgetLimit: 8,
      samples: 32,
      singleBias: "low",
      capActive: true,
      activeHandler: "branchAll",
    })

    assert.include(capOdds, "Fx.handler(Dice")
    assert.include(capOdds, "log: (ev, heroHp, k)")
    assert.include(capOdds, ".use(budgetCap(8)).run(dragonStrike)")

    const capOddsBypassed = formatHandlerSnippet("cap", handlerSources.cap, {
      programId: "odds",
      budgetLimit: 8,
      samples: 32,
      singleBias: "low",
      capActive: false,
      activeHandler: "branchAll",
    })

    assert.include(capOddsBypassed, "Fx.handler(Dice")
    assert.notInclude(capOddsBypassed, ".use(budgetCap(")
    assert.include(capOddsBypassed, "Fx.use(branchAll)\n  .run(dragonStrike)")

    const branchColor = formatHandlerSnippet("branch", handlerSources.branch, {
      programId: "color",
      budgetLimit: 18,
      samples: 24,
      singleBias: "low",
      capActive: true,
    })

    assert.match(branchColor, /Fx\.(?:handler|collector)\(\s*Color,/u)
    assert.include(branchColor, "paint: (ev, budget, k)")
    assert.include(branchColor, ".use(budgetCap(18)).run(colorGraph)")

    const capRaceSingleBypassed = formatHandlerSnippet("cap", handlerSources.cap, {
      programId: "race",
      budgetLimit: 0,
      samples: 24,
      singleBias: "high",
      capActive: false,
      activeHandler: "singleRun",
    })

    assert.include(capRaceSingleBypassed, "Fx.handler(Sched")
    assert.notInclude(capRaceSingleBypassed, ".use(budgetCap(")
    assert.include(capRaceSingleBypassed, 'Fx.use(singleRun("bold"))\n  .run(withdrawTwice)')

    const mcRace = formatHandlerSnippet("mc", handlerSources.mc, {
      programId: "race",
      budgetLimit: 0,
      samples: 48,
      singleBias: "high",
    })

    assert.match(mcRace, /Fx\.(?:handler|collector)\(Sched,/u)
    assert.include(mcRace, "next: (choices, k)")
    assert.include(mcRace, "monteCarlo(48)")
    assert.include(mcRace, "run(withdrawTwice)")

    const branchMaze = formatHandlerSnippet("branch", handlerSources.branch, {
      programId: "maze",
      budgetLimit: 40,
      samples: 24,
      singleBias: "low",
    })

    assert.match(branchMaze, /Fx\.(?:handler|collector)\(\s*Nav,/u)
    assert.include(branchMaze, "pick: (choices, k)")
    assert.include(branchMaze, "run(findExit)")
  })

  it("builds valid static and dynamic PBR hardware meshes for both landscape and portrait layouts", () => {
    const staticDesktop = buildStaticHardwareMesh(LandscapeLayout)
    const staticPortrait = buildStaticHardwareMesh(PortraitLayout)
    assert.isAbove(staticDesktop.vertexCount, 2400)
    assert.isAbove(staticPortrait.vertexCount, 2200)

    const dyn = createDynamicHardwareState()
    const rig = createCameraRig()
    rig.targetYaw = ParallaxMaxYaw
    stepCameraRig(rig, 0.016, false)
    assert.isAbove(rig.yaw, 0)
    assert.isAtMost(ParallaxMaxYaw, 0.02)
    assert.isAtMost(ParallaxMaxPitch, 0.012)

    const scene = {
      layoutMode: "landscape",
      programId: "maze",
      wiring: defaultWiring,
      budgetLimit: 40,
      samples: 24,
      singleBias: "high",
      audioEnabled: true,
      selectedOutput: null,
      hoveredCartridge: "forkflow",
      launchingCartridge: {
        workId: "forkcheck",
        phase: "inserting",
        insertProgress: 0.5,
        lockInProgress: 0,
        expandProgress: 0,
      },
      hoveredTraceId: null,
      selectedTraceId: null,
      failure: null,
      run: null,
      drag: null,
      clock: 120,
      reducedMotion: false,
    } as const

    const built = buildDynamicHardwareMeshes(dyn, scene, 0.016, LandscapeLayout)

    assert.isAbove(built.opaque.indexCount, 6000)
    assert.isAbove(built.transparent.indexCount, 200)
    assert.isAbove(dyn.cartridgeLifts[7] ?? 0, 0.1)

    const idle = { ...scene, reducedMotion: true, hoveredCartridge: null, launchingCartridge: null }
    const resting = buildDynamicHardwareMeshes(dyn, idle, 0.016, LandscapeLayout)
    const turned = { ...idle, budgetLimit: 25, samples: 36 }
    const updated = buildDynamicHardwareMeshes(dyn, turned, 0.016, LandscapeLayout)
    const reference = buildDynamicHardwareMeshes(createDynamicHardwareState(), turned, 0.016, LandscapeLayout)

    assert.isDefined(resting.opaque.prefix)
    assert.strictEqual(updated.opaque.prefix, resting.opaque.prefix)
    assert.strictEqual(updated.transparent.prefix, resting.transparent.prefix)
    assert.isTrue(updated.opaque.vertices.every((v, i) => v === reference.opaque.vertices[i]))
    assert.isTrue(updated.transparent.vertices.every((v, i) => v === reference.transparent.vertices[i]))

    const mcJack = jackById("mc-in", LandscapeLayout)
    const capJack = jackById("cap-in", LandscapeLayout)
    assert.strictEqual(
      nearestCompatibleJack3D("cap-thru", vec3(mcJack.center.x, mcJack.center.y, 0.4), LandscapeLayout),
      "mc-in"
    )
    assert.isNull(nearestCompatibleJack3D("cap-thru", vec3(capJack.center.x, capJack.center.y, 0.4), LandscapeLayout))
    assert.strictEqual(nearestCompatibleJack3D("cap-thru", vec3(1.5, -2.74, 0.4), PortraitLayout), "mc-in")
  })

  it("rewrites only the sticky-note paper head on lift, peel and flip frames while keeping the resting hardware cached", () => {
    const resting = {
      layoutMode: "landscape",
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
      noteIndex: 0,
      noteLift: 0,
      notePeel: 0,
    } as const

    const dyn = createDynamicHardwareState()
    buildDynamicHardwareMeshes(dyn, resting, 0.016, LandscapeLayout)
    const idle = buildDynamicHardwareMeshes(dyn, resting, 0.016, LandscapeLayout)
    assert.isDefined(idle.opaque.prefix)

    const frames = [
      { ...resting, noteLift: 0.35 },
      { ...resting, noteLift: 1 },
      { ...resting, noteLift: 1, budgetLimit: 47 },
      { ...resting, noteLift: 0.6, notePeel: 0.25, budgetLimit: 47 },
      { ...resting, noteLift: 0, notePeel: 0.8, budgetLimit: 47 },
      { ...resting, noteIndex: 1, budgetLimit: 47 },
      { ...resting, noteIndex: 1, budgetLimit: 47, samples: 36 },
      { ...resting, noteIndex: 2, noteLift: 0.5, samples: 36 },
      { ...resting, noteIndex: 2, samples: 36, run: noteTestRunWith(0) },
      { ...resting, noteIndex: 2, samples: 36, budgetLimit: 52, run: noteTestRunWith(5) },
      { ...resting, noteIndex: 2, noteLift: 0.2, samples: 40, run: noteTestRunWith(5) },
      { ...resting, noteIndex: 2, samples: 36 },
    ]

    for (const frame of frames) {
      const updated = buildDynamicHardwareMeshes(dyn, frame, 0.016, LandscapeLayout)
      const reference = buildDynamicHardwareMeshes(createDynamicHardwareState(), frame, 0.016, LandscapeLayout)

      assert.strictEqual(updated.opaque.prefix, idle.opaque.prefix)
      assert.strictEqual(updated.transparent.prefix, idle.transparent.prefix)
      assert.strictEqual(updated.opaque.vertexCount, reference.opaque.vertexCount)
      assert.strictEqual(updated.transparent.vertexCount, reference.transparent.vertexCount)
      assert.isTrue(updated.opaque.vertices.every((v, i) => v === reference.opaque.vertices[i]))
      assert.isTrue(updated.opaque.indices.every((v, i) => v === reference.opaque.indices[i]))
      assert.isTrue(updated.transparent.vertices.every((v, i) => v === reference.transparent.vertices[i]))
      assert.isTrue(updated.transparent.indices.every((v, i) => v === reference.transparent.indices[i]))
    }

    const lifted = buildDynamicHardwareMeshes(
      dyn,
      { ...resting, noteIndex: 2, noteLift: 0.9, samples: 36 },
      0.016,
      LandscapeLayout
    )

    assert.isDefined(lifted.opaque.head)
    assert.isTrue(lifted.opaque.tailUnchanged)
    assert.isBelow(lifted.opaque.head?.vertexCount ?? 0, (lifted.opaque.prefix?.vertexCount ?? 0) / 4)

    const turned = buildDynamicHardwareMeshes(
      dyn,
      { ...resting, noteIndex: 2, noteLift: 0.9, samples: 40 },
      0.016,
      LandscapeLayout
    )

    assert.isUndefined(turned.opaque.head)
    assert.isFalse(turned.opaque.tailUnchanged)
  })

  it("fits cartridge slot mouths at 1x physical scale and inserts cartridges gold-pins-first without rear poke-through", () => {
    for (const layout of [LandscapeLayout, PortraitLayout]) {
      const [cart] = layout.cartridges
      assert.isDefined(cart)

      if (cart !== undefined) {
        const mouthW = layout.cartridgeSlot.mouthRect.x1 - layout.cartridgeSlot.mouthRect.x0
        const mouthH = layout.cartridgeSlot.mouthRect.y1 - layout.cartridgeSlot.mouthRect.y0
        assert.approximately(mouthW, cart.width + 0.14, 0.02)
        assert.approximately(mouthH, cart.depth + 0.08, 0.02)
      }
    }

    const dyn = createDynamicHardwareState()

    const seated = buildDynamicHardwareMeshes(
      dyn,
      {
        layoutMode: "landscape",
        programId: "maze",
        wiring: defaultWiring,
        budgetLimit: 40,
        samples: 24,
        singleBias: "low",
        audioEnabled: true,
        selectedOutput: null,
        hoveredCartridge: null,
        launchingCartridge: {
          workId: "forkcheck",
          phase: "inserting",
          insertProgress: 0.95,
          lockInProgress: 0,
          expandProgress: 0,
        },
        hoveredTraceId: null,
        selectedTraceId: null,
        failure: null,
        run: null,
        drag: null,
        clock: 240,
        reducedMotion: false,
      },
      0.016,
      LandscapeLayout
    )

    const dock = cartridgeDockOf(LandscapeLayout)
    const verts = seated.opaque.vertices
    let lowestPin = Infinity
    let highestSticker = -Infinity

    for (let i = 0; i < seated.opaque.vertexCount; i += 1) {
      const v = i * VertexStrideFloats
      const x = verts[v] ?? 0
      const y = verts[v + 1] ?? 0
      const z = verts[v + 2] ?? 0
      const material = verts[v + 8]

      if (x < dock.x0 || x > dock.x1 || z < dock.backZ || z > dock.frontZ) {
        continue
      }

      if (material === MatId.goldPin) {
        lowestPin = Math.min(lowestPin, y)
      }

      if (material === MatId.cartridgeSticker) {
        highestSticker = Math.max(highestSticker, y)
        assert.isAbove(verts[v + 5] ?? 0, 0.95)
      }
    }

    assert.isBelow(lowestPin, dock.lipY)
    assert.isAbove(lowestPin, dock.lipY - 0.47)
    assert.isAbove(highestSticker, dock.lipY + 0.4)
  })

  it("frames both desktop and portrait 3D skiff chassis tightly without clipping, with CRT and patchbay visible together on mobile", () => {
    const desktopViewports: readonly (readonly [number, number])[] = [
      [1280, 800],
      [1440, 900],
      [1920, 1080],
      [2560, 1440],
    ]

    for (const [width, height] of desktopViewports) {
      const restRig = createCameraRig(LandscapeLayout)
      const restMats = computeCameraMatrices(restRig, width, height, LandscapeLayout)
      const restBounds = boundsForLayout(LandscapeLayout, restMats.viewProjGl, width, height)

      const limitingFill = Math.max(
        (restBounds.maxX - restBounds.minX) / width,
        (restBounds.maxY - restBounds.minY) / height
      )

      assert.isAtLeast(limitingFill, 0.85)
      assert.isAtMost(limitingFill, 0.98)
      assert.isAbove(restBounds.minX, 0)
      assert.isBelow(restBounds.maxX, width)
      assert.isAbove(restBounds.minY, 0)
      assert.isBelow(restBounds.maxY, height)

      for (const yaw of [-ParallaxMaxYaw, ParallaxMaxYaw]) {
        for (const pitch of [
          LandscapeLayout.basePitch - ParallaxMaxPitch,
          LandscapeLayout.basePitch + ParallaxMaxPitch,
        ]) {
          const tiltRig = createCameraRig(LandscapeLayout)
          tiltRig.yaw = yaw
          tiltRig.pitch = pitch
          const tiltMats = computeCameraMatrices(tiltRig, width, height, LandscapeLayout)
          const tiltBounds = boundsForLayout(LandscapeLayout, tiltMats.viewProjGl, width, height)

          assert.isAbove(tiltBounds.minX, 0)
          assert.isBelow(tiltBounds.maxX, width)
          assert.isAbove(tiltBounds.minY, 0)
          assert.isBelow(tiltBounds.maxY, height)
        }
      }
    }

    const mobileW = 390
    const mobileH = 844
    const mobileRig = createCameraRig(PortraitLayout)
    const mobileMats = computeCameraMatrices(mobileRig, mobileW, mobileH, PortraitLayout)
    const mobileBounds = boundsForLayout(PortraitLayout, mobileMats.viewProjGl, mobileW, mobileH)

    const mobileFill = Math.max(
      (mobileBounds.maxX - mobileBounds.minX) / mobileW,
      (mobileBounds.maxY - mobileBounds.minY) / mobileH
    )

    assert.isAtLeast(mobileFill, 0.9)
    assert.isAtMost(mobileFill, 0.99)
    assert.isAbove(mobileBounds.minX, 0)
    assert.isBelow(mobileBounds.maxX, mobileW)
    assert.isAbove(mobileBounds.minY, 0)
    assert.isBelow(mobileBounds.maxY, mobileH)

    const mobileAnchors = projectUiAnchors(
      mobileMats.viewProjGl,
      mobileW,
      mobileH,
      PortraitLayout.cartridges.map(() => 0),
      PortraitLayout
    )

    assert.isAbove(mobileAnchors.crtBox.width, 280)
    assert.isAbove(mobileAnchors.crtBox.height, 140)
    assert.isAbove(mobileAnchors.crtBox.top, 0)
    assert.isBelow(mobileAnchors.crtBox.top + mobileAnchors.crtBox.height, mobileH)

    const limitKnob = mobileAnchors.controls.get("knob-limit")
    const branchJack = mobileAnchors.controls.get("jack-branch-in")
    const lastCart = mobileAnchors.controls.get("cart-forksim")
    assert.isDefined(limitKnob)
    assert.isDefined(branchJack)
    assert.isDefined(lastCart)

    if (limitKnob !== undefined && branchJack !== undefined && lastCart !== undefined) {
      assert.isAbove(limitKnob.top, mobileAnchors.crtBox.top + mobileAnchors.crtBox.height)
      assert.isBelow(branchJack.top + branchJack.height, mobileH)
      assert.isBelow(lastCart.top + lastCart.height, mobileH)
    }

    assert.strictEqual(RackWorld.atlasWidth, 3072)
    assert.strictEqual(RackWorld.atlasHeight, 1920)

    const crtArea =
      (LandscapeLayout.crtGlassRect.x1 - LandscapeLayout.crtGlassRect.x0) *
      (LandscapeLayout.crtGlassRect.y1 - LandscapeLayout.crtGlassRect.y0)

    assert.isAbove(crtArea, 28)
  })

  it("spaces STEP, FIRST, and RANDOM symmetrically under MODE on both desktop and mobile layouts", () => {
    const deskStep = LandscapeLayout.biasSafeButton.rect
    const deskFirst = LandscapeLayout.biasBoldButton.rect
    const deskRandom = LandscapeLayout.rerollSingleButton.rect
    const deskW1 = deskStep.x1 - deskStep.x0
    const deskW2 = deskFirst.x1 - deskFirst.x0
    const deskW3 = deskRandom.x1 - deskRandom.x0
    const deskGap1 = deskFirst.x0 - deskStep.x1
    const deskGap2 = deskRandom.x0 - deskFirst.x1
    const deskSpanCenter = (deskStep.x0 + deskRandom.x1) * 0.5
    const deskFirstCenter = (deskFirst.x0 + deskFirst.x1) * 0.5

    assert.approximately(deskW1, deskW2, 1e-6)
    assert.approximately(deskW2, deskW3, 1e-6)
    assert.approximately(deskGap1, deskGap2, 1e-6)
    assert.approximately(deskFirstCenter, deskSpanCenter, 1e-6)

    const deskMats = computeCameraMatrices(createCameraRig(LandscapeLayout), 1440, 900, LandscapeLayout)

    const deskAnchors = projectUiAnchors(
      deskMats.viewProjGl,
      1440,
      900,
      LandscapeLayout.cartridges.map(() => 0),
      LandscapeLayout
    )

    const deskStepBox = deskAnchors.controls.get("bias-low")
    const deskFirstBox = deskAnchors.controls.get("bias-high")
    const deskRandomBox = deskAnchors.controls.get("reroll-single")
    assert.isDefined(deskStepBox)
    assert.isDefined(deskFirstBox)
    assert.isDefined(deskRandomBox)

    if (deskStepBox !== undefined && deskFirstBox !== undefined && deskRandomBox !== undefined) {
      const pxGap1 = deskFirstBox.left - (deskStepBox.left + deskStepBox.width)
      const pxGap2 = deskRandomBox.left - (deskFirstBox.left + deskFirstBox.width)
      assert.isBelow(Math.abs(pxGap1 - pxGap2), 0.5)
    }

    const mobStep = PortraitLayout.biasSafeButton.rect
    const mobFirst = PortraitLayout.biasBoldButton.rect
    const mobRandom = PortraitLayout.rerollSingleButton.rect
    const mobH1 = mobStep.y1 - mobStep.y0
    const mobH2 = mobFirst.y1 - mobFirst.y0
    const mobH3 = mobRandom.y1 - mobRandom.y0
    const mobGap1 = mobStep.y0 - mobFirst.y1
    const mobGap2 = mobFirst.y0 - mobRandom.y1
    const singleMod = PortraitLayout.modules.find((m) => m.id === "single")
    assert.isDefined(singleMod)

    assert.approximately(mobStep.x0, mobFirst.x0, 1e-6)
    assert.approximately(mobFirst.x0, mobRandom.x0, 1e-6)
    assert.approximately(mobStep.x1, mobFirst.x1, 1e-6)
    assert.approximately(mobFirst.x1, mobRandom.x1, 1e-6)
    assert.approximately(mobH1, mobH2, 1e-6)
    assert.approximately(mobH2, mobH3, 1e-6)
    assert.approximately(mobGap1, mobGap2, 1e-6)

    if (singleMod !== undefined) {
      const modCenterX = (singleMod.rect.x0 + singleMod.rect.x1) * 0.5
      assert.approximately((mobFirst.x0 + mobFirst.x1) * 0.5, modCenterX, 1e-6)
    }

    const mobMats = computeCameraMatrices(createCameraRig(PortraitLayout), 390, 844, PortraitLayout)
    const mobStepTop = projectWorldPoint(mobMats.viewProjGl, vec3(2.83, mobStep.y1, 0), 390, 844).y
    const mobStepBot = projectWorldPoint(mobMats.viewProjGl, vec3(2.83, mobStep.y0, 0), 390, 844).y
    const mobFirstTop = projectWorldPoint(mobMats.viewProjGl, vec3(2.83, mobFirst.y1, 0), 390, 844).y
    const mobFirstBot = projectWorldPoint(mobMats.viewProjGl, vec3(2.83, mobFirst.y0, 0), 390, 844).y
    const mobRandomTop = projectWorldPoint(mobMats.viewProjGl, vec3(2.83, mobRandom.y1, 0), 390, 844).y
    const mobRandomBot = projectWorldPoint(mobMats.viewProjGl, vec3(2.83, mobRandom.y0, 0), 390, 844).y
    assert.isBelow(Math.abs(mobFirstTop - mobStepBot - (mobRandomTop - mobFirstBot)), 0.5)
    assert.isBelow(Math.abs(mobStepBot - mobStepTop - (mobRandomBot - mobRandomTop)), 0.5)
  })
})

const areaOf = (rects: readonly AtlasPixelRect[]): number => rects.reduce((sum, r) => sum + r.w * r.h, 0)

const buttonBodyAt = (travel: number) => {
  const mb = createMeshBuilder()
  addPushButton(mb, {
    rect: LandscapeLayout.reseedButton.rect,
    baseZ: 0,
    travel,
    layout: LandscapeLayout,
    bodyColor: [0.2, 0.2, 0.2],
  })

  return mb.build()
}

const maxCapZFor = (travel: number): number => {
  const mb = createMeshBuilder(256, 512)
  const { rect } = LandscapeLayout.resetPatchButton
  addPushButton(mb, {
    rect,
    baseZ: 0,
    travel,
    layout: LandscapeLayout,
    bodyColor: [0.18, 0.21, 0.26],
    ledColor: [0.28, 0.94, 1],
    ledLit: travel > 0,
  })
  const mesh = mb.build()
  let maxZ = -Infinity

  for (let i = 0; i < mesh.vertexCount; i += 1) {
    const z = mesh.vertices[i * VertexStrideFloats + 2] ?? -Infinity
    maxZ = Math.max(maxZ, z)
  }

  return maxZ
}

describe("Rack3D texture invalidation and recessed code glass", () => {
  const baseAtlas: PanelAtlasState = {
    layout: LandscapeLayout,
    programId: "maze",
    wiring: defaultWiring,
    budgetLimit: 40,
    samples: 24,
    singleBias: "low",
    traceScope: true,
    audioEnabled: true,
    mobileCodeOpen: false,
    run: null,
  }

  it("repaints the whole panel atlas only on first paint or a layout change", () => {
    assert.isNull(panelAtlasDirtyRects(null, baseAtlas))
    assert.isNull(panelAtlasDirtyRects(baseAtlas, { ...baseAtlas, layout: PortraitLayout }))
    assert.deepStrictEqual(panelAtlasDirtyRects(baseAtlas, { ...baseAtlas }), [])
  })

  it("limits dial and button changes to small dirty regions of the atlas", () => {
    const fullArea = RackWorld.atlasWidth * RackWorld.atlasHeight

    for (const next of [
      { ...baseAtlas, budgetLimit: 41 },
      { ...baseAtlas, samples: 28 },
      { ...baseAtlas, singleBias: "high" as const },
      { ...baseAtlas, traceScope: false },
      { ...baseAtlas, mobileCodeOpen: true },
      { ...baseAtlas, audioEnabled: false },
    ]) {
      const dirty = panelAtlasDirtyRects(baseAtlas, next)
      assert.isNotNull(dirty)

      if (dirty !== null) {
        assert.isAbove(dirty.length, 0)
        assert.isBelow(areaOf(dirty), fullArea * 0.2)

        for (const r of dirty) {
          assert.isAtLeast(r.x, 0)
          assert.isAtLeast(r.y, 0)
          assert.isAtMost(r.x + r.w, RackWorld.atlasWidth)
          assert.isAtMost(r.y + r.h, RackWorld.atlasHeight)
        }
      }
    }
  })

  it("keys the CRT texture on visible data only, so idle frames never repaint it", () => {
    const state: CrtTextureState = {
      resolved: resolvePatch(defaultWiring),
      run: null,
      budgetLimit: 40,
      hoveredTraceId: null,
      selectedTraceId: null,
      hoveredWork: undefined,
      launchingWork: null,
      failure: null,
      isTouchNarrow: false,
      aspectRatio: 0.93,
    }

    assert.strictEqual(crtTextureKey(state), crtTextureKey({ ...state }))
    assert.notStrictEqual(crtTextureKey(state), crtTextureKey({ ...state, budgetLimit: 41 }))
    assert.notStrictEqual(crtTextureKey(state), crtTextureKey({ ...state, hoveredTraceId: 2 }))

    const ghostRun: NonNullable<CrtTextureState["run"]> = {
      request: {
        programId: "color",
        handler: "branchAll",
        middleware: "budgetCap",
        budgetLimit: 18,
        samples: 32,
        seed: 42,
        singleBias: "low",
      },
      result: {
        programId: "color",
        handler: "branchAll",
        middleware: "budgetCap",
        setupRuns: 1,
        forks: 1,
        expansions: 1,
        clippedCount: 0,
        settledCount: 1,
        cleanupRuns: 1,
        traces: [],
      },
      elapsedMs: 1,
    }

    const ghostState: CrtTextureState = {
      ...state,
      run: ghostRun,
      traceScope: true,
      reducedMotion: false,
      animTimeMs: 0,
    }

    assert.notStrictEqual(crtTextureKey(ghostState), crtTextureKey({ ...ghostState, animTimeMs: 10 }))
    assert.notStrictEqual(
      crtTextureKey(ghostState),
      crtTextureKey({ ...ghostState, run: { ...ghostRun, request: { ...ghostRun.request, branchMode: "astar" } } })
    )
    const mobile = { ...ghostState, isTouchNarrow: true }
    assert.notStrictEqual(crtTextureKey(mobile), crtTextureKey({ ...mobile, animTimeMs: 16 }))
    assert.notStrictEqual(crtTextureKey({ ...mobile, animTimeMs: 16 }), crtTextureKey({ ...mobile, animTimeMs: 32 }))
    assert.notStrictEqual(crtTextureKey(mobile), crtTextureKey(ghostState))
    assert.strictEqual(
      crtTextureKey({ ...ghostState, reducedMotion: true, animTimeMs: 0 }),
      crtTextureKey({ ...ghostState, reducedMotion: true, animTimeMs: 250 })
    )
  })

  it("caps the portrait and narrow touch targets without reducing desktop or low-DPR rendering", () => {
    for (const width of [390, 430]) {
      assert.deepStrictEqual(rackDisplaySettings("portrait", width, true, 3), {
        isTouchNarrow: true,
        dpr: 3,
        crtSize: 768,
      })
    }

    const large = rackDisplaySettings("portrait", 920, true, 3, 1220)
    assert.isAtMost(920 * 1220 * large.dpr ** 2, 3_650_001)
    assert.strictEqual(rackDisplaySettings("portrait", 390, false, 1).dpr, 1)
    assert.strictEqual(rackDisplaySettings("landscape", 844, true, 3).crtSize, 768)
    assert.strictEqual(rackDisplaySettings("landscape", 844, false, 3).crtSize, 1280)
    assert.deepStrictEqual(rackDisplaySettings("landscape", 1280, true, 3), {
      isTouchNarrow: false,
      dpr: 2,
      crtSize: 1280,
    })
  })

  it("draws every 60 Hz frame on mobile and alternates 120 Hz callbacks without throttling the desktop", () => {
    for (const hz of [60, 120]) {
      const due = createRackFramePacer()
      const desktop = createRackFramePacer()
      const times: number[] = []

      for (let i = 0; i < hz * 3; i += 1) {
        const ts = Math.round((i * 1000) / hz) + (i % 3) - 1

        if (due(ts, true)) {
          times.push(i)
        }

        assert.isTrue(desktop(ts, false))
      }

      assert.deepStrictEqual(
        times,
        Array.from({ length: 180 }, (_, i) => (i * hz) / 60)
      )
      assert.isTrue(due(5300, true))
    }

    const dragDue = createRackFramePacer()

    for (let i = 0; i < 60; i += 1) {
      const eventTime = 100 + (i * 1000) / 60
      assert.isTrue(dragDue(eventTime, true, true))
      assert.isFalse(dragDue(eventTime + 4, true))
      assert.isFalse(dragDue(eventTime + 8, true, true))
      assert.isFalse(dragDue(eventTime + 12, true))
    }

    assert.isTrue(dragDue(1102, true))

    for (const hz of [60, 120]) {
      const paced = createRackFramePacer()
      let rendered = 0

      for (let i = 0; i < hz; i += 1) {
        const t = (i * 1000) / hz

        if (i % 6 !== 3 && paced(t - 1, true, true)) {
          rendered += 1
        }

        if (paced(t, true)) {
          rendered += 1
        }
      }

      assert.strictEqual(rendered, 60)
    }

    assert.isFalse(shouldApplyRackParallax("touch"))
    assert.isTrue(shouldApplyRackParallax("mouse"))
    assert.isTrue(shouldApplyRackParallax("pen"))
  })

  it("ends desktop hardware with the complete CRT dome for settled redraws", () => {
    const mesh = buildStaticHardwareMesh(LandscapeLayout)
    const glass = mesh.indices.filter((i) => mesh.vertices[i * VertexStrideFloats + 8] === MatId.crtGlass)
    assert.strictEqual(glass.length, DesktopGlassIndices)
    assert.deepStrictEqual(mesh.indices.slice(-DesktopGlassIndices), glass)
  })

  it("keeps mobile glass at the end of the static buffer and reuses settled controls during a drag", () => {
    const layout = PortraitLayout
    assert.strictEqual(layout.atlasWidth, 1536)
    assert.strictEqual(layout.atlasHeight, 1088)
    const mesh = buildStaticHardwareMesh(layout)
    const glass = mesh.indices.filter((i) => mesh.vertices[i * VertexStrideFloats + 8] === MatId.crtGlass)
    assert.strictEqual(glass.length, 6)
    assert.deepStrictEqual(mesh.indices.slice(-6), glass)
    const dyn = createDynamicHardwareState()

    const scene = {
      layoutMode: "portrait",
      programId: "maze",
      wiring: defaultWiring,
      budgetLimit: 40,
      samples: 24,
      singleBias: "high",
      audioEnabled: true,
      selectedOutput: null,
      hoveredCartridge: null,
      hoveredTraceId: null,
      selectedTraceId: null,
      failure: null,
      run: null,
      drag: null,
      clock: 0,
      reducedMotion: true,
    } as const

    const resting = buildDynamicHardwareMeshes(dyn, scene, 1 / 60, layout)
    const idle = buildDynamicHardwareMeshes(dyn, { ...scene, clock: 17 }, 1 / 60, layout)
    assert.strictEqual(resting, idle)
    const draw = createRackBackdrop()
    const camera = computeCameraMatrices(createCameraRig(layout), 390, 844, layout)
    assert.isTrue(draw.needsRender(resting, camera, 0, 0))
    assert.isFalse(draw.needsRender(idle, camera, 0, 0))
    assert.isTrue(draw.needsRender(idle, camera, 1, 0))
    assert.isTrue(draw.needsRender(idle, camera, 1, 0.8))
    assert.isTrue(draw.needsRender(idle, camera, 1, 0))
    assert.isFalse(draw.needsRender(idle, camera, 1, 0))
    draw.invalidate()
    assert.isTrue(draw.needsRender(idle, camera, 1, 0))
    const shifted = computeCameraMatrices(createCameraRig(layout), 430, 844, layout)
    assert.isTrue(draw.needsRender(idle, shifted, 1, 0))
    assert.isTrue(draw.needsRender({ ...idle, transparent: { ...idle.transparent } }, shifted, 1, 0))
    assert.isTrue(draw.needsRender({ ...idle, opaque: { ...idle.opaque } }, shifted, 1, 0))

    for (const x of [0.25, 1, -2, 3]) {
      const drag = { cableId: "orange", from: "code-out", worldPos: vec3(x, 0.5, 0), hoveredTarget: null } as const
      const frame = buildDynamicHardwareMeshes(dyn, { ...scene, drag }, 1 / 60, layout)
      assert.strictEqual(frame.opaque.prefix, resting.opaque.prefix)
      assert.strictEqual(frame.transparent.prefix, resting.transparent.prefix)
      const total = frame.opaque.indexCount + frame.transparent.indexCount
      const cached = (frame.opaque.prefix?.indexCount ?? 0) + (frame.transparent.prefix?.indexCount ?? 0)
      assert.isAtMost((total + mesh.indexCount) / 3, 18_000)
      assert.isAtMost((total - cached) / 3, 6000)
      assert.isTrue(draw.needsRender(frame, camera, 1, 0))
    }

    const released = buildDynamicHardwareMeshes(dyn, scene, 1 / 60, layout)
    const clean = buildDynamicHardwareMeshes(createDynamicHardwareState(), scene, 1 / 60, layout)
    assert.deepStrictEqual(released.opaque.indices, clean.opaque.indices)
    const cableStart = released.opaque.prefix?.vertices.length
    assert.isDefined(cableStart)
    assert.deepStrictEqual(released.opaque.vertices.slice(0, cableStart), clean.opaque.vertices.slice(0, cableStart))
    assert.deepStrictEqual(released.transparent.vertices, clean.transparent.vertices)
    assert.strictEqual(dyn.plugPullZ.orange, 0)
    assert.isTrue(draw.needsRender(released, camera, 1, 0))
    assert.isFalse(draw.needsRender(buildDynamicHardwareMeshes(dyn, scene, 1 / 60, layout), camera, 1, 0))
    const turned = buildDynamicHardwareMeshes(dyn, { ...scene, budgetLimit: 48 }, 1 / 60, layout)
    assert.strictEqual(turned.opaque.prefix, released.opaque.prefix)
    assert.isTrue(turned.opaque.tailUnchanged)
    assert.isDefined(turned.opaque.head)
    assert.isTrue(draw.needsRender(turned, camera, 1, 0))

    const plugIndices = (surface: typeof turned.opaque) =>
      surface.indices.filter((i) => surface.vertices[i * VertexStrideFloats + 8] === MatId.plugBody).length

    const connected = plugIndices(turned.opaque)
    assert.isAbove(connected, 0)
    const disconnected = { ...scene, wiring: { orange: null, cyan: null } }
    const empty = buildDynamicHardwareMeshes(dyn, disconnected, 1 / 60, layout)
    assert.notStrictEqual(empty.opaque.prefix, turned.opaque.prefix)
    assert.strictEqual(plugIndices(empty.opaque), 0)
    const drag = { cableId: "cyan", from: "cap-thru", worldPos: vec3(1, 0.5, 0), hoveredTarget: null } as const
    const loose = buildDynamicHardwareMeshes(dyn, { ...disconnected, drag }, 1 / 60, layout)
    assert.strictEqual(loose.opaque.prefix, empty.opaque.prefix)
    assert.strictEqual(plugIndices(loose.opaque), connected / 2)
    assert.strictEqual(plugIndices(buildDynamicHardwareMeshes(dyn, scene, 1 / 60, layout).opaque), connected)

    const flight = (insertProgress: number) =>
      ({
        ...scene,
        launchingCartridge: {
          workId: "forkcheck",
          phase: "inserting",
          insertProgress,
          lockInProgress: 0,
          expandProgress: 0,
        },
      }) as const

    const first = buildDynamicHardwareMeshes(dyn, flight(0.1), 1 / 60, layout)
    const second = buildDynamicHardwareMeshes(dyn, flight(0.3), 1 / 60, layout)
    assert.strictEqual(first.opaque.prefix, second.opaque.prefix)
    assert.notStrictEqual(first.opaque, second.opaque)
    assert.isBelow((second.opaque.indexCount - (second.opaque.prefix?.indexCount ?? 0)) / 3, 1000)
    const afterFlight = buildDynamicHardwareMeshes(dyn, scene, 1 / 60, layout)
    assert.notStrictEqual(afterFlight.opaque.prefix, second.opaque.prefix)
    assert.strictEqual(afterFlight.opaque.indexCount, clean.opaque.indexCount)
  })

  it("reuses projections by matrix value and invalidates on camera, viewport, layout and paper motion", () => {
    const project = createUiAnchorProjector()
    const rig = createCameraRig(LandscapeLayout)
    const matrix = computeCameraMatrices(rig, 1280, 800, LandscapeLayout).viewProjGl
    const first = project(matrix, 1280, 800, [], LandscapeLayout, 0)
    assert.strictEqual(project(new Float32Array(matrix), 1280, 800, [], LandscapeLayout, 0), first)

    rig.yaw = 0.06
    matrix.set(computeCameraMatrices(rig, 1280, 800, LandscapeLayout).viewProjGl)
    const turned = project(matrix, 1280, 800, [], LandscapeLayout, 0)
    const wider = project(matrix, 1440, 800, [], LandscapeLayout, 0)
    const taller = project(matrix, 1440, 900, [], LandscapeLayout, 0)
    const lifted = project(matrix, 1440, 900, [], LandscapeLayout, 0.7)
    const portrait = project(matrix, 1440, 900, [], PortraitLayout, 0.7)
    assert.notStrictEqual(turned, first)
    assert.notStrictEqual(wider, turned)
    assert.notStrictEqual(taller, wider)
    assert.notStrictEqual(lifted, taller)
    assert.notStrictEqual(portrait, lifted)
    assert.isNull(portrait.codeQuad)
    assert.strictEqual(project(new Float32Array(matrix), 1440, 900, [], PortraitLayout, 0.7), portrait)
  })

  it("insets the code overlay glass inside the bezel opening", () => {
    const glass = codeGlassRectOf(LandscapeLayout)
    assert.isNotNull(glass)
    assert.isNull(codeGlassRectOf(PortraitLayout))

    if (glass !== null) {
      assert.isAbove(glass.x0, CodeCavityRect.x0)
      assert.isAbove(glass.y0, CodeCavityRect.y0)
      assert.isBelow(glass.x1, CodeCavityRect.x1)
      assert.isBelow(glass.y1, CodeCavityRect.y1)
    }
  })

  it("reports truthful MAZE, RACE, and ODDS patch summaries and single-run prompts", () => {
    assert.strictEqual(
      plainPatchSummary({
        ...baseAtlas,
        programId: "maze",
        wiring: { orange: "branch-in", cyan: null },
        budgetLimit: 40,
      }),
      "Nav.pick exhaustive maze search"
    )
    assert.strictEqual(
      plainPatchSummary({
        ...baseAtlas,
        programId: "maze",
        wiring: defaultWiring,
        budgetLimit: 40,
      }),
      "Nav.pick branch-and-bound · prunes < 40⚡"
    )
    assert.strictEqual(
      plainPatchSummary({
        ...baseAtlas,
        programId: "odds",
        wiring: defaultWiring,
        budgetLimit: 8,
      }),
      "Exact 5e d20+d6 odds · aborts < 8 HP"
    )
    assert.strictEqual(
      plainPatchSummary({
        ...baseAtlas,
        programId: "color",
        wiring: defaultWiring,
        budgetLimit: 18,
      }),
      "Color.pick branch-and-bound · prunes < 18 pt"
    )

    assert.strictEqual(raceSingleRepatchPrompt(true, 0), "REPATCH TO BRANCH ALL TO EXPOSE 18 DOUBLE-SPENDS →")
    assert.strictEqual(raceSingleRepatchPrompt(false, 80), "REPATCH TO BRANCH ALL TO EXPOSE 18 DOUBLE-SPENDS →")
    assert.strictEqual(raceSingleRepatchPrompt(true, 80), "REPATCH TO BRANCH ALL TO TEST ALL 20 SCHEDULES →")
    assert.strictEqual(mazeSingleRepatchPrompt(true, 40), "SINGLE WALK MISSED EXIT · REPATCH TO BRANCH FOR 70⚡ →")
    assert.strictEqual(mazeSingleRepatchPrompt(true, 85), "CAP 85⚡ PRUNES ALL EXITS · LOWER LIMIT ≤ 70⚡ →")
    assert.strictEqual(
      colorSingleRepatchPrompt(true, 18),
      "GREEDY CLASHED · REPATCH TO BRANCH FOR OPTIMAL 29 pt COLORING →"
    )
    assert.strictEqual(
      colorSingleRepatchPrompt(true, 40),
      "CAP 40 pt PRUNES ALL VALID COLORINGS · LOWER LIMIT ≤ 29 pt →"
    )
  })

  it("packs each moving cable independently, including both ends, height and disconnected state", () => {
    const stride = CableShadowPoints * 4
    const data = new Float32Array(2 * stride)
    const spline = Array.from({ length: 52 }, (_, i) => vec3(i, 0 - i, 0.5 + i / 8))
    writeCableShadow(data, stride, spline, 0.125)
    assert.deepEqual(data.slice(stride, stride + 4), new Float32Array([0, 0, 0.5, 0.125]))
    assert.deepEqual(data.slice(-4), new Float32Array([51, -51, 6.875, 0.125]))
    assert.isTrue(data.slice(0, stride).every((value) => value === 0))
    writeCableShadow(data, stride, [], 0.125)
    assert.isTrue(data.every((value) => value === 0))
  })

  it("extrudes 3D pushbuttons with distinct idle, latched, and pressed Z travel and compact M3 screws", () => {
    const screwMb = createMeshBuilder(256, 512)
    addScrew(screwMb, 0, 0, 0)
    const screwMesh = screwMb.build()
    let maxScrewR = 0
    let maxScrewZ = 0

    for (let i = 0; i < screwMesh.vertexCount; i += 1) {
      const base = i * VertexStrideFloats
      const x = screwMesh.vertices[base] ?? 0
      const y = screwMesh.vertices[base + 1] ?? 0
      const z = screwMesh.vertices[base + 2] ?? 0
      maxScrewR = Math.max(maxScrewR, Math.hypot(x, y))
      maxScrewZ = Math.max(maxScrewZ, z)
    }

    assert.isAtMost(maxScrewR, 0.062)
    assert.isAtMost(maxScrewZ, 0.03)

    const idleZ = maxCapZFor(0)
    const original = buttonBodyAt(0)

    for (const travel of [0.62, 1]) {
      const pressed = buttonBodyAt(travel)
      const displacement = idleZ - maxCapZFor(travel)

      for (let v = 0; v < original.vertices.length; v += VertexStrideFloats) {
        const z = original.vertices[v + 2] ?? 0
        assert.strictEqual(pressed.vertices[v], original.vertices[v])
        assert.strictEqual(pressed.vertices[v + 1], original.vertices[v + 1])

        if (z < 0 || z > 0.0241) {
          assert.approximately(pressed.vertices[v + 2] ?? 0, z - displacement, 1e-6)
        }
      }
    }

    const latchedZ = maxCapZFor(0.62)
    const pressedZ = maxCapZFor(1)
    assert.isAbove(idleZ, 0.14)
    assert.isBelow(latchedZ, idleZ - 0.05)
    assert.isBelow(pressedZ, latchedZ - 0.03)
  })
})

it.layer(PatchVm.layerInline)("CRT layers and trace picking across all four scope modes", (testIt) => {
  testIt.effect("reuses only the matching CRT frame across ghost ticks and step pulses", () =>
    Effect.gen(function* verifyCrtFrameReuse() {
      const vm = yield* PatchVm
      const target = { width: 768, height: 768 }

      for (const [programId, budgetLimit] of [
        ["maze", 40],
        ["race", 0],
        ["odds", 8],
        ["color", 18],
      ] as const) {
        const run = yield* vm.runPatch({
          programId,
          handler: "branchAll",
          middleware: "budgetCap",
          budgetLimit,
          samples: 24,
          seed: 42,
          singleBias: "low",
        })

        const state: CrtTextureState = {
          resolved: resolvePatch(defaultWiring),
          run,
          budgetLimit,
          hoveredTraceId: null,
          selectedTraceId: null,
          hoveredWork: undefined,
          launchingWork: null,
          failure: null,
          isTouchNarrow: true,
          aspectRatio: 1.6,
          traceScope: true,
          animTimeMs: 0,
        }

        const matches = createCrtFrameMatcher(state, target)
        const dirty = crtGhostRect(state, target.width)
        assert.isNotNull(dirty)

        if (dirty !== null) {
          assert.isAtLeast(dirty.x, 0)
          assert.isAtLeast(dirty.y, 0)
          assert.isAtMost(dirty.x + dirty.w, target.width)
          assert.isAtMost(dirty.y + dirty.h, target.height)
          assert.isBelow(dirty.w * dirty.h, target.width * target.height)

          if (programId === "maze") {
            assert.isBelow(dirty.x + dirty.w, target.width / 2)
            assert.isBelow(dirty.w * dirty.h, (target.width * target.height) / 4)
          }
        }

        const desktop = crtGhostRect({ ...state, isTouchNarrow: false, aspectRatio: 7.58 / 8.81 }, 1280)

        if (programId === "maze") {
          assert.isNotNull(desktop)
          assert.isBelow((desktop?.w ?? 1280) * (desktop?.h ?? 1280), (1280 * 1280) / 2)
        } else {
          assert.isNull(desktop)
        }

        assert.isNull(crtGhostRect({ ...state, hoveredTraceId: 0 }, target.width))
        const upload = createCrtUploadTracker()
        assert.deepStrictEqual(upload(state, false), { dirtyRect: null })
        const tick = { ...state, animTimeMs: 17 }
        assert.isNull(upload(tick, true))
        assert.deepStrictEqual(upload(tick, false), { dirtyRect: dirty })
        assert.isNull(upload(tick, false))
        const later = { ...state, animTimeMs: 2390 }
        assert.isTrue(matches(later, { ...target }), programId)
        assert.notStrictEqual(crtTextureKey(state), crtTextureKey(later))
        assert.isFalse(matches(state, { width: 1280, height: 768 }))
        assert.isFalse(matches(state, { width: 768, height: 1280 }))
        const hold = { ...state, animTimeMs: 3420 }
        const laterHold = { ...hold, animTimeMs: 3550 }
        assert.strictEqual(crtTextureKey(hold) === crtTextureKey(laterHold), programId !== "maze", programId)
        assert.notStrictEqual(crtTextureKey(hold), crtTextureKey({ ...state, animTimeMs: 4200 }))

        if (programId === "odds") {
          assert.notStrictEqual(
            crtTextureKey({ ...hold, aspectRatio: 1 }),
            crtTextureKey({ ...laterHold, aspectRatio: 1 })
          )
        }

        for (const work of works) {
          assert.isFalse(matches({ ...state, hoveredWork: work }, target))
          assert.isFalse(matches({ ...state, launchingWork: { work, phase: "inserting", progress: 0.5 } }, target))
        }

        for (const change of [
          { run: { ...run } },
          { budgetLimit: budgetLimit + 1 },
          { wiring: { orange: "branch-in", cyan: null } as const },
          { resolved: resolvePatch({ orange: "branch-in", cyan: null }) },
          { resolved: resolvePatch({ orange: null, cyan: null }) },
          { selectedTraceId: 2 },
          { hoveredTraceId: 1 },
          { reducedMotion: true },
          { failure: "fault" },
          { traceScope: false },
          { isTouchNarrow: false },
          { aspectRatio: 1.65 },
        ]) {
          assert.isFalse(matches({ ...state, ...change }, target), programId)
          assert.deepStrictEqual(upload({ ...state, ...change }, true), { dirtyRect: null })
          assert.deepStrictEqual(upload(state, true), { dirtyRect: null })
        }

        const paused = yield* vm.runPatch({
          ...run.request,
          handler: "singleRun",
          singleBias: "step",
          stepChoices: [],
        })

        const step = {
          ...state,
          resolved: resolvePatch({ orange: "cap-in", cyan: "single-in" }),
          run: paused,
        }

        const pulse = { ...step, animTimeMs: 55 }
        assert.isFalse(matches(step, target))
        assert.isTrue(createCrtFrameMatcher(step, target)(pulse, target))
        assert.strictEqual(crtTextureKey(step), crtTextureKey({ ...step, animTimeMs: 54 }))
        assert.strictEqual(crtTextureKey(step) === crtTextureKey(pulse), programId === "odds", programId)
      }
    })
  )

  testIt.effect("picks traces accurately in maze vector map, race interleaving, and odds histogram modes", () =>
    Effect.gen(function* verifyAllModePicking() {
      const vm = yield* PatchVm

      const desktopAspect =
        (LandscapeLayout.crtGlassRect.x1 - LandscapeLayout.crtGlassRect.x0) /
        (LandscapeLayout.crtGlassRect.y1 - LandscapeLayout.crtGlassRect.y0)

      const mobileAspect =
        (PortraitLayout.crtGlassRect.x1 - PortraitLayout.crtGlassRect.x0) /
        (PortraitLayout.crtGlassRect.y1 - PortraitLayout.crtGlassRect.y0)

      const mazeRun = yield* vm.runPatch({
        programId: "maze",
        handler: "branchAll",
        middleware: "budgetCap",
        budgetLimit: 40,
        samples: 24,
        seed: 42,
        singleBias: "low",
      })

      const mazeHitDesktop = pickCrtTraceAtUv(0.42, 0.25, mazeRun, 40, desktopAspect)
      const mazeHitCapsule = pickCrtTraceAtUv(0.14, 0.78, mazeRun, 40, desktopAspect)
      const mazeHitMobile = pickCrtTraceAtUv(0.55, 0.35, mazeRun, 40, mobileAspect)
      assert.isNotNull(mazeHitDesktop)
      assert.isNotNull(mazeHitCapsule)
      assert.isNotNull(mazeHitMobile)

      const raceRun = yield* vm.runPatch({
        programId: "race",
        handler: "branchAll",
        middleware: "budgetCap",
        budgetLimit: 0,
        samples: 24,
        seed: 42,
        singleBias: "low",
      })

      const raceCap0 = pickCrtTraceAtUv(0.1, 0.72, raceRun, 0, desktopAspect)
      const raceCap1 = pickCrtTraceAtUv(0.28, 0.72, raceRun, 0, desktopAspect)
      const raceMobileCap = pickCrtTraceAtUv(0.1, 0.74, raceRun, 0, mobileAspect)
      assert.isNotNull(raceCap0)
      assert.isNotNull(raceCap1)
      assert.notStrictEqual(raceCap0, raceCap1)
      assert.isNotNull(raceMobileCap)

      const oddsRun = yield* vm.runPatch({
        programId: "odds",
        handler: "branchAll",
        middleware: "budgetCap",
        budgetLimit: 8,
        samples: 24,
        seed: 42,
        singleBias: "low",
      })

      const oddsPillHit = pickCrtTraceAtUv(0.12, 0.76, oddsRun, 8, desktopAspect)
      const oddsWinBarHit = pickCrtTraceAtUv(0.91, 0.56, oddsRun, 8, desktopAspect)
      const oddsMobileHit = pickCrtTraceAtUv(0.16, 0.62, oddsRun, 8, mobileAspect)
      assert.isNotNull(oddsPillHit)
      assert.isNotNull(oddsWinBarHit)
      assert.isNotNull(oddsMobileHit)

      const mazeDeadRun = yield* vm.runPatch({
        programId: "maze",
        handler: "singleRun",
        middleware: "none",
        budgetLimit: 40,
        samples: 24,
        seed: 42,
        singleBias: "high",
      })

      const [deadTrace] = mazeDeadRun.result.traces
      assert.isDefined(deadTrace)

      if (deadTrace !== undefined) {
        const detail = traceBottomDetails(mazeDeadRun, deadTrace, 40)
        assert.include(detail.text, "trapped at D1 · 36⚡ left")
      }

      const oddsNoCap = yield* vm.runPatch({
        programId: "odds",
        handler: "branchAll",
        middleware: "none",
        budgetLimit: 8,
        samples: 24,
        seed: 42,
        singleBias: "low",
      })

      const oddsKoBarHit = pickCrtTraceAtUv(0.13, 0.56, oddsNoCap, 8, desktopAspect)
      assert.isNotNull(oddsKoBarHit)

      const missTrace = oddsNoCap.result.traces.find((t) => t.rolls?.[0] === 7)
      assert.isDefined(missTrace)

      if (missTrace !== undefined) {
        const detail = traceBottomDetails(oddsNoCap, missTrace, 8)
        assert.strictEqual(detail.tag, "ALIVE · 2 HP")
        assert.notInclude(detail.tag, "KO")
      }

      const colorRun = yield* vm.runPatch({
        programId: "color",
        handler: "branchAll",
        middleware: "budgetCap",
        budgetLimit: 18,
        samples: 24,
        seed: 42,
        singleBias: "low",
      })

      const colorPillDesktop = pickCrtTraceAtUv(0.12, 0.76, colorRun, 18, desktopAspect)
      const colorPillMobile = pickCrtTraceAtUv(0.68, 0.5, colorRun, 18, mobileAspect)
      assert.isNotNull(colorPillDesktop)
      assert.isNotNull(colorPillMobile)

      const colorClash = colorRun.result.traces.find((t) => t.log[0] === "b!=R1")
      assert.isDefined(colorClash)

      if (colorClash !== undefined) {
        const detail = traceBottomDetails(colorRun, colorClash, 18)
        assert.strictEqual(detail.tag, "CLASH @ b-a")
      }
    })
  )

  testIt.effect("hit-tests all 64 distinct cells across all four programs in 64x Monte Carlo matrix mode", () =>
    Effect.gen(function* verifySixtyFourCellMatrixHitTesting() {
      const vm = yield* PatchVm

      const desktopAspect =
        (LandscapeLayout.crtGlassRect.x1 - LandscapeLayout.crtGlassRect.x0) /
        (LandscapeLayout.crtGlassRect.y1 - LandscapeLayout.crtGlassRect.y0)

      for (const [programId, budgetLimit, vMin, vMax] of [
        ["maze", 40, 0.74, 0.92],
        ["race", 0, 0.61, 0.9],
        ["odds", 8, 0.68, 0.92],
        ["color", 18, 0.68, 0.92],
      ] as const) {
        const run = yield* vm.runPatch({
          programId,
          handler: "monteCarlo",
          middleware: "budgetCap",
          budgetLimit,
          samples: 64,
          seed: 42,
          singleBias: "low",
        })

        assert.strictEqual(run.result.traces.length, 64, programId)
        const hits = new Set<number>()

        for (let row = 0; row < 24; row += 1) {
          const v = vMin + ((row + 0.5) / 24) * (vMax - vMin)

          for (let col = 0; col < 64; col += 1) {
            const u = 0.048 + ((col + 0.5) / 64) * 0.904
            const id = pickCrtTraceAtUv(u, v, run, budgetLimit, desktopAspect)

            if (id !== null) {
              hits.add(id)
            }
          }
        }

        assert.strictEqual(hits.size, 64, `${programId} matrix should hit-test all 64 traces, got ${hits.size}`)
      }
    })
  )
})

describe("Live CRT preview, zoom, reverse zoom, and cartridge eject state machine", () => {
  const [forkcheck] = works

  it("progresses through inserting, booting, crt-live reveal, zooming-in, fullscreen, zooming-out, and ejecting", () => {
    assert.isDefined(forkcheck)

    if (forkcheck === undefined) {
      return
    }

    let now = 100
    const initialSession = createLiveCrtSession(forkcheck, now, false)
    assert.strictEqual(initialSession.phase, "inserting")

    const insertMidPose = liveCrtScenePose(initialSession, now + LiveCrtInsertMs * 0.7)
    assert.isAbove(insertMidPose.expandProgress, 0)
    assert.isBelow(insertMidPose.expandProgress, 0.12)

    now += LiveCrtInsertMs
    const toBoot = advanceLiveCrtSession(initialSession, now)
    assert.strictEqual(toBoot.enteredPhase, "booting")
    assert.isNotNull(toBoot.session)

    if (toBoot.session === null) {
      return
    }

    const { session: bootSession } = toBoot
    const bootPose = liveCrtScenePose(bootSession, now + LiveCrtBootMinMs * 0.5)
    assert.isAbove(bootPose.expandProgress, insertMidPose.expandProgress)
    assert.isBelow(bootPose.expandProgress, 0.22)

    const waitingIframe = advanceLiveCrtSession(bootSession, now + LiveCrtBootMinMs)
    assert.isNull(waitingIframe.enteredPhase)
    assert.strictEqual(waitingIframe.session?.phase, "booting")

    const readyBoot = markLiveCrtIframeReady(bootSession)
    now += LiveCrtBootMinMs
    const toReveal = advanceLiveCrtSession(readyBoot, now)
    assert.strictEqual(toReveal.enteredPhase, "crt-live")

    if (toReveal.session === null) {
      return
    }

    const { session: revealSession } = toReveal

    const warmupVisuals = computeLiveCrtVisuals(
      revealSession,
      now + 20,
      { left: 520, top: 84, width: 410, height: 472 },
      1440,
      900
    )

    assert.isAbove(warmupVisuals.phosphorWarmup, 0.4)
    assert.isAbove(warmupVisuals.crtOpticsStrength, 0.9)
    assert.notStrictEqual(warmupVisuals.viewportFilter, "none")

    const revealVisuals = computeLiveCrtVisuals(
      revealSession,
      now + LiveCrtRevealHoldMs * 0.5,
      { left: 520, top: 84, width: 410, height: 472 },
      1440,
      900
    )

    assert.strictEqual(revealVisuals.portalOpacity, 1)
    assert.strictEqual(revealVisuals.phosphorWarmup, 0)
    assert.isAbove(revealVisuals.crtOpticsStrength, 0.9)
    assert.isAbove(revealVisuals.opticsOpacity, 0.9)
    assert.isAbove(revealVisuals.zoomProgress, bootPose.expandProgress)
    assert.isBelow(revealVisuals.zoomProgress, 0.45)
    assert.isFalse(revealVisuals.interactive)
    assert.isFalse(revealVisuals.showEjectPill)

    now += LiveCrtRevealHoldMs
    const toZoomIn = advanceLiveCrtSession(revealSession, now)
    assert.strictEqual(toZoomIn.enteredPhase, "zooming-in")

    if (toZoomIn.session === null) {
      return
    }

    const { session: zoomInSession } = toZoomIn

    let prevZoom = revealVisuals.zoomProgress

    for (const frac of [0.1, 0.3, 0.5, 0.75, 1]) {
      const sample = computeLiveCrtVisuals(
        zoomInSession,
        now + LiveCrtZoomInMs * frac,
        { left: 520, top: 84, width: 410, height: 472 },
        1440,
        900
      )

      assert.isAbove(sample.zoomProgress, prevZoom)
      prevZoom = sample.zoomProgress
    }

    const midZoom = computeLiveCrtVisuals(
      zoomInSession,
      now + LiveCrtZoomInMs * 0.5,
      { left: 520, top: 84, width: 410, height: 472 },
      1440,
      900
    )

    assert.isAbove(midZoom.zoomProgress, 0.7)
    assert.isBelow(midZoom.zoomProgress, 0.9)
    assert.isAbove(midZoom.crtOpticsStrength, 0.15)
    assert.isBelow(midZoom.crtOpticsStrength, 0.9)

    now += LiveCrtZoomInMs
    const toFullscreen = advanceLiveCrtSession(zoomInSession, now)
    assert.strictEqual(toFullscreen.enteredPhase, "fullscreen")

    if (toFullscreen.session === null) {
      return
    }

    const { session: fullSession } = toFullscreen

    const fullVisuals = computeLiveCrtVisuals(
      fullSession,
      now + 100,
      { left: 520, top: 84, width: 410, height: 472 },
      1440,
      900
    )

    assert.strictEqual(fullVisuals.clipPath, "none")
    assert.strictEqual(fullVisuals.viewportTransform, "none")
    assert.strictEqual(fullVisuals.viewportFilter, "none")
    assert.strictEqual(fullVisuals.opticsOpacity, 0)
    assert.strictEqual(fullVisuals.crtOpticsStrength, 0)
    assert.strictEqual(fullVisuals.phosphorWarmup, 0)
    assert.isTrue(fullVisuals.interactive)
    assert.isTrue(fullVisuals.showEjectPill)

    now += 200
    const returning = requestLiveCrtReturn(fullSession, now)
    assert.isNotNull(returning)
    assert.strictEqual(returning?.phase, "zooming-out")

    if (returning === null) {
      return
    }

    const zoomOutPose = liveCrtScenePose(returning, now + 100)
    assert.isFalse(zoomOutPose.showCrtBoot)
    assert.isTrue(zoomOutPose.ejecting)
    assert.strictEqual(zoomOutPose.insertProgress, 1)
    assert.strictEqual(zoomOutPose.lockInProgress, 1)
    assert.isAbove(zoomOutPose.expandProgress, 0.9)
    assert.strictEqual(zoomOutPose.phase, "expanding")

    const zoomOutMid = computeLiveCrtVisuals(
      returning,
      now + LiveCrtZoomOutMs * 0.5,
      { left: 520, top: 84, width: 410, height: 472 },
      1440,
      900
    )

    const zoomOutMidPose = liveCrtScenePose(returning, now + LiveCrtZoomOutMs * 0.5)
    assert.isAbove(zoomOutMid.zoomProgress, 0.55)
    assert.isBelow(zoomOutMid.zoomProgress, 0.8)
    assert.approximately(zoomOutMidPose.expandProgress, zoomOutMid.zoomProgress, 0.001)
    assert.isAbove(zoomOutMid.crtOpticsStrength, 0.6)

    const zoomOutTailPose = liveCrtScenePose(returning, now + LiveCrtZoomOutMs + LiveCrtFadeOutMs * 0.6)
    assert.strictEqual(zoomOutTailPose.insertProgress, 1)
    assert.isAbove(zoomOutTailPose.expandProgress, 0)
    assert.isBelow(zoomOutTailPose.expandProgress, 0.12)

    now += LiveCrtZoomOutMs + LiveCrtFadeOutMs
    const toEject = advanceLiveCrtSession(returning, now)
    assert.strictEqual(toEject.enteredPhase, "ejecting")
    assert.isTrue(toEject.shouldUnmountIframe)

    if (toEject.session === null) {
      return
    }

    const ejectMidPose = liveCrtScenePose(toEject.session, now + LiveCrtEjectMs * 0.5)
    assert.isAbove(ejectMidPose.insertProgress, 0.5)
    assert.isBelow(ejectMidPose.insertProgress, 0.75)
    assert.isFalse(ejectMidPose.showCrtBoot)
    assert.isBelow(liveCrtScenePose(toEject.session, now + 1).insertProgress, 1)

    const toIdle = advanceLiveCrtSession(toEject.session, now + LiveCrtEjectMs)
    assert.isNull(toIdle.session)
    assert.strictEqual(toIdle.enteredPhase, "idle")
    assert.strictEqual(LiveCrtWarmupMs, 120)
  })

  it("falls back gracefully on slow iframe loads, respects reduced motion, and matches same-origin gallery links", () => {
    assert.isDefined(forkcheck)

    if (forkcheck === undefined) {
      return
    }

    const slowBoot = advanceLiveCrtSession(createLiveCrtSession(forkcheck, 0, false), LiveCrtInsertMs).session
    assert.isNotNull(slowBoot)

    if (slowBoot !== null) {
      const fallbackReveal = advanceLiveCrtSession(slowBoot, LiveCrtBootFallbackMs)
      assert.strictEqual(fallbackReveal.enteredPhase, "crt-live")
    }

    const reduced = createLiveCrtSession(forkcheck, 0, true)
    assert.strictEqual(reduced.phase, "fullscreen")
    assert.isNull(requestLiveCrtReturn(reduced, 50))

    const mobileVisuals = computeLiveCrtVisuals(
      { ...createLiveCrtSession(forkcheck, 0, false), phase: "crt-live", phaseStartedAtMs: 0 },
      200,
      { left: 26, top: 88, width: 338, height: 212 },
      390,
      844
    )

    assert.strictEqual(mobileVisuals.portalOpacity, 1)
    assert.isTrue(mobileVisuals.clipPath.startsWith("inset("))
    assert.isTrue(mobileVisuals.viewportTransform.includes("scale("))

    assert.isTrue(isGalleryRootHref("/", "http://127.0.0.1:4748"))
    assert.isTrue(isGalleryRootHref("/index.html", "http://127.0.0.1:4748"))
    assert.isTrue(isGalleryRootHref("http://127.0.0.1:4748/", "http://127.0.0.1:4748"))
    assert.isFalse(isGalleryRootHref("/forkcheck/web/", "http://127.0.0.1:4748"))
    assert.isFalse(isGalleryRootHref("https://github.com/sbking/forkscript", "http://127.0.0.1:4748"))
  })

  it("contain-fits the live app inside CRT glass without cropping and plans popstate-clean history return", () => {
    assert.isDefined(forkcheck)

    if (forkcheck === undefined) {
      return
    }

    const liveSession = {
      ...createLiveCrtSession(forkcheck, 0, false),
      phase: "crt-live" as const,
      phaseStartedAtMs: 0,
    }

    const desktopRect = { left: 540, top: 90, width: 440, height: 520 }
    const desktopVis = computeLiveCrtVisuals(liveSession, 200, desktopRect, 1440, 900)
    const desktopScaleMatch = /scale\((?<scale>[\d.]+)\)/u.exec(desktopVis.viewportTransform)
    const desktopScale = Number(desktopScaleMatch?.groups?.scale ?? "0")
    assert.approximately(desktopScale, desktopRect.width / 1440, 0.002)
    assert.isAtMost(1440 * desktopScale, desktopRect.width + 0.5)
    assert.isAtMost(900 * desktopScale, desktopRect.height + 0.5)

    const mobileRect = { left: 26, top: 88, width: 338, height: 212 }
    const mobileVis = computeLiveCrtVisuals(liveSession, 200, mobileRect, 390, 844)
    const mobileScaleMatch = /scale\((?<scale>[\d.]+)\)/u.exec(mobileVis.viewportTransform)
    const mobileScale = Number(mobileScaleMatch?.groups?.scale ?? "0")
    const mobileContentH = 844 - LiveCrtTopBarMobilePx
    assert.approximately(mobileScale, mobileRect.height / mobileContentH, 0.002)
    assert.isAtMost(390 * mobileScale, mobileRect.width + 0.5)
    assert.isAtMost(mobileContentH * mobileScale, mobileRect.height + 0.5)

    assert.strictEqual(liveCrtTopBarPx(1280), LiveCrtTopBarDesktopPx)
    assert.strictEqual(liveCrtTopBarPx(1440), LiveCrtTopBarDesktopPx)
    assert.strictEqual(liveCrtTopBarPx(390), LiveCrtTopBarMobilePx)

    const deskFull = computeLiveCrtVisuals({ ...createLiveCrtSession(forkcheck, 0, true) }, 0, desktopRect, 1280, 800)
    assert.deepStrictEqual(deskFull.viewportRect, {
      left: 0,
      top: LiveCrtTopBarDesktopPx,
      width: 1280,
      height: 800 - LiveCrtTopBarDesktopPx,
    })
    assert.strictEqual(deskFull.bezelOpacity, 1)
    assert.strictEqual(deskFull.viewportTransform, "none")

    const mobReduced = computeLiveCrtVisuals({ ...createLiveCrtSession(forkcheck, 0, true) }, 0, mobileRect, 390, 844)
    assert.deepStrictEqual(mobReduced.viewportRect, {
      left: 0,
      top: LiveCrtTopBarMobilePx,
      width: 390,
      height: 844 - LiveCrtTopBarMobilePx,
    })
    assert.strictEqual(mobReduced.bezelOpacity, 1)
    assert.strictEqual(mobReduced.viewportTransform, "none")
    assert.isTrue(mobReduced.interactive)
    assert.isTrue(mobReduced.showEjectPill)

    const zoomEnd = computeLiveCrtVisuals(
      { ...createLiveCrtSession(forkcheck, 0, false), phase: "zooming-in", phaseStartedAtMs: 0 },
      LiveCrtZoomInMs,
      desktopRect,
      1280,
      800
    )

    assert.strictEqual(zoomEnd.clipPath, `inset(${LiveCrtTopBarDesktopPx}.0px 0.0px 0.0px 0.0px round 0px)`)
    assert.strictEqual(zoomEnd.viewportTransform, "translate3d(0.0px, 0.0px, 0) scale(1.0000)")
    assert.strictEqual(zoomEnd.bezelOpacity, 1)
    assert.isFalse(zoomEnd.showEjectPill)
    assert.isFalse(zoomEnd.interactive)

    const rig = createCameraRig(LandscapeLayout)
    const baseCam = computeCameraMatrices(rig, 1440, 900, LandscapeLayout, 1, 0)
    const zoomedCam = computeCameraMatrices(rig, 1440, 900, LandscapeLayout, 1, 1)
    assert.isBelow(zoomedCam.eye.z, baseCam.eye.z * 0.5)

    assert.strictEqual(
      planLiveCrtHistoryReturn({
        fromPopstate: false,
        pushedHistory: true,
        sessionWorkId: "forkcheck",
        currentHistoryWorkId: "forkcheck",
        pathname: "/forkcheck/web/",
      }),
      "back"
    )
    assert.strictEqual(
      planLiveCrtHistoryReturn({
        fromPopstate: true,
        pushedHistory: true,
        sessionWorkId: "forkcheck",
        currentHistoryWorkId: null,
        pathname: "/",
      }),
      "none"
    )
    assert.strictEqual(
      planLiveCrtHistoryReturn({
        fromPopstate: false,
        pushedHistory: true,
        sessionWorkId: "forkcheck",
        currentHistoryWorkId: null,
        pathname: "/forkcheck/web/",
      }),
      "replace"
    )
    assert.strictEqual(
      planLiveCrtHistoryReturn({
        fromPopstate: false,
        pushedHistory: false,
        sessionWorkId: "forkcheck",
        currentHistoryWorkId: null,
        pathname: "/",
      }),
      "none"
    )
  })

  it("restores root URL and gallery title even when iframe-internal navigation leaves pathname stuck after back()", () => {
    const defaultTitle = "ForkScript — Fork running code mid-loop"
    let pathname = "/forkdeck/"
    let title = "ForkDeck · ForkScript"
    let replaceCount = 0

    const stuckReplaced = reconcileGalleryHistoryAfterReturn({
      pathname,
      defaultTitle,
      setTitle: (next) => {
        title = next
      },
      replaceRoot: () => {
        replaceCount += 1
        pathname = "/"
      },
    })

    assert.isTrue(stuckReplaced)
    assert.strictEqual(pathname, "/")
    assert.strictEqual(title, defaultTitle)
    assert.strictEqual(replaceCount, 1)

    let cleanTitle = "ForkDeck · ForkScript"
    let cleanReplaceCount = 0

    const alreadyRootReplaced = reconcileGalleryHistoryAfterReturn({
      pathname: "/",
      defaultTitle,
      setTitle: (next) => {
        cleanTitle = next
      },
      replaceRoot: () => {
        cleanReplaceCount += 1
      },
    })

    assert.isFalse(alreadyRootReplaced)
    assert.strictEqual(cleanTitle, defaultTitle)
    assert.strictEqual(cleanReplaceCount, 0)
  })
})

const postitLinkHrefsOf = (noteIndex: number): readonly string[] => {
  const hrefs: string[] = []

  for (const zone of getPostitHitZones(noteIndex)) {
    if (zone.kind === "link" && zone.href !== undefined) {
      hrefs.push(zone.href)
    }
  }

  return hrefs
}

describe("Direct on-cabinet sticky-note hit zones and peel affordances", () => {
  it("exposes non-overlapping UV hit zones for copy actions, all 6 external links, and peel corners across all 3 pages", () => {
    assert.strictEqual(PostitNoteCount, 3)

    for (let idx = 0; idx < PostitNoteCount; idx += 1) {
      const zones = getPostitHitZones(idx)
      const peelZones = zones.filter((zone) => zone.kind === "peel")
      assert.lengthOf(peelZones, 1)
      assert.strictEqual(peelZones[0]?.id, "peel")
      assert.isAbove(zones.length, 1)

      for (const zone of zones) {
        assert.isAtLeast(zone.u0, 0)
        assert.isAtMost(zone.u1, 1)
        assert.isAbove(zone.u1 - zone.u0, zone.kind === "link" ? 0.2 : 0.3)
        assert.isAtLeast(zone.v0, 0)
        assert.isAtMost(zone.v1, 1)
        assert.isAbove(zone.v1 - zone.v0, 0.09)
        assert.isAbove(postitActionLabel(zone).length, 0)
      }

      for (let i = 0; i < zones.length; i += 1) {
        const a = zones[i]

        if (a === undefined) {
          continue
        }

        for (let j = i + 1; j < zones.length; j += 1) {
          const b = zones[j]

          if (b === undefined) {
            continue
          }

          const overlapU = Math.min(a.u1, b.u1) - Math.max(a.u0, b.u0)
          const overlapV = Math.min(a.v1, b.v1) - Math.max(a.v0, b.v0)
          assert.isFalse(overlapU > 0 && overlapV > 0, `${a.id} overlaps ${b.id} on page ${idx}`)
        }
      }
    }

    assert.deepStrictEqual(
      getPostitHitZones(0).map((zone) => zone.id),
      ["copy-npm", "copy-cargo", "link-github", "link-npm", "link-crates", "link-author", "peel"]
    )
    assert.deepStrictEqual(postitLinkHrefsOf(0), [
      "https://github.com/sbking/forkscript",
      "https://www.npmjs.com/package/forkscript",
      "https://crates.io/crates/forkscript",
      "https://x.com/sbkingio",
    ])
    assert.deepStrictEqual(postitLinkHrefsOf(1), [
      "https://github.com/sbking/forkscript/blob/main/interpreter-support.md",
    ])
    assert.deepStrictEqual(postitLinkHrefsOf(2), ["https://github.com/anomalyco/psychoscript"])
  })
})

const simulateFoleyContacts = (work: (typeof works)[number], frameMs: number) => {
  let session: LiveCrtSession | null = markLiveCrtIframeReady(createLiveCrtSession(work, 0, false))
  let previousInsert = 0
  const contacts: { readonly cue: string; readonly t: number; readonly insert: number; readonly before: number }[] = []

  for (let t = frameMs; t <= 9000 && session !== null; t += frameMs) {
    if (session.phase === "fullscreen" && t > 2600) {
      session = requestLiveCrtReturn(session, t) ?? session
    }

    const stepped = advanceLiveCrtSession(session, t)
    const cue = liveCrtFoleyCueOf(session.phase, stepped.enteredPhase)
    const next = stepped.session
    const insert = next === null ? 0 : liveCrtScenePose(next, t).insertProgress

    if (cue !== null) {
      contacts.push({ cue, t, insert, before: previousInsert })
    }

    previousInsert = insert
    session = next
  }

  return contacts
}

const paperFacingOf = (lift: number, peel: number) => {
  const sheet = createMeshBuilder()
  addPaperSheet(sheet, 0, lift, peel, false)
  const mesh = sheet.build()
  let deepest = 1
  let back = 0

  for (let i = 0; i < mesh.vertexCount; i += 1) {
    const o = i * VertexStrideFloats
    const facing = (mesh.vertices[o + 4] ?? 0) * ApronSin + (mesh.vertices[o + 5] ?? 0) * ApronCos
    deepest = Math.min(deepest, facing)
    back += facing < 0 ? 1 : 0
  }

  return { foldDeg: (Math.acos(Math.max(-1, deepest)) * 180) / Math.PI, back: back / mesh.vertexCount }
}

const paperHeightAt = (u: number, v: number, lift: number, peel: number) => {
  const p = paperPoint(u, v, 0, lift, peel)

  return (p.z - noteMountZ(p.y)) / ApronCos
}

describe("Continuous cartridge flight, camera dolly, and event-locked foley", () => {
  const [forkcheck] = works

  const zoomHandoffs = (readyAtMs: number | null, frameMs: number, returnAtMs: number | null) => {
    const handoffs: { readonly from: LiveCrtSession; readonly to: LiveCrtSession; readonly at: number }[] = []

    if (forkcheck === undefined) {
      return handoffs
    }

    let session: LiveCrtSession | null = createLiveCrtSession(forkcheck, 0, false)

    for (let t = frameMs; t <= 8000 && session !== null; t += frameMs) {
      if (readyAtMs !== null && t >= readyAtMs) {
        session = markLiveCrtIframeReady(session)
      }

      if (returnAtMs !== null && t >= returnAtMs && session.phase !== "zooming-out" && session.phase !== "ejecting") {
        const returned = requestLiveCrtReturn(session, t)

        if (returned !== null && returned !== session) {
          handoffs.push({ from: session, to: returned, at: t })
          session = returned
        }
      }

      const advanced: LiveCrtSession | null = advanceLiveCrtSession(session, t).session

      if (advanced !== null && advanced.phase !== session.phase) {
        handoffs.push({ from: session, to: advanced, at: advanced.phaseStartedAtMs })
      }

      session = advanced
    }

    return handoffs
  }

  it("keeps CRT zoom position and velocity continuous (C1) across every phase handoff, early or late iframe", () => {
    let checked = 0
    const phasesSeen = new Set<string>()

    for (const readyAtMs of [0, LiveCrtInsertMs + 600, null]) {
      for (const frameMs of [1000 / 60, 7, 1000 / 144]) {
        for (const returnAtMs of [null, 420, 790, 1450, 2150, 3400]) {
          for (const { from, to, at } of zoomHandoffs(readyAtMs, frameMs, returnAtMs)) {
            const fromZoom = currentZoomProgressOf(from, at)
            const toZoom = currentZoomProgressOf(to, at)
            const fromVel = currentZoomVelocityOf(from, at)
            const toVel = (currentZoomProgressOf(to, at + 0.5) - toZoom) / 0.5
            phasesSeen.add(`${from.phase}>${to.phase}`)
            assert.approximately(toZoom, fromZoom, 1e-9, `${from.phase}>${to.phase}`)

            assert.approximately(toVel, fromVel, 1.2e-5, `${from.phase}>${to.phase} velocity`)

            checked += 1
          }
        }
      }
    }

    for (const edge of [
      "inserting>booting",
      "booting>crt-live",
      "crt-live>zooming-in",
      "zooming-in>fullscreen",
      "fullscreen>zooming-out",
      "zooming-out>ejecting",
      "crt-live>zooming-out",
      "zooming-in>zooming-out",
      "inserting>ejecting",
      "booting>ejecting",
    ]) {
      assert.isTrue(phasesSeen.has(edge), edge)
    }

    assert.isAbove(checked, 100)
  })

  it("dollies the camera monotonically from rack framing into the CRT with no pull-back", () => {
    for (const layout of [LandscapeLayout, PortraitLayout]) {
      const [width, height] = layout.mode === "landscape" ? [1440, 900] : [390, 844]
      const rig = createCameraRig(layout)
      const glass = layout.crtGlassRect
      let previousEyeZ = Infinity
      let previousWidth = 0
      let previousAim = -1
      let previousDolly = -1

      for (let i = 0; i <= 400; i += 1) {
        const zoom = i / 400
        const { eye, viewProjGl } = computeCameraMatrices(rig, width, height, layout, 1, zoom)
        assert.deepEqual(eye, computeCameraMatrices(rig, width, height, layout, 0, zoom).eye)
        const left = projectWorldPoint(viewProjGl, vec3(glass.x0, (glass.y0 + glass.y1) / 2, 0), width, height)
        const right = projectWorldPoint(viewProjGl, vec3(glass.x1, (glass.y0 + glass.y1) / 2, 0), width, height)
        const glassWidth = right.x - left.x
        const { aim, dolly } = cameraDollyOf(zoom)
        assert.isAtMost(eye.z, previousEyeZ + 1e-9)
        assert.isAtLeast(glassWidth, previousWidth * (1 - 2e-4))
        assert.isAtLeast(aim, previousAim)
        assert.isAtLeast(dolly, previousDolly)
        previousEyeZ = eye.z
        previousWidth = glassWidth
        previousAim = aim
        previousDolly = dolly
      }

      assert.deepEqual(cameraDollyOf(1), { aim: 1, dolly: 1 })
      assert.deepEqual(cameraDollyOf(0), { aim: 0, dolly: 0 })
    }
  })

  it("fires seat, CRT bloom, eject pop, and cubby rest cues on the exact frame of each physical contact", () => {
    assert.isDefined(forkcheck)

    if (forkcheck === undefined) {
      return
    }

    assert.strictEqual(liveCrtFoleyCueOf("inserting", "booting"), "cartridge-seat")
    assert.strictEqual(liveCrtFoleyCueOf("booting", "crt-live"), "crt-power-on")
    assert.strictEqual(liveCrtFoleyCueOf("zooming-out", "ejecting"), "cartridge-eject")
    assert.strictEqual(liveCrtFoleyCueOf("booting", "ejecting"), "cartridge-eject")
    assert.strictEqual(liveCrtFoleyCueOf("inserting", "ejecting"), "cartridge-release")
    assert.strictEqual(liveCrtFoleyCueOf("ejecting", "idle"), "cartridge-rest")
    assert.isNull(liveCrtFoleyCueOf("crt-live", "zooming-in"))
    assert.isNull(liveCrtFoleyCueOf("zooming-in", "fullscreen"))
    assert.isNull(liveCrtFoleyCueOf("crt-live", null))

    for (const frameMs of [1000 / 60, 1000 / 144, 11]) {
      const contacts = simulateFoleyContacts(forkcheck, frameMs)

      assert.deepEqual(
        contacts.map((contact) => contact.cue),
        ["cartridge-seat", "crt-power-on", "cartridge-eject", "cartridge-rest"]
      )
      const [seat, , pop, rest] = contacts
      assert.strictEqual(seat?.insert, 1)
      assert.isBelow(seat?.before ?? 1, 1)
      assert.isAtMost(pop?.insert ?? 2, 1)
      assert.isAbove(pop?.insert ?? 0, 0.995)
      assert.strictEqual(pop?.before, 1)
      assert.strictEqual(rest?.insert, 0)
      assert.isAbove(rest?.before ?? 0, 0)
      assert.approximately(seat?.t ?? 0, LiveCrtInsertMs + frameMs / 2, frameMs / 2 + 1e-6)
    }

    assert.isAtMost(CartridgeSeatLeadSec, 0.025)
    const [cart] = LandscapeLayout.cartridges
    assert.isDefined(cart)

    if (cart !== undefined) {
      const rise = (ms: number) => cartridgeFlightPose(cart, 1, 1, ms, LandscapeLayout).overrideCenter.y
      let landing = 0

      for (let ms = 5; ms < 200; ms += 0.25) {
        if (rise(ms) < rise(ms - 0.25) && rise(ms) < rise(ms + 0.25)) {
          landing = ms
          break
        }
      }

      assert.approximately(landing / 1000, CartridgeSeatReboundSec, 0.004)
    }
  })

  it("plans a layered, seed-varied Post-it peel foley locked to the peel animation windows", () => {
    const plans = [1, 2, 3].map((seed) => planPaperPeelFoley(seed))

    for (const plan of plans) {
      assert.approximately(plan.catchSec, 0.064, 0.003)
      assert.strictEqual(paperReleaseOf(plan.releaseSec / 0.6 - 0.04), 0)
      assert.isAbove(paperReleaseOf(plan.releaseSec / 0.6 + 0.04), 0)
      assert.isAtMost(plan.whooshEndSec, 0.6)
      assert.isAtLeast(plan.grains.length, 34)
      const times = plan.grains.map((grain) => grain.atSec)
      const gaps = times.slice(1).map((t, i) => t - (times[i] ?? 0))
      const half = Math.floor(gaps.length / 2)
      const early = gaps.slice(0, half).reduce((sum, gap) => sum + gap, 0) / half
      const late = gaps.slice(half).reduce((sum, gap) => sum + gap, 0) / (gaps.length - half)
      assert.isBelow(late, early)

      for (const grain of plan.grains) {
        assert.isAtLeast(grain.atSec, plan.catchSec - 1e-9)
        assert.isAtMost(grain.atSec, plan.glideEndSec + 1e-9)
        assert.isAtLeast(grain.hz, 1800)
        assert.isAtMost(grain.hz, 5500)
      }
    }

    assert.notDeepEqual(plans[0], plans[1])
    assert.notDeepEqual(plans[1], plans[2])
    assert.notStrictEqual(plans[0]?.rate, plans[1]?.rate)

    const synth = createAudioSynth()
    synth.playCartridgeRelease(4)
    synth.playCartridgeSlot()
    synth.playCartridgeSeat()
    synth.playCrtPowerOn()
    synth.playCartridgeEject()
    synth.playCartridgeRest(-2)
    synth.playPaperPeel()
    synth.playPaperHoverRustle()
    synth.playPaperTap()
    synth.dispose()
    synth.playPaperPeel()
  })

  it("curls the 24x32 Post-it corner past 115 degrees on hover and rolls a true 170+ degree two-sided peel", () => {
    const mb = createMeshBuilder()
    addPaperSheet(mb, 0, 0, 0, false)
    const rest = mb.build()
    assert.strictEqual(PaperSheetColumns, 24)
    assert.strictEqual(PaperSheetRows, 32)
    assert.strictEqual(rest.vertexCount, (PaperSheetColumns + 1) * (PaperSheetRows + 1))

    const height = paperHeightAt
    const restHeight = height(0.5, 0.5, 0, 0)

    for (const [u, v] of [
      [0.05, 0.05],
      [0.5, 0.5],
      [0.93, 0.5],
      [0.5, 0.95],
    ] as const) {
      assert.approximately(height(u, v, 0, 0), restHeight, 1e-9)
    }

    assert.isAbove(height(1, 1, 0, 0) - restHeight, 0.03)
    assert.isBelow(height(1, 1, 0, 0) - restHeight, 0.09)

    assert.strictEqual(paperFacingOf(0, 0).back, 0)
    const hover = paperFacingOf(1, 0)
    assert.isAbove(hover.foldDeg, 115)
    assert.isBelow(hover.foldDeg, 140)
    assert.isAbove(hover.back, 0.02)
    assert.isAbove(paperPoseOf(0, 1, 0).thetaMax, 2.15)
    assert.isBelow(paperPoseOf(0, 1, 0).thetaMax, 2.35)
    const hoverCorner = paperPoint(1, 1, 0, 1, 0)
    const restCorner = paperPoint(1, 1, 0, 0, 0)
    assert.isBelow(hoverCorner.x, restCorner.x - 0.3)
    assert.isAbove(hoverCorner.y, restCorner.y + 0.3)
    assert.approximately(height(0.3, 0.3, 1, 0), restHeight, 1e-9)

    const peakTheta = Math.max(...Array.from({ length: 61 }, (_, i) => paperPoseOf(0, 1, i / 100).thetaMax))
    assert.isAbove(peakTheta, 2.95)
    assert.isBelow(peakTheta, Math.PI)
    assert.isAbove(paperFacingOf(1, 0.35).foldDeg, 170)
    assert.isAbove(paperFacingOf(1, 0.35).back, 0.3)
    assert.isAbove(paperFacingOf(1, 0.52).back, paperFacingOf(1, 0.18).back)

    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      for (const peel of [0, 0.2, 0.4, 0.6, 0.7]) {
        assert.approximately(height(u, 0.02, 1, peel), restHeight, 1e-9)
      }

      assert.isAbove(height(u, 0.9, 0, 0.42), restHeight + 0.4)
    }

    assert.strictEqual(paperReleaseOf(0.7), 0)
    assert.strictEqual(paperReleaseOf(1), 1)
    const center = paperPoint(0.5, 0.5, 0, 0, 0)
    const gone = paperPoint(0.5, 0.5, 0, 0, 1)
    assert.isAbove(Math.hypot(gone.x - center.x, gone.y - center.y, gone.z - center.z), 6)

    let previous = paperPoint(0.5, 0.5, 0, 1, 0)
    let maxStep = 0

    for (let i = 1; i <= 600; i += 1) {
      const p = paperPoint(0.5, 0.5, 0, 1, i / 600)
      maxStep = Math.max(maxStep, Math.hypot(p.x - previous.x, p.y - previous.y, p.z - previous.z))
      previous = p
    }

    assert.isBelow(maxStep, 0.12)
  })

  it("never pushes the peeling sheet through the pad beneath it", () => {
    let clearance = Number.POSITIVE_INFINITY

    for (let step = 0; step <= 200; step += 1) {
      const peel = step / 200
      const settle = paperSettleOf(peel)
      const below = createMeshBuilder()
      addPaperSheet(below, 1, 0, peel, false)
      const pad = below.build()
      let padTop = 0

      for (let i = 0; i < pad.vertexCount; i += 1) {
        const o = i * VertexStrideFloats
        padTop = Math.max(
          padTop,
          paperHeightOf(vec3(pad.vertices[o] ?? 0, pad.vertices[o + 1] ?? 0, pad.vertices[o + 2] ?? 0))
        )
      }

      assert.approximately(paperPoseOf(1, 0, peel).baseZ, PaperTopZ - PaperLayerGap * (1 - settle), 1e-12)

      for (const lift of [0, 1, 1.15]) {
        const pose = paperPoseOf(0, lift, peel)

        for (let j = 0; j <= PaperSheetRows; j += 1) {
          for (let i = 0; i <= PaperSheetColumns; i += 1) {
            const p = paperPoint(i / PaperSheetColumns, j / PaperSheetRows, 0, lift, peel)

            const overPad =
              p.x > PostitRect.x0 - 0.05 &&
              p.x < PostitRect.x1 + 0.05 &&
              p.y > PostitRect.y0 - 0.05 &&
              p.y < PostitRect.y1 + 0.05

            if (overPad) {
              clearance = Math.min(clearance, paperHeightOf(p) - padTop)
            }
          }
        }

        assert.isBelow(pose.thetaMax, Math.PI)
      }
    }

    assert.isAtLeast(clearance, 0.012)
  })

  it("hands each revealed sheet to the next page with zero rotation or XY snap", () => {
    for (let noteIndex = 0; noteIndex < PostitNoteCount; noteIndex += 1) {
      const next = (noteIndex + 1) % PostitNoteCount
      assert.strictEqual(paperPageOf(noteIndex, 1), paperPageOf(next, 0))
      assert.strictEqual(paperPageOf(noteIndex, 2), paperPageOf(next, 1))
      const revealed = paperPoseOf(1, 0, 1, noteIndex)
      const settled = paperPoseOf(0, 0, 0, next)
      assert.strictEqual(Math.atan2(revealed.sinA, revealed.cosA) - Math.atan2(settled.sinA, settled.cosA), 0)

      for (let j = 1; j < PaperSheetRows; j += 1) {
        for (let i = 1; i < PaperSheetColumns; i += 1) {
          const u = i / PaperSheetColumns
          const v = j / PaperSheetRows
          const before = paperPoint(u, v, 1, 0, 1, noteIndex)
          const after = paperPoint(u, v, 0, 0, 0, next)
          assert.strictEqual(before.x - after.x, 0)
          assert.strictEqual(before.y - after.y, 0)
          assert.isAtMost(Math.abs(before.z - after.z), 0.015)
          const lastFrame = paperPoint(u, v, 1, 0, 0.995, noteIndex)
          assert.isAtMost(Math.hypot(lastFrame.x - after.x, lastFrame.y - after.y), 1e-5)
          assert.isAtMost(Math.abs(lastFrame.z - after.z), 0.015)

          for (const layer of [2, 3, 4]) {
            const under = paperPoint(u, v, layer, 0, 1, noteIndex)
            const nextUnder = paperPoint(u, v, layer - 1, 0, 0, next)
            assert.strictEqual(under.x - nextUnder.x, 0)
            assert.strictEqual(under.y - nextUnder.y, 0)
            assert.strictEqual(under.z - nextUnder.z, 0)
          }

          const buried = paperPoint(u, v, PostitNoteCount, 0, 0, noteIndex)
          const top = paperPoint(u, v, 0, 0, 0, noteIndex)
          assert.approximately(buried.x, top.x, 0.001)
          assert.approximately(top.y - buried.y, (ApronSin * (top.z - buried.z)) / ApronCos, 0.001)
        }
      }
    }

    const angles = Array.from({ length: PostitNoteCount }, (_, noteIndex) => {
      const pose = paperPoseOf(0, 0, 0, noteIndex)

      return Math.atan2(pose.sinA, pose.cosA)
    })

    assert.isAbove(Math.max(...angles) - Math.min(...angles), 0.02)
    assert.isBelow(Math.max(...angles.map(Math.abs)), 0.05)
  })

  it("projects every Post-it action hit zone onto its page's exact rest surface on all three pages", () => {
    const rig = createCameraRig(LandscapeLayout)

    for (const [width, height] of [
      [1440, 900],
      [1280, 800],
    ] as const) {
      const mats = computeCameraMatrices(rig, width, height, LandscapeLayout)

      for (const lift of [0, 1]) {
        for (let noteIndex = 0; noteIndex < PostitNoteCount; noteIndex += 1) {
          const anchors = projectUiAnchors(mats.viewProjGl, width, height, [], LandscapeLayout, lift, noteIndex)
          assert.isNotNull(anchors.noteQuad)
          assert.strictEqual(anchors.notePages.length, PostitNoteCount)

          const selected = selectNotePage(
            projectUiAnchors(mats.viewProjGl, width, height, [], LandscapeLayout, lift),
            noteIndex
          )

          assert.deepEqual(selected.noteActionQuads, anchors.noteActionQuads)
          assert.deepEqual(selected.noteQuad, anchors.noteQuad)

          for (const zone of getPostitHitZones(noteIndex)) {
            const quad = anchors.noteActionQuads.get(zone.id)
            assert.isDefined(quad, `missing quad for ${zone.id}`)

            const ox = Math.round(quad.tl.x)
            const oy = Math.round(quad.tl.y)

            const localQuad = {
              tl: { x: quad.tl.x - ox, y: quad.tl.y - oy },
              tr: { x: quad.tr.x - ox, y: quad.tr.y - oy },
              br: { x: quad.br.x - ox, y: quad.br.y - oy },
              bl: { x: quad.bl.x - ox, y: quad.bl.y - oy },
            }

            const expected = [
              { px: 0, py: 0, u: zone.u0, v: zone.v0 },
              { px: 20, py: 0, u: zone.u1, v: zone.v0 },
              { px: 20, py: 20, u: zone.u1, v: zone.v1 },
              { px: 0, py: 20, u: zone.u0, v: zone.v1 },
            ]

            for (const c of expected) {
              const target = projectWorldPoint(mats.viewProjGl, paperPoint(c.u, c.v, 0, 0, 0, noteIndex), width, height)
              const localMapped = applyCssMatrix3d(20, 20, localQuad, c.px, c.py)
              const err = Math.hypot(ox + localMapped.x - target.x, oy + localMapped.y - target.y)
              assert.isAtMost(err, 0.01, `${zone.id} p${noteIndex + 1} @ ${width}x${height} lift=${lift} err=${err}`)
            }
          }
        }
      }
    }
  })
})

describe("Alchemy service bay", () => {
  const state = {
    programId: "maze",
    wiring: defaultWiring,
    budgetLimit: 40,
    samples: 24,
    singleBias: "high",
    audioEnabled: true,
    selectedOutput: null,
    hoveredCartridge: null,
    hoveredTraceId: null,
    selectedTraceId: null,
    failure: null,
    run: null,
    drag: null,
    clock: 0,
    reducedMotion: true,
  } as const

  it("preserves the front buffers and builds finite indexed hardware through opening and closing", () => {
    const front = buildStaticHardwareMesh()
    const closed = buildStaticHardwareMesh(LandscapeLayout, "full", false)
    const rear = buildStaticHardwareMesh(LandscapeLayout, "full", true)
    const dyn = createDynamicHardwareState()
    const initial = buildDynamicHardwareMeshes(createDynamicHardwareState(), state, 0)
    const sealed = buildDynamicHardwareMeshes(dyn, { ...state, chassisOpen: false }, 0)

    assert.isTrue(front.vertices.every((v, i) => v === closed.vertices[i]))
    assert.strictEqual(front.vertexCount, closed.vertexCount)
    assert.isTrue(front.indices.every((v, i) => v === closed.indices[i]))
    assert.isTrue(initial.opaque.vertices.every((v, i) => v === sealed.opaque.vertices[i]))
    assert.isTrue(initial.transparent.vertices.every((v, i) => v === sealed.transparent.vertices[i]))
    assert.isAbove(rear.vertexCount, closed.vertexCount)
    assert.isTrue(rear.vertices.some((v, i) => i % VertexStrideFloats === 8 && v === MatId.pcbBoard))

    const open = { ...state, chassisOpen: true, pcbState: { status: "suspended", webhookActive: true } } as const
    const hardware = buildDynamicHardwareMeshes(dyn, open, 0)
    assert.isAbove(hardware.opaque.vertexCount, initial.opaque.vertexCount)

    for (const mesh of [front, rear, hardware.opaque, hardware.transparent]) {
      assert.isTrue(mesh.vertices.every(Number.isFinite))
      assert.strictEqual(mesh.indexCount % 3, 0)
      assert.isTrue(mesh.indices.every((index) => index < mesh.vertexCount))
    }

    const restored = buildDynamicHardwareMeshes(dyn, state, 0)
    assert.strictEqual(restored.opaque.vertexCount, initial.opaque.vertexCount)
    assert.isTrue(restored.opaque.vertices.every((v, i) => v === initial.opaque.vertices[i]))
    assert.isTrue(restored.transparent.indices.every((v, i) => v === initial.transparent.indices[i]))
  })

  it("keeps both stays recessed when latched and engaged throughout the hood stroke", () => {
    for (const side of [-1, 1]) {
      const closed = stayPose(side, 0)
      assert.isBelow(closed.base.y, 0)
      assert.isAbove(closed.base.z, BoardZ)
      assert.isBelow(closed.base.z, 6.08)
      assert.isBelow(closed.tip.z + 0.15, 6.62)
      assert.isBelow(Math.abs(closed.tip.x) + 0.25, DoorHalfWidth)
      assert.isAtLeast(-closed.mount.y / 10.65, 0.35)
      assert.isAtMost(-closed.mount.y / 10.65, 0.42)
      let previous = 0

      for (let step = 0; step <= 100; step += 1) {
        const { base, mount, tip, barrel, stroke } = stayPose(side, step / 100)
        assert.deepStrictEqual(base, closed.base)
        assert.deepStrictEqual(tip, hoodPoint(mount.x, mount.y, mount.z, step / 100))
        assert.isAbove(stroke, previous)
        assert.isBelow(stroke, barrel - 0.3)
        previous = stroke
      }

      assert.isAbove(stayPose(side, 1).tip.z - closed.base.z, 4)
    }
  })

  it("opens after the orbit starts, keeps the hinge stationary and latches before returning", () => {
    const rig = createCameraRig()

    for (let frame = 0; frame < 110; frame += 1) {
      const before = rig.rearOrbit
      stepCameraRig(rig, 1 / 60, false, LandscapeLayout, true)
      assert.isAtLeast(rig.rearOrbit, before)
      assert.isAtMost(rig.doorOpen, rig.rearOrbit + 0.00001)
      const hinge = hoodPoint(0, 0, 0, rig.doorOpen)
      const lip = hoodPoint(0, -10.65, 0, rig.doorOpen)
      assert.deepStrictEqual(hinge, vec3(0, 5.35, 6.62))
      assert.isAbove(lip.y, DeskY)
      assert.closeTo(Math.hypot(lip.y - hinge.y, lip.z - hinge.z), 10.65, 1e-6)

      if (frame === 40) {
        const side = computeCameraMatrices(rig, 1440, 900)
        assert.isAbove(side.eye.x, 45)
        assert.isBelow(rig.doorOpen, 0.15)
      }
    }

    assert.strictEqual(rig.rearOrbit, 1)
    assert.strictEqual(rig.doorOpen, 1)
    assert.isAbove(hoodPoint(0, -10.65, 0, 1).y, 5.35)
    assert.isBelow(computeCameraMatrices(rig, 1440, 900).eye.z, -40)

    for (let frame = 0; frame < 130; frame += 1) {
      stepCameraRig(rig, 1 / 60, false)

      if (rig.doorOpen > 0) {
        assert.strictEqual(rig.rearOrbit, 1)
      }
    }

    assert.strictEqual(rig.rearOrbit, 0)
    assert.strictEqual(rig.doorOpen, 0)
  })

  it("leaves room for the hood and both cheeks in the mobile service view", () => {
    const rig = createCameraRig()
    stepCameraRig(rig, 0, true, LandscapeLayout, true)
    const camera = computeCameraMatrices(rig, 320, 256)

    for (const side of [-1, 1]) {
      const lip = hoodPoint(side * DoorHalfWidth, -10.65, 0.14, 1)
      const corners = [vec3(-lip.x, lip.y, -lip.z), vec3(side * 8.4, 6.3, 0.38), vec3(side * 8.4, -6.2, -6.6)]

      for (const corner of corners) {
        const { x, y } = projectWorldPoint(camera.viewProjGl, corner, 320, 256)
        assert.isAbove(x, 12)
        assert.isBelow(x, 308)
        assert.isAbove(y, 12)
        assert.isBelow(y, 244)
      }
    }
  })

  it("snaps for reduced motion and picks every component, respecting the moving door and drawer framing", () => {
    const rig = createCameraRig()
    const front = computeCameraMatrices(rig, 1600, 900)

    for (const offset of [0, 1]) {
      rig.orbitYaw = offset * 0.32
      rig.orbitPitch = offset * 0.12
      stepCameraRig(rig, 0, true, LandscapeLayout, true, offset)
      assert.strictEqual(rig.rearOrbit, 1)
      assert.strictEqual(rig.doorOpen, 1)
      const camera = computeCameraMatrices(rig, 1600, 900)
      const center = projectWorldPoint(camera.viewProjGl, vec3(0, 0.68, -BoardZ), 1600, 900)
      assert.closeTo(center.x, 800 - 248 * offset, 52)

      for (const side of [-1, 1]) {
        const corner = hoodPoint(side * DoorHalfWidth, -10.65, 0.14, 1)
        const lip = projectWorldPoint(camera.viewProjGl, vec3(-corner.x, corner.y, -corner.z), 1600, 900)
        assert.isAbove(lip.y, 12)
        assert.isAbove(lip.x, 12)
        assert.isBelow(lip.x, 1600 - 496 * offset - 12)
      }

      const pick = (x: number, y: number, z: number, door: number) => {
        const p = projectWorldPoint(camera.viewProjGl, vec3(-x, y, -z), 1600, 900)

        return pickScene3D(camera.invViewProjGl, p.x, p.y, 1600, 900, [], LandscapeLayout, rig.rearOrbit, door)
      }

      for (const part of ["u1", "u2", "j1", "y1", "j2"] as const) {
        const { x, y, depth } = PcbParts[part]
        assert.deepStrictEqual(pick(x, y, BoardZ + depth, 1), { kind: "pcb-part", part })
        assert.deepStrictEqual(pick(x, y, BoardZ + depth, 0), { kind: "pcb-part", part: "door" })
      }

      const lip = hoodPoint(0, -7, 0, 0.5)
      assert.deepStrictEqual(pick(lip.x, lip.y, lip.z, 0.5), { kind: "pcb-part", part: "door" })
    }

    rig.orbitPitch = 0
    rig.orbitYaw = 0
    stepCameraRig(rig, 0, true)
    assert.deepStrictEqual(computeCameraMatrices(rig, 1600, 900), front)
  })

  it("separates the frozen, alarm, signed webhook and parallel branch signals", () => {
    assert.deepStrictEqual(pcbSignals(), { alarm: false, webhook: false, frozen: false, forked: false })
    assert.deepStrictEqual(pcbSignals({ status: "suspended", alarmRemainingMs: 2970 }), {
      alarm: true,
      webhook: false,
      frozen: true,
      forked: false,
    })
    const waiting = pcbSignals({ status: "suspended", webhookActive: true, branchCount: 1, storedCount: 1 })
    const branched = pcbSignals({ status: "completed", branchCount: 2 })
    assert.isTrue(waiting.webhook)
    assert.strictEqual(signalColor(1, 0, waiting), signalColor(1, 0, pcbSignals()))
    assert.notStrictEqual(signalColor(1, 0, waiting), signalColor(1, 0, branched))
    assert.strictEqual(signalColor(1, 7, waiting), signalColor(1, 7, branched))
    assert.isFalse(pcbSignals({ status: "completed", branchCount: 1 }).forked)
    assert.isTrue(pcbSignals({ status: "completed", branchCount: 2 }).forked)
  })
})
