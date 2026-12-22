import { Duration, Effect, Fiber } from "effect"

import { workById, works } from "#domain/catalog"
import { resolvePatch } from "#domain/patchbay"

import benchUrl from "./assets/bench-irradiance.png?url"
import probeUrl from "./assets/studio-probe.png?url"
import { BadgeIndices, badgeLanding } from "./badge-sheet.ts"
import type { BadgeLanding } from "./badge-sheet.ts"
import { cardStudios, mountCardFoil } from "./card-foil.ts"
import type {
  CrtAnimationFrame,
  CrtAnimationRequest,
  CrtDirtyRect,
  CrtLaunchOverlay,
  CrtStaticLayerCache,
  CrtTextureState,
} from "./crt-texture.ts"
import {
  createCrtStaticLayerCache,
  createCrtUploadTracker,
  crtAnimationBase,
  crtTextureSize,
  paintCrtTexture,
  pickCrtTraceAtUv,
} from "./crt-texture.ts"
import { DesktopGlassIndices } from "./geometry.ts"
import type { ChassisFontPreset, RackLayoutMode, RackLayoutSpec } from "./layout.ts"
import {
  getRackLayout,
  PostitSize,
  resolveChassisFontPreset,
  woodFinishIndex,
  StickerAtlasHeight,
  StickerAtlasWidth,
} from "./layout.ts"
import { LiveCrtMobileBreakpointPx } from "./live-crt.ts"
import { createManualAtlas } from "./manual-art.ts"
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
import { AlarmRegion, paintAlarm, paintPcbTexture, PcbHeight, PcbWidth, pcbSignals } from "./pcb-texture.ts"
import { paintSharpiePostit, PostitNoteCount, renderPostitPaperPixels } from "./postit-art.ts"
import type {
  DynamicHardwareMeshes,
  PickResult3D,
  ProjectedUiAnchors,
  RackCameraMatrices,
  RackSceneState,
} from "./scene.ts"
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
import { serviceCoverFonts } from "./service-manual-art.ts"
import { createWebGl2Backend } from "./webgl2-backend.ts"
import type { RackGpuBackend, RackPipelineOptions } from "./webgpu-backend.ts"
import { createWebGpuBackend, RackUniformFloats } from "./webgpu-backend.ts"

export interface RackProfile {
  crtMs: number
  dpr: number
  mode: "fast" | "full"
  triangles: number
}

export interface Rack3dRenderer {
  readonly kind: "webgpu" | "webgl2" | "none"
  readonly fontPreset: ChassisFontPreset
  readonly getLayout: () => RackLayoutSpec
  readonly isTouchNarrow: boolean
  readonly profile: RackProfile | null
  readonly resize: () => void
  readonly invalidateFonts: () => void
  readonly setPointerParallax: (normX: number, normY: number) => void
  readonly setOrbitOffset: (yawRad: number, pitchRad: number) => void
  readonly badgeTarget: (slot: DOMRect) => BadgeLanding
  readonly getOrbitOffset: () => { readonly yaw: number; readonly pitch: number }
  readonly render: (state: RackSceneState, dtSec: number) => ProjectedUiAnchors
  readonly pick: (localX: number, localY: number) => PickResult3D
  readonly pickCrtTrace: (u: number, v: number, state: RackSceneState) => number | null
  readonly dragWorldAt: (localX: number, localY: number) => Vec3 | null
  readonly dispose: () => void
}

export const rackDisplaySettings = (
  mode: RackLayoutMode,
  width: number,
  coarsePointer: boolean,
  dpr: number,
  height = width * 2
) => {
  const isTouchNarrow = mode === "portrait" || (coarsePointer && width <= LiveCrtMobileBreakpointPx)

  const limit = isTouchNarrow ? Math.min(3, Math.sqrt(3_650_000 / (width * height))) : 2

  return { isTouchNarrow, dpr: Math.min(limit, dpr), crtSize: crtTextureSize(isTouchNarrow) }
}

const createCrtCanvas = (size: number): HTMLCanvasElement => {
  const canvas = document.createElement("canvas")
  canvas.width = size
  canvas.height = size

  return canvas
}

const createCrtAnimator = () => {
  let worker: Worker | null = null
  let generation = 0
  let ready: CrtAnimationFrame | null = null
  let busy = false
  let queuedTime: number | null = null
  let initialized = false
  let disabled = !("OffscreenCanvas" in globalThis && "Worker" in globalThis)

  const reset = () => {
    generation += 1
    ready = null
    busy = false
    initialized = false
    queuedTime = null
  }

  const dispose = () => {
    reset()
    worker?.terminate()
    worker = null
  }

  const disable = () => {
    disabled = true
    dispose()
  }

  const start = () => {
    const instance = new Worker(new URL("crt-texture.ts", import.meta.url), {
      type: "module",
      name: "forkscript-crt",
    })

    instance.addEventListener("error", disable)
    instance.addEventListener("messageerror", disable)
    instance.addEventListener("message", ({ data }: MessageEvent<CrtAnimationFrame | undefined>) => {
      if (data === undefined) {
        disable()
      } else if (data.generation === generation) {
        ready = data
        busy = queuedTime !== null

        if (queuedTime !== null) {
          const request: CrtAnimationRequest = { time: queuedTime, generation, base: null }
          queuedTime = null
          instance.postMessage(request, [])
        }
      }
    })

    return instance
  }

  const schedule = (state: CrtTextureState, cache: CrtStaticLayerCache, rect: CrtDirtyRect): boolean => {
    if (disabled || cache.frame?.overlay === undefined) {
      return false
    }

    if (busy) {
      queuedTime = state.animTimeMs ?? 0

      return true
    }

    try {
      worker ??= start()
      const base = initialized ? null : crtAnimationBase(cache.frame.canvas, state, rect)

      if (!initialized && base === null) {
        return false
      }

      const request: CrtAnimationRequest = { time: state.animTimeMs ?? 0, generation, base }
      worker.postMessage(request, base === null ? [] : [base.pixels.data.buffer])
      busy = true
      initialized = true

      return true
    } catch {
      disable()

      return false
    }
  }

  return {
    schedule,
    reset,
    dispose,
    take: () => {
      const frame = ready
      ready = null

      return frame
    },
  }
}

export const createRackFramePacer = () => {
  let previous = -Infinity
  let lastDisplay = -Infinity
  let lastTouchDraw = -Infinity
  let submitted = false

  return (time: number, mobile: boolean, touchMove = false): boolean => {
    if (mobile && touchMove) {
      if (submitted || time - lastTouchDraw < 12) {
        return false
      }

      lastTouchDraw = time
      submitted = true

      return true
    }

    const interval = time - previous
    previous = time

    if (mobile && interval < 11 && time - lastDisplay < 12) {
      return false
    }

    const due = !mobile || !submitted
    submitted = false
    lastDisplay = time

    return due
  }
}

export const createRackBackdrop = () => {
  let previous: DynamicHardwareMeshes | null = null
  let previousCamera: RackCameraMatrices | null = null
  let previousMix = 0
  let previousPulse = 0

  return {
    invalidate: () => {
      previous = null
    },
    needsRender: (meshes: DynamicHardwareMeshes, camera: RackCameraMatrices, mix: number, pulse: number) => {
      const dirty =
        previous?.opaque !== meshes.opaque ||
        previous.transparent !== meshes.transparent ||
        previousCamera !== camera ||
        previousMix !== mix ||
        previousPulse !== pulse

      previous = meshes
      previousCamera = camera
      previousMix = mix
      previousPulse = pulse

      return dirty
    },
  }
}

export const createUiAnchorProjector = () => {
  const matrix = new Float32Array(16)

  let cached: {
    readonly width: number
    readonly height: number
    readonly mode: RackLayoutMode
    readonly ownerLift: number
    readonly serviceLift: number
    readonly noteLift: number
    readonly anchors: ProjectedUiAnchors
  } | null = null

  return (
    viewProj: Float32Array,
    width: number,
    height: number,
    cartridgeLifts: readonly number[],
    layout: RackLayoutSpec,
    noteLift: number,
    ownerLift = 0,
    serviceLift = 0
  ): ProjectedUiAnchors => {
    if (
      cached !== null &&
      cached.mode === layout.mode &&
      cached.width === width &&
      cached.height === height &&
      cached.noteLift === noteLift &&
      cached.ownerLift === ownerLift &&
      cached.serviceLift === serviceLift &&
      matrix.every((value, index) => value === viewProj[index])
    ) {
      return cached.anchors
    }

    const anchors = projectUiAnchors(
      viewProj,
      width,
      height,
      cartridgeLifts,
      layout,
      noteLift,
      0,
      ownerLift,
      serviceLift
    )

    matrix.set(viewProj)
    cached = { width, height, mode: layout.mode, noteLift, ownerLift, serviceLift, anchors }

    return anchors
  }
}

const SharpieFontSpecs: readonly string[] = [
  '700 36px "Archivo"',
  '700 36px "Space Grotesk"',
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

interface BackendFactory {
  readonly create: (
    atlas: HTMLCanvasElement,
    crt: HTMLCanvasElement,
    pipeline: RackPipelineOptions
  ) => RackGpuBackend | null
  readonly dispose?: () => void
}

const initBackendEffect = (canvas: HTMLCanvasElement): Effect.Effect<BackendFactory> =>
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

            return {
              create: (atlas, crt, pipeline) => createWebGpuBackend(canvas, device, ctx, format, atlas, crt, pipeline),
              dispose: () => {
                device.destroy()
              },
            } satisfies BackendFactory
          }

          device.destroy()
        }
      }
    }

    return { create: (_atlas, _crt, pipeline) => createWebGl2Backend(canvas, pipeline) } satisfies BackendFactory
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
    let currentLayout: RackLayoutSpec = getRackLayout(initialMode)
    const atlasCanvas = document.createElement("canvas")
    atlasCanvas.width = currentLayout.atlasWidth
    atlasCanvas.height = currentLayout.atlasHeight
    const atlasCtx = atlasCanvas.getContext("2d")

    let cssWidth = Math.max(320, Math.round(canvas.clientWidth || 1384))
    let cssHeight = Math.max(240, Math.round(canvas.clientHeight || 828))
    const stackedDrawer = globalThis.matchMedia("(max-width: 980px), (orientation: portrait)")
    const coarsePointer = globalThis.matchMedia("(pointer: coarse)")

    const displayFor = (mode: RackLayoutMode) =>
      rackDisplaySettings(mode, cssWidth, coarsePointer.matches, globalThis.devicePixelRatio || 1, cssHeight)

    let display = displayFor(initialMode)
    let crtCanvas = createCrtCanvas(display.crtSize)

    const fonts = globalThis.document?.fonts
    const specs = [...SharpieFontSpecs, ...serviceCoverFonts, ...fontPreset.preloadSpecs]
    const loadFonts = Effect.promise(() => Promise.allSettled(specs.map((spec) => fonts.load(spec))))
    const loading = fonts === undefined ? null : yield* Effect.forkDetach(loadFonts, { startImmediately: true })
    const factory = yield* initBackendEffect(canvas)

    const createBackend = () =>
      factory.create(atlasCanvas, crtCanvas, {
        mobile: display.isTouchNarrow,
        paper: currentLayout.mode === "landscape",
        samples: display.isTouchNarrow ? 1 : 4,
      })

    let backend = createBackend()
    const backdrop = createRackBackdrop()

    const profile: RackProfile | null =
      searchParams.get("perf") === "1" ? { crtMs: 0, dpr: display.dpr, mode: "full", triangles: 0 } : null

    let staticTriangles = 0
    const kind: "webgpu" | "webgl2" | "none" = backend === null ? "none" : backend.kind

    let crtCtx = crtCanvas.getContext("2d")
    canvas.dataset.renderer = kind
    canvas.dataset.fontPreset = fontPreset.id

    const fontsReady =
      loading === null ||
      (yield* Fiber.await(loading).pipe(
        Effect.as(true),
        Effect.timeoutOrElse({ duration: "20 millis", orElse: () => Effect.succeed(false) })
      ))

    uploadStickerAtlas(backend, fontPreset)
    backend?.uploadManuals(createManualAtlas())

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
        for (let index = 0; index < PostitNoteCount; index += 1) {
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

    let preparedPaper: PaperVariant | null = null

    const updatePaper = (index: number, copied: "npm" | "cargo" | null, peelHover: boolean, peeling: boolean): void => {
      if (
        !peeling &&
        preparedPaper?.index === index &&
        preparedPaper.copied === copied &&
        preparedPaper.peelHover === peelHover
      ) {
        return
      }

      preparedPaper = null
      const count = PostitNoteCount
      const top: PaperVariant = { index, copied, peelHover, top: true }
      const next: PaperVariant = { index: (index + 1) % count, copied: null, peelHover: false, top: false }
      const topKey = paperVariantKey(top)
      const nextKey = paperVariantKey(next)
      const topSheet = topKey === uploadedTopKey ? null : paperCanvasOf(top)
      const nextSheet = nextKey === uploadedNextKey ? null : paperCanvasOf(next)

      if (topSheet !== null || nextSheet !== null) {
        backend?.uploadPaper(topSheet, nextSheet)
        backdrop.invalidate()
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

      if (!peeling) {
        preparedPaper = top
      }
    }

    const rig = createCameraRig(currentLayout)
    const dyn = createDynamicHardwareState()
    const projectAnchors = createUiAnchorProjector()
    const animator = createCrtAnimator()
    let crtCache = createCrtStaticLayerCache()
    const uniformData = new Float32Array(RackUniformFloats)
    uniformData[32] = woodFinishIndex(searchParams.get("wood"))

    let lastAtlasState: PanelAtlasState | null = null
    let trackCrt = createCrtUploadTracker()
    let lastRetriggerKey = ""
    let retriggerRemainingSec = 0
    let disposed = false
    let refreshCard: (() => void) | undefined
    let releaseCard: (() => void) | undefined | null
    let studio: readonly [HTMLImageElement, HTMLImageElement] | null = null

    if (backend !== null) {
      yield* Effect.forkDetach(
        Effect.gen(function* uploadStudioImages() {
          const [probe, bench] = yield* Effect.all([loadStudioImage(probeUrl), loadStudioImage(benchUrl)], {
            concurrency: 2,
          })

          if (!disposed) {
            studio = [probe, bench]
            backend?.uploadStudio(probe, bench)
            refreshCard?.()
            backdrop.invalidate()
            onFontsReady?.()
          }
        }).pipe(Effect.ignore)
      )
    }

    let lastZoom = 0
    let lastMatrices: RackCameraMatrices = computeCameraMatrices(rig, cssWidth, cssHeight, currentLayout)

    const badgeTarget = (slot: DOMRect) => {
      const bounds = canvas.getBoundingClientRect()

      return badgeLanding(lastMatrices.invViewProjGl, cssWidth, cssHeight, {
        x: slot.x - bounds.x,
        y: slot.y - bounds.y,
        width: slot.width,
        height: slot.height,
      })
    }

    cardStudios.set(canvas, (dialog, badge) => {
      refreshCard = () => {
        releaseCard?.()
        releaseCard =
          backend === null
            ? undefined
            : mountCardFoil(dialog, badge, {
                create: backend.createCard,
                probe: studio?.[0] ?? null,
                target: badgeTarget,
                eye: lastMatrices.eye,
                time: uniformData[19] ?? 0,
              })
      }

      refreshCard()

      return () => {
        refreshCard = undefined
        releaseCard?.()
        releaseCard = undefined
      }
    })

    let pcbCanvas: HTMLCanvasElement | undefined
    let lastPcbKey = ""
    let lastAlarm = 0
    let serviceBay = false

    const updatePcb = (state: RackSceneState) => {
      const { alarmRemainingMs = 0, ...telemetry } = state.pcbState ?? {}
      const key = JSON.stringify([telemetry, alarmRemainingMs > 0])
      const tick = Math.round(alarmRemainingMs / 10)
      const alarmOnly = lastPcbKey === key

      if (alarmOnly && tick === lastAlarm) {
        return
      }

      if (!pcbCanvas) {
        pcbCanvas = document.createElement("canvas")
        pcbCanvas.width = PcbWidth
        pcbCanvas.height = PcbHeight
      }

      const context = pcbCanvas.getContext("2d")

      if (context !== null) {
        if (alarmOnly) {
          paintAlarm(context, alarmRemainingMs)
          backend?.uploadPcbTexture(pcbCanvas, [AlarmRegion])
        } else {
          paintPcbTexture(context, state.pcbState)
          backend?.uploadPcbTexture(pcbCanvas)
        }

        lastAlarm = tick
        lastPcbKey = key
        backdrop.invalidate()
      }
    }

    const invalidateFonts = (): void => {
      lastPcbKey = ""
      preparedPaper = null
      paperCanvases.clear()
      uploadedTopKey = ""
      uploadedNextKey = ""
      lastAtlasState = null
      trackCrt = createCrtUploadTracker()
      backdrop.invalidate()
      animator.reset()
      crtCache = createCrtStaticLayerCache()
      uploadStickerAtlas(backend, fontPreset)
      backend?.uploadManuals(createManualAtlas())
    }

    if (!fontsReady && loading !== null) {
      yield* Effect.forkDetach(
        Fiber.await(loading).pipe(
          Effect.andThen(
            Effect.sync(() => {
              if (!disposed) {
                invalidateFonts()
                onFontsReady?.()
              }
            })
          )
        )
      )
    }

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
        const staticMesh = buildStaticHardwareMesh(layout, display.isTouchNarrow ? "mobile" : "full", serviceBay)
        staticTriangles = staticMesh.indexCount / 3
        backend.uploadStaticMesh(staticMesh)
        backdrop.invalidate()
      }
    }

    uploadStaticForLayout(currentLayout)

    const resizeBuffer = () => {
      const dpr = serviceBay && cssWidth <= 480 ? Math.max(2, display.dpr) : display.dpr
      backend?.resize(Math.round(cssWidth * dpr), Math.round(cssHeight * dpr))
    }

    const resizeTargets = (): void => {
      const next = displayFor(currentLayout.mode)
      const rebuild = display.isTouchNarrow !== next.isTouchNarrow || atlasCanvas.width !== currentLayout.atlasWidth
      display = next
      backdrop.invalidate()

      if (rebuild) {
        if (!display.isTouchNarrow) {
          animator.dispose()
        }

        releaseCard?.()
        releaseCard = undefined
        backend?.dispose()
        atlasCanvas.width = currentLayout.atlasWidth
        atlasCanvas.height = currentLayout.atlasHeight
        crtCanvas = createCrtCanvas(display.crtSize)
        crtCtx = crtCanvas.getContext("2d")
        backend = createBackend()
        invalidateFonts()
        uploadStaticForLayout(currentLayout)

        if (studio !== null) {
          backend?.uploadStudio(...studio)
        }
      }

      uniformData[34] = display.isTouchNarrow ? 1 : 0
      resizeBuffer()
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
      resizeTargets()
      lastZoom = 0
      lastMatrices = computeCameraMatrices(rig, cssWidth, cssHeight, currentLayout)
      refreshCard?.()
    }

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect()
      cssWidth = Math.max(320, Math.round(rect.width || canvas.clientWidth || 1384))
      cssHeight = Math.max(240, Math.round(rect.height || canvas.clientHeight || 828))
      resizeTargets()
      lastZoom = 0
      lastMatrices = computeCameraMatrices(rig, cssWidth, cssHeight, currentLayout)
      refreshCard?.()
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
      rig.orbitYaw = Math.max(-0.32, Math.min(0.32, yawRad))
      rig.orbitPitch = Math.max(-0.2, Math.min(0.2, pitchRad))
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
        branchMode: state.branchMode ?? "all",
        singleBias: state.singleBias,
        traceScope: state.traceScope !== false,
        audioEnabled: state.audioEnabled,
        mobileCodeOpen: state.mobileCodeOpen ?? false,
        run: state.run,
      }

      const dirty = panelAtlasDirtyRects(lastAtlasState, atlasState)
      lastAtlasState = atlasState

      if (dirty === null) {
        backdrop.invalidate()
        paintPanelAtlas(atlasCtx, atlasState)
        backend?.uploadPanelAtlas(atlasCanvas, null)
      } else if (dirty.length > 0) {
        backdrop.invalidate()
        paintPanelAtlasRegions(atlasCtx, atlasState, dirty)
        backend?.uploadPanelAtlas(atlasCanvas, dirty)
      }
    }

    const stepRetrigger = (state: RackSceneState, dtSec: number): number => {
      const nextKey = `${state.programId}|${state.wiring.orange ?? "-"}|${state.wiring.cyan ?? "-"}|${state.branchMode ?? "all"}|${state.singleBias}|${state.run?.request.seed ?? 0}`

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
        wiring: state.wiring,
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

      const dragging = state.drag !== null || state.knobDragging === true
      const update = trackCrt(crtState, dragging)

      if (update?.dirtyRect === null) {
        animator.reset()
      } else if (display.isTouchNarrow) {
        const frame = animator.take()

        if (!dragging && frame !== null) {
          backend?.uploadCrtTexture(frame.pixels, frame.rect)
        }

        if (update !== null && animator.schedule(crtState, crtCache, update.dirtyRect)) {
          return
        }
      }

      if (update !== null) {
        const region = display.isTouchNarrow ? update.dirtyRect : null
        const src = paintCrtTexture(crtCtx, crtState, crtCache, region, kind === "webgl2")
        const crop = !display.isTouchNarrow && kind === "webgpu"
        backend?.uploadCrtTexture(src, crop || src !== crtCanvas ? update.dirtyRect : null)
      }
    }

    const cameraMoving = (): boolean =>
      Math.abs(rig.yaw - (rig.targetYaw + rig.orbitYaw)) > 0.00001 ||
      Math.abs(rig.pitch - (rig.targetPitch + rig.orbitPitch)) > 0.00001

    const updateCamera = (state: RackSceneState, dtSec: number): void => {
      const { yaw, pitch, rearOrbit, drawerOffset } = rig
      const zoom = state.launchingCartridge?.expandProgress ?? 0
      stepCameraRig(
        rig,
        dtSec,
        state.reducedMotion,
        currentLayout,
        state.chassisOpen,
        stackedDrawer.matches ? 0 : state.chassisDrawerOffset
      )

      if (!state.reducedMotion && !cameraMoving()) {
        rig.yaw = rig.targetYaw + rig.orbitYaw
        rig.pitch = rig.targetPitch + rig.orbitPitch
      }

      if (
        rig.yaw !== yaw ||
        rig.pitch !== pitch ||
        zoom !== lastZoom ||
        rearOrbit !== rig.rearOrbit ||
        drawerOffset !== rig.drawerOffset
      ) {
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

    const updateStudio = (dtSec: number, reducedMotion: boolean): number => {
      if (studio === null) {
        return 0
      }

      return Math.min(1, (uniformData[33] ?? 0) + (reducedMotion ? 1 : dtSec * 5))
    }

    const submitFrame = (target: RackGpuBackend, meshes: DynamicHardwareMeshes, retriggerPulse: number) => {
      const badgeOffset = dyn.restingFrame?.under.opaque.indexCount

      const rackDirty =
        (!display.isTouchNarrow && badgeOffset === undefined) ||
        backdrop.needsRender(meshes, lastMatrices, uniformData[33] ?? 0, retriggerPulse)

      if (profile !== null) {
        profile.dpr = display.dpr
        profile.mode = rackDirty ? "full" : "fast"
        const animatedTriangles = display.isTouchNarrow ? 2 : (DesktopGlassIndices + BadgeIndices) / 3
        profile.triangles = rackDirty
          ? staticTriangles + (meshes.opaque.indexCount + meshes.transparent.indexCount) / 3
          : animatedTriangles
      }

      target.renderFrame({
        badgeOffset: badgeOffset ?? 0,
        rackDirty,
        uniformData,
        dynamicOpaque: meshes.opaque,
        dynamicTransparent: meshes.transparent,
      })
    }

    const updateChassis = (state: RackSceneState, dtSec: number) => {
      const requestedMode = state.layoutMode ?? (cssWidth <= LiveCrtMobileBreakpointPx ? "portrait" : "landscape")
      const opening = state.chassisOpen === true
      ensureLayoutMode(opening || rig.rearOrbit > 0 ? "landscape" : requestedMode)
      updateCamera(state, dtSec)
      const active = opening || rig.rearOrbit > 0

      if (serviceBay !== active) {
        serviceBay = active
        canvas.dataset.serviceBay = String(active)
        resizeBuffer()
        uploadStaticForLayout(currentLayout)
      }

      if (serviceBay) {
        updatePcb(state)
        const signals = pcbSignals(state.pcbState)

        if (!state.reducedMotion && (signals.frozen || signals.forked || signals.webhook || signals.alarm)) {
          backdrop.invalidate()
        }
      } else {
        ensureLayoutMode(requestedMode)
      }
    }

    let ownerLift = 0
    let serviceLift = 0

    const render = (state: RackSceneState, dtSec: number): ProjectedUiAnchors => {
      updateChassis(state, dtSec)
      ownerLift = state.ownerLift ?? 0
      serviceLift = state.serviceLift ?? 0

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
      const crtStart = profile === null ? 0 : performance.now()
      updateCrt(state, resolved)

      if (profile !== null) {
        profile.crtMs = performance.now() - crtStart
      }

      if (backend !== null) {
        const meshes = buildDynamicHardwareMeshes(
          dyn,
          state,
          dtSec,
          currentLayout,
          display.isTouchNarrow ? "mobile" : "full",
          serviceBay ? rig.doorOpen : undefined
        )

        const vp = backend.kind === "webgpu" ? lastMatrices.viewProjGpu : lastMatrices.viewProjGl
        uniformData.set(vp, 0)
        uniformData[35] = rig.rearOrbit
        uniformData[33] = updateStudio(dtSec, state.reducedMotion)
        uniformData[16] = lastMatrices.eye.x
        uniformData[17] = lastMatrices.eye.y
        uniformData[18] = lastMatrices.eye.z
        uniformData[19] = state.reducedMotion ? 0 : state.clock * 0.001
        const angle = rig.rearOrbit * Math.PI
        const c = Math.cos(angle)
        const s = Math.sin(angle)
        uniformData[20] = StudioKeyLightDir.x * c + StudioKeyLightDir.z * s
        uniformData[21] = StudioKeyLightDir.y
        uniformData[22] = StudioKeyLightDir.z * c - StudioKeyLightDir.x * s
        uniformData[23] = resolved.status === "patched" ? 0.95 : 0.35
        uniformData[24] = StudioFillLightDir.x * c + StudioFillLightDir.z * s
        uniformData[25] = StudioFillLightDir.y
        uniformData[26] = StudioFillLightDir.z * c - StudioFillLightDir.x * s
        uniformData[27] = retriggerPulse
        uniformData[28] = currentLayout.crtBouncePos.x
        uniformData[29] = currentLayout.crtBouncePos.y
        uniformData[30] = currentLayout.crtBouncePos.z
        uniformData[31] = state.reducedMotion ? 0 : 1

        uniformData.set(dyn.cableShadow, 36)
        uniformData.set(dyn.cableShadowBounds, 36 + dyn.cableShadow.length)

        submitFrame(backend, meshes, retriggerPulse)
      }

      return projectAnchors(
        lastMatrices.viewProjGl,
        cssWidth,
        cssHeight,
        dyn.cartridgeLifts,
        currentLayout,
        state.noteLift ?? 0,
        ownerLift,
        serviceLift
      )
    }

    const pick = (localX: number, localY: number): PickResult3D =>
      pickScene3D(
        lastMatrices.invViewProjGl,
        localX,
        localY,
        cssWidth,
        cssHeight,
        dyn.cartridgeLifts,
        currentLayout,
        rig.rearOrbit,
        rig.doorOpen,
        ownerLift,
        serviceLift
      )

    const pickCrtTrace = (u: number, v: number, state: RackSceneState): number | null =>
      pickCrtTraceAtUv(u, v, state.run, state.budgetLimit, crtAspectOf(currentLayout))

    const dragWorldAt = (localX: number, localY: number): Vec3 | null => {
      const ray = screenRay(lastMatrices.invViewProjGl, localX, localY, cssWidth, cssHeight)

      return dragPanelAt(ray, currentLayout)
    }

    const dispose = (): void => {
      disposed = true
      cardStudios.delete(canvas)
      refreshCard = undefined
      releaseCard?.()
      releaseCard = undefined
      animator.dispose()

      backend?.dispose()
      factory.dispose?.()
    }

    return {
      kind,
      fontPreset,
      getLayout: () => currentLayout,
      get isTouchNarrow() {
        return display.isTouchNarrow
      },
      profile,
      resize,
      invalidateFonts,
      setPointerParallax,
      setOrbitOffset,
      getOrbitOffset,
      badgeTarget,
      render,
      pick,
      pickCrtTrace,
      dragWorldAt,
      dispose,
    }
  })
