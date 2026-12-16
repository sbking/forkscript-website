import { Duration, Effect } from "effect"

import { workById, works } from "#domain/catalog"
import { resolvePatch } from "#domain/patchbay"

import benchUrl from "./assets/bench-irradiance.png?url"
import probeUrl from "./assets/studio-probe.png?url"
import type { CrtLaunchOverlay, CrtTextureState } from "./crt-texture.ts"
import {
  createCrtStaticLayerCache,
  crtTextureKey,
  crtTextureSize,
  paintCrtTexture,
  pickCrtTraceAtUv,
} from "./crt-texture.ts"
import type { ChassisFontPreset, RackLayoutMode, RackLayoutSpec } from "./layout.ts"
import {
  getRackLayout,
  PostitTitles,
  PostitSize,
  resolveChassisFontPreset,
  woodFinishIndex,
  RackWorld,
  StickerAtlasHeight,
  StickerAtlasWidth,
} from "./layout.ts"
import { LiveCrtMobileBreakpointPx } from "./live-crt.ts"
import type { Vec3 } from "./math3d.ts"
import { screenRay } from "./math3d.ts"
import type { PanelAtlasState } from "./panel-atlas.ts"
import {
  paintCartridgeSticker,
  paintLiveAppsPlaque,
  paintPanelAtlas,
  paintPanelAtlasRegions,
  panelAtlasDirtyRects,
} from "./panel-atlas.ts"
import { paintSharpiePostit, renderPostitPaperPixels } from "./postit-art.ts"
import type { PickResult3D, ProjectedUiAnchors, RackCameraMatrices, RackSceneState } from "./scene.ts"
import {
  buildDynamicHardwareMeshes,
  buildStaticHardwareMesh,
  computeCameraMatrices,
  createCameraRig,
  dragPanelAt,
  createDynamicHardwareState,
  ParallaxMaxPitch,
  ParallaxMaxYaw,
  pickScene3D,
  projectUiAnchors,
  stepCameraRig,
  StudioFillLightDir,
  StudioKeyLightDir,
} from "./scene.ts"
import { createWebGl2Backend } from "./webgl2-backend.ts"
import type { RackGpuBackend } from "./webgpu-backend.ts"
import { createWebGpuBackend, RackUniformFloats } from "./webgpu-backend.ts"

export interface Rack3dRenderer {
  readonly kind: "webgpu" | "webgl2" | "none"
  readonly fontPreset: ChassisFontPreset
  readonly getLayout: () => RackLayoutSpec
  readonly isTouchNarrow: boolean
  readonly moving: boolean
  readonly resize: () => void
  readonly invalidateFonts: () => void
  readonly setPointerParallax: (normX: number, normY: number) => void
  readonly setOrbitOffset: (yawRad: number, pitchRad: number) => void
  readonly getOrbitOffset: () => { readonly yaw: number; readonly pitch: number }
  readonly render: (state: RackSceneState, dtSec: number) => ProjectedUiAnchors
  readonly pick: (localX: number, localY: number) => PickResult3D
  readonly pickCrtTrace: (u: number, v: number, state: RackSceneState) => number | null
  readonly dragWorldAt: (localX: number, localY: number) => Vec3 | null
  readonly dispose: () => void
}

export const rackDisplaySettings = (mode: RackLayoutMode, width: number, coarsePointer: boolean, dpr: number) => {
  const isTouchNarrow = mode === "portrait" || (coarsePointer && width <= LiveCrtMobileBreakpointPx)

  return { isTouchNarrow, dpr: Math.min(isTouchNarrow ? 1.5 : 2, dpr), crtSize: crtTextureSize(isTouchNarrow) }
}

const createCrtCanvas = (size: number): HTMLCanvasElement => {
  const canvas = document.createElement("canvas")
  canvas.width = size
  canvas.height = size

  return canvas
}

const IdleFrameMs = 1000 / 30

const IdleFrameToleranceMs = 4

const InteractionSettleMs = 450

export const createRackFramePacer = () => {
  let nextIdleFrame = 0

  return (time: number, isTouchNarrow: boolean, moving: boolean, sinceInteractionMs: number): boolean => {
    const idle = isTouchNarrow && !moving && sinceInteractionMs >= InteractionSettleMs

    if (!idle || time >= nextIdleFrame + IdleFrameMs) {
      nextIdleFrame = time + IdleFrameMs

      return true
    }

    if (time + IdleFrameToleranceMs < nextIdleFrame) {
      return false
    }

    nextIdleFrame += IdleFrameMs

    return true
  }
}

export const createUiAnchorProjector = () => {
  const matrix = new Float32Array(16)

  let cached: {
    readonly width: number
    readonly height: number
    readonly mode: RackLayoutMode
    readonly noteLift: number
    readonly anchors: ProjectedUiAnchors
  } | null = null

  return (
    viewProj: Float32Array,
    width: number,
    height: number,
    cartridgeLifts: readonly number[],
    layout: RackLayoutSpec,
    noteLift: number
  ): ProjectedUiAnchors => {
    if (
      cached !== null &&
      cached.mode === layout.mode &&
      cached.width === width &&
      cached.height === height &&
      cached.noteLift === noteLift &&
      matrix.every((value, index) => value === viewProj[index])
    ) {
      return cached.anchors
    }

    const anchors = projectUiAnchors(viewProj, width, height, cartridgeLifts, layout, noteLift)
    matrix.set(viewProj)
    cached = { width, height, mode: layout.mode, noteLift, anchors }

    return anchors
  }
}

const SharpieFontSpecs: readonly string[] = [
  '400 40px "Permanent Marker"',
  '400 40px "Caveat"',
  '600 40px "Caveat"',
  '700 40px "Caveat"',
  '400 36px "Kalam"',
  '700 36px "Kalam"',
]

interface PaperVariant {
  readonly index: number
  readonly copied: "npm" | "cargo" | null
  readonly peelHover: boolean
  readonly top: boolean
}

const PaperCanvasCacheSize = 8

const PaperWarmDelayMs = 1200

const paperVariantKey = (variant: PaperVariant): string =>
  `${variant.index}|${variant.copied ?? "-"}|${variant.peelHover ? 1 : 0}|${variant.top ? 1 : 0}`

const createPaperCanvas = (): HTMLCanvasElement => {
  const sheet = document.createElement("canvas")
  sheet.width = PostitSize
  sheet.height = PostitSize

  return sheet
}

const whenIdle = (task: () => void): void => {
  if (globalThis.requestIdleCallback === undefined) {
    task()
  } else {
    globalThis.requestIdleCallback(task, { timeout: 2000 })
  }
}

const loadStudioImage = (url: string) =>
  Effect.gen(function* decodeStudioImage() {
    const image = new Image()
    image.src = url
    yield* Effect.tryPromise({ try: () => image.decode(), catch: () => null })

    return image
  })

const initBackendEffect = (
  canvas: HTMLCanvasElement,
  atlasCanvas: HTMLCanvasElement,
  crtCanvas: HTMLCanvasElement
): Effect.Effect<RackGpuBackend | null> =>
  Effect.gen(function* selectBackend() {
    const gpu = globalThis.navigator?.gpu

    if (gpu !== undefined) {
      const adapter = yield* Effect.tryPromise({
        try: () => gpu.requestAdapter({ powerPreference: "high-performance" }),
        catch: () => null,
      }).pipe(Effect.orElseSucceed(() => null))

      if (adapter !== null) {
        const device = yield* Effect.tryPromise({
          try: () => adapter.requestDevice(),
          catch: () => null,
        }).pipe(Effect.orElseSucceed(() => null))

        if (device !== null) {
          const ctx = canvas.getContext("webgpu")

          if (ctx !== null && "configure" in ctx) {
            const format = gpu.getPreferredCanvasFormat()

            return createWebGpuBackend(canvas, device, ctx, format, atlasCanvas, crtCanvas)
          }

          device.destroy()
        }
      }
    }

    return createWebGl2Backend(canvas)
  })

const crtAspectOf = (layout: RackLayoutSpec): number =>
  (layout.crtGlassRect.x1 - layout.crtGlassRect.x0) / Math.max(0.1, layout.crtGlassRect.y1 - layout.crtGlassRect.y0)

const launchOverlayOf = (state: RackSceneState): CrtLaunchOverlay | null => {
  const launching = state.launchingCartridge

  if (launching === undefined || launching === null || launching.showCrtBoot === false) {
    return null
  }

  const work = workById(launching.workId)

  if (work === undefined) {
    return null
  }

  const progress = launching.phase === "inserting" ? launching.insertProgress : launching.lockInProgress

  return { work, phase: launching.phase, progress }
}

const uploadStickerAtlas = (backend: RackGpuBackend | null, fontPreset: ChassisFontPreset): void => {
  if (backend === null) {
    return
  }

  const stickers = document.createElement("canvas")
  stickers.width = StickerAtlasWidth
  stickers.height = StickerAtlasHeight
  const ctx = stickers.getContext("2d")

  if (ctx === null) {
    return
  }

  for (const [index, work] of works.entries()) {
    paintCartridgeSticker(ctx, index, work)
  }

  paintLiveAppsPlaque(ctx, fontPreset)
  backend.uploadStickers(stickers, null)
}

export const createRack3dRenderer = (
  canvas: HTMLCanvasElement,
  initialMode: RackLayoutMode = "landscape",
  onFontsReady?: () => void
): Effect.Effect<Rack3dRenderer> =>
  Effect.gen(function* initRackRenderer() {
    const searchParams = new URLSearchParams(globalThis.location?.search ?? "")
    const fontPreset = resolveChassisFontPreset(searchParams.get("font"))
    const atlasCanvas = document.createElement("canvas")
    atlasCanvas.width = RackWorld.atlasWidth
    atlasCanvas.height = RackWorld.atlasHeight
    const atlasCtx = atlasCanvas.getContext("2d")

    let cssWidth = Math.max(320, Math.round(canvas.clientWidth || 1384))
    let cssHeight = Math.max(240, Math.round(canvas.clientHeight || 828))
    const coarsePointer = globalThis.matchMedia("(pointer: coarse)")

    const displayFor = (mode: RackLayoutMode) =>
      rackDisplaySettings(mode, cssWidth, coarsePointer.matches, globalThis.devicePixelRatio || 1)

    let display = displayFor(initialMode)
    let crtCanvas = createCrtCanvas(display.crtSize)

    const backend = yield* initBackendEffect(canvas, atlasCanvas, crtCanvas)
    const kind: "webgpu" | "webgl2" | "none" = backend === null ? "none" : backend.kind

    const getCrtContext = () =>
      crtCanvas.getContext("2d", kind === "webgl2" && display.isTouchNarrow ? { willReadFrequently: true } : undefined)

    let crtCtx = getCrtContext()
    canvas.dataset.renderer = kind
    canvas.dataset.fontPreset = fontPreset.id

    uploadStickerAtlas(backend, fontPreset)

    const paperPixels = new Map<number, ImageData>()

    const paperPixelsOf = (index: number, ctx: CanvasRenderingContext2D): ImageData | undefined => {
      const cached = paperPixels.get(index)

      if (cached !== undefined) {
        return cached
      }

      const rendered = renderPostitPaperPixels(ctx, index, PostitSize, PostitSize)

      if (rendered !== undefined) {
        paperPixels.set(index, rendered)
      }

      return rendered
    }

    const paperCanvases = new Map<string, HTMLCanvasElement>()

    const warmPaperPixels = (): void => {
      if (disposed || currentLayout.mode === "portrait") {
        return
      }

      const ctx = document.createElement("canvas").getContext("2d")

      if (ctx !== null) {
        for (const index of PostitTitles.keys()) {
          paperPixelsOf(index, ctx)
        }
      }
    }

    const takePaperCanvas = (): HTMLCanvasElement => {
      if (paperCanvases.size < PaperCanvasCacheSize) {
        return createPaperCanvas()
      }

      const oldest = paperCanvases.entries().next()

      if (oldest.done === true) {
        return createPaperCanvas()
      }

      const [oldestKey, oldestSheet] = oldest.value
      paperCanvases.delete(oldestKey)

      return oldestSheet
    }

    const paperCanvasOf = (variant: PaperVariant): HTMLCanvasElement | null => {
      const key = paperVariantKey(variant)
      const cached = paperCanvases.get(key)

      if (cached !== undefined) {
        paperCanvases.delete(key)
        paperCanvases.set(key, cached)

        return cached
      }

      const sheet = takePaperCanvas()
      const ctx = sheet.getContext("2d")

      if (ctx === null) {
        return null
      }

      paintSharpiePostit(ctx, variant.index, PostitSize, PostitSize, {
        copiedTarget: variant.copied,
        peelHover: variant.peelHover,
        showPeelCorner: variant.top,
        paperPixels: paperPixelsOf(variant.index, ctx),
      })
      paperCanvases.set(key, sheet)

      return sheet
    }

    const prepaintPaper = (variants: readonly PaperVariant[]): void => {
      const pending = variants.find((variant) => !paperCanvases.has(paperVariantKey(variant)))

      if (pending !== undefined) {
        paperCanvasOf(pending)
      }
    }

    let uploadedTopKey = ""
    let uploadedNextKey = ""

    const updatePaper = (index: number, copied: "npm" | "cargo" | null, peelHover: boolean, peeling: boolean): void => {
      const count = PostitTitles.length
      const top: PaperVariant = { index, copied, peelHover, top: true }
      const next: PaperVariant = { index: (index + 1) % count, copied: null, peelHover: false, top: false }
      const topKey = paperVariantKey(top)
      const nextKey = paperVariantKey(next)
      const topSheet = topKey === uploadedTopKey ? null : paperCanvasOf(top)
      const nextSheet = nextKey === uploadedNextKey ? null : paperCanvasOf(next)

      if (topSheet !== null || nextSheet !== null) {
        backend?.uploadPaper(topSheet, nextSheet)
        uploadedTopKey = topSheet === null ? uploadedTopKey : topKey
        uploadedNextKey = nextSheet === null ? uploadedNextKey : nextKey

        return
      }

      const upcoming = (index + 1) % count

      prepaintPaper(
        peeling
          ? [
              { index: upcoming, copied, peelHover: false, top: true },
              { index: (upcoming + 1) % count, copied: null, peelHover: false, top: false },
            ]
          : [{ ...top, peelHover: !peelHover }]
      )
    }

    let currentLayout: RackLayoutSpec = getRackLayout(initialMode)
    const rig = createCameraRig(currentLayout)
    const dyn = createDynamicHardwareState()
    const projectAnchors = createUiAnchorProjector()
    let crtCache = createCrtStaticLayerCache()
    const uniformData = new Float32Array(RackUniformFloats)
    uniformData[32] = woodFinishIndex(searchParams.get("wood"))

    let lastAtlasState: PanelAtlasState | null = null
    let lastCrtKey = ""
    let lastCrtRun: CrtTextureState["run"] = null
    let lastRetriggerKey = ""
    let retriggerRemainingSec = 0
    let disposed = false
    let studioReady = false

    if (backend !== null) {
      yield* Effect.forkDetach(
        Effect.gen(function* uploadStudioImages() {
          const [probe, bench] = yield* Effect.all([loadStudioImage(probeUrl), loadStudioImage(benchUrl)], {
            concurrency: 2,
          })

          if (!disposed) {
            backend.uploadStudio(probe, bench)
            studioReady = true
            onFontsReady?.()
          }
        }).pipe(Effect.ignore)
      )
    }

    let lastZoom = 0
    let lastMatrices: RackCameraMatrices = computeCameraMatrices(rig, cssWidth, cssHeight, currentLayout)

    const invalidateFonts = (): void => {
      paperCanvases.clear()
      uploadedTopKey = ""
      uploadedNextKey = ""
      lastAtlasState = null
      lastCrtKey = ""
      crtCache = createCrtStaticLayerCache()
      uploadStickerAtlas(backend, fontPreset)
    }

    const primeWebFontsEffect = Effect.gen(function* loadCanvasWebFonts() {
      const fonts = globalThis.document?.fonts

      if (fonts === undefined) {
        return
      }

      const specs = [...SharpieFontSpecs, ...fontPreset.preloadSpecs]
      yield* Effect.tryPromise({
        try: () => Promise.allSettled(specs.map((spec) => fonts.load(spec))),
        catch: () => null,
      }).pipe(Effect.orElseSucceed(() => null))
      yield* Effect.tryPromise({
        try: () => fonts.ready,
        catch: () => null,
      }).pipe(Effect.orElseSucceed(() => null))

      if (!disposed) {
        invalidateFonts()
        onFontsReady?.()
      }
    })

    yield* Effect.forkDetach(primeWebFontsEffect)
    yield* Effect.forkDetach(
      Effect.sleep(Duration.millis(PaperWarmDelayMs)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            whenIdle(warmPaperPixels)
          })
        )
      )
    )

    const uploadStaticForLayout = (layout: RackLayoutSpec): void => {
      if (backend !== null) {
        const staticMesh = buildStaticHardwareMesh(layout)
        backend.uploadStaticMesh(staticMesh)
      }
    }

    uploadStaticForLayout(currentLayout)

    const resizeTargets = (): void => {
      display = displayFor(currentLayout.mode)

      if (crtCanvas.width !== display.crtSize || crtCanvas.height !== display.crtSize) {
        crtCanvas = createCrtCanvas(display.crtSize)
        crtCtx = getCrtContext()
        crtCache = createCrtStaticLayerCache()
        lastCrtKey = ""
      }

      uniformData[34] = display.isTouchNarrow ? 1 : 0
      backend?.resize(Math.round(cssWidth * display.dpr), Math.round(cssHeight * display.dpr))
    }

    const ensureLayoutMode = (mode: RackLayoutMode): void => {
      if (currentLayout.mode === mode) {
        return
      }

      currentLayout = getRackLayout(mode)
      rig.pitch = currentLayout.basePitch
      rig.targetPitch = currentLayout.basePitch
      rig.yaw = 0
      rig.targetYaw = 0
      lastAtlasState = null
      lastCrtKey = ""
      resizeTargets()
      uploadStaticForLayout(currentLayout)
      lastZoom = 0
      lastMatrices = computeCameraMatrices(rig, cssWidth, cssHeight, currentLayout)
    }

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect()
      cssWidth = Math.max(320, Math.round(rect.width || canvas.clientWidth || 1384))
      cssHeight = Math.max(240, Math.round(rect.height || canvas.clientHeight || 828))
      resizeTargets()
      lastZoom = 0
      lastMatrices = computeCameraMatrices(rig, cssWidth, cssHeight, currentLayout)
    }

    resize()

    const setPointerParallax = (normX: number, normY: number): void => {
      const clampedX = Math.max(-1, Math.min(1, normX))
      const clampedY = Math.max(-1, Math.min(1, normY))
      const scale = currentLayout.mode === "portrait" ? 0.55 : 1
      rig.targetYaw = clampedX * ParallaxMaxYaw * scale
      rig.targetPitch = currentLayout.basePitch - clampedY * ParallaxMaxPitch * scale
    }

    const setOrbitOffset = (yawRad: number, pitchRad: number): void => {
      rig.orbitYaw = Math.max(-0.26, Math.min(0.26, yawRad))
      rig.orbitPitch = Math.max(-0.18, Math.min(0.14, pitchRad))
    }

    const getOrbitOffset = () => ({ yaw: rig.orbitYaw, pitch: rig.orbitPitch })

    const updateAtlas = (state: RackSceneState): void => {
      if (atlasCtx === null) {
        return
      }

      const atlasState: PanelAtlasState = {
        layout: currentLayout,
        fontPreset,
        programId: state.programId,
        wiring: state.wiring,
        budgetLimit: state.budgetLimit,
        samples: state.samples,
        singleBias: state.singleBias,
        traceScope: state.traceScope !== false,
        audioEnabled: state.audioEnabled,
        guideOpen: state.guideOpen ?? false,
        mobileCodeOpen: state.mobileCodeOpen ?? false,
        hoveredCartridge: state.hoveredCartridge,
        launchingCartridge: state.launchingCartridge?.workId ?? null,
        run: state.run,
      }

      const dirty = panelAtlasDirtyRects(lastAtlasState, atlasState)
      lastAtlasState = atlasState

      if (dirty === null) {
        paintPanelAtlas(atlasCtx, atlasState)
        backend?.uploadPanelAtlas(atlasCanvas, null)
      } else if (dirty.length > 0) {
        paintPanelAtlasRegions(atlasCtx, atlasState, dirty)
        backend?.uploadPanelAtlas(atlasCanvas, dirty)
      }
    }

    const stepRetrigger = (state: RackSceneState, dtSec: number): number => {
      const nextKey = `${state.programId}|${state.wiring.orange ?? "-"}|${state.wiring.cyan ?? "-"}|${state.singleBias}|${state.run?.request.seed ?? 0}`

      if (lastRetriggerKey !== "" && nextKey !== lastRetriggerKey && !state.reducedMotion) {
        retriggerRemainingSec = 0.145
      }

      lastRetriggerKey = nextKey
      retriggerRemainingSec = state.reducedMotion ? 0 : Math.max(0, retriggerRemainingSec - dtSec)

      return retriggerRemainingSec > 0 ? (retriggerRemainingSec / 0.145) ** 1.6 : 0
    }

    const updateCrt = (state: RackSceneState, resolved: ReturnType<typeof resolvePatch>): void => {
      if (crtCtx === null) {
        return
      }

      const crtState: CrtTextureState = {
        resolved,
        run: state.run,
        budgetLimit: state.budgetLimit,
        hoveredTraceId: state.hoveredTraceId,
        selectedTraceId: state.selectedTraceId,
        hoveredWork: workById(state.hoveredCartridge),
        launchingWork: launchOverlayOf(state),
        failure: state.failure,
        isTouchNarrow: display.isTouchNarrow,
        aspectRatio: crtAspectOf(currentLayout),
        traceScope: state.traceScope !== false,
        animTimeMs: state.clock,
        reducedMotion: state.reducedMotion,
      }

      const nextCrtKey = crtTextureKey(crtState)

      if (nextCrtKey !== lastCrtKey || crtState.run !== lastCrtRun) {
        lastCrtKey = nextCrtKey
        lastCrtRun = crtState.run
        paintCrtTexture(crtCtx, crtState, crtCache)
        backend?.uploadCrtTexture(crtCanvas)
      }
    }

    const cameraMoving = (): boolean =>
      Math.abs(rig.yaw - (rig.targetYaw + rig.orbitYaw)) > 0.00001 ||
      Math.abs(rig.pitch - (rig.targetPitch + rig.orbitPitch)) > 0.00001

    const updateCamera = (state: RackSceneState, dtSec: number): void => {
      const { yaw, pitch } = rig
      const zoom = state.launchingCartridge?.expandProgress ?? 0
      stepCameraRig(rig, dtSec, state.reducedMotion, currentLayout)

      if (display.isTouchNarrow && !state.reducedMotion && !cameraMoving()) {
        rig.yaw = rig.targetYaw + rig.orbitYaw
        rig.pitch = rig.targetPitch + rig.orbitPitch
      }

      if (rig.yaw !== yaw || rig.pitch !== pitch || zoom !== lastZoom) {
        lastZoom = zoom
        lastMatrices = computeCameraMatrices(
          rig,
          cssWidth,
          cssHeight,
          currentLayout,
          state.launchingCartridge?.insertProgress ?? 0,
          zoom
        )
      }
    }

    const render = (state: RackSceneState, dtSec: number): ProjectedUiAnchors => {
      const requestedMode = state.layoutMode ?? (cssWidth <= LiveCrtMobileBreakpointPx ? "portrait" : "landscape")
      ensureLayoutMode(requestedMode)
      updateCamera(state, dtSec)

      if (currentLayout.mode === "landscape") {
        updatePaper(
          state.noteIndex ?? 0,
          state.noteCopied ?? null,
          state.notePeelHover === true,
          (state.notePeel ?? 0) > 0
        )
      }

      updateAtlas(state)
      const resolved = resolvePatch(state.wiring)
      const retriggerPulse = stepRetrigger(state, dtSec)
      updateCrt(state, resolved)

      if (backend !== null) {
        const meshes = buildDynamicHardwareMeshes(dyn, state, dtSec, currentLayout)
        const vp = backend.kind === "webgpu" ? lastMatrices.viewProjGpu : lastMatrices.viewProjGl
        uniformData.set(vp, 0)
        uniformData[33] = studioReady ? Math.min(1, (uniformData[33] ?? 0) + (state.reducedMotion ? 1 : dtSec * 5)) : 0
        uniformData[16] = lastMatrices.eye.x
        uniformData[17] = lastMatrices.eye.y
        uniformData[18] = lastMatrices.eye.z
        uniformData[19] = state.reducedMotion ? 0 : state.clock * 0.001
        uniformData[20] = StudioKeyLightDir.x
        uniformData[21] = StudioKeyLightDir.y
        uniformData[22] = StudioKeyLightDir.z
        uniformData[23] = resolved.status === "patched" ? 0.95 : 0.35
        uniformData[24] = StudioFillLightDir.x
        uniformData[25] = StudioFillLightDir.y
        uniformData[26] = StudioFillLightDir.z
        uniformData[27] = retriggerPulse
        uniformData[28] = currentLayout.crtBouncePos.x
        uniformData[29] = currentLayout.crtBouncePos.y
        uniformData[30] = currentLayout.crtBouncePos.z
        uniformData[31] = state.reducedMotion ? 0 : 1

        uniformData.set(dyn.cableShadow, 36)
        uniformData.set(dyn.cableShadowBounds, 36 + dyn.cableShadow.length)
        backend.renderFrame({
          uniformData,
          dynamicOpaque: meshes.opaque,
          dynamicTransparent: meshes.transparent,
        })
      }

      return projectAnchors(
        lastMatrices.viewProjGl,
        cssWidth,
        cssHeight,
        dyn.cartridgeLifts,
        currentLayout,
        state.noteLift ?? 0
      )
    }

    const pick = (localX: number, localY: number): PickResult3D =>
      pickScene3D(lastMatrices.invViewProjGl, localX, localY, cssWidth, cssHeight, dyn.cartridgeLifts, currentLayout)

    const pickCrtTrace = (u: number, v: number, state: RackSceneState): number | null =>
      pickCrtTraceAtUv(u, v, state.run, state.budgetLimit, crtAspectOf(currentLayout))

    const dragWorldAt = (localX: number, localY: number): Vec3 | null => {
      const ray = screenRay(lastMatrices.invViewProjGl, localX, localY, cssWidth, cssHeight)

      return dragPanelAt(ray, currentLayout)
    }

    const dispose = (): void => {
      disposed = true

      if (backend !== null) {
        backend.dispose()
      }
    }

    return {
      kind,
      fontPreset,
      getLayout: () => currentLayout,
      get isTouchNarrow() {
        return display.isTouchNarrow
      },
      get moving() {
        return (
          (backend !== null && dyn.moving) ||
          cameraMoving() ||
          retriggerRemainingSec > 0 ||
          (studioReady && (uniformData[33] ?? 0) < 1)
        )
      },
      resize,
      invalidateFonts,
      setPointerParallax,
      setOrbitOffset,
      getOrbitOffset,
      render,
      pick,
      pickCrtTrace,
      dragWorldAt,
      dispose,
    }
  })
