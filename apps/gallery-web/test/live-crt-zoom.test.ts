import { assert, describe, it } from "@effect/vitest"

import { works } from "#domain/catalog"

import type { RackLayoutSpec } from "../src/render/rack3d/layout.ts"
import { LandscapeLayout, PortraitLayout } from "../src/render/rack3d/layout.ts"
import type { LiveCrtPhase, LiveCrtRect, LiveCrtSession } from "../src/render/rack3d/live-crt.ts"
import {
  advanceLiveCrtSession,
  computeLiveCrtVisuals,
  createLiveCrtSession,
  currentZoomProgressOf,
  liveCrtTopBarPx,
  LiveCrtZoomInMs,
  markLiveCrtIframeReady,
  requestLiveCrtReturn,
} from "../src/render/rack3d/live-crt.ts"
import { computeCameraMatrices, createCameraRig, projectUiAnchors } from "../src/render/rack3d/scene.ts"

interface ZoomFrame {
  readonly t: number
  readonly phase: LiveCrtPhase
  readonly z: number
  readonly rect: LiveCrtRect
  readonly clipTop: number
  readonly clipRight: number
  readonly clipBottom: number
  readonly clipLeft: number
  readonly radius: number
  readonly tx: number
  readonly ty: number
  readonly scale: number
  readonly frameTop: number
  readonly contentTop: number
  readonly bar: number
  readonly optics: number
  readonly filter: string
  readonly clipPath: string
  readonly viewportTransform: string
}

const Viewports = [
  { w: 1440, h: 900 },
  { w: 1280, h: 800 },
  { w: 390, h: 844 },
] as const

const RoundingSlackPx = 0.051

const TopEdgeWindowZ = 0.38

const forkdeck = works.find((work) => work.id === "forkdeck")

const layoutFor = (w: number): RackLayoutSpec => (w <= 980 ? PortraitLayout : LandscapeLayout)

const glassRectAt = (w: number, h: number, z: number): LiveCrtRect => {
  const layout = layoutFor(w)
  const matrices = computeCameraMatrices(createCameraRig(layout), w, h, layout, 1, z)
  const box = projectUiAnchors(matrices.viewProjGl, w, h, [], layout).crtGlassBox

  return { left: box.left, top: box.top, width: box.width, height: box.height }
}

const parseClip = (clipPath: string) => {
  if (clipPath === "none") {
    return { top: 0, right: 0, bottom: 0, left: 0, radius: 0 }
  }

  const groups =
    /inset\((?<top>[-\d.]+)px (?<right>[-\d.]+)px (?<bottom>[-\d.]+)px (?<left>[-\d.]+)px round (?<radius>[-\d.]+)px\)/u.exec(
      clipPath
    )?.groups

  assert.isDefined(groups, clipPath)

  return {
    top: Number(groups?.top),
    right: Number(groups?.right),
    bottom: Number(groups?.bottom),
    left: Number(groups?.left),
    radius: Number(groups?.radius),
  }
}

const parseViewport = (transform: string) => {
  if (transform === "none") {
    return { tx: 0, ty: 0, scale: 1 }
  }

  const groups = /translate3d\((?<tx>[-\d.]+)px, (?<ty>[-\d.]+)px, 0\) scale\((?<scale>[-\d.]+)\)/u.exec(
    transform
  )?.groups

  assert.isDefined(groups, transform)

  return { tx: Number(groups?.tx), ty: Number(groups?.ty), scale: Number(groups?.scale) }
}

const parseFrameTop = (transform: string): number => {
  const groups = /translate3d\((?<x>[-\d.]+)px, (?<y>[-\d.]+)px, 0\)/u.exec(transform)?.groups

  assert.isDefined(groups, transform)

  return Number(groups?.y)
}

const frameOf = (session: LiveCrtSession, t: number, w: number, h: number): ZoomFrame => {
  const z = currentZoomProgressOf(session, t)
  const rect = glassRectAt(w, h, z)
  const visuals = computeLiveCrtVisuals(session, t, rect, w, h)
  const clip = parseClip(visuals.clipPath)
  const viewport = parseViewport(visuals.viewportTransform)

  return {
    t,
    phase: session.phase,
    z,
    rect,
    clipTop: clip.top,
    clipRight: clip.right,
    clipBottom: clip.bottom,
    clipLeft: clip.left,
    radius: clip.radius,
    tx: viewport.tx,
    ty: viewport.ty,
    scale: viewport.scale,
    frameTop: parseFrameTop(visuals.frameTransform),
    contentTop: viewport.ty + visuals.topBarPx,
    bar: visuals.bezelOpacity,
    optics: visuals.opticsOpacity,
    filter: visuals.viewportFilter,
    clipPath: visuals.clipPath,
    viewportTransform: visuals.viewportTransform,
  }
}

const simulateLaunch = (w: number, h: number): readonly ZoomFrame[] => {
  assert.isDefined(forkdeck)

  if (forkdeck === undefined) {
    return []
  }

  const frames: ZoomFrame[] = []
  let session: LiveCrtSession | null = createLiveCrtSession(forkdeck, 0, false)
  let returnAtMs: number | null = null

  for (let t = 4; t < 9000 && session !== null; t += 4) {
    const ready: LiveCrtSession = t >= 420 ? markLiveCrtIframeReady(session) : session
    const stepped: LiveCrtSession | null = advanceLiveCrtSession(ready, t).session

    if (stepped === null || stepped.phase === "ejecting") {
      break
    }

    if (stepped.phase === "fullscreen" && returnAtMs === null) {
      returnAtMs = t + 240
    }

    session = returnAtMs !== null && t >= returnAtMs ? requestLiveCrtReturn(stepped, t) : stepped

    if (session !== null && session.phase !== "inserting" && session.phase !== "booting") {
      frames.push(frameOf(session, t, w, h))
    }
  }

  return frames
}

const stripExposurePx = (frame: ZoomFrame, topBar: number): number => {
  const glassTop = Math.max(0, frame.rect.top)
  const uncovered = Math.max(0, Math.min(topBar, frame.clipTop) - glassTop)

  return uncovered * (1 - frame.bar)
}

describe("live CRT zoom top edge", () => {
  for (const { w, h } of Viewports) {
    const topBar = liveCrtTopBarPx(w)
    const frames = simulateLaunch(w, h)
    const zoomIn = frames.filter((frame) => frame.phase === "crt-live" || frame.phase === "zooming-in")
    const fullscreen = frames.filter((frame) => frame.phase === "fullscreen")
    const zoomOut = frames.filter((frame) => frame.phase === "zooming-out")
    const zoomInWindow = zoomIn.filter((frame) => frame.z >= TopEdgeWindowZ)
    const zoomOutWindow = zoomOut.filter((frame) => frame.z >= TopEdgeWindowZ)

    it(`${w}x${h}: drives a real glass trajectory through the whole zoom window`, () => {
      assert.isAbove(zoomIn.filter((frame) => frame.phase === "zooming-in" && frame.z >= 0.6).length, 50)
      assert.isAbove(fullscreen.length, 10)
      assert.isAbove(zoomOut.length, 50)
      assert.isBelow(zoomIn.at(-1)?.rect.top ?? 0, 0.5)
    })

    it(`${w}x${h}: content top glides monotonically onto the bar and never overshoots it`, () => {
      assert.isAbove(zoomInWindow.length, 100)

      for (let i = 1; i < zoomInWindow.length; i += 1) {
        const prev = zoomInWindow[i - 1]
        const next = zoomInWindow[i]

        if (prev === undefined || next === undefined) {
          continue
        }

        assert.isAtMost(next.contentTop, prev.contentTop + RoundingSlackPx, `content top reversed at z=${next.z}`)
        assert.isAtLeast(next.contentTop, topBar - RoundingSlackPx, `content top overshot the bar at z=${next.z}`)
        assert.isAtMost(next.clipTop, prev.clipTop + RoundingSlackPx, `cover top reversed at z=${next.z}`)
        assert.isAtLeast(next.bar, prev.bar, `bar faded backwards at z=${next.z}`)

        if (prev.phase === "zooming-in") {
          assert.isAtLeast(next.scale, prev.scale - 0.0001, `scale shrank at z=${next.z}`)
        }
      }
    })

    it(`${w}x${h}: never exposes 3D glass inside the bar strip and keeps the rim on the real glass edge`, () => {
      for (const frame of [...zoomIn, ...zoomOut]) {
        assert.isAtMost(stripExposurePx(frame, topBar), 0.06, `3D glass exposed under bar at z=${frame.z}`)

        if (frame.rect.top < topBar) {
          assert.approximately(
            frame.frameTop,
            Math.max(frame.rect.top, -2 * topBar),
            RoundingSlackPx + 0.01,
            `optics rim detached from glass at z=${frame.z}`
          )
        }
      }
    })

    it(`${w}x${h}: hands zooming-in to fullscreen with no pop`, () => {
      const last = zoomIn.at(-1)
      const [first] = fullscreen

      assert.isDefined(last)
      assert.isDefined(first)

      if (last === undefined || first === undefined) {
        return
      }

      assert.strictEqual(last.phase, "zooming-in")
      assert.isAtMost(Math.abs(last.tx), 0.05)
      assert.isAtMost(Math.abs(last.ty), 0.05)
      assert.isAtLeast(last.scale, 0.9999)
      assert.isAtMost(last.clipTop, 0.05)
      assert.isAtMost(last.clipRight, 0.05)
      assert.isAtMost(last.clipBottom, 0.05)
      assert.isAtMost(last.clipLeft, 0.05)
      assert.strictEqual(last.radius, 0)
      assert.strictEqual(last.filter, "none")
      assert.strictEqual(last.optics, 0)
      assert.isAtLeast(last.bar, 0.999)
      assert.strictEqual(first.clipPath, "none")
      assert.strictEqual(first.viewportTransform, "none")
      assert.strictEqual(first.bar, 1)
      assert.strictEqual(first.contentTop, topBar)
    })

    it(`${w}x${h}: zooms back out from fullscreen along the same monotone path`, () => {
      const [first] = zoomOut

      assert.isDefined(first)

      if (first === undefined) {
        return
      }

      assert.isAtMost(first.clipTop, 0.05)
      assert.isAtMost(Math.abs(first.ty), 0.05)
      assert.isAtLeast(first.scale, 0.9999)
      assert.isAtLeast(first.bar, 0.999)

      assert.isAbove(zoomOutWindow.length, 80)

      for (let i = 1; i < zoomOutWindow.length; i += 1) {
        const prev = zoomOutWindow[i - 1]
        const next = zoomOutWindow[i]

        if (prev === undefined || next === undefined) {
          continue
        }

        assert.isAtLeast(next.contentTop, prev.contentTop - RoundingSlackPx, `content top reversed at z=${next.z}`)
        assert.isAtLeast(next.contentTop, topBar - RoundingSlackPx)
        assert.isAtLeast(next.clipTop, prev.clipTop - RoundingSlackPx, `cover top reversed at z=${next.z}`)
        assert.isAtMost(next.bar, prev.bar, `bar re-brightened at z=${next.z}`)
      }
    })

    it(`${w}x${h}: settles a glass that never reaches the bar exactly on the bar`, () => {
      assert.isDefined(forkdeck)

      if (forkdeck === undefined) {
        return
      }

      const session = { ...createLiveCrtSession(forkdeck, 0, false), phase: "zooming-in" as const, phaseStartedAtMs: 0 }
      const rect = { left: w * 0.3, top: h * 0.2, width: w * 0.4, height: h * 0.5 }
      const end = computeLiveCrtVisuals(session, LiveCrtZoomInMs, rect, w, h)

      assert.strictEqual(end.clipPath, `inset(${topBar}.0px 0.0px 0.0px 0.0px round 0px)`)
      assert.strictEqual(end.viewportTransform, "translate3d(0.0px, 0.0px, 0) scale(1.0000)")
      assert.strictEqual(end.bezelOpacity, 1)

      let prevTop = Number.POSITIVE_INFINITY

      for (let t = 0; t <= LiveCrtZoomInMs; t += 4) {
        const contentTop = parseViewport(computeLiveCrtVisuals(session, t, rect, w, h).viewportTransform).ty + topBar
        assert.isAtMost(contentTop, prevTop + RoundingSlackPx)
        assert.isAtLeast(contentTop, topBar - RoundingSlackPx)
        prevTop = contentTop
      }
    })

    it(`${w}x${h}: reduced motion snaps straight to the fullscreen bar layout`, () => {
      assert.isDefined(forkdeck)

      if (forkdeck === undefined) {
        return
      }

      const reduced = createLiveCrtSession(forkdeck, 0, true)
      const visuals = computeLiveCrtVisuals(reduced, 0, glassRectAt(w, h, 0.44), w, h)

      assert.strictEqual(reduced.phase, "fullscreen")
      assert.strictEqual(currentZoomProgressOf(reduced, 0), 1)
      assert.strictEqual(advanceLiveCrtSession(reduced, 10_000).session, reduced)
      assert.isNull(requestLiveCrtReturn(reduced, 50))
      assert.strictEqual(visuals.clipPath, "none")
      assert.strictEqual(visuals.viewportTransform, "none")
      assert.strictEqual(visuals.bezelOpacity, 1)
      assert.strictEqual(visuals.topBarPx, topBar)
      assert.deepStrictEqual(visuals.viewportRect, { left: 0, top: topBar, width: w, height: h - topBar })
    })
  }
})
