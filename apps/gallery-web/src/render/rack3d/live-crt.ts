import { Option, Schema } from "effect"

import type { Work, WorkId } from "#domain/catalog"
import { WorkIdSchema } from "#domain/catalog"

import type { FoleyCue } from "../../app-message.ts"
import { CartridgeInsertDurationMs, CartridgeLockInDurationMs, smootherStep } from "./controls.ts"
import type { LaunchingCartridge3D } from "./scene.ts"

export type LiveCrtPhase =
  | "inserting"
  | "booting"
  | "crt-live"
  | "zooming-in"
  | "fullscreen"
  | "zooming-out"
  | "ejecting"

export const LiveCrtInsertMs = CartridgeInsertDurationMs

export const LiveCrtBootMinMs = CartridgeLockInDurationMs

export const LiveCrtBootFallbackMs = 1800

export const LiveCrtRevealFadeMs = 135

export const LiveCrtWarmupMs = 120

export const LiveCrtRevealHoldMs = 560

export const LiveCrtZoomInMs = 580

export const LiveCrtZoomOutMs = 540

export const LiveCrtFadeOutMs = 160

export const LiveCrtEjectMs = 720

export const LiveCrtTopBarDesktopPx = 28

export const LiveCrtTopBarMobilePx = 34

export const LiveCrtMobileBreakpointPx = 980

export const LiveCrtInsertZoomEnd = 0.1

export const LiveCrtBootZoomCeiling = 0.22

export const LiveCrtLiveZoomEnd = 0.44

export const LiveCrtZoomOutTailEnd = 0.05

export const LiveCrtZoomInCruise = 1.05

export const liveCrtTopBarPx = (stageW: number): number =>
  stageW <= LiveCrtMobileBreakpointPx ? LiveCrtTopBarMobilePx : LiveCrtTopBarDesktopPx

export interface LiveCrtRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface LiveCrtSession {
  readonly workId: WorkId
  readonly href: string
  readonly accent: string
  readonly bandTop: string
  readonly label: string
  readonly name: string
  readonly code: string
  readonly phase: LiveCrtPhase
  readonly startedAtMs: number
  readonly phaseStartedAtMs: number
  readonly iframeReady: boolean
  readonly pushedHistory: boolean
  readonly reducedMotion: boolean
  readonly zoomAtPhaseStart: number
  readonly zoomVelAtPhaseStart: number
  readonly ejectFromInsert: number
}

export interface LiveCrtStepResult {
  readonly session: LiveCrtSession | null
  readonly enteredPhase: LiveCrtPhase | "idle" | null
  readonly shouldUnmountIframe: boolean
}

export interface LiveCrtVisuals {
  readonly portalOpacity: number
  readonly bezelOpacity: number
  readonly topBarPx: number
  readonly viewportRect: LiveCrtRect
  readonly clipPath: string
  readonly viewportTransform: string
  readonly viewportFilter: string
  readonly frameTransform: string
  readonly opticsOpacity: number
  readonly crtOpticsStrength: number
  readonly phosphorWarmup: number
  readonly borderRadiusPx: number
  readonly interactive: boolean
  readonly showEjectPill: boolean
  readonly zoomProgress: number
}

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value))

const smoothStep = (value: number): number => {
  const t = clamp01(value)

  return t * t * (3 - 2 * t)
}

const quinticStep = (value: number): number => {
  const t = clamp01(value)

  return t * t * t * (10 + t * (-15 + t * 6))
}

export const hermiteZoom = (
  z0: number,
  v0: number,
  z1: number,
  v1: number,
  durationMs: number,
  elapsedMs: number
): number => {
  const span = Math.max(1, durationMs)
  const u = clamp01(elapsedMs / span)
  const u2 = u * u
  const u3 = u2 * u

  return (2 * u3 - 3 * u2 + 1) * z0 + (u3 - 2 * u2 + u) * span * v0 + (3 * u2 - 2 * u3) * z1 + (u3 - u2) * span * v1
}

const monotoneSlope = (slope: number, delta: number, durationMs: number): number => {
  const limit = (2.6 * Math.abs(delta)) / Math.max(1, durationMs)

  return delta >= 0 ? Math.max(0, Math.min(limit, slope)) : Math.min(0, Math.max(-limit, slope))
}

const carriedSlope = (slope: number, from: number, delta: number, durationMs: number): number => {
  const span = Math.max(1, durationMs)

  if (slope >= 0 && delta < 0) {
    return Math.min(slope, ((1 - from) * 27 * 0.95) / (4 * span))
  }

  if (slope <= 0 && delta > 0) {
    return Math.max(slope, (-from * 27 * 0.95) / (4 * span))
  }

  return monotoneSlope(slope, delta, span)
}

const insertExpandAt = (elapsedMs: number): number => {
  const t = clamp01(elapsedMs / LiveCrtInsertMs)

  return LiveCrtInsertZoomEnd * t * t
}

const bootExpandAt = (startZoom: number, startVel: number, elapsedMs: number): number => {
  const span = Math.max(0.02, LiveCrtBootZoomCeiling - startZoom)
  const rate = Math.max(0, startVel) / span

  return startZoom + span * (1 - Math.exp(-rate * Math.max(0, elapsedMs)))
}

const liveCruiseVel = (1 - LiveCrtLiveZoomEnd) / (LiveCrtZoomInMs * LiveCrtZoomInCruise)

const liveExpandAt = (startZoom: number, startVel: number, elapsedMs: number): number => {
  const delta = LiveCrtLiveZoomEnd - startZoom
  const v0 = carriedSlope(startVel, startZoom, delta, LiveCrtRevealHoldMs)
  const v1 = monotoneSlope(liveCruiseVel, delta, LiveCrtRevealHoldMs)

  return hermiteZoom(startZoom, v0, LiveCrtLiveZoomEnd, v1, LiveCrtRevealHoldMs, elapsedMs)
}

const zoomInExpandAt = (startZoom: number, startVel: number, elapsedMs: number): number => {
  const v0 = carriedSlope(startVel, startZoom, 1 - startZoom, LiveCrtZoomInMs)

  return Math.min(1, hermiteZoom(startZoom, v0, 1, 0, LiveCrtZoomInMs, elapsedMs))
}

const LiveCrtZoomOutSpanMs = LiveCrtZoomOutMs + LiveCrtFadeOutMs

const zoomOutTailVel = (-1.5 * LiveCrtZoomOutTailEnd) / LiveCrtEjectMs

const quinticZoom = (z0: number, v0: number, z1: number, v1: number, durationMs: number, elapsedMs: number): number => {
  const span = Math.max(1, durationMs)
  const u = clamp01(elapsedMs / span)
  const u3 = u * u * u
  const u4 = u3 * u
  const u5 = u4 * u

  return (
    (1 - 10 * u3 + 15 * u4 - 6 * u5) * z0 +
    (u - 6 * u3 + 8 * u4 - 3 * u5) * span * v0 +
    (-4 * u3 + 7 * u4 - 3 * u5) * span * v1 +
    (10 * u3 - 15 * u4 + 6 * u5) * z1
  )
}

const zoomOutExpandAt = (startZoom: number, startVel: number, elapsedMs: number): number => {
  const target = Math.min(startZoom, LiveCrtZoomOutTailEnd)
  const v0 = carriedSlope(startVel, startZoom, target - startZoom, LiveCrtZoomOutSpanMs)
  const v1 = target < LiveCrtZoomOutTailEnd ? 0 : zoomOutTailVel

  return Math.max(0, Math.min(1, quinticZoom(startZoom, v0, target, v1, LiveCrtZoomOutSpanMs, elapsedMs)))
}

const ejectExpandAt = (startZoom: number, startVel: number, elapsedMs: number, ejectDurationMs: number): number => {
  if (startZoom <= 0.0001) {
    return 0
  }

  const v0 = carriedSlope(startVel, startZoom, -startZoom, ejectDurationMs)

  return Math.max(0, hermiteZoom(startZoom, v0, 0, 0, ejectDurationMs, elapsedMs))
}

export const ejectTravelAt = (value: number): number => {
  const t = clamp01(value)

  return t * t * (2 - t)
}

const ejectDurationOf = (session: LiveCrtSession): number => Math.max(180, LiveCrtEjectMs * session.ejectFromInsert)

export const createLiveCrtSession = (work: Work, startedAtMs: number, reducedMotion: boolean): LiveCrtSession => ({
  workId: work.id,
  href: work.path,
  accent: work.accent,
  bandTop: work.bandTop,
  label: work.label,
  name: work.name,
  code: work.code,
  phase: reducedMotion ? "fullscreen" : "inserting",
  startedAtMs,
  phaseStartedAtMs: startedAtMs,
  iframeReady: false,
  pushedHistory: false,
  reducedMotion,
  zoomAtPhaseStart: reducedMotion ? 1 : 0,
  zoomVelAtPhaseStart: 0,
  ejectFromInsert: 1,
})

export const markLiveCrtIframeReady = (session: LiveCrtSession): LiveCrtSession =>
  session.iframeReady ? session : { ...session, iframeReady: true }

export const markLiveCrtHistoryPushed = (session: LiveCrtSession, pushed: boolean): LiveCrtSession =>
  session.pushedHistory === pushed ? session : { ...session, pushedHistory: pushed }

const zoomAtElapsed = (session: LiveCrtSession, elapsed: number): number => {
  const z0 = session.zoomAtPhaseStart
  const v0 = session.zoomVelAtPhaseStart

  if (session.phase === "fullscreen") {
    return 1
  }

  if (session.phase === "inserting") {
    return insertExpandAt(elapsed)
  }

  if (session.phase === "booting") {
    return bootExpandAt(z0, v0, elapsed)
  }

  if (session.phase === "crt-live") {
    return liveExpandAt(z0, v0, elapsed)
  }

  if (session.phase === "zooming-in") {
    return zoomInExpandAt(z0, v0, elapsed)
  }

  if (session.phase === "zooming-out") {
    return zoomOutExpandAt(z0, v0, elapsed)
  }

  return ejectExpandAt(z0, v0, elapsed, ejectDurationOf(session))
}

export const currentZoomProgressOf = (session: LiveCrtSession, nowMs: number): number => {
  if (session.reducedMotion) {
    return session.phase === "fullscreen" ? 1 : 0
  }

  return zoomAtElapsed(session, Math.max(0, nowMs - session.phaseStartedAtMs))
}

const ZoomSlopeProbeMs = 0.25

export const currentZoomVelocityOf = (session: LiveCrtSession, nowMs: number): number => {
  if (session.reducedMotion || session.phase === "fullscreen") {
    return 0
  }

  const elapsed = Math.max(ZoomSlopeProbeMs, nowMs - session.phaseStartedAtMs)

  return (zoomAtElapsed(session, elapsed) - zoomAtElapsed(session, elapsed - ZoomSlopeProbeMs)) / ZoomSlopeProbeMs
}

const enterPhase = (session: LiveCrtSession, phase: LiveCrtPhase, atMs: number): LiveCrtSession => ({
  ...session,
  phase,
  phaseStartedAtMs: atMs,
  zoomAtPhaseStart: currentZoomProgressOf(session, atMs),
  zoomVelAtPhaseStart: currentZoomVelocityOf(session, atMs),
})

export const requestLiveCrtReturn = (session: LiveCrtSession, nowMs: number): LiveCrtSession | null => {
  if (session.reducedMotion) {
    return null
  }

  if (session.phase === "zooming-out" || session.phase === "ejecting") {
    return session
  }

  if (session.phase === "inserting") {
    const insertNow = clamp01((nowMs - session.phaseStartedAtMs) / LiveCrtInsertMs)

    return { ...enterPhase(session, "ejecting", nowMs), ejectFromInsert: Math.max(0.05, insertNow) }
  }

  if (session.phase === "booting") {
    return { ...enterPhase(session, "ejecting", nowMs), ejectFromInsert: 1 }
  }

  return { ...enterPhase(session, "zooming-out", nowMs), ejectFromInsert: 1 }
}

export const advanceLiveCrtSession = (session: LiveCrtSession, nowMs: number): LiveCrtStepResult => {
  if (session.reducedMotion) {
    return { session, enteredPhase: null, shouldUnmountIframe: false }
  }

  const elapsed = Math.max(0, nowMs - session.phaseStartedAtMs)
  const boundary = (durationMs: number) => session.phaseStartedAtMs + durationMs

  if (session.phase === "inserting" && elapsed >= LiveCrtInsertMs) {
    return {
      session: enterPhase(session, "booting", boundary(LiveCrtInsertMs)),
      enteredPhase: "booting",
      shouldUnmountIframe: false,
    }
  }

  if (session.phase === "booting") {
    const totalElapsed = Math.max(0, nowMs - session.startedAtMs)
    const readyToReveal = elapsed >= LiveCrtBootMinMs && (session.iframeReady || totalElapsed >= LiveCrtBootFallbackMs)

    if (readyToReveal) {
      return { session: enterPhase(session, "crt-live", nowMs), enteredPhase: "crt-live", shouldUnmountIframe: false }
    }
  }

  if (session.phase === "crt-live" && elapsed >= LiveCrtRevealHoldMs) {
    return {
      session: enterPhase(session, "zooming-in", boundary(LiveCrtRevealHoldMs)),
      enteredPhase: "zooming-in",
      shouldUnmountIframe: false,
    }
  }

  if (session.phase === "zooming-in" && elapsed >= LiveCrtZoomInMs) {
    return {
      session: { ...enterPhase(session, "fullscreen", boundary(LiveCrtZoomInMs)), zoomAtPhaseStart: 1 },
      enteredPhase: "fullscreen",
      shouldUnmountIframe: false,
    }
  }

  if (session.phase === "zooming-out" && elapsed >= LiveCrtZoomOutSpanMs) {
    return {
      session: { ...enterPhase(session, "ejecting", boundary(LiveCrtZoomOutSpanMs)), ejectFromInsert: 1 },
      enteredPhase: "ejecting",
      shouldUnmountIframe: true,
    }
  }

  if (session.phase === "ejecting" && elapsed >= ejectDurationOf(session)) {
    return { session: null, enteredPhase: "idle", shouldUnmountIframe: true }
  }

  return { session, enteredPhase: null, shouldUnmountIframe: false }
}

export const liveCrtFoleyCueOf = (previous: LiveCrtPhase, entered: LiveCrtPhase | "idle" | null): FoleyCue | null => {
  if (entered === "booting") {
    return "cartridge-seat"
  }

  if (entered === "crt-live") {
    return "crt-power-on"
  }

  if (entered === "ejecting") {
    return previous === "inserting" ? "cartridge-release" : "cartridge-eject"
  }

  if (entered === "idle") {
    return "cartridge-rest"
  }

  return null
}

export const liveCrtSeatedAtMs = (session: LiveCrtSession): number => session.startedAtMs + LiveCrtInsertMs

export const liveCrtScenePose = (session: LiveCrtSession, nowMs: number): LaunchingCartridge3D => {
  const elapsed = Math.max(0, nowMs - session.phaseStartedAtMs)
  const expandProgress = currentZoomProgressOf(session, nowMs)
  const settleMs = Math.max(0, nowMs - liveCrtSeatedAtMs(session))

  if (session.phase === "inserting") {
    return {
      workId: session.workId,
      phase: "inserting",
      insertProgress: clamp01(elapsed / LiveCrtInsertMs),
      lockInProgress: 0,
      expandProgress,
      showCrtBoot: true,
      ejecting: false,
      settleMs: 0,
    }
  }

  if (session.phase === "booting") {
    return {
      workId: session.workId,
      phase: "lockin",
      insertProgress: 1,
      lockInProgress: smootherStep(clamp01(elapsed / LiveCrtBootMinMs)),
      expandProgress,
      showCrtBoot: true,
      ejecting: false,
      settleMs,
    }
  }

  if (session.phase === "crt-live") {
    return {
      workId: session.workId,
      phase: "lockin",
      insertProgress: 1,
      lockInProgress: 1,
      expandProgress,
      showCrtBoot: true,
      ejecting: false,
      settleMs,
    }
  }

  if (session.phase === "zooming-in" || session.phase === "fullscreen") {
    return {
      workId: session.workId,
      phase: session.phase === "fullscreen" ? "done" : "expanding",
      insertProgress: 1,
      lockInProgress: 1,
      expandProgress,
      showCrtBoot: true,
      ejecting: false,
      settleMs,
    }
  }

  if (session.phase === "zooming-out") {
    const fadeT = elapsed > LiveCrtZoomOutMs ? clamp01((elapsed - LiveCrtZoomOutMs) / LiveCrtFadeOutMs) : 0

    return {
      workId: session.workId,
      phase: fadeT > 0.001 ? "lockin" : "expanding",
      insertProgress: 1,
      lockInProgress: 1 - smootherStep(fadeT),
      expandProgress,
      showCrtBoot: false,
      ejecting: true,
      settleMs,
    }
  }

  const travel = ejectTravelAt(elapsed / ejectDurationOf(session))

  return {
    workId: session.workId,
    phase: "inserting",
    insertProgress: session.ejectFromInsert * (1 - travel),
    lockInProgress: 0,
    expandProgress,
    showCrtBoot: false,
    ejecting: true,
    settleMs: 0,
  }
}

const crtViewportFilterOf = (crtOpticsStrength: number, phosphorWarmup: number): string => {
  if (crtOpticsStrength <= 0.001 && phosphorWarmup <= 0.001) {
    return "none"
  }

  const contrast = (1 + 0.1 * crtOpticsStrength).toFixed(3)
  const saturate = (1 + 0.16 * crtOpticsStrength).toFixed(3)
  const brightness = (1 + 0.04 * crtOpticsStrength + 0.2 * phosphorWarmup).toFixed(3)

  return `contrast(${contrast}) saturate(${saturate}) brightness(${brightness})`
}

const softFloorGap = (gap: number, knee: number): number => (gap >= knee ? gap : knee * Math.exp(gap / knee - 1))

export const computeLiveCrtVisuals = (
  session: LiveCrtSession,
  nowMs: number,
  crtRect: LiveCrtRect,
  stageW: number,
  stageH: number,
  topBarPx?: number
): LiveCrtVisuals => {
  const safeW = Math.max(1, stageW)
  const safeH = Math.max(1, stageH)
  const resolvedTopBarPx = Math.max(0, Math.min(safeH - 1, topBarPx ?? liveCrtTopBarPx(safeW)))
  const contentH = Math.max(1, safeH - resolvedTopBarPx)
  const viewportRect: LiveCrtRect = { left: 0, top: resolvedTopBarPx, width: safeW, height: contentH }
  const elapsed = Math.max(0, nowMs - session.phaseStartedAtMs)
  const z = currentZoomProgressOf(session, nowMs)

  if (session.phase === "inserting" || session.phase === "booting" || session.phase === "ejecting") {
    return {
      portalOpacity: 0,
      bezelOpacity: 0,
      topBarPx: resolvedTopBarPx,
      viewportRect,
      clipPath: "inset(0px 0px 0px 0px round 0px)",
      viewportTransform: "translate3d(0px, 0px, 0) scale(1)",
      viewportFilter: "none",
      frameTransform: "translate3d(0px, 0px, 0) scale(0.01, 0.01)",
      opticsOpacity: 0,
      crtOpticsStrength: 0,
      phosphorWarmup: 0,
      borderRadiusPx: 18,
      interactive: false,
      showEjectPill: false,
      zoomProgress: z,
    }
  }

  if (session.phase === "fullscreen") {
    return {
      portalOpacity: 1,
      bezelOpacity: 1,
      topBarPx: resolvedTopBarPx,
      viewportRect,
      clipPath: "none",
      viewportTransform: "none",
      viewportFilter: "none",
      frameTransform: "translate3d(0px, 0px, 0) scale(1, 1)",
      opticsOpacity: 0,
      crtOpticsStrength: 0,
      phosphorWarmup: 0,
      borderRadiusPx: 0,
      interactive: true,
      showEjectPill: true,
      zoomProgress: 1,
    }
  }

  const rawLeft = Math.max(0, Math.min(safeW, crtRect.left))
  const rawTop = Math.max(0, Math.min(safeH, crtRect.top))
  const rawRight = Math.max(rawLeft + 1, Math.min(safeW, crtRect.left + crtRect.width))
  const rawBottom = Math.max(rawTop + 1, Math.min(safeH, crtRect.top + crtRect.height))
  const tail = quinticStep((z - 0.62) / 0.38)
  const topGap = softFloorGap(rawTop - resolvedTopBarPx, Math.max(1, resolvedTopBarPx))
  const boxLeft = rawLeft * (1 - tail)
  const boxTop = Math.min(safeH - 1, resolvedTopBarPx + topGap * (1 - tail))
  const boxRight = rawRight + (safeW - rawRight) * tail
  const boxBottom = Math.max(boxTop + 1, rawBottom + (safeH - rawBottom) * tail)
  const boxW = Math.max(1, boxRight - boxLeft)
  const boxH = Math.max(1, boxBottom - boxTop)
  const coverTop = Math.min(boxTop, rawTop)

  const clipTop = Math.max(0, coverTop)
  const clipRight = Math.max(0, safeW - (boxLeft + boxW))
  const clipBottom = Math.max(0, safeH - (boxTop + boxH))
  const clipLeft = Math.max(0, boxLeft)
  const invZ = 1 - z
  const borderRadiusPx = Math.max(0, Math.round(180 * invZ * invZ) / 10)

  const scaleX = boxW / safeW
  const scaleY = boxH / contentH
  const scale = Math.max(0.15, Math.min(1, Math.min(scaleX, scaleY)))
  const scaledW = safeW * scale
  const scaledH = contentH * scale
  const tx = boxLeft + (boxW - scaledW) * 0.5
  const ty = boxTop + (boxH - scaledH) * 0.5 - resolvedTopBarPx

  let portalOpacity = 1

  if (session.phase === "crt-live") {
    portalOpacity = smoothStep(elapsed / LiveCrtRevealFadeMs)
  } else if (session.phase === "zooming-out" && elapsed > LiveCrtZoomOutMs) {
    const fadeElapsed = elapsed - LiveCrtZoomOutMs
    portalOpacity = 1 - smoothStep(fadeElapsed / LiveCrtFadeOutMs)
  }

  const bezelOpacity = session.phase === "crt-live" ? 0 : smoothStep((z - 0.78) / 0.22)
  const punchDissolve = 1 - smoothStep((z - 0.62) / 0.34)
  const crtOpticsStrength = clamp01(punchDissolve)
  const glassApproachBoost = 1 + 0.14 * Math.sin(clamp01((z - 0.2) / 0.6) * Math.PI)
  const opticsOpacity = clamp01(crtOpticsStrength * glassApproachBoost)

  let phosphorWarmup = 0

  if (session.phase === "crt-live") {
    const warmT = clamp01(elapsed / LiveCrtWarmupMs)
    phosphorWarmup = (1 - warmT) * (1 - warmT)
  }

  const viewportFilter = crtViewportFilterOf(crtOpticsStrength, phosphorWarmup)
  const frameTop = Math.min(coverTop, Math.max(crtRect.top, -2 * resolvedTopBarPx))
  const frameSx = Math.max(0.01, boxW / safeW)
  const frameSy = Math.max(0.01, (boxTop + boxH - frameTop) / safeH)

  return {
    portalOpacity,
    bezelOpacity,
    topBarPx: resolvedTopBarPx,
    viewportRect,
    clipPath: `inset(${clipTop.toFixed(1)}px ${clipRight.toFixed(1)}px ${clipBottom.toFixed(1)}px ${clipLeft.toFixed(1)}px round ${borderRadiusPx}px)`,
    viewportTransform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`,
    viewportFilter,
    frameTransform: `translate3d(${boxLeft.toFixed(1)}px, ${frameTop.toFixed(1)}px, 0) scale(${frameSx.toFixed(4)}, ${frameSy.toFixed(4)})`,
    opticsOpacity,
    crtOpticsStrength,
    phosphorWarmup,
    borderRadiusPx,
    interactive: false,
    showEjectPill: false,
    zoomProgress: z,
  }
}

export const isGalleryRootHref = (href: string, origin: string): boolean => {
  try {
    const resolved = new URL(href, `${origin}/`)

    return resolved.origin === origin && (resolved.pathname === "/" || resolved.pathname === "/index.html")
  } catch {
    return false
  }
}

const LiveCartridgeHistoryStateSchema = Schema.Struct({
  forkscriptLiveCartridge: WorkIdSchema,
})

const decodeLiveCartridgeHistoryState = Schema.decodeUnknownOption(LiveCartridgeHistoryStateSchema)

export const readLiveCartridgeHistoryWorkId = (): WorkId | null => {
  const historyState: unknown = globalThis.history?.state

  if (historyState === null || historyState === undefined) {
    return null
  }

  const decoded = decodeLiveCartridgeHistoryState(historyState)

  return Option.isSome(decoded) ? decoded.value.forkscriptLiveCartridge : null
}

export type LiveCrtHistoryReturnAction = "none" | "back" | "replace"

export const planLiveCrtHistoryReturn = (options: {
  readonly fromPopstate: boolean
  readonly pushedHistory: boolean
  readonly sessionWorkId: WorkId
  readonly currentHistoryWorkId: WorkId | null
  readonly pathname: string
}): LiveCrtHistoryReturnAction => {
  if (options.fromPopstate) {
    return "none"
  }

  if (options.pushedHistory && options.currentHistoryWorkId === options.sessionWorkId) {
    return "back"
  }

  if (options.pushedHistory && options.pathname !== "/" && options.pathname !== "/index.html") {
    return "replace"
  }

  return "none"
}

export const needsGalleryHistoryReplace = (pathname: string): boolean => pathname !== "/" && pathname !== "/index.html"

export const reconcileGalleryHistoryAfterReturn = (options: {
  readonly pathname: string
  readonly defaultTitle: string
  readonly setTitle: (title: string) => void
  readonly replaceRoot: () => void
}): boolean => {
  options.setTitle(options.defaultTitle)

  if (needsGalleryHistoryReplace(options.pathname)) {
    options.replaceRoot()

    return true
  }

  return false
}
