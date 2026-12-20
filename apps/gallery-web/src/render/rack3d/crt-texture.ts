import type { Work } from "#domain/catalog"
import type { PatchRun, PatchTrace, PatchWiring, PendingStep, RegColor, ResolvedPatch } from "#domain/patchbay"
import {
  ColorGraphEdges,
  ColorGraphNodes,
  ColorNodeOrder,
  ColorOptimalBudget,
  ColorRegCosts,
  formatBudgetValue,
  formatOddsRoll,
  formatTracePath,
  isAStar,
  isColorClipped,
  isColorConflict,
  isColorValid,
  isMazeDeadEnd,
  isMazeReached,
  isOddsClipped,
  isOddsTimeUp,
  isOddsWin,
  isRaceFloorClip,
  isRaceOversell,
  isRaceSafe,
  MazeCells,
  MazeCols,
  MazeEdges,
  MazeRows,
  MazeStartCell,
  meanBalanceOf,
  oddsEndHp,
  OddsMaxHp,
  oddsRollCategory,
  OddsTotalBranchUnits,
  oddsTraceWeight,
  parseColorTrace,
  peakTraceOf,
  programSpecs,
  searchCounts,
  searchOutcome,
  summarizeOdds,
} from "#domain/patchbay"

import type { CartridgeLaunchPhase } from "./controls.ts"
import { paintCrtCartridgePreview, paintCrtRomBootScreen } from "./crt-previews.ts"

export interface CrtLaunchOverlay {
  readonly work: Work
  readonly phase: CartridgeLaunchPhase
  readonly progress: number
}

export interface CrtTextureState {
  readonly resolved: ResolvedPatch
  readonly wiring?: PatchWiring
  readonly run: PatchRun | null
  readonly budgetLimit: number
  readonly hoveredTraceId: number | null
  readonly selectedTraceId: number | null
  readonly hoveredWork: Work | undefined
  readonly launchingWork: CrtLaunchOverlay | null
  readonly failure: string | null
  readonly isTouchNarrow: boolean
  readonly aspectRatio: number
  readonly traceScope?: boolean
  readonly animTimeMs?: number
  readonly reducedMotion?: boolean
}

type CrtBrush = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

type CrtOverlay = (ctx: CrtBrush, animTimeMs: number) => void

interface CrtFrame {
  readonly matches: ReturnType<typeof createCrtFrameMatcher>
  readonly canvas: HTMLCanvasElement
  readonly overlay: CrtOverlay | undefined
}

export interface CrtStaticLayerCache {
  frame: CrtFrame | null
  region: CanvasRenderingContext2D | null
  bgKey: string
  bgCanvas: HTMLCanvasElement | null
  mazeKey: string
  mazeCanvas: HTMLCanvasElement | null
}

export const createCrtStaticLayerCache = (): CrtStaticLayerCache => ({
  frame: null,
  region: null,
  bgKey: "",
  bgCanvas: null,
  mazeKey: "",
  mazeCanvas: null,
})

interface RectBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

interface TraceCapsule {
  readonly trace: PatchTrace
  readonly box: RectBox
}

interface TraceBottomDetail {
  readonly tag: string
  readonly tone: "ok" | "warn" | "alert"
  readonly text: string
}

interface RaceEvent {
  readonly actor: "A" | "B"
  readonly op: string
}

interface OddsBar {
  readonly kind: "ko" | "timeup" | "clipped" | "win"
  readonly hp: number
  readonly pct: number
  readonly search: boolean
  readonly traces: readonly PatchTrace[]
  readonly box: RectBox
}

type PlotPoint = readonly [number, number]

const CrtLogicalWidth = 1024

export const crtTextureSize = (isTouchNarrow: boolean): number => (isTouchNarrow ? 768 : 1280)

const MonoFont = '"IBM Plex Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace'

const MazeEdgeKeys = new Set<string>(MazeEdges.flatMap(([a, b]) => [`${a}:${b}`, `${b}:${a}`]))

const MazeCellById = new Map(MazeCells.map((cell) => [cell.id, cell]))

const logicalHeightForAspect = (aspectRatio: number): number => {
  const safeAspect = Math.max(0.75, Math.min(2.2, aspectRatio))

  return Math.round(CrtLogicalWidth / safeAspect)
}

const drawGraticule = (ctx: CrtBrush, width: number, height: number): void => {
  const padX = width * 0.064
  const padY = height * 0.132
  const w = width - padX * 2
  const h = height - padY * 2
  const cols = 8
  const rows = 6

  ctx.save()
  ctx.strokeStyle = "rgba(72, 214, 168, 0.052)"
  ctx.lineWidth = 1.1

  for (let c = 0; c <= cols; c += 1) {
    const x = Math.round(padX + (w * c) / cols) + 0.5
    ctx.beginPath()
    ctx.moveTo(x, padY)
    ctx.lineTo(x, padY + h)
    ctx.stroke()
  }

  for (let r = 0; r <= rows; r += 1) {
    const y = Math.round(padY + (h * r) / rows) + 0.5
    ctx.beginPath()
    ctx.moveTo(padX, y)
    ctx.lineTo(padX + w, y)
    ctx.stroke()
  }

  const midX = Math.round(padX + w * 0.5) + 0.5
  const midY = Math.round(padY + h * 0.5) + 0.5

  ctx.strokeStyle = "rgba(104, 240, 192, 0.13)"
  ctx.lineWidth = 1.25
  ctx.beginPath()
  ctx.moveTo(padX, midY)
  ctx.lineTo(padX + w, midY)
  ctx.moveTo(midX, padY)
  ctx.lineTo(midX, padY + h)
  ctx.stroke()

  ctx.strokeStyle = "rgba(122, 248, 206, 0.22)"
  const subX = w / (cols * 5)
  const subY = h / (rows * 5)

  for (let i = 0; i <= cols * 5; i += 1) {
    const tx = padX + i * subX
    const tick = i % 5 === 0 ? 6.5 : 3
    ctx.beginPath()
    ctx.moveTo(tx, midY - tick)
    ctx.lineTo(tx, midY + tick)
    ctx.stroke()
  }

  for (let i = 0; i <= rows * 5; i += 1) {
    const ty = padY + i * subY
    const tick = i % 5 === 0 ? 6.5 : 3
    ctx.beginPath()
    ctx.moveTo(midX - tick, ty)
    ctx.lineTo(midX + tick, ty)
    ctx.stroke()
  }

  ctx.restore()
}

const drawClipSpark = (ctx: CrtBrush, x: number, y: number, emphasis: boolean, compact = false): void => {
  const pulse = 0.88 + 0.12 * Math.sin(x * 0.03)
  const scale = compact ? 0.68 : 1
  const radius = (emphasis ? 38 : 26) * pulse * scale

  ctx.save()
  ctx.globalCompositeOperation = "lighter"

  const halo = ctx.createRadialGradient(x, y, 0, x, y, radius * 1.3)
  halo.addColorStop(0, "rgba(255, 232, 234, 0.88)")
  halo.addColorStop(0.26, "rgba(255, 58, 76, 0.68)")
  halo.addColorStop(0.6, "rgba(220, 22, 46, 0.24)")
  halo.addColorStop(1, "rgba(200, 14, 38, 0)")

  ctx.fillStyle = halo
  ctx.beginPath()
  ctx.arc(x, y, radius * 1.3, 0, Math.PI * 2)
  ctx.fill()

  const rays = 10

  for (let i = 0; i < rays; i += 1) {
    const angle = (i / rays) * Math.PI * 2
    const rayLen = (i % 2 === 0 ? radius * 1.08 : radius * 0.54) * (0.9 + 0.1 * Math.sin(i * 2.1))
    ctx.strokeStyle = i % 2 === 0 ? "rgba(255, 178, 186, 0.82)" : "rgba(255, 62, 82, 0.64)"
    ctx.lineWidth = i % 2 === 0 ? 2.4 : 1.6
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(angle) * rayLen, y + Math.sin(angle) * rayLen)
    ctx.stroke()
  }

  ctx.fillStyle = "rgba(255, 248, 250, 0.96)"
  ctx.beginPath()
  ctx.arc(x, y, emphasis ? 5.8 : 4.2, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

const drawPruneCrossSpark = (ctx: CrtBrush, x: number, y: number, emphasis: boolean, compact: boolean): void => {
  let baseArm = compact ? 7.5 : 10

  if (emphasis) {
    baseArm = compact ? 9 : 11.5
  }

  const haloR = baseArm * 2.35

  ctx.save()
  ctx.globalCompositeOperation = "lighter"

  const halo = ctx.createRadialGradient(x, y, 0, x, y, haloR)
  halo.addColorStop(0, "rgba(255, 224, 228, 0.9)")
  halo.addColorStop(0.32, "rgba(255, 58, 82, 0.68)")
  halo.addColorStop(1, "rgba(220, 20, 46, 0)")
  ctx.fillStyle = halo
  ctx.beginPath()
  ctx.arc(x, y, haloR, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = emphasis ? "#fff2f4" : "#ff8d9e"
  ctx.lineWidth = emphasis ? 4.8 : 3.6
  ctx.lineCap = "round"
  ctx.beginPath()
  ctx.moveTo(x - baseArm, y - baseArm)
  ctx.lineTo(x + baseArm, y + baseArm)
  ctx.moveTo(x + baseArm, y - baseArm)
  ctx.lineTo(x - baseArm, y + baseArm)
  ctx.stroke()
  ctx.restore()
}

const drawRoundPill = (ctx: CrtBrush, x: number, y: number, w: number, h: number, r: number): void => {
  const rad = Math.min(r, w * 0.5, h * 0.5)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

const isStepModeRun = (run: PatchRun | null): boolean =>
  run !== null && run.request.handler === "singleRun" && run.request.singleBias === "step"

const pendingStepOf = (run: PatchRun | null): PendingStep | null => run?.result.pendingStep ?? null

const modeLabelOf = (resolved: ResolvedPatch, run: PatchRun | null): string => {
  if (resolved.status !== "patched") {
    return "STANDBY"
  }

  if (resolved.handler === "monteCarlo") {
    return "MONTE CARLO"
  }

  if (resolved.handler === "singleRun") {
    if (isStepModeRun(run)) {
      return pendingStepOf(run) === null ? "STEP · DONE" : "STEP · PAUSED"
    }

    return "SINGLE RUN"
  }

  return run !== null && isAStar(run.request) ? "A* SEARCH" : "BRANCH ALL"
}

const countRaceFailures = (traces: readonly PatchTrace[]): number => {
  let count = 0

  for (const trace of traces) {
    if (isRaceOversell(trace)) {
      count += 1
    }
  }

  return count
}

const countRaceFloorClips = (traces: readonly PatchTrace[]): number => {
  let count = 0

  for (const trace of traces) {
    if (isRaceFloorClip(trace)) {
      count += 1
    }
  }

  return count
}

const countRaceSafe = (traces: readonly PatchTrace[]): number => {
  let count = 0

  for (const trace of traces) {
    if (isRaceSafe(trace)) {
      count += 1
    }
  }

  return count
}

const countMazeReached = (traces: readonly PatchTrace[]): number => {
  let count = 0

  for (const trace of traces) {
    if (isMazeReached(trace)) {
      count += 1
    }
  }

  return count
}

const bestMazeTraceOf = (traces: readonly PatchTrace[]): PatchTrace | undefined => {
  let best: PatchTrace | undefined

  for (const trace of traces) {
    if (isMazeReached(trace) && (best === undefined || trace.balance > best.balance)) {
      best = trace
    }
  }

  return best
}

const minBalanceOf = (traces: readonly PatchTrace[]): number | undefined => {
  let minVal: number | undefined

  for (const trace of traces) {
    if (minVal === undefined || trace.balance < minVal) {
      minVal = trace.balance
    }
  }

  return minVal
}

interface TopHudTone {
  readonly pip: string
  readonly glow: string
  readonly text: string
}

const topHudTone = (failure: string | null, isMc: boolean, isStandby: boolean, isStepPaused: boolean): TopHudTone => {
  if (failure !== null) {
    return { pip: "#ff667e", glow: "rgba(255, 72, 98, 0.65)", text: "#ff9ca9" }
  }

  if (isStepPaused) {
    return { pip: "#f6c453", glow: "rgba(246, 196, 83, 0.68)", text: "#ffe49e" }
  }

  if (isMc) {
    return { pip: "#f5c252", glow: "rgba(245, 194, 82, 0.58)", text: "#ffdf96" }
  }

  if (isStandby) {
    return { pip: "#93a6b8", glow: "rgba(155, 176, 196, 0.35)", text: "#cbd5e1" }
  }

  return { pip: "#4ef0ff", glow: "rgba(57, 229, 245, 0.62)", text: "#9ef8ff" }
}

const drawPhosphorGlow = (
  ctx: CrtBrush,
  glow: string,
  radius: number,
  stroke: () => void = () => {
    ctx.stroke()
  }
): void => {
  if (ctx.canvas.width >= CrtLogicalWidth) {
    ctx.shadowColor = glow
    ctx.shadowBlur = radius

    return
  }

  const alpha = ctx.globalAlpha
  ctx.save()
  ctx.lineJoin = "round"
  ctx.strokeStyle = glow
  ctx.lineWidth = radius * 1.45
  ctx.globalAlpha = alpha * 0.09
  stroke()
  ctx.lineWidth = radius * 0.62
  ctx.globalAlpha = alpha * 0.17
  stroke()
  ctx.restore()
}

const drawGlowingText = (
  ctx: CrtBrush,
  text: string,
  x: number,
  y: number,
  glow: string,
  radius: number,
  maxWidth?: number
): void => {
  drawPhosphorGlow(ctx, glow, radius, () => {
    ctx.strokeText(text, x, y, maxWidth)
  })

  ctx.fillText(text, x, y, maxWidth)
}

const drawScopePip = (ctx: CrtBrush, x: number, y: number, r: number, color: string, glow: string): void => {
  ctx.save()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  drawPhosphorGlow(ctx, glow, r * 3)
  ctx.fill()
  ctx.restore()
}

const drawHairlineRule = (ctx: CrtBrush, x0: number, x1: number, y: number, alpha = 0.14): void => {
  const ry = Math.round(y) + 0.5
  ctx.save()
  ctx.strokeStyle = `rgba(92, 228, 196, ${alpha.toFixed(3)})`
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(x0, ry)
  ctx.lineTo(x1, ry)
  ctx.stroke()
  ctx.restore()
}

const drawMazeTopHudStats = (
  ctx: CrtBrush,
  width: number,
  padX: number,
  topY: number,
  cursorStart: number,
  run: PatchRun,
  isMc: boolean
): void => {
  let cursorX = cursorStart
  const reached = countMazeReached(run.result.traces)
  const reachedText = `${reached}/${run.result.traces.length} REACHED`
  ctx.fillText(reachedText, cursorX, topY + 1)
  cursorX += ctx.measureText(reachedText).width + 16

  if (run.result.clippedCount > 0) {
    ctx.fillStyle = "#ff8f9e"
    ctx.fillText(`${run.result.clippedCount} PRUNED`, cursorX, topY + 1)
  }

  const best = bestMazeTraceOf(run.result.traces)
  const mean = meanBalanceOf(run.result.traces.filter(isMazeReached))

  ctx.textAlign = "right"

  if (isMc && mean !== undefined) {
    ctx.fillStyle = "#ffe296"
    ctx.fillText(`MEAN ${mean}⚡`, width - padX, topY + 1)
  } else if (best === undefined) {
    ctx.fillStyle = "#ff9ea9"
    ctx.fillText("NO EXIT", width - padX, topY + 1)
  } else {
    ctx.fillStyle = "#9efeff"
    ctx.fillText(`BEST ${best.balance}⚡`, width - padX, topY + 1)
  }
}

interface TopHudSegment {
  readonly text: string
  readonly color: string
}

const buildRaceHudSegments = (
  safe: number,
  total: number,
  floorClips: number,
  races: number,
  isSingle: boolean,
  abbreviated: boolean
): readonly TopHudSegment[] => {
  const segments: TopHudSegment[] = [{ text: `${safe}/${total} SAFE`, color: "#b8f7de" }]

  if (floorClips > 0) {
    segments.push({
      text: abbreviated ? `${floorClips} GUARD` : `${floorClips} GUARD ABORT`,
      color: "#ffd275",
    })
  }

  if (races > 0) {
    segments.push({
      text: abbreviated ? `${races} DBL-SPEND` : `${races} DOUBLE-SPEND`,
      color: "#ff8f9e",
    })
  } else if (floorClips === 0 && isSingle) {
    segments.push({
      text: abbreviated ? "0 BUGS" : "0 BUGS · HIDDEN",
      color: "#ffd87a",
    })
  }

  return segments
}

const measureSegmentsWidth = (ctx: CrtBrush, segments: readonly TopHudSegment[], gap: number): number => {
  let total = 0

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]

    if (seg !== undefined) {
      total += ctx.measureText(seg.text).width

      if (i < segments.length - 1) {
        total += gap
      }
    }
  }

  return total
}

const drawRaceTopHudStats = (
  ctx: CrtBrush,
  width: number,
  padX: number,
  topY: number,
  cursorStart: number,
  state: CrtTextureState,
  run: PatchRun
): void => {
  const races = countRaceFailures(run.result.traces)
  const floorClips = countRaceFloorClips(run.result.traces)
  const safe = countRaceSafe(run.result.traces)
  const isSingle = run.request.handler === "singleRun"
  const minBal = minBalanceOf(run.result.traces)

  let rightText = ""
  let rightColor = "#a6ffcf"
  let rightWidth = 0

  if (minBal !== undefined) {
    const capAlert =
      state.resolved.status === "patched" && state.resolved.middleware === "budgetCap" && minBal < state.budgetLimit

    if (minBal < 0) {
      rightColor = "#ff9ea9"
    } else if (capAlert || floorClips > 0) {
      rightColor = "#ffd275"
    }

    rightText = minBal < 0 ? `MIN ${formatBudgetValue("race", minBal)}` : `BAL ${formatBudgetValue("race", minBal)}`
    ctx.font = `600 23.5px ${MonoFont}`
    rightWidth = ctx.measureText(rightText).width
  }

  const rightBound = minBal === undefined ? width - padX : width - padX - rightWidth - 18
  const availW = Math.max(120, rightBound - cursorStart)

  let fontSize = 23.5
  let gap = 14
  let segments = buildRaceHudSegments(safe, run.result.traces.length, floorClips, races, isSingle, false)

  ctx.font = `600 ${fontSize}px ${MonoFont}`

  if (measureSegmentsWidth(ctx, segments, gap) > availW) {
    segments = buildRaceHudSegments(safe, run.result.traces.length, floorClips, races, isSingle, true)
    gap = 10
  }

  while (fontSize > 15.5 && measureSegmentsWidth(ctx, segments, gap) > availW) {
    fontSize -= 1.5
    gap = Math.max(8, gap - 1)
    ctx.font = `600 ${fontSize}px ${MonoFont}`
  }

  const totalW = measureSegmentsWidth(ctx, segments, gap)
  const scale = totalW > availW && totalW > 0 ? availW / totalW : 1
  let cursorX = cursorStart

  ctx.textAlign = "left"

  for (const seg of segments) {
    const naturalW = ctx.measureText(seg.text).width
    const maxW = Math.max(36, naturalW * scale)
    ctx.fillStyle = seg.color
    ctx.fillText(seg.text, cursorX, topY + 1, maxW)
    cursorX += maxW + gap * scale
  }

  if (minBal !== undefined) {
    ctx.font = `600 23.5px ${MonoFont}`
    ctx.textAlign = "right"
    ctx.fillStyle = rightColor
    ctx.fillText(rightText, width - padX, topY + 1)
  }
}

const drawOddsTopHudStats = (
  ctx: CrtBrush,
  width: number,
  padX: number,
  topY: number,
  cursorStart: number,
  run: PatchRun,
  isMc: boolean
): void => {
  let cursorX = cursorStart
  const summary = summarizeOdds(run.result.traces, run.request.handler, run.request.branchMode)
  const winText = `${summary.winUnits}/${summary.totalUnits} SLAIN`
  ctx.fillText(winText, cursorX, topY + 1)
  cursorX += ctx.measureText(winText).width + 16

  if (run.result.clippedCount > 0) {
    ctx.fillStyle = "#ff8f9e"
    ctx.fillText(`${run.result.clippedCount} PRUNED`, cursorX, topY + 1)
  }

  const best = peakTraceOf(run.result.traces.filter(isOddsWin))
  ctx.textAlign = "right"

  if (isMc) {
    ctx.fillStyle = "#ffe296"
    ctx.fillText(`${summary.winRate.toFixed(1)}% SAMPLED`, width - padX, topY + 1)
  } else if (run.request.handler === "branchAll") {
    ctx.fillStyle = summary.winUnits > 0 ? "#9efeff" : "#ff9ea9"
    ctx.fillText(`${summary.winRate.toFixed(1)}% EXACT`, width - padX, topY + 1)
  } else if (best === undefined) {
    const [only] = run.result.traces
    const survived = only !== undefined && isOddsTimeUp(only)
    ctx.fillStyle = survived ? "#ffe296" : "#ff9ea9"
    ctx.fillText(survived ? `ALIVE ${oddsEndHp(only)} HP` : "0% SLAIN", width - padX, topY + 1)
  } else {
    ctx.fillStyle = "#9efeff"
    ctx.fillText(`SLAIN ${best.balance} HP`, width - padX, topY + 1)
  }
}

const bestColorTraceOf = (traces: readonly PatchTrace[]): PatchTrace | undefined => {
  let best: PatchTrace | undefined

  for (const trace of traces) {
    if (isColorValid(trace) && (best === undefined || trace.balance > best.balance)) {
      best = trace
    }
  }

  return best
}

const drawColorTopHudStats = (
  ctx: CrtBrush,
  width: number,
  padX: number,
  topY: number,
  cursorStart: number,
  run: PatchRun
): void => {
  let cursorX = cursorStart
  const { traces } = run.result
  const valid = traces.filter(isColorValid).length
  const clipped = traces.filter(isColorClipped).length
  const validText = `${valid}/${traces.length} VALID`
  ctx.fillText(validText, cursorX, topY + 1)
  cursorX += ctx.measureText(validText).width + 16

  if (clipped > 0) {
    ctx.fillStyle = "#ff8f9e"
    ctx.fillText(`${clipped} PRUNED`, cursorX, topY + 1)
  } else if (valid === 0 && run.request.handler === "singleRun") {
    ctx.fillStyle = "#ff9ea9"
    ctx.fillText("CLASHED", cursorX, topY + 1)
  }

  const best = bestColorTraceOf(traces)
  ctx.textAlign = "right"

  if (best === undefined) {
    ctx.fillStyle = "#ff9ea9"
    ctx.fillText("0 VALID", width - padX, topY + 1)
  } else {
    ctx.fillStyle = "#9efeff"
    ctx.fillText(`BEST ${best.balance} pt`, width - padX, topY + 1)
  }
}

const drawStepPausedTopHudStats = (
  ctx: CrtBrush,
  width: number,
  padX: number,
  topY: number,
  cursorStart: number,
  run: PatchRun,
  pending: PendingStep
): void => {
  const [trace] = run.result.traces
  const bal = trace?.balance ?? programSpecs[run.request.programId].startValue
  const leftText = `STEP ${pending.stepIndex + 1} · ${pending.effectCall}`
  ctx.textAlign = "left"
  ctx.fillStyle = "#ffe49e"
  ctx.fillText(leftText, cursorStart, topY + 1)

  const rightText =
    run.request.programId === "race"
      ? `BAL ${formatBudgetValue("race", bal)}`
      : `${formatBudgetValue(run.request.programId, bal)} LEFT`

  ctx.textAlign = "right"
  ctx.fillStyle = "#9efeff"
  ctx.fillText(rightText, width - padX, topY + 1)
}

const drawTopHudProgramStats = (
  ctx: CrtBrush,
  width: number,
  padX: number,
  topY: number,
  cursorX: number,
  state: CrtTextureState,
  run: PatchRun,
  isMc: boolean
): void => {
  if (isAStar(run.request)) {
    const outcome = searchOutcome(run)
    const room = width - padX - cursorX
    const outcomeWidth = Math.min(room * 0.43, ctx.measureText(outcome).width)
    ctx.fillText(searchCounts(run), cursorX, topY + 1, room - outcomeWidth - 18)
    ctx.textAlign = "right"
    ctx.fillStyle = outcome.startsWith("BEST") || outcome.startsWith("SLAIN") ? "#9efeff" : "#ff9ea9"
    ctx.fillText(outcome, width - padX, topY + 1, outcomeWidth)

    return
  }

  const pending = pendingStepOf(run)

  if (isStepModeRun(run) && pending !== null) {
    drawStepPausedTopHudStats(ctx, width, padX, topY, cursorX, run, pending)

    return
  }

  if (run.request.programId === "maze") {
    drawMazeTopHudStats(ctx, width, padX, topY, cursorX, run, isMc)

    return
  }

  if (run.request.programId === "race") {
    drawRaceTopHudStats(ctx, width, padX, topY, cursorX, state, run)

    return
  }

  if (run.request.programId === "color") {
    drawColorTopHudStats(ctx, width, padX, topY, cursorX, run)

    return
  }

  drawOddsTopHudStats(ctx, width, padX, topY, cursorX, run, isMc)
}

const drawTopHud = (ctx: CrtBrush, width: number, height: number, state: CrtTextureState): void => {
  const { resolved, run, failure } = state
  const isStepPaused = isStepModeRun(run) && pendingStepOf(run) !== null
  const mode = failure === null ? modeLabelOf(resolved, run) : "FAULT"
  const compact = height < 700
  const padX = compact ? 56 : 66
  const topY = compact ? 52 : 62
  const isMc = resolved.status === "patched" && resolved.handler === "monteCarlo"
  const isStandby = resolved.status !== "patched"
  const tone = topHudTone(failure, isMc, isStandby, isStepPaused)

  ctx.textBaseline = "middle"
  drawScopePip(ctx, padX + 5, topY, compact ? 4 : 4.5, tone.pip, tone.glow)

  ctx.save()
  ctx.textAlign = "left"
  ctx.font = `700 ${compact ? 22.5 : 25}px ${MonoFont}`
  ctx.fillStyle = tone.text
  const modeX = padX + 19
  drawGlowingText(ctx, mode, modeX, topY + 1, tone.glow, 9)
  ctx.restore()

  ctx.font = `700 ${compact ? 22.5 : 25}px ${MonoFont}`
  const modeW = ctx.measureText(mode).width
  const dividerX = Math.round(modeX + modeW + 16) + 0.5
  ctx.strokeStyle = "rgba(104, 224, 198, 0.28)"
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(dividerX, topY - 10)
  ctx.lineTo(dividerX, topY + 10)
  ctx.stroke()

  drawHairlineRule(ctx, padX, width - padX, topY + (compact ? 22 : 27), 0.14)

  const cursorX = dividerX + 16
  ctx.textAlign = "left"

  if (resolved.status !== "patched") {
    ctx.fillStyle = "#b6f0dc"
    ctx.font = `600 ${compact ? 20.5 : 22.5}px ${MonoFont}`
    ctx.fillText(resolved.reason, cursorX, topY + 1, Math.max(120, width - padX - cursorX))

    return
  }

  if (failure !== null) {
    ctx.fillStyle = "#ff9ea9"
    ctx.font = `600 ${compact ? 20.5 : 22.5}px ${MonoFont}`
    ctx.fillText(failure, cursorX, topY + 1, Math.max(120, width - padX - cursorX))

    return
  }

  if (run === null) {
    return
  }

  ctx.font = `600 ${compact ? 21 : 23.5}px ${MonoFont}`
  ctx.fillStyle = "#c8fae6"
  drawTopHudProgramStats(ctx, width, padX, topY, cursorX, state, run, isMc)
}

const defaultRaceTraceOf = (traces: readonly PatchTrace[]): PatchTrace | undefined => {
  const toctou = traces.find((t) => isRaceOversell(t) && t.log[0] === "A:read" && t.log[1] === "B:read")

  if (toctou !== undefined) {
    return toctou
  }

  const anyRace = traces.find((t) => isRaceOversell(t))

  if (anyRace !== undefined) {
    return anyRace
  }

  const anyFloorClip = traces.find((t) => isRaceFloorClip(t))

  return anyFloorClip ?? traces[0]
}

const defaultMazeTraceOf = (traces: readonly PatchTrace[]): PatchTrace | undefined =>
  bestMazeTraceOf(traces) ?? traces[0]

const mazeBottomDetails = (trace: PatchTrace, budgetLimit: number): TraceBottomDetail => {
  const cells = [MazeStartCell, ...trace.log]
  const route = formatTracePath(cells)
  const lastCell = cells.at(-1) ?? MazeStartCell

  if (trace.status === "paused") {
    return {
      tag: `PAUSED @ ${lastCell}`,
      tone: "warn",
      text: `${route} · ${trace.balance}⚡ left · awaiting Nav.pick`,
    }
  }

  if (trace.status === "clipped") {
    return {
      tag: `PRUNED @ ${lastCell}`,
      tone: "alert",
      text: `${route} · ${trace.balance}⚡ < ${budgetLimit}⚡`,
    }
  }

  if (isMazeDeadEnd(trace)) {
    const lastEnergy = trace.points.at(-1) ?? 0

    return {
      tag: `DEAD END @ ${lastCell}`,
      tone: "warn",
      text: `${route} · trapped at ${lastCell} · ${lastEnergy}⚡ left`,
    }
  }

  return {
    tag: `EXIT · ${trace.balance}⚡`,
    tone: "ok",
    text: `${route} · ${trace.balance}⚡ left`,
  }
}

const raceBottomDetails = (trace: PatchTrace, budgetLimit: number): TraceBottomDetail => {
  const path = formatTracePath(trace.log)

  if (trace.status === "paused") {
    const stepTag = `T${trace.log.length + 1}`
    const prefix = trace.log.length === 0 ? "start · $100" : `${path} · ${formatBudgetValue("race", trace.balance)}`

    return {
      tag: `PAUSED @ ${stepTag}`,
      tone: "warn",
      text: `${prefix} · awaiting Sched.next`,
    }
  }

  if (isRaceOversell(trace)) {
    const suffix = trace.status === "clipped" ? "overdraft caught by guard" : "uncaught double-spend"

    return {
      tag: `DOUBLE SPEND ${formatBudgetValue("race", trace.balance)}`,
      tone: "alert",
      text: `${path} · ${suffix}`,
    }
  }

  if (isRaceFloorClip(trace)) {
    return {
      tag: `GUARD ABORT ${formatBudgetValue("race", trace.balance)}`,
      tone: "warn",
      text: `${path} · ${formatBudgetValue("race", trace.balance)} < ${formatBudgetValue("race", budgetLimit)}`,
    }
  }

  return {
    tag: `SAFE · ${formatBudgetValue("race", trace.balance)}`,
    tone: "ok",
    text: `${path} · balance ${formatBudgetValue("race", trace.balance)}`,
  }
}

const colorBottomDetails = (trace: PatchTrace, budgetLimit: number): TraceBottomDetail => {
  const parsed = parseColorTrace(trace)
  const pairs: string[] = []

  for (const node of ColorNodeOrder) {
    const assigned = parsed.regs[node]

    if (assigned !== undefined) {
      pairs.push(`${node}:${assigned}`)
    }
  }

  const assignStr = pairs.join(" ")

  if (trace.status === "paused") {
    const nextNode = ColorNodeOrder[trace.log.length + 1] ?? "b"

    return {
      tag: `PAUSED @ ${nextNode}`,
      tone: "warn",
      text: `${assignStr} · ${trace.balance} pt · pick register for ${nextNode}`,
    }
  }

  if (isColorClipped(trace)) {
    const lastEntry = trace.log.at(-1) ?? ""
    const clipNode = lastEntry.split("=")[0] ?? "?"

    return {
      tag: `PRUNED @ ${clipNode}`,
      tone: "alert",
      text: `${assignStr} · ${trace.balance} pt < ${budgetLimit} pt`,
    }
  }

  if (isColorValid(trace)) {
    const cost = 100 - trace.balance

    return {
      tag: `VALID · ${trace.balance} pt`,
      tone: "ok",
      text: `${assignStr} · cost ${cost} pt`,
    }
  }

  const cNode = parsed.conflictNode ?? "?"
  const cReg = parsed.conflictReg ?? "R1"
  const nb = parsed.conflictNeighbors.join(",")
  const edgeLabel = nb === "" ? cNode : `${cNode}-${nb}`

  return {
    tag: `CLASH @ ${edgeLabel}`,
    tone: "alert",
    text: `${assignStr} · ${cNode}!=${cReg} clashes with ${nb || "neighbor"}`,
  }
}

const oddsBottomDetails = (run: PatchRun, trace: PatchTrace, budgetLimit: number): TraceBottomDetail => {
  if (trace.status === "paused") {
    const pending = pendingStepOf(run)
    const call = pending?.effectCall ?? "Dice.d20()"
    const rolls = trace.rolls ?? []
    const second = rolls[1] === undefined ? "" : ` + d6=${rolls[1]}`
    const prefix = rolls.length > 0 ? `d20=${rolls[0]}${second} · ` : "Hero 24 HP · Dragon 8 HP · "

    return {
      tag: `PAUSED · ${call}`,
      tone: "warn",
      text: `${prefix}pick roll above`,
    }
  }

  const rollsText = formatOddsRoll(trace)

  if (isOddsClipped(trace)) {
    const stepTag = trace.log.at(-1) ?? `T${trace.clipAt ?? trace.log.length}`

    return {
      tag: `CLIPPED @ ${stepTag}`,
      tone: "alert",
      text: `${rollsText} · aborted at ${trace.balance} HP (< ${budgetLimit} HP)`,
    }
  }

  if (isOddsWin(trace)) {
    const pct = (oddsTraceWeight(trace, "branchAll") / OddsTotalBranchUnits) * 100
    const share = run.request.handler === "branchAll" && !isAStar(run.request) ? ` · ${pct.toFixed(2)}% odds` : ""

    return {
      tag: `SLAIN · ${trace.balance} HP`,
      tone: "ok",
      text: `${rollsText} · dragon slain, breath skipped${share}`,
    }
  }

  if (isOddsTimeUp(trace)) {
    const endHp = oddsEndHp(trace)

    return {
      tag: `ALIVE · ${endHp} HP`,
      tone: "warn",
      text: `${rollsText} · BREATH · survived (${endHp} HP), dragon alive`,
    }
  }

  return {
    tag: "KO · 0 HP",
    tone: "alert",
    text: `${rollsText} · BREATH · knocked out (0 HP)`,
  }
}

export const traceBottomDetails = (run: PatchRun, trace: PatchTrace, budgetLimit: number): TraceBottomDetail => {
  const pid = run.request.programId

  if (pid === "maze") {
    return mazeBottomDetails(trace, budgetLimit)
  }

  if (pid === "race") {
    return raceBottomDetails(trace, budgetLimit)
  }

  if (pid === "color") {
    return colorBottomDetails(trace, budgetLimit)
  }

  return oddsBottomDetails(run, trace, budgetLimit)
}

const drawBottomBarTag = (
  ctx: CrtBrush,
  options: {
    readonly padX: number
    readonly barY: number
    readonly barH: number
    readonly width: number
    readonly compact: boolean
    readonly tag: string
    readonly text: string
    readonly tone: "ok" | "warn" | "alert"
  }
): void => {
  const { padX, barY, barH, width, compact, tag, text, tone } = options
  const midY = barY + barH * 0.56

  let accent = "#6cf4bc"
  let glow = "rgba(82, 240, 174, 0.6)"
  let fg = "#8effca"

  if (tone === "alert") {
    accent = "#ff627b"
    glow = "rgba(255, 72, 98, 0.62)"
    fg = "#ff9ea9"
  } else if (tone === "warn") {
    accent = "#f6c252"
    glow = "rgba(246, 194, 82, 0.58)"
    fg = "#ffe090"
  }

  ctx.save()
  ctx.fillStyle = accent
  const tickH = compact ? 16 : 20
  drawRoundPill(ctx, padX, midY - tickH * 0.5, 3.2, tickH, 1.6)
  drawPhosphorGlow(ctx, glow, 7)
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.font = `700 ${compact ? 20 : 23}px ${MonoFont}`
  ctx.fillStyle = fg
  ctx.textAlign = "left"
  const tagX = padX + 13
  drawGlowingText(ctx, tag, tagX, midY, glow, 7)
  ctx.restore()

  ctx.font = `700 ${compact ? 20 : 23}px ${MonoFont}`
  const tagW = ctx.measureText(tag).width
  const sepX = tagX + tagW + 12

  ctx.fillStyle = "rgba(136, 232, 204, 0.48)"
  ctx.textAlign = "left"
  ctx.font = `600 ${compact ? 19.5 : 22}px ${MonoFont}`
  ctx.fillText("·", sepX, midY)

  const textX = sepX + 16
  ctx.fillStyle = "rgba(218, 248, 238, 0.94)"
  ctx.fillText(text, textX, midY, Math.max(80, width - padX - textX))
}

const resolvedBottomTrace = (run: PatchRun | null, focusId: number | null): PatchTrace | undefined => {
  if (run === null) {
    return undefined
  }

  if (focusId !== null) {
    const found = run.result.traces.find((trace) => trace.id === focusId)

    if (found !== undefined) {
      return found
    }
  }

  if (run.request.programId === "race") {
    return defaultRaceTraceOf(run.result.traces)
  }

  if (run.request.programId === "maze") {
    return defaultMazeTraceOf(run.result.traces)
  }

  if (run.request.programId === "color") {
    return bestColorTraceOf(run.result.traces) ?? run.result.traces[0]
  }

  if (run.request.programId === "odds" && (run.request.handler === "singleRun" || isAStar(run.request))) {
    return run.result.traces[0]
  }

  return undefined
}

const drawBottomHud = (ctx: CrtBrush, width: number, height: number, state: CrtTextureState): void => {
  const { resolved, run } = state
  const compact = height < 700
  const padX = compact ? 56 : 66
  const barH = compact ? 46 : 52
  const barY = height - barH - (compact ? 22 : 42)

  drawHairlineRule(ctx, padX, width - padX, barY, 0.16)
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"

  const displayTrace = resolvedBottomTrace(run, state.hoveredTraceId ?? state.selectedTraceId)

  if (run !== null && displayTrace !== undefined) {
    const info = traceBottomDetails(run, displayTrace, state.budgetLimit)
    drawBottomBarTag(ctx, { padX, barY, barH, width, compact, tag: info.tag, text: info.text, tone: info.tone })

    return
  }

  if (resolved.status !== "patched") {
    ctx.fillStyle = "rgba(212, 246, 234, 0.92)"
    ctx.font = `600 21.5px ${MonoFont}`
    ctx.fillText(resolved.reason, padX + 4, barY + barH * 0.56, Math.max(120, width - padX * 2 - 8))

    return
  }

  if (run === null) {
    ctx.fillStyle = "rgba(212, 246, 234, 0.92)"
    ctx.font = `600 21.5px ${MonoFont}`
    ctx.fillText("Running ForkScript VM…", padX + 4, barY + barH * 0.56)

    return
  }

  const spec = programSpecs[run.request.programId]
  const verb = "Hover histogram bar or rollout pill to inspect"

  const detail = state.isTouchNarrow
    ? "Tap bar or pill to inspect"
    : `${verb} · ${run.result.forks} forks · ${Math.max(1, Math.round(run.elapsedMs))}ms`

  drawBottomBarTag(ctx, { padX, barY, barH, width, compact, tag: spec.scopeTitle, text: detail, tone: "ok" })
}

const drawHud = (ctx: CrtBrush, width: number, height: number, state: CrtTextureState): void => {
  ctx.save()
  drawTopHud(ctx, width, height, state)
  drawBottomHud(ctx, width, height, state)
  ctx.restore()
}

interface MazeLayout {
  readonly compact: boolean
  readonly gridLeft: number
  readonly gridTop: number
  readonly cellSize: number
  readonly gridSize: number
  readonly stripBox: RectBox
  readonly stripHeaderY: number
}

const computeMazeLayout = (width: number, height: number): MazeLayout => {
  const compact = height < 700

  if (compact) {
    const cellSize = 86
    const gridSize = cellSize * MazeCols
    const gridLeft = 60
    const gridTop = 112

    return {
      compact,
      gridLeft,
      gridTop,
      cellSize,
      gridSize,
      stripHeaderY: 104,
      stripBox: { x: 424, y: 124, w: width - 480, h: 326 },
    }
  }

  const cellSize = 148
  const gridSize = cellSize * MazeCols
  const gridLeft = Math.round((width - gridSize) * 0.5)
  const gridTop = 166

  return {
    compact,
    gridLeft,
    gridTop,
    cellSize,
    gridSize,
    stripHeaderY: 826,
    stripBox: { x: 66, y: 850, w: width - 132, h: 196 },
  }
}

const mazeCellCenter = (cellId: string, layout: MazeLayout): PlotPoint => {
  const spec = MazeCellById.get(cellId)

  if (spec === undefined) {
    return [layout.gridLeft + layout.cellSize * 0.5, layout.gridTop + layout.cellSize * 0.5]
  }

  return [layout.gridLeft + (spec.col + 0.5) * layout.cellSize, layout.gridTop + (spec.row + 0.5) * layout.cellSize]
}

const mazeTracePolyline = (trace: PatchTrace, layout: MazeLayout, jitter: number): readonly PlotPoint[] => {
  const cells = [MazeStartCell, ...trace.log]
  const pts: PlotPoint[] = []

  for (const cellId of cells) {
    const [cx, cy] = mazeCellCenter(cellId, layout)
    pts.push([cx + jitter, cy + jitter * 0.7])
  }

  return pts
}

const hasMazePassage = (aId: string, bId: string): boolean => MazeEdgeKeys.has(`${aId}:${bId}`)

const cellIdAt = (col: number, row: number): string => {
  const cols = ["A", "B", "C", "D"]
  const colName = cols[col] ?? "A"

  return `${colName}${row + 1}`
}

const drawMazeHeader = (ctx: CrtBrush, layout: MazeLayout, budgetLimit: number, capActive: boolean): void => {
  if (layout.compact) {
    return
  }

  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.fillStyle = "rgba(164, 238, 216, 0.82)"
  ctx.font = `600 20.5px ${MonoFont}`
  ctx.fillText("4×4 VECTOR LABYRINTH · A1 START → D4 EXIT", 66, 114, 610)

  if (!capActive) {
    return
  }

  const capTag = `ENERGY CAP ≥ ${budgetLimit}⚡`
  ctx.font = `700 20.5px ${MonoFont}`
  const tw = ctx.measureText(capTag).width
  drawScopePip(ctx, CrtLogicalWidth - 66 - tw - 14, 114, 3.8, "#ff647d", "rgba(255, 72, 98, 0.65)")
  ctx.save()
  ctx.textAlign = "right"
  ctx.fillStyle = "#ffb4c0"
  drawGlowingText(ctx, capTag, CrtLogicalWidth - 66, 114, "rgba(255, 72, 98, 0.48)", 7)
  ctx.restore()
}

const drawMazeCellBackground = (
  ctx: CrtBrush,
  cell: (typeof MazeCells)[number],
  cx: number,
  cy: number,
  cellSize: number,
  compact: boolean
): void => {
  if (cell.kind === "hazard") {
    ctx.save()
    ctx.beginPath()
    ctx.rect(cx + 4, cy + 4, cellSize - 8, cellSize - 8)
    ctx.clip()
    ctx.fillStyle = "rgba(245, 166, 46, 0.045)"
    ctx.fillRect(cx + 4, cy + 4, cellSize - 8, cellSize - 8)
    ctx.strokeStyle = "rgba(245, 172, 62, 0.11)"
    ctx.lineWidth = 1.1
    const step = compact ? 15 : 22

    for (let d = -cellSize; d < cellSize * 2; d += step) {
      ctx.beginPath()
      ctx.moveTo(cx + d, cy)
      ctx.lineTo(cx + d + cellSize, cy + cellSize)
      ctx.stroke()
    }

    ctx.restore()

    return
  }

  if (cell.kind === "dead") {
    ctx.fillStyle = "rgba(255, 64, 92, 0.05)"
    ctx.fillRect(cx + 4, cy + 4, cellSize - 8, cellSize - 8)
  } else if (cell.kind === "start") {
    ctx.fillStyle = "rgba(57, 229, 245, 0.05)"
    ctx.fillRect(cx + 4, cy + 4, cellSize - 8, cellSize - 8)
  } else if (cell.kind === "exit") {
    ctx.fillStyle = "rgba(82, 245, 178, 0.065)"
    ctx.fillRect(cx + 4, cy + 4, cellSize - 8, cellSize - 8)
  }
}

const drawMazeWalls = (ctx: CrtBrush, layout: MazeLayout): void => {
  const { gridLeft, gridTop, cellSize, gridSize, compact } = layout
  ctx.strokeStyle = "rgba(74, 214, 178, 0.1)"
  ctx.lineWidth = 1

  for (let i = 1; i < MazeCols; i += 1) {
    const x = gridLeft + i * cellSize
    ctx.beginPath()
    ctx.moveTo(x, gridTop)
    ctx.lineTo(x, gridTop + gridSize)
    ctx.stroke()

    const y = gridTop + i * cellSize
    ctx.beginPath()
    ctx.moveTo(gridLeft, y)
    ctx.lineTo(gridLeft + gridSize, y)
    ctx.stroke()
  }

  const traceWalls = (): void => {
    ctx.beginPath()
    ctx.rect(gridLeft, gridTop, gridSize, gridSize)

    for (let r = 0; r < MazeRows; r += 1) {
      for (let c = 0; c < MazeCols; c += 1) {
        const current = cellIdAt(c, r)

        if (c + 1 < MazeCols && !hasMazePassage(current, cellIdAt(c + 1, r))) {
          const wx = gridLeft + (c + 1) * cellSize
          const wy0 = gridTop + r * cellSize
          ctx.moveTo(wx, wy0)
          ctx.lineTo(wx, wy0 + cellSize)
        }

        if (r + 1 < MazeRows && !hasMazePassage(current, cellIdAt(c, r + 1))) {
          const wx0 = gridLeft + c * cellSize
          const wy = gridTop + (r + 1) * cellSize
          ctx.moveTo(wx0, wy)
          ctx.lineTo(wx0 + cellSize, wy)
        }
      }
    }

    ctx.stroke()
  }

  ctx.lineCap = "square"
  ctx.strokeStyle = "rgba(66, 232, 210, 0.16)"
  ctx.lineWidth = compact ? 5.5 : 7.5
  traceWalls()

  ctx.strokeStyle = "rgba(88, 238, 214, 0.72)"
  ctx.lineWidth = compact ? 2.2 : 2.8
  traceWalls()
}

const drawMazeBeacons = (ctx: CrtBrush, layout: MazeLayout): void => {
  const { gridLeft, gridTop, cellSize, compact } = layout
  const colNames = ["A", "B", "C", "D"]
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = "rgba(162, 236, 214, 0.74)"
  ctx.font = `700 ${compact ? 15.5 : 19}px ${MonoFont}`

  for (let c = 0; c < MazeCols; c += 1) {
    ctx.fillText(colNames[c] ?? "", gridLeft + (c + 0.5) * cellSize, gridTop - (compact ? 14 : 18))
  }

  ctx.textAlign = "right"

  for (let r = 0; r < MazeRows; r += 1) {
    ctx.fillText(String(r + 1), gridLeft - (compact ? 12 : 18), gridTop + (r + 0.5) * cellSize)
  }

  const [sx, sy] = mazeCellCenter("A1", layout)
  ctx.strokeStyle = "rgba(92, 242, 255, 0.85)"
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(sx, sy, compact ? 12.5 : 22, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = "#bcfaff"

  if (compact) {
    ctx.textAlign = "right"
    ctx.font = `700 12px ${MonoFont}`
    ctx.fillText("START", gridLeft + cellSize - 6, gridTop + 12)
  } else {
    ctx.textAlign = "center"
    ctx.font = `700 18px ${MonoFont}`
    ctx.fillText("START", sx, sy - 36)
  }

  const [ex, ey] = mazeCellCenter("D4", layout)
  const dr = compact ? 12.5 : 25
  ctx.strokeStyle = "rgba(126, 255, 198, 0.88)"
  ctx.lineWidth = 2.2
  ctx.beginPath()
  ctx.moveTo(ex, ey - dr)
  ctx.lineTo(ex + dr, ey)
  ctx.lineTo(ex, ey + dr)
  ctx.lineTo(ex - dr, ey)
  ctx.closePath()
  ctx.stroke()
  ctx.textAlign = "center"
  ctx.fillStyle = "#aeffe2"
  ctx.font = `700 ${compact ? 12 : 18}px ${MonoFont}`
  ctx.fillText("EXIT", ex, ey + (compact ? 23 : 41))
}

const drawMazeArchitecture = (ctx: CrtBrush, layout: MazeLayout, budgetLimit: number, capActive: boolean): void => {
  const { gridLeft, gridTop, cellSize, compact } = layout
  ctx.save()
  drawMazeHeader(ctx, layout, budgetLimit, capActive)

  for (const cell of MazeCells) {
    const cx = gridLeft + cell.col * cellSize
    const cy = gridTop + cell.row * cellSize
    drawMazeCellBackground(ctx, cell, cx, cy, cellSize, compact)

    ctx.textAlign = "left"
    ctx.textBaseline = "top"
    ctx.fillStyle = "rgba(154, 232, 210, 0.52)"
    ctx.font = `600 ${compact ? 14 : 17.5}px ${MonoFont}`
    ctx.fillText(cell.id, cx + (compact ? 6 : 9), cy + (compact ? 5 : 8))

    if (cell.kind === "hazard" || cell.kind === "dead") {
      ctx.textAlign = "right"
      ctx.textBaseline = "bottom"
      ctx.fillStyle = cell.kind === "dead" ? "rgba(255, 158, 174, 0.88)" : "rgba(255, 216, 134, 0.86)"
      ctx.font = `700 ${compact ? 13.5 : 17.5}px ${MonoFont}`
      ctx.fillText(`-${cell.cost}⚡`, cx + cellSize - (compact ? 6 : 9), cy + cellSize - (compact ? 5 : 8))
    }
  }

  drawMazeWalls(ctx, layout)
  drawMazeBeacons(ctx, layout)
  ctx.restore()
}

const drawChevronOnSegment = (
  ctx: CrtBrush,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  size: number,
  color: string
): void => {
  const mx = (ax + bx) * 0.5
  const my = (ay + by) * 0.5
  const angle = Math.atan2(by - ay, bx - ax)

  ctx.save()
  ctx.translate(mx, my)
  ctx.rotate(angle)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(size, 0)
  ctx.lineTo(-size * 0.75, -size * 0.68)
  ctx.lineTo(-size * 0.35, 0)
  ctx.lineTo(-size * 0.75, size * 0.68)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

const drawMazeTracePolyline = (
  ctx: CrtBrush,
  pts: readonly PlotPoint[],
  strokeStyle: string,
  lineWidth: number,
  drawChevrons: boolean,
  chevronColor: string,
  compact: boolean
): void => {
  const [first] = pts

  if (first === undefined) {
    return
  }

  ctx.strokeStyle = strokeStyle
  ctx.lineWidth = lineWidth
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  ctx.beginPath()
  ctx.moveTo(first[0], first[1])

  for (let i = 1; i < pts.length; i += 1) {
    const curr = pts[i]

    if (curr !== undefined) {
      ctx.lineTo(curr[0], curr[1])
    }
  }

  ctx.stroke()

  if (!drawChevrons) {
    return
  }

  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1]
    const b = pts[i]

    if (a !== undefined && b !== undefined) {
      drawChevronOnSegment(ctx, a[0], a[1], b[0], b[1], compact ? 6.5 : 10, chevronColor)
    }
  }
}

const MaxMatrixAttempts = 64

type TraceMatrixTier = "cards" | "compact" | "telemetry" | "matrix"

const traceMatrixTierOf = (count: number): TraceMatrixTier => {
  if (count <= 12) {
    return "cards"
  }

  if (count <= 24) {
    return "compact"
  }

  if (count <= 48) {
    return "telemetry"
  }

  return "matrix"
}

const capsuleHitPad = (count: number): number => {
  if (count <= 12) {
    return 4
  }

  if (count <= 24) {
    return 3
  }

  if (count <= 48) {
    return 2
  }

  return 1.5
}

interface ProgressiveGridOptions {
  readonly stripBox: RectBox
  readonly compact: boolean
  readonly cardCols: number
  readonly cardGapX: number
  readonly cardGapY: number
  readonly maxCardCellH: number
}

const compactGridCols = (count: number, compact: boolean): number => {
  const isTwentyBand = count >= 17 && count <= 20

  if (compact) {
    return isTwentyBand ? 5 : 4
  }

  return isTwentyBand ? 10 : 8
}

const progressiveGridParams = (count: number, options: ProgressiveGridOptions) => {
  const tier = traceMatrixTierOf(count)
  const isCompact = options.compact

  if (tier === "cards") {
    return {
      tier,
      cols: options.cardCols,
      gapX: options.cardGapX,
      gapY: options.cardGapY,
      minCellH: 24,
      maxCellH: options.maxCardCellH,
    }
  }

  if (tier === "compact") {
    const gap = isCompact ? 4 : 7

    return {
      tier,
      cols: compactGridCols(count, isCompact),
      gapX: gap,
      gapY: gap,
      minCellH: 18,
      maxCellH: isCompact ? 52 : 74,
    }
  }

  if (tier === "telemetry") {
    const gap = isCompact ? 3 : 5

    return {
      tier,
      cols: isCompact ? 6 : 12,
      gapX: gap,
      gapY: gap,
      minCellH: 14,
      maxCellH: isCompact ? 42 : 58,
    }
  }

  const gap = isCompact ? 2.5 : 4.5

  return {
    tier,
    cols: isCompact ? 8 : 16,
    gapX: gap,
    gapY: gap,
    minCellH: 10,
    maxCellH: isCompact ? 34 : 56,
  }
}

const buildProgressiveCapsules = (
  visible: readonly PatchTrace[],
  options: ProgressiveGridOptions
): readonly TraceCapsule[] => {
  const count = visible.length

  if (count === 0) {
    return []
  }

  const { stripBox } = options
  const params = progressiveGridParams(count, options)
  const rows = Math.ceil(count / params.cols)
  const cellW = (stripBox.w - params.gapX * (params.cols - 1)) / params.cols
  const rawCellH = (stripBox.h - params.gapY * (rows - 1)) / rows
  const cellH = Math.max(params.minCellH, Math.min(params.maxCellH, rawCellH))
  const totalH = rows * cellH + (rows - 1) * params.gapY
  const startY = stripBox.y + Math.max(0, (stripBox.h - totalH) * 0.5)
  const out: TraceCapsule[] = []

  for (let i = 0; i < count; i += 1) {
    const trace = visible[i]

    if (trace === undefined) {
      continue
    }

    const col = i % params.cols
    const row = Math.floor(i / params.cols)
    out.push({
      trace,
      box: {
        x: stripBox.x + col * (cellW + params.gapX),
        y: startY + row * (cellH + params.gapY),
        w: cellW,
        h: cellH,
      },
    })
  }

  return out
}

type MatrixCellTone = "best" | "ok" | "warn" | "alert"

interface MatrixCellSpec {
  readonly box: RectBox
  readonly index: number
  readonly glyph: string
  readonly metric: string
  readonly heat: number
  readonly tone: MatrixCellTone
  readonly focused: boolean
  readonly pulsing: boolean
  readonly tier: "telemetry" | "matrix"
}

const matrixToneColors = (tone: MatrixCellTone, focused: boolean, heat: number) => {
  const h = Math.max(0.15, Math.min(1, heat))

  if (tone === "best") {
    return {
      fill: focused ? "rgba(72, 240, 255, 0.36)" : `rgba(42, 214, 238, ${(0.14 + 0.16 * h).toFixed(3)})`,
      stroke: focused ? "#ffffff" : "rgba(116, 246, 255, 0.68)",
      accent: "#72f7ff",
      fg: focused ? "#ffffff" : "#dcffff",
      barBg: "rgba(10, 34, 42, 0.72)",
    }
  }

  if (tone === "ok") {
    return {
      fill: focused ? "rgba(62, 232, 184, 0.34)" : `rgba(38, 194, 152, ${(0.1 + 0.14 * h).toFixed(3)})`,
      stroke: focused ? "#ffffff" : "rgba(92, 232, 188, 0.44)",
      accent: "#54ebb8",
      fg: focused ? "#ffffff" : "#baf6e4",
      barBg: "rgba(8, 30, 26, 0.72)",
    }
  }

  if (tone === "warn") {
    return {
      fill: focused ? "rgba(248, 190, 74, 0.36)" : `rgba(218, 158, 44, ${(0.09 + 0.13 * h).toFixed(3)})`,
      stroke: focused ? "#ffffff" : "rgba(246, 196, 88, 0.42)",
      accent: "#f7c75c",
      fg: focused ? "#ffffff" : "#f0d99e",
      barBg: "rgba(32, 24, 10, 0.72)",
    }
  }

  return {
    fill: focused ? "rgba(255, 78, 102, 0.38)" : `rgba(214, 52, 76, ${(0.11 + 0.14 * h).toFixed(3)})`,
    stroke: focused ? "#ffffff" : "rgba(255, 102, 124, 0.44)",
    accent: "#ff6e84",
    fg: focused ? "#ffffff" : "#f4b4bf",
    barBg: "rgba(34, 12, 18, 0.72)",
  }
}

const drawMatrixHeatBar = (
  ctx: CrtBrush,
  box: RectBox,
  inset: number,
  clampedHeat: number,
  barBg: string,
  accent: string
): void => {
  const barX = box.x + inset
  const barW = Math.max(6, box.w - inset * 2)
  const barH = box.h >= 42 ? 5 : 4
  const barY = box.y + box.h - barH - inset
  ctx.fillStyle = barBg
  ctx.fillRect(barX, barY, barW, barH)
  ctx.fillStyle = accent
  ctx.fillRect(barX, barY, Math.max(2.5, barW * clampedHeat), barH)
}

const drawLogicMatrixCell = (ctx: CrtBrush, spec: MatrixCellSpec): void => {
  const { box, index, glyph, metric, heat, tone, focused, pulsing, tier } = spec
  const active = focused || pulsing
  const pal = matrixToneColors(tone, active, heat)
  const radius = tier === "matrix" ? 3 : 4

  drawRoundPill(ctx, box.x, box.y, box.w, box.h, radius)
  ctx.fillStyle = pal.fill
  ctx.strokeStyle = active ? "#ffffff" : pal.stroke
  ctx.lineWidth = active ? 1.8 : 1
  ctx.fill()
  ctx.stroke()

  if (tier === "telemetry") {
    ctx.fillStyle = pal.accent
    drawRoundPill(ctx, box.x + 1.5, box.y + 4, 2.2, Math.max(6, box.h - 8), 1)
    ctx.fill()
  }

  const num = String(index + 1).padStart(2, "0")
  const clampedHeat = Math.max(0.08, Math.min(1, heat))
  ctx.textBaseline = "middle"

  if (tier === "telemetry" && box.w >= 62 && box.h >= 28) {
    const labelFont = box.h >= 42 ? 15.5 : 13.5
    ctx.textAlign = "left"
    ctx.fillStyle = pal.fg
    ctx.font = `${focused ? 700 : 600} ${labelFont}px ${MonoFont}`
    ctx.fillText(`#${num}`, box.x + 7, box.y + box.h * 0.36, box.w * 0.45)

    ctx.textAlign = "right"
    ctx.fillStyle = pal.accent
    ctx.font = `700 ${labelFont}px ${MonoFont}`
    ctx.fillText(metric, box.x + box.w - 6, box.y + box.h * 0.36, box.w * 0.56)
    drawMatrixHeatBar(ctx, box, 6, clampedHeat, pal.barBg, pal.accent)

    return
  }

  if (box.w >= 46 && box.h >= 28) {
    const fontSize = box.h >= 42 ? 14.5 : 12.5
    ctx.textAlign = "left"
    ctx.fillStyle = pal.fg
    ctx.font = `${focused ? 700 : 600} ${fontSize}px ${MonoFont}`
    ctx.fillText(num, box.x + 5, box.y + box.h * 0.36, box.w * 0.56)

    ctx.textAlign = "right"
    ctx.fillStyle = pal.accent
    ctx.font = `700 ${fontSize}px ${MonoFont}`
    ctx.fillText(glyph, box.x + box.w - 5, box.y + box.h * 0.36, box.w * 0.44)
    drawMatrixHeatBar(ctx, box, 5, clampedHeat, pal.barBg, pal.accent)

    return
  }

  if (box.w >= 24 && box.h >= 13) {
    ctx.textAlign = "center"
    ctx.fillStyle = pal.fg
    ctx.font = `700 ${Math.min(11.5, Math.max(8.5, box.h * 0.62)).toFixed(1)}px ${MonoFont}`
    ctx.fillText(num, box.x + box.w * 0.5, box.y + box.h * 0.53, box.w - 3)
  }
}

const computeMazeCapsules = (traces: readonly PatchTrace[], layout: MazeLayout): readonly TraceCapsule[] => {
  const visible = traces.slice(0, MaxMatrixAttempts)
  const count = visible.length

  if (count === 0) {
    return []
  }

  const { stripBox, compact } = layout

  if (count === 1) {
    const [only] = visible

    if (only === undefined) {
      return []
    }

    const capW = compact ? stripBox.w : Math.min(310, stripBox.w * 0.36)
    const capH = Math.min(compact ? 56 : 74, stripBox.h)

    return [
      {
        trace: only,
        box: { x: stripBox.x, y: stripBox.y + (stripBox.h - capH) * 0.5, w: capW, h: capH },
      },
    ]
  }

  let cardCols = compact ? 2 : 5

  if (!compact) {
    if (count <= 6) {
      cardCols = count
    } else if (count > 10) {
      cardCols = 6
    }
  }

  return buildProgressiveCapsules(visible, {
    stripBox,
    compact,
    cardCols,
    cardGapX: compact ? 8 : 10,
    cardGapY: compact ? 8 : 10,
    maxCardCellH: compact ? 48 : 82,
  })
}

interface MazeCapsulePalette {
  readonly fill: string
  readonly stroke: string
  readonly accent: string
  readonly fg: string
  readonly sub: string
}

const mazeCapsulePalette = (trace: PatchTrace, focused: boolean, isBest: boolean): MazeCapsulePalette => {
  if (trace.status === "clipped") {
    return {
      fill: focused ? "rgba(255, 68, 92, 0.34)" : "rgba(8, 12, 16, 0.56)",
      stroke: focused ? "#ff8fa0" : "rgba(255, 92, 114, 0.24)",
      accent: focused ? "#ff8fa0" : "rgba(255, 86, 108, 0.72)",
      fg: focused ? "#ffffff" : "#e8aab5",
      sub: focused ? "#ffd4dc" : "rgba(220, 148, 162, 0.68)",
    }
  }

  if (isMazeDeadEnd(trace)) {
    return {
      fill: focused ? "rgba(245, 182, 66, 0.3)" : "rgba(8, 13, 16, 0.56)",
      stroke: focused ? "#ffda82" : "rgba(245, 192, 86, 0.24)",
      accent: focused ? "#ffda82" : "rgba(245, 188, 76, 0.72)",
      fg: focused ? "#ffffff" : "#e8d29c",
      sub: focused ? "#fff0c4" : "rgba(218, 190, 132, 0.66)",
    }
  }

  if (focused) {
    return {
      fill: "rgba(52, 224, 245, 0.28)",
      stroke: "#8cf8ff",
      accent: "#9efaff",
      fg: "#ffffff",
      sub: "#cffbff",
    }
  }

  if (isBest) {
    return {
      fill: "rgba(42, 198, 220, 0.13)",
      stroke: "rgba(92, 238, 250, 0.44)",
      accent: "#5cf2ff",
      fg: "#d8feff",
      sub: "rgba(156, 238, 246, 0.78)",
    }
  }

  return {
    fill: "rgba(6, 14, 17, 0.56)",
    stroke: "rgba(92, 222, 190, 0.2)",
    accent: "rgba(76, 228, 186, 0.62)",
    fg: "#a8e8d6",
    sub: "rgba(146, 206, 192, 0.64)",
  }
}

const mazeCapsuleBadge = (trace: PatchTrace, isBest: boolean): string => {
  const lastCell = trace.log.at(-1) ?? MazeStartCell

  if (trace.status === "clipped") {
    return `✕ ${lastCell}`
  }

  if (isMazeDeadEnd(trace)) {
    return `END ${lastCell}`
  }

  return isBest ? `★ ${trace.balance}⚡` : `${trace.balance}⚡`
}

const mazeMatrixTone = (trace: PatchTrace, isBest: boolean): MatrixCellTone => {
  if (trace.status === "clipped") {
    return "alert"
  }

  if (isMazeDeadEnd(trace)) {
    return "warn"
  }

  return isBest ? "best" : "ok"
}

const mazeMatrixGlyph = (trace: PatchTrace, isBest: boolean): string => {
  if (trace.status === "clipped") {
    return "✕"
  }

  if (isMazeDeadEnd(trace)) {
    return "·"
  }

  return isBest ? "★" : "✓"
}

const drawSingleMazeCapsule = (
  ctx: CrtBrush,
  cap: TraceCapsule,
  index: number,
  focused: boolean,
  isBest: boolean,
  tier: TraceMatrixTier
): void => {
  const { trace, box } = cap

  if (tier === "telemetry" || tier === "matrix") {
    const heat = Math.max(0.1, Math.min(1, trace.balance / 100))
    drawLogicMatrixCell(ctx, {
      box,
      index,
      glyph: mazeMatrixGlyph(trace, isBest),
      metric: trace.status === "clipped" ? "✕CLIP" : `${trace.balance}⚡`,
      heat,
      tone: mazeMatrixTone(trace, isBest),
      focused,
      pulsing: false,
      tier,
    })

    return
  }

  const palette = mazeCapsulePalette(trace, focused, isBest)
  drawRoundPill(ctx, box.x, box.y, box.w, box.h, 5)
  ctx.fillStyle = palette.fill
  ctx.strokeStyle = palette.stroke
  ctx.lineWidth = focused ? 1.8 : 1
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = palette.accent
  drawRoundPill(ctx, box.x + 1.5, box.y + 7, 2.5, Math.max(8, box.h - 14), 1.2)
  ctx.fill()

  const num = String(index + 1).padStart(2, "0")
  const badge = mazeCapsuleBadge(trace, isBest)
  const twoLine = tier === "cards" && box.h >= 54
  ctx.textAlign = "center"
  ctx.fillStyle = palette.fg
  ctx.font = `${focused || isBest ? 700 : 600} ${twoLine ? 22 : 16.5}px ${MonoFont}`
  ctx.fillText(`#${num} ${badge}`, box.x + box.w * 0.5 + 1, box.y + (twoLine ? box.h * 0.35 : box.h * 0.52), box.w - 10)

  if (twoLine) {
    ctx.fillStyle = palette.sub
    ctx.font = `600 17px ${MonoFont}`
    const sub = trace.status === "clipped" ? `${trace.balance}⚡ CLIP` : `${trace.log.length} STEPS`
    ctx.fillText(sub, box.x + box.w * 0.5 + 1, box.y + box.h * 0.73, box.w - 12)
  }
}

export const mazeSingleRepatchPrompt = (capActive: boolean, budgetLimit: number): string =>
  capActive && budgetLimit > 70
    ? `CAP ${budgetLimit}⚡ PRUNES ALL EXITS · LOWER LIMIT ≤ 70⚡ →`
    : "SINGLE WALK MISSED EXIT · REPATCH TO BRANCH FOR 70⚡ →"

const isStepCursorPulsing = (state: CrtTextureState): boolean =>
  state.resolved.status === "patched" &&
  state.run?.request.programId !== "odds" &&
  isStepModeRun(state.run) &&
  pendingStepOf(state.run) !== null &&
  state.reducedMotion !== true &&
  state.hoveredWork === undefined &&
  state.launchingWork === null

const isGhostAnimating = (state: CrtTextureState): boolean =>
  !isStepModeRun(state.run) &&
  state.traceScope === true &&
  state.reducedMotion !== true &&
  state.resolved.status === "patched" &&
  state.run !== null &&
  state.hoveredTraceId === null &&
  state.selectedTraceId === null &&
  state.hoveredWork === undefined &&
  state.launchingWork === null

const easeOutCubicCrt = (t: number): number => {
  const c = Math.max(0, Math.min(1, t))
  const inv = 1 - c

  return 1 - inv * inv * inv
}

const partialPolylineAtDepth = (pts: readonly PlotPoint[], depth: number): readonly PlotPoint[] => {
  const [first] = pts

  if (first === undefined || depth <= 0) {
    return []
  }

  if (depth >= pts.length - 1) {
    return pts
  }

  const out: PlotPoint[] = [first]
  const fullSteps = Math.floor(depth)
  const frac = depth - fullSteps

  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1]
    const curr = pts[i]

    if (prev === undefined || curr === undefined) {
      continue
    }

    if (i <= fullSteps) {
      out.push(curr)
    } else if (i === fullSteps + 1 && frac > 0.001) {
      out.push([prev[0] + (curr[0] - prev[0]) * frac, prev[1] + (curr[1] - prev[1]) * frac])
      break
    } else {
      break
    }
  }

  return out
}

const drawPhosphorOrb = (
  ctx: CrtBrush,
  x: number,
  y: number,
  radius: number,
  coreColor: string,
  haloColor: string
): void => {
  const grad = ctx.createRadialGradient(x, y, 0, x, y, radius * 2.8)
  grad.addColorStop(0, coreColor)
  grad.addColorStop(0.32, haloColor)
  grad.addColorStop(1, "rgba(0, 0, 0, 0)")
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.arc(x, y, radius * 2.8, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = "#ffffff"
  ctx.beginPath()
  ctx.arc(x, y, Math.max(2.5, radius * 0.48), 0, Math.PI * 2)
  ctx.fill()
}

const mazeGhostStrokeColor = (isBest: boolean, clipped: boolean, dead: boolean, trailFade: number): string => {
  if (isBest) {
    return "rgba(116, 250, 255, 0.92)"
  }

  if (clipped) {
    return `rgba(255, 76, 102, ${(0.64 * trailFade).toFixed(3)})`
  }

  if (dead) {
    return `rgba(248, 188, 72, ${(0.52 * trailFade).toFixed(3)})`
  }

  return `rgba(74, 245, 206, ${(0.56 * trailFade).toFixed(3)})`
}

const drawMazeGhostSingleTrace = (
  ctx: CrtBrush,
  options: {
    readonly trace: PatchTrace
    readonly points: readonly PlotPoint[]
    readonly isBest: boolean
    readonly headDepth: number
    readonly trailFade: number
    readonly layout: MazeLayout
    readonly flashedClips: Set<string>
  }
): void => {
  const { trace, points, isBest, headDepth, trailFade, layout, flashedClips } = options
  const activePts = partialPolylineAtDepth(points, headDepth)

  if (activePts.length < 2) {
    return
  }

  const clipped = trace.status === "clipped"
  const dead = isMazeDeadEnd(trace)
  const reachedEnd = headDepth >= trace.log.length
  const stroke = mazeGhostStrokeColor(isBest, clipped, dead, trailFade)
  let lineWidth = layout.compact ? 2.8 : 4

  if (isBest) {
    lineWidth = layout.compact ? 4.4 : 6.2
  }

  drawMazeTracePolyline(ctx, activePts, stroke, lineWidth, false, "#ffffff", layout.compact)
  const tip = activePts.at(-1)

  if (tip === undefined) {
    return
  }

  if (!reachedEnd) {
    let halo = "rgba(84, 245, 192, 0.78)"

    if (clipped) {
      halo = "rgba(255, 92, 118, 0.76)"
    } else if (isBest) {
      halo = "rgba(96, 248, 255, 0.88)"
    }

    drawPhosphorOrb(ctx, tip[0], tip[1], layout.compact ? 6.5 : 9.5, "#eaffff", halo)

    return
  }

  if (!clipped) {
    return
  }

  const endCell = trace.log.at(-1) ?? MazeStartCell

  if (flashedClips.has(endCell)) {
    return
  }

  flashedClips.add(endCell)
  const burst = Math.max(0, 1 - (headDepth - trace.log.length) / 1.1)
  drawPruneCrossSpark(ctx, tip[0], tip[1], burst > 0.2, layout.compact)

  if (burst > 0.02) {
    ctx.strokeStyle = `rgba(255, 118, 136, ${(burst * 0.85).toFixed(3)})`
    ctx.lineWidth = 2.6
    ctx.beginPath()
    ctx.arc(tip[0], tip[1], (layout.compact ? 14 : 20) + (1 - burst) * 24, 0, Math.PI * 2)
    ctx.stroke()
  }
}

const drawMazeBestExitPulse = (
  ctx: CrtBrush,
  bestPts: readonly PlotPoint[],
  layout: MazeLayout,
  settleT: number
): void => {
  const pulseAlpha = 0.55 + 0.45 * Math.sin(settleT * Math.PI)
  drawMazeTracePolyline(
    ctx,
    bestPts,
    `rgba(92, 244, 255, ${(0.55 * pulseAlpha).toFixed(3)})`,
    layout.compact ? 10 : 16,
    false,
    "#ffffff",
    layout.compact
  )
  drawMazeTracePolyline(ctx, bestPts, "#d2ffff", layout.compact ? 4 : 5.8, true, "#ffffff", layout.compact)

  const [ex, ey] = mazeCellCenter("D4", layout)
  const ringR = (layout.compact ? 18 : 28) + settleT * (layout.compact ? 26 : 38)
  ctx.strokeStyle = `rgba(126, 255, 214, ${((1 - settleT) * 0.9).toFixed(3)})`
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(ex, ey, ringR, 0, Math.PI * 2)
  ctx.stroke()
}

const createMazeGhostOverlay = (
  traces: readonly PatchTrace[],
  best: PatchTrace | undefined,
  layout: MazeLayout
): CrtOverlay => {
  const cycleMs = 4600
  const exploreEnd = 0.72
  const flashedClips = new Set<string>()
  const bestPts = best === undefined ? undefined : mazeTracePolyline(best, layout, 0)

  let maxSteps = 1

  for (const trace of traces) {
    maxSteps = Math.max(maxSteps, trace.log.length)
  }

  const paths = traces.map((trace, index) => ({
    trace,
    points: mazeTracePolyline(trace, layout, ((index % 5) - 2) * 3.2),
    isBest: trace.id === best?.id,
  }))

  return (ctx, time) => {
    const phase = (Math.max(0, time) % cycleMs) / cycleMs
    const headDepth = Math.min(1, phase / exploreEnd) * (maxSteps + 0.55)
    const baseFade = phase >= exploreEnd ? Math.max(0.22, 1 - ((phase - exploreEnd) / 0.28) * 0.72) : 1
    flashedClips.clear()

    ctx.save()
    ctx.globalCompositeOperation = "lighter"

    for (const { trace, points, isBest } of paths) {
      drawMazeGhostSingleTrace(ctx, {
        trace,
        points,
        isBest,
        headDepth,
        trailFade: isBest ? 1 : baseFade,
        layout,
        flashedClips,
      })
    }

    if (bestPts !== undefined && phase >= exploreEnd) {
      drawMazeBestExitPulse(ctx, bestPts, layout, (phase - exploreEnd) / (1 - exploreEnd))
    }

    ctx.restore()
  }
}

const drawMazeCapsules = (
  ctx: CrtBrush,
  layout: MazeLayout,
  capsules: readonly TraceCapsule[],
  activeId: number,
  bestId: number,
  totalCount: number,
  reachedCount: number,
  clippedCount: number
): void => {
  ctx.save()
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.fillStyle = "rgba(164, 238, 216, 0.78)"
  ctx.font = `600 ${layout.compact ? 16.5 : 19}px ${MonoFont}`
  const tier = traceMatrixTierOf(capsules.length)
  const truncatedNote = capsules.length < totalCount ? ` · ${capsules.length} OF ${totalCount}` : ""
  const rightSummary = `${reachedCount}/${totalCount} EXIT · ${clippedCount} PRUNED`
  const rightW = ctx.measureText(rightSummary).width
  const leftMaxW = Math.max(120, layout.stripBox.w - rightW - 20)

  const desktopLabel =
    tier === "matrix"
      ? `${capsules.length}-CELL ROUTE MATRIX · HOVER / CLICK CELL`
      : `EXPLORED ROUTES · HOVER / CLICK MAP OR ROUTE${truncatedNote}`

  ctx.fillText(
    layout.compact ? `ROUTES (${capsules.length}) · TAP CELL${truncatedNote}` : desktopLabel,
    layout.stripBox.x,
    layout.stripHeaderY,
    leftMaxW
  )

  ctx.textAlign = "right"
  ctx.fillStyle = clippedCount > 0 ? "rgba(255, 178, 190, 0.92)" : "rgba(154, 250, 208, 0.92)"
  ctx.fillText(rightSummary, layout.stripBox.x + layout.stripBox.w, layout.stripHeaderY)

  for (let i = 0; i < capsules.length; i += 1) {
    const cap = capsules[i]

    if (cap !== undefined) {
      drawSingleMazeCapsule(
        ctx,
        cap,
        i,
        cap.trace.id === activeId,
        cap.trace.id === bestId && isMazeReached(cap.trace),
        tier
      )
    }
  }

  ctx.restore()
}

const drawMazeBackgroundTrace = (
  ctx: CrtBrush,
  trace: PatchTrace,
  index: number,
  layout: MazeLayout,
  isMonteCarlo: boolean,
  prunedCells: Set<string>
): void => {
  const jitter = isMonteCarlo ? ((index % 7) - 3) * 3 : ((index % 5) - 2) * 4.5
  const pts = mazeTracePolyline(trace, layout, jitter)
  const clipped = trace.status === "clipped"
  const dead = isMazeDeadEnd(trace)
  let stroke = "rgba(62, 224, 186, 0.36)"
  let widthPx = layout.compact ? 2.8 : 4

  if (isMonteCarlo) {
    stroke = clipped ? "rgba(255, 76, 98, 0.24)" : "rgba(248, 194, 72, 0.26)"
    widthPx = layout.compact ? 3 : 4.8
  } else if (clipped) {
    stroke = "rgba(255, 68, 92, 0.52)"
    widthPx = layout.compact ? 2.4 : 3.4
  } else if (dead) {
    stroke = "rgba(245, 178, 66, 0.42)"
    widthPx = layout.compact ? 2.4 : 3.4
  }

  drawMazeTracePolyline(ctx, pts, stroke, widthPx, false, "#ffffff", layout.compact)

  if (!clipped) {
    return
  }

  const endCell = trace.log.at(-1) ?? MazeStartCell
  const endPt = pts.at(-1)

  if (endPt !== undefined && !prunedCells.has(endCell)) {
    prunedCells.add(endCell)
    drawPruneCrossSpark(ctx, endPt[0], endPt[1], false, layout.compact)
  }
}

const drawMazeActiveTrace = (ctx: CrtBrush, activeTrace: PatchTrace, layout: MazeLayout): void => {
  const pts = mazeTracePolyline(activeTrace, layout, 0)
  const isClipped = activeTrace.status === "clipped"
  const isDead = isMazeDeadEnd(activeTrace)
  let outerColor = "rgba(57, 229, 245, 0.45)"
  let coreColor = "#a8ffff"
  let chevronColor = "#ffffff"

  if (isClipped) {
    outerColor = "rgba(255, 74, 98, 0.48)"
    coreColor = "#ff9ea9"
    chevronColor = "#ffe2e6"
  } else if (isDead) {
    outerColor = "rgba(248, 186, 68, 0.46)"
    coreColor = "#ffe296"
    chevronColor = "#fff6d6"
  }

  drawMazeTracePolyline(ctx, pts, outerColor, layout.compact ? 11 : 17, false, chevronColor, layout.compact)
  drawMazeTracePolyline(ctx, pts, coreColor, layout.compact ? 3.8 : 5.4, true, chevronColor, layout.compact)

  for (const pt of pts) {
    ctx.fillStyle = isClipped ? "#ffd2d8" : "#e8ffff"
    ctx.beginPath()
    ctx.arc(pt[0], pt[1], layout.compact ? 4.2 : 6.4, 0, Math.PI * 2)
    ctx.fill()
  }

  const endPt = pts.at(-1)

  if (endPt !== undefined && isClipped) {
    drawPruneCrossSpark(ctx, endPt[0], endPt[1], true, layout.compact)
  }
}

const paintCachedMazeArchitecture = (
  ctx: CrtBrush,
  width: number,
  height: number,
  layout: MazeLayout,
  budgetLimit: number,
  capActive: boolean,
  cache: CrtStaticLayerCache | undefined
): void => {
  if (cache === undefined || globalThis.document === undefined) {
    drawMazeArchitecture(ctx, layout, budgetLimit, capActive)

    return
  }

  const key = `${width}x${height}:${budgetLimit}:${capActive ? 1 : 0}`

  if (cache.mazeCanvas === null || cache.mazeKey !== key) {
    const offscreen = cache.mazeCanvas ?? document.createElement("canvas")
    offscreen.width = width
    offscreen.height = height
    const offCtx = offscreen.getContext("2d")

    if (offCtx !== null) {
      offCtx.clearRect(0, 0, width, height)
      drawMazeArchitecture(offCtx, layout, budgetLimit, capActive)
      cache.mazeCanvas = offscreen
      cache.mazeKey = key
    }
  }

  if (cache.mazeCanvas === null) {
    drawMazeArchitecture(ctx, layout, budgetLimit, capActive)
  } else {
    ctx.drawImage(cache.mazeCanvas, 0, 0, width, height)
  }
}

const drawMazeSingleRepatchHint = (
  ctx: CrtBrush,
  layout: MazeLayout,
  firstCapsule: TraceCapsule | undefined,
  capActive: boolean,
  budgetLimit: number
): void => {
  if (layout.compact || firstCapsule === undefined) {
    return
  }

  const startX = firstCapsule.box.x + firstCapsule.box.w + 24
  ctx.save()
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = "#ffe296"
  ctx.font = `700 18.5px ${MonoFont}`
  ctx.fillText(
    mazeSingleRepatchPrompt(capActive, budgetLimit),
    startX,
    firstCapsule.box.y + firstCapsule.box.h * 0.52,
    Math.max(120, layout.stripBox.x + layout.stripBox.w - startX)
  )
  ctx.restore()
}

const drawMazeStepOverlay = (
  ctx: CrtBrush,
  layout: MazeLayout,
  pending: PendingStep,
  animTimeMs: number,
  reducedMotion: boolean
): void => {
  const pulse = reducedMotion ? 0.72 : 0.55 + 0.45 * Math.sin(animTimeMs * 0.006)
  const atCell = pending.focusTarget ?? MazeStartCell
  const [ax, ay] = mazeCellCenter(atCell, layout)

  ctx.save()
  ctx.globalCompositeOperation = "lighter"

  for (const choice of pending.choices) {
    const [bx, by] = mazeCellCenter(choice.label, layout)
    let stroke = "#70f5ff"

    if (choice.tone === "rose") {
      stroke = "#ff889a"
    } else if (choice.tone === "amber") {
      stroke = "#ffd472"
    }

    ctx.strokeStyle = stroke
    ctx.globalAlpha = 0.5 + 0.3 * pulse
    ctx.lineWidth = layout.compact ? 2.6 : 3.6
    ctx.setLineDash([7, 7])
    ctx.beginPath()
    ctx.moveTo(ax, ay)
    ctx.lineTo(bx, by)
    ctx.stroke()
    ctx.setLineDash([])

    drawChevronOnSegment(ctx, ax, ay, bx, by, layout.compact ? 6.5 : 9.5, stroke)

    const r = layout.compact ? 11 : 17
    ctx.strokeStyle = stroke
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.arc(bx, by, r + pulse * 4, 0, Math.PI * 2)
    ctx.stroke()
  }

  const ringR = (layout.compact ? 16 : 25) + pulse * (layout.compact ? 5 : 8)
  ctx.globalAlpha = 0.92
  ctx.strokeStyle = "#ffe28a"
  ctx.lineWidth = layout.compact ? 2.6 : 3.4
  ctx.beginPath()
  ctx.arc(ax, ay, ringR, 0, Math.PI * 2)
  ctx.stroke()

  drawPhosphorOrb(ctx, ax, ay, layout.compact ? 6.5 : 9.5, "#fffef0", "rgba(255, 212, 92, 0.85)")
  ctx.restore()
}

const drawMazeTracesLayer = (
  ctx: CrtBrush,
  traces: readonly PatchTrace[],
  activeTrace: PatchTrace | undefined,
  layout: MazeLayout,
  isMonteCarlo: boolean,
  ghostMode: boolean
): void => {
  const activeId = activeTrace?.id ?? -1
  ctx.save()
  ctx.globalCompositeOperation = "lighter"

  if (ghostMode) {
    ctx.globalAlpha = 0.28
  }

  const prunedCells = new Set<string>()

  for (let i = 0; i < traces.length; i += 1) {
    const trace = traces[i]

    if (trace !== undefined && trace.id !== activeId) {
      drawMazeBackgroundTrace(ctx, trace, i, layout, isMonteCarlo, prunedCells)
    }
  }

  if (activeTrace !== undefined && !ghostMode) {
    drawMazeActiveTrace(ctx, activeTrace, layout)
  }

  ctx.restore()
}

const paintMazeScopeMode = (
  ctx: CrtBrush,
  width: number,
  height: number,
  state: CrtTextureState,
  run: PatchRun,
  cache: CrtStaticLayerCache | undefined
): CrtOverlay | undefined => {
  const { resolved, budgetLimit, hoveredTraceId, selectedTraceId } = state
  const { traces } = run.result
  const layout = computeMazeLayout(width, height)
  const capActive = resolved.status === "patched" && resolved.middleware === "budgetCap"
  const isMonteCarlo = run.request.handler === "monteCarlo"
  const isSingle = run.request.handler === "singleRun"
  const isStep = isStepModeRun(run)
  const pending = pendingStepOf(run)
  const best = bestMazeTraceOf(traces)
  const focusId = hoveredTraceId ?? selectedTraceId
  const activeTrace = (focusId === null ? undefined : traces.find((t) => t.id === focusId)) ?? best ?? traces[0]
  const ghostMode = isGhostAnimating(state)

  paintCachedMazeArchitecture(ctx, width, height, layout, budgetLimit, capActive, cache)
  drawMazeTracesLayer(ctx, traces, activeTrace, layout, isMonteCarlo, ghostMode)

  if (isStep) {
    if (pending === null) {
      return undefined
    }

    return (target, time) => {
      drawMazeStepOverlay(target, layout, pending, time, state.reducedMotion === true)
    }
  }

  const capsules = computeMazeCapsules(traces, layout)
  drawMazeCapsules(
    ctx,
    layout,
    capsules,
    activeTrace?.id ?? -1,
    best?.id ?? -1,
    traces.length,
    countMazeReached(traces),
    run.result.clippedCount
  )

  if (isSingle && best === undefined) {
    drawMazeSingleRepatchHint(ctx, layout, capsules[0], capActive, budgetLimit)
  }

  return ghostMode ? createMazeGhostOverlay(traces, best, layout) : undefined
}

interface RaceLayout {
  readonly compact: boolean
  readonly labelLeft: number
  readonly gridLeft: number
  readonly gridRight: number
  readonly topY: number
  readonly ch1Y: number
  readonly ch2Y: number
  readonly ch3Top: number
  readonly ch3Bottom: number
  readonly chH: number
  readonly stripHeaderY: number
  readonly stripTop: number
  readonly stripBottom: number
}

const computeRaceLayout = (width: number, height: number): RaceLayout => {
  const compact = height < 700
  const labelLeft = compact ? 56 : 66
  const gridLeft = compact ? 182 : 206
  const gridRight = width - labelLeft
  const topY = compact ? 120 : height * 0.174
  const chH = compact ? 38 : 68
  const chGap = compact ? 9 : 20
  const ch1Y = topY + (compact ? 14 : 24)
  const ch2Y = ch1Y + chH + chGap
  const ch3Top = ch2Y + chH + (compact ? 12 : 26)
  const ch3Bottom = compact ? Math.round(height * 0.56) : height * 0.57
  const stripHeaderY = ch3Bottom + (compact ? 22 : 34)
  const stripTop = stripHeaderY + (compact ? 16 : 20)
  const stripBottom = height - (compact ? 74 : 114)

  return {
    compact,
    labelLeft,
    gridLeft,
    gridRight,
    topY,
    ch1Y,
    ch2Y,
    ch3Top,
    ch3Bottom,
    chH,
    stripHeaderY,
    stripTop,
    stripBottom,
  }
}

const selectRepresentativeRaceTraces = (traces: readonly PatchTrace[], maxCount: number): readonly PatchTrace[] => {
  if (traces.length <= maxCount) {
    return traces
  }

  const safeList: PatchTrace[] = []
  const guardList: PatchTrace[] = []
  const oversellList: PatchTrace[] = []

  for (const trace of traces) {
    if (isRaceOversell(trace)) {
      oversellList.push(trace)
    } else if (isRaceFloorClip(trace)) {
      guardList.push(trace)
    } else {
      safeList.push(trace)
    }
  }

  const picked: PatchTrace[] = []
  const seen = new Set<number>()

  const takeOne = (trace: PatchTrace | undefined): void => {
    if (trace !== undefined && !seen.has(trace.id) && picked.length < maxCount) {
      seen.add(trace.id)
      picked.push(trace)
    }
  }

  const takeSpread = (list: readonly PatchTrace[], targetCount: number): void => {
    if (list.length === 0 || targetCount <= 0) {
      return
    }

    const goal = Math.min(list.length, targetCount)

    for (let i = 0; i < goal && picked.length < maxCount; i += 1) {
      const idx = goal === 1 ? 0 : Math.floor((i * (list.length - 1)) / (goal - 1))
      takeOne(list[idx])
    }
  }

  takeOne(defaultRaceTraceOf(traces))

  const remaining = Math.max(0, maxCount - picked.length)
  const total = Math.max(1, traces.length)
  const safeQuota = safeList.length > 0 ? Math.max(1, Math.round((safeList.length / total) * remaining)) : 0
  const guardQuota = guardList.length > 0 ? Math.max(1, Math.round((guardList.length / total) * remaining)) : 0
  const oversellQuota = oversellList.length > 0 ? Math.max(1, remaining - safeQuota - guardQuota) : 0

  takeSpread(safeList, safeQuota)
  takeSpread(guardList, guardQuota)
  takeSpread(oversellList, oversellQuota)

  for (const list of [oversellList, guardList, safeList, traces]) {
    for (const trace of list) {
      if (picked.length >= maxCount) {
        break
      }

      takeOne(trace)
    }

    if (picked.length >= maxCount) {
      break
    }
  }

  return picked.toSorted((a, b) => a.id - b.id)
}

const computeRaceCapsules = (traces: readonly PatchTrace[], width: number, height: number): readonly TraceCapsule[] => {
  const layout = computeRaceLayout(width, height)
  const visible = selectRepresentativeRaceTraces(traces, MaxMatrixAttempts)
  const count = visible.length

  if (count === 0) {
    return []
  }

  const areaX = layout.labelLeft
  const areaW = width - layout.labelLeft * 2
  const areaH = Math.max(40, layout.stripBottom - layout.stripTop)

  if (count === 1) {
    const [only] = visible

    if (only === undefined) {
      return []
    }

    const capW = Math.min(320, areaW * 0.4)
    const capH = Math.min(layout.compact ? 48 : 56, areaH)

    return [
      {
        trace: only,
        box: { x: areaX, y: layout.stripTop + (areaH - capH) * 0.5, w: capW, h: capH },
      },
    ]
  }

  let cardCols = Math.ceil(count / 2)

  if (layout.compact) {
    cardCols = Math.min(3, count)
  } else if (count <= 10) {
    cardCols = count
  }

  return buildProgressiveCapsules(visible, {
    stripBox: { x: areaX, y: layout.stripTop, w: areaW, h: areaH },
    compact: layout.compact,
    cardCols,
    cardGapX: layout.compact ? 10 : 8,
    cardGapY: layout.compact ? 8 : 10,
    maxCardCellH: layout.compact ? 64 : 74,
  })
}

const parseRaceEvent = (tag: string): RaceEvent => {
  const actor: "A" | "B" = tag.startsWith("B:") ? "B" : "A"
  const rawOp = tag.slice(2).toUpperCase()
  const op = rawOp === "CHECK" ? "CHK OK" : rawOp

  return { actor, op }
}

const raceBlockLabel = (op: string, balAfter: number, compact: boolean): string => {
  if (op === "READ") {
    return `READ $${balAfter}`
  }

  if (op === "WRITE") {
    return compact ? "-$60" : "WRITE -$60"
  }

  if (op === "CHK OK") {
    return compact ? "CHK OK" : "CHK OK"
  }

  return op
}

type RaceAnimation = (ctx: CrtBrush, ghostStepPos: number | null) => void

const drawRaceLane = (
  ctx: CrtBrush,
  options: {
    readonly layout: RaceLayout
    readonly yTop: number
    readonly label: string
    readonly actor: "A" | "B"
    readonly color: string
    readonly fillColor: string
    readonly trace: PatchTrace
    readonly totalCols: number
  }
): RaceAnimation => {
  const { layout, yTop, label, actor, color, fillColor, trace, totalCols } = options
  const midY = yTop + layout.chH * 0.5
  const colW = (layout.gridRight - layout.gridLeft) / totalCols

  ctx.save()
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = color
  ctx.font = `800 ${layout.compact ? 19 : 23}px ${MonoFont}`
  ctx.fillText(label, layout.labelLeft, midY, Math.max(60, layout.gridLeft - layout.labelLeft - 14))

  ctx.strokeStyle = `${color}44`
  ctx.lineWidth = 2.2
  ctx.beginPath()
  ctx.moveTo(layout.gridLeft, midY)
  ctx.lineTo(layout.gridRight, midY)
  ctx.stroke()

  ctx.restore()

  return (target, ghostStepPos) => {
    target.save()

    for (let t = 0; t < trace.log.length; t += 1) {
      const tag = trace.log[t]

      if (tag === undefined) {
        continue
      }

      const ev = parseRaceEvent(tag)

      if (ev.actor !== actor) {
        continue
      }

      const x0 = layout.gridLeft + t * colW + 6
      const bw = Math.max(12, colW - 12)
      const bh = layout.chH - (layout.compact ? 8 : 14)
      const by = yTop + (layout.chH - bh) * 0.5
      const balAfter = trace.points[t + 1] ?? 100
      const isDangerWrite = ev.op === "WRITE" && balAfter < 0
      const isDeny = ev.op === "DENY"
      const notYet = ghostStepPos !== null && ghostStepPos < t
      const activePulse = ghostStepPos !== null && ghostStepPos >= t && ghostStepPos < t + 1

      drawRoundPill(target, x0, by, bw, bh, 5)
      let boxFill = fillColor
      let boxStroke = color
      let textColor = "#e8fffc"

      if (isDangerWrite) {
        boxFill = "rgba(255, 58, 82, 0.24)"
        boxStroke = "#ff6880"
        textColor = "#ffd4da"
      } else if (isDeny) {
        boxFill = "rgba(72, 232, 168, 0.16)"
        boxStroke = "#6df8b4"
        textColor = "#c8ffe8"
      }

      target.save()

      if (notYet) {
        target.globalAlpha = 0.24
      }

      target.fillStyle = boxFill
      target.fill()
      target.strokeStyle = activePulse ? "#ffffff" : boxStroke
      target.lineWidth = activePulse ? 2.6 : 1.5
      target.stroke()

      target.textAlign = "center"
      target.textBaseline = "middle"
      target.fillStyle = textColor
      target.font = `700 ${layout.compact ? 17 : 20}px ${MonoFont}`
      target.fillText(raceBlockLabel(ev.op, balAfter, layout.compact), x0 + bw * 0.5, by + bh * 0.52, bw - 6)
      target.restore()
    }

    target.restore()
  }
}

const drawRaceFlowArrows = (ctx: CrtBrush, layout: RaceLayout, trace: PatchTrace, totalCols: number): void => {
  const colW = (layout.gridRight - layout.gridLeft) / totalCols

  const laneCenter = (actor: "A" | "B"): number =>
    actor === "A" ? layout.ch1Y + layout.chH * 0.5 : layout.ch2Y + layout.chH * 0.5

  ctx.save()
  ctx.strokeStyle = "rgba(182, 248, 236, 0.55)"
  ctx.lineWidth = 2

  for (let t = 0; t < trace.log.length - 1; t += 1) {
    const aTag = trace.log[t]
    const bTag = trace.log[t + 1]

    if (aTag === undefined || bTag === undefined) {
      continue
    }

    const aEv = parseRaceEvent(aTag)
    const bEv = parseRaceEvent(bTag)
    const ax = layout.gridLeft + (t + 1) * colW - 6
    const ay = laneCenter(aEv.actor)
    const bx = layout.gridLeft + (t + 1) * colW + 6
    const by = laneCenter(bEv.actor)

    ctx.beginPath()
    ctx.moveTo(ax, ay)
    ctx.lineTo(bx, by)
    ctx.stroke()
  }

  ctx.restore()
}

const drawRaceVerdictStamp = (ctx: CrtBrush, layout: RaceLayout, trace: PatchTrace, isSingle: boolean): void => {
  let label = `SAFE (${formatBudgetValue("race", trace.balance)})`
  let pip = "#6df8b4"
  let glow = "rgba(82, 240, 174, 0.58)"
  let fg = "#a6ffe0"

  if (trace.status === "paused") {
    label = `PAUSED @ T${trace.log.length + 1} (${formatBudgetValue("race", trace.balance)})`
    pip = "#f6c453"
    glow = "rgba(246, 196, 83, 0.62)"
    fg = "#ffe49e"
  } else if (isRaceOversell(trace)) {
    label = `DOUBLE SPEND (${formatBudgetValue("race", trace.balance)})`
    pip = "#ff647d"
    glow = "rgba(255, 72, 98, 0.62)"
    fg = "#ffacb8"
  } else if (isRaceFloorClip(trace)) {
    label = `GUARD ABORT (${formatBudgetValue("race", trace.balance)})`
    pip = "#ffcb6b"
    glow = "rgba(246, 194, 82, 0.58)"
    fg = "#ffe49e"
  } else if (isSingle) {
    label = "SAFE ($40) · RACE HIDDEN"
    pip = "#f5c45e"
    glow = "rgba(245, 196, 94, 0.54)"
    fg = "#ffe296"
  }

  ctx.save()
  const headerY = layout.compact ? 86 : 114
  ctx.font = `700 ${layout.compact ? 17.5 : 20.5}px ${MonoFont}`
  const sw = ctx.measureText(label).width

  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = "rgba(164, 238, 216, 0.8)"
  ctx.font = `600 ${layout.compact ? 17.5 : 20.5}px ${MonoFont}`
  ctx.fillText(
    "2-LANE INTERLEAVING · TX A / TX B",
    layout.labelLeft,
    headerY,
    Math.max(120, layout.gridRight - sw - 36 - layout.labelLeft)
  )

  drawScopePip(ctx, layout.gridRight - sw - 14, headerY, layout.compact ? 3.4 : 4, pip, glow)
  ctx.font = `700 ${layout.compact ? 17.5 : 20.5}px ${MonoFont}`
  ctx.textAlign = "right"
  ctx.fillStyle = fg
  drawGlowingText(ctx, label, layout.gridRight, headerY, glow, 8)
  ctx.restore()
}

const drawBalanceGuides = (
  ctx: CrtBrush,
  layout: RaceLayout,
  yOf: (v: number) => number,
  budgetLimit: number,
  capActive: boolean
): void => {
  const zeroY = yOf(0)
  ctx.strokeStyle = "rgba(160, 210, 198, 0.3)"
  ctx.lineWidth = 1.4
  ctx.setLineDash([4, 6])
  ctx.beginPath()
  ctx.moveTo(layout.gridLeft, zeroY)
  ctx.lineTo(layout.gridRight, zeroY)
  ctx.stroke()

  if (capActive) {
    const limitY = yOf(budgetLimit)
    ctx.strokeStyle = "rgba(255, 78, 102, 0.8)"
    ctx.lineWidth = 2.4
    ctx.setLineDash([10, 8])
    ctx.beginPath()
    ctx.moveTo(layout.gridLeft, limitY)
    ctx.lineTo(layout.gridRight, limitY)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = "#ff9ea9"
    ctx.font = `700 ${layout.compact ? 15 : 18}px ${MonoFont}`
    ctx.fillText(`GUARD $${budgetLimit}`, layout.gridLeft + 8, Math.max(layout.ch3Top + 14, limitY - 14))
  }

  ctx.setLineDash([])
}

const drawBalanceStepSegment = (
  ctx: CrtBrush,
  options: {
    readonly layout: RaceLayout
    readonly x0: number
    readonly colW: number
    readonly curY: number
    readonly nextY: number
    readonly prevVal: number
    readonly nextVal: number
    readonly segProgress: number
    readonly belowFloor: boolean
    readonly isLastStep: boolean
    readonly ghostStepPos: number | null
    readonly stepAge: number
  }
): void => {
  const {
    layout,
    x0,
    colW,
    curY,
    nextY,
    prevVal,
    nextVal,
    segProgress,
    belowFloor,
    isLastStep,
    ghostStepPos,
    stepAge,
  } = options

  const xMid = x0 + colW * 0.5
  const x1 = x0 + colW
  let tipX = x1
  let tipY = nextY

  const traceSeg = (): void => {
    ctx.beginPath()
    ctx.moveTo(x0, curY)

    if (segProgress < 0.5) {
      const f = segProgress / 0.5
      tipX = x0 + (xMid - x0) * f
      tipY = curY
    } else {
      const f = (segProgress - 0.5) / 0.5
      ctx.lineTo(xMid, curY)
      ctx.lineTo(xMid, nextY)
      tipX = xMid + (x1 - xMid) * f
      tipY = nextY
    }

    ctx.lineTo(tipX, tipY)
    ctx.stroke()
  }

  ctx.strokeStyle = belowFloor ? "rgba(255, 76, 102, 0.3)" : "rgba(92, 246, 178, 0.26)"
  ctx.lineWidth = layout.compact ? 8 : 11
  traceSeg()

  ctx.strokeStyle = belowFloor ? "#ff5c74" : "#6df8b4"
  ctx.lineWidth = layout.compact ? 3 : 3.8
  traceSeg()

  if (segProgress >= 0.5 && nextVal !== prevVal) {
    ctx.fillStyle = belowFloor ? "#ff9ea9" : "#b8ffe4"
    const isFinalDrop = belowFloor && isLastStep
    ctx.textAlign = isFinalDrop ? "right" : "center"
    const labelX = isFinalDrop ? xMid - 8 : xMid + colW * 0.25
    const labelY = isFinalDrop ? nextY - 2 : nextY - 14
    ctx.fillText(formatBudgetValue("race", nextVal), labelX, labelY)
  }

  if (ghostStepPos !== null && segProgress < 1) {
    drawPhosphorOrb(
      ctx,
      tipX,
      tipY,
      layout.compact ? 6 : 8.5,
      "#ffffff",
      belowFloor ? "rgba(255, 76, 102, 0.88)" : "rgba(108, 250, 198, 0.85)"
    )
  }

  if (belowFloor && isLastStep && segProgress >= 0.5) {
    drawClipSpark(ctx, x1 - 4, nextY, true, layout.compact)

    if (ghostStepPos !== null) {
      const ringAge = Math.max(0, Math.min(1, stepAge / 1.1))
      ctx.strokeStyle = `rgba(255, 108, 128, ${((1 - ringAge) * 0.9).toFixed(3)})`
      ctx.lineWidth = 2.8
      ctx.beginPath()
      ctx.arc(x1 - 4, nextY, 12 + ringAge * 36, 0, Math.PI * 2)
      ctx.stroke()
    }
  }
}

const drawBalanceChannel = (
  ctx: CrtBrush,
  layout: RaceLayout,
  trace: PatchTrace,
  budgetLimit: number,
  capActive: boolean,
  totalCols: number
): RaceAnimation => {
  const minVal = -32
  const maxVal = 114
  const spanY = Math.max(1, layout.ch3Bottom - layout.ch3Top)
  const yOf = (v: number): number => layout.ch3Bottom - ((v - minVal) / (maxVal - minVal)) * spanY
  const colW = (layout.gridRight - layout.gridLeft) / totalCols

  ctx.save()
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = isRaceOversell(trace) ? "#ff92a2" : "#6df8b4"
  ctx.font = `800 ${layout.compact ? 19 : 23.5}px ${MonoFont}`
  ctx.fillText("$BALANCE", layout.labelLeft, (layout.ch3Top + layout.ch3Bottom) * 0.5)

  drawBalanceGuides(ctx, layout, yOf, budgetLimit, capActive)
  const startVal = trace.points[0] ?? 100
  const startY = yOf(startVal)

  ctx.font = `700 ${layout.compact ? 18 : 22}px ${MonoFont}`
  ctx.fillStyle = "#a8ffe0"
  ctx.fillText(`$${startVal}`, layout.gridLeft + 6, startY - 16)
  ctx.restore()

  return (target, ghostStepPos) => {
    target.save()
    target.textBaseline = "middle"
    target.font = `700 ${layout.compact ? 18 : 22}px ${MonoFont}`
    let curY = startY
    let prevVal = startVal
    const maxStep = ghostStepPos ?? trace.log.length

    for (let t = 0; t < trace.log.length; t += 1) {
      if (t >= maxStep) {
        break
      }

      const nextVal = trace.points[t + 1] ?? prevVal
      const nextY = yOf(nextVal)
      const belowFloor = nextVal < 0 || (capActive && nextVal < budgetLimit)

      drawBalanceStepSegment(target, {
        layout,
        x0: layout.gridLeft + t * colW,
        colW,
        curY,
        nextY,
        prevVal,
        nextVal,
        segProgress: Math.min(1, maxStep - t),
        belowFloor,
        isLastStep: t === trace.log.length - 1,
        ghostStepPos,
        stepAge: maxStep - (t + 0.5),
      })

      curY = nextY
      prevVal = nextVal
    }

    target.restore()
  }
}

interface RaceCapsuleStyle {
  readonly fill: string
  readonly stroke: string
  readonly accent: string
  readonly text: string
}

const raceCapsuleStyle = (trace: PatchTrace, focused: boolean): RaceCapsuleStyle => {
  if (isRaceOversell(trace)) {
    return {
      fill: focused ? "rgba(255, 68, 92, 0.34)" : "rgba(8, 12, 16, 0.56)",
      stroke: focused ? "#ff8fa0" : "rgba(255, 92, 114, 0.24)",
      accent: focused ? "#ff8fa0" : "rgba(255, 86, 108, 0.72)",
      text: focused ? "#ffffff" : "#e8aab5",
    }
  }

  if (isRaceFloorClip(trace)) {
    return {
      fill: focused ? "rgba(245, 182, 66, 0.32)" : "rgba(8, 13, 16, 0.56)",
      stroke: focused ? "#ffda82" : "rgba(245, 192, 86, 0.24)",
      accent: focused ? "#ffda82" : "rgba(245, 188, 76, 0.72)",
      text: focused ? "#ffffff" : "#e8d29c",
    }
  }

  return {
    fill: focused ? "rgba(62, 232, 164, 0.28)" : "rgba(6, 14, 17, 0.56)",
    stroke: focused ? "#8effcb" : "rgba(92, 224, 176, 0.22)",
    accent: focused ? "#8effcb" : "rgba(76, 228, 166, 0.66)",
    text: focused ? "#ffffff" : "#a8ebd0",
  }
}

const raceMatrixTone = (trace: PatchTrace): MatrixCellTone => {
  if (isRaceOversell(trace)) {
    return "alert"
  }

  if (isRaceFloorClip(trace)) {
    return "warn"
  }

  return "ok"
}

const raceMatrixGlyph = (trace: PatchTrace): string => {
  if (isRaceOversell(trace)) {
    return "✕"
  }

  if (isRaceFloorClip(trace)) {
    return "!"
  }

  return "✓"
}

const drawSingleRaceCapsule = (
  ctx: CrtBrush,
  cap: TraceCapsule,
  index: number,
  focused: boolean,
  isSingle: boolean,
  tier: TraceMatrixTier
): void => {
  const { box, trace } = cap

  if (tier === "telemetry" || tier === "matrix") {
    const heat = Math.max(0.12, Math.min(1, (trace.balance + 40) / 140))
    drawLogicMatrixCell(ctx, {
      box,
      index,
      glyph: raceMatrixGlyph(trace),
      metric: formatBudgetValue("race", trace.balance),
      heat,
      tone: raceMatrixTone(trace),
      focused,
      pulsing: false,
      tier,
    })

    return
  }

  const palette = raceCapsuleStyle(trace, focused)

  drawRoundPill(ctx, box.x, box.y, box.w, box.h, 5)
  ctx.fillStyle = palette.fill
  ctx.strokeStyle = palette.stroke
  ctx.lineWidth = focused ? 1.8 : 1
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = palette.accent
  drawRoundPill(ctx, box.x + 1.5, box.y + 6, 2.2, Math.max(8, box.h - 12), 1.1)
  ctx.fill()

  if (box.h < 22 || box.w < 44) {
    return
  }

  const num = String(index + 1).padStart(2, "0")
  const balText = formatBudgetValue("race", trace.balance)
  const label = isSingle ? `#01 SEQ · ${balText}` : `#${num} ${balText}`
  const showPips = box.h >= 44 && !isSingle && (tier === "cards" || box.w >= 92)

  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = palette.text
  ctx.font = `${focused ? 700 : 600} ${showPips ? 19.5 : 15.5}px ${MonoFont}`
  ctx.fillText(label, box.x + box.w * 0.5 + 1, box.y + (showPips ? box.h * 0.36 : box.h * 0.53), box.w - 8)

  if (!showPips) {
    return
  }

  const pipCount = Math.min(6, trace.log.length)
  const pipGap = 3.5
  const pipW = (box.w - 18 - pipGap * (pipCount - 1)) / Math.max(1, pipCount)
  const pipY = box.y + box.h - 12

  for (let p = 0; p < pipCount; p += 1) {
    const tag = trace.log[p] ?? ""

    if (tag.startsWith("B:")) {
      ctx.fillStyle = focused ? "#ffcb6b" : "rgba(255, 203, 107, 0.62)"
    } else {
      ctx.fillStyle = focused ? "#5ceeff" : "rgba(92, 238, 255, 0.62)"
    }

    ctx.fillRect(box.x + 9 + p * (pipW + pipGap), pipY, Math.max(2, pipW), 4.5)
  }
}

export const raceSingleRepatchPrompt = (capActive: boolean, budgetLimit: number): string =>
  capActive && budgetLimit > 40
    ? "REPATCH TO BRANCH ALL TO TEST ALL 20 SCHEDULES →"
    : "REPATCH TO BRANCH ALL TO EXPOSE 18 DOUBLE-SPENDS →"

const buildRaceStripSummary = (safe: number, floorClips: number, races: number, abbreviated: boolean): string => {
  const parts: string[] = [`${safe} SAFE`]

  if (floorClips > 0) {
    parts.push(abbreviated ? `${floorClips} GUARD` : `${floorClips} GUARD ABORT`)
  }

  if (races > 0 || floorClips === 0) {
    parts.push(abbreviated ? `${races} DBL-SPEND` : `${races} DOUBLE-SPEND`)
  }

  return parts.join(" · ")
}

const drawRaceCapsuleStrip = (
  ctx: CrtBrush,
  options: {
    readonly layout: RaceLayout
    readonly capsules: readonly TraceCapsule[]
    readonly allTraces: readonly PatchTrace[]
    readonly activeId: number
    readonly width: number
    readonly isSingle: boolean
    readonly capActive: boolean
    readonly budgetLimit: number
  }
): void => {
  const { layout, capsules, allTraces, activeId, width, isSingle, capActive, budgetLimit } = options
  const races = countRaceFailures(allTraces)
  const floorClips = countRaceFloorClips(allTraces)
  const safe = countRaceSafe(allTraces)
  const areaW = width - layout.labelLeft * 2
  const truncated = capsules.length < allTraces.length

  ctx.save()
  ctx.textBaseline = "middle"

  let headerFont = layout.compact ? 16.5 : 19

  const tier = traceMatrixTierOf(capsules.length)

  let leftHeader = truncated
    ? `SCHEDULES · ${capsules.length} OF ${allTraces.length}`
    : "SCHEDULE MATRIX · HOVER / CLICK TO SCRUB"

  if (isSingle) {
    leftHeader = "SCHEDULE MATRIX · 1 SERIAL RUN"
  } else if (layout.compact) {
    leftHeader = truncated ? `${capsules.length} OF ${allTraces.length}` : `SCHEDULES (${capsules.length}) · TAP`
  } else if (tier === "matrix" && !truncated) {
    leftHeader = `${capsules.length}-CELL SCHEDULE MATRIX · SCRUB`
  }

  let rightHeader = buildRaceStripSummary(safe, floorClips, races, false)
  ctx.font = `600 ${headerFont}px ${MonoFont}`

  if (ctx.measureText(leftHeader).width + ctx.measureText(rightHeader).width + 24 > areaW) {
    rightHeader = buildRaceStripSummary(safe, floorClips, races, true)

    if (!layout.compact && !isSingle && !truncated) {
      leftHeader = "SCHEDULE MATRIX · SCRUB"
    }
  }

  while (headerFont > 14 && ctx.measureText(leftHeader).width + ctx.measureText(rightHeader).width + 20 > areaW) {
    headerFont -= 1
    ctx.font = `600 ${headerFont}px ${MonoFont}`
  }

  const rightW = Math.min(areaW * 0.56, ctx.measureText(rightHeader).width)
  const leftMaxW = Math.max(100, areaW - rightW - 18)

  ctx.textAlign = "left"
  ctx.fillStyle = "rgba(164, 238, 216, 0.78)"
  ctx.fillText(leftHeader, layout.labelLeft, layout.stripHeaderY, leftMaxW)

  ctx.textAlign = "right"
  let summaryColor = "rgba(136, 246, 198, 0.82)"

  if (races > 0) {
    summaryColor = "rgba(255, 158, 169, 0.84)"
  } else if (floorClips > 0) {
    summaryColor = "rgba(255, 210, 117, 0.84)"
  }

  ctx.fillStyle = summaryColor
  ctx.fillText(rightHeader, width - layout.labelLeft, layout.stripHeaderY, rightW)

  for (const cap of capsules) {
    drawSingleRaceCapsule(ctx, cap, cap.trace.id, cap.trace.id === activeId, isSingle, tier)
  }

  if (isSingle && capsules[0] !== undefined) {
    const startX = capsules[0].box.x + capsules[0].box.w + 22
    ctx.textAlign = "left"
    ctx.fillStyle = "#ffd87a"
    ctx.font = `700 ${layout.compact ? 15 : 18}px ${MonoFont}`
    ctx.fillText(
      raceSingleRepatchPrompt(capActive, budgetLimit),
      startX,
      capsules[0].box.y + capsules[0].box.h * 0.52,
      Math.max(120, width - layout.labelLeft - startX)
    )
  }

  ctx.restore()
}

const drawRaceStepCursor = (
  ctx: CrtBrush,
  layout: RaceLayout,
  pending: PendingStep,
  slotIndex: number,
  totalCols: number,
  animTimeMs: number,
  reducedMotion: boolean
): void => {
  if (slotIndex >= totalCols) {
    return
  }

  const colW = (layout.gridRight - layout.gridLeft) / totalCols
  const colX = layout.gridLeft + slotIndex * colW
  const pulse = reducedMotion ? 0.72 : 0.52 + 0.48 * Math.sin(animTimeMs * 0.006)

  ctx.save()
  ctx.fillStyle = `rgba(246, 196, 83, ${(0.06 + 0.07 * pulse).toFixed(3)})`
  ctx.fillRect(colX + 2, layout.ch1Y - 6, colW - 4, layout.ch2Y + layout.chH - layout.ch1Y + 12)

  for (const choice of pending.choices) {
    const isA = choice.label.includes("A")
    const yTop = isA ? layout.ch1Y : layout.ch2Y
    const bh = layout.chH - (layout.compact ? 8 : 14)
    const by = yTop + (layout.chH - bh) * 0.5
    const x0 = colX + 6
    const bw = Math.max(12, colW - 12)
    const stroke = isA ? "#62f0ff" : "#ffcb6b"

    ctx.save()
    ctx.globalAlpha = 0.62 + 0.34 * pulse
    drawRoundPill(ctx, x0, by, bw, bh, 5)
    ctx.fillStyle = isA ? "rgba(56, 224, 246, 0.14)" : "rgba(246, 194, 82, 0.14)"
    ctx.fill()
    ctx.strokeStyle = stroke
    ctx.lineWidth = 2
    ctx.setLineDash([6, 5])
    ctx.stroke()
    ctx.setLineDash([])

    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillStyle = stroke
    ctx.font = `700 ${layout.compact ? 13.5 : 16}px ${MonoFont}`
    const opLabel = `${(choice.detail ?? "STEP").toUpperCase()}?`
    ctx.fillText(opLabel, x0 + bw * 0.5, by + bh * 0.52, bw - 8)
    ctx.restore()
  }

  ctx.restore()
}

const drawRaceGridAndHazard = (ctx: CrtBrush, layout: RaceLayout, inspected: PatchTrace, totalCols: number): void => {
  const colW = (layout.gridRight - layout.gridLeft) / totalCols
  ctx.save()
  ctx.strokeStyle = "rgba(104, 236, 186, 0.16)"
  ctx.lineWidth = 1.4
  ctx.setLineDash([4, 6])

  for (let c = 0; c <= totalCols; c += 1) {
    const x = layout.gridLeft + c * colW
    ctx.beginPath()
    ctx.moveTo(x, layout.topY)
    ctx.lineTo(x, layout.ch3Bottom)
    ctx.stroke()
  }

  ctx.setLineDash([])
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = "rgba(168, 248, 216, 0.88)"
  ctx.font = `700 ${layout.compact ? 16 : 19}px ${MonoFont}`

  for (let c = 0; c < totalCols; c += 1) {
    ctx.fillText(`T${c + 1}`, layout.gridLeft + (c + 0.5) * colW, layout.topY - (layout.compact ? 4 : 6))
  }

  const readA = inspected.log.indexOf("A:read")
  const readB = inspected.log.indexOf("B:read")
  const writeA = inspected.log.indexOf("A:write")
  const writeB = inspected.log.indexOf("B:write")
  const firstWrite = Math.min(writeA === -1 ? 99 : writeA, writeB === -1 ? 99 : writeB)

  if (readA !== -1 && readB !== -1 && Math.max(readA, readB) < firstWrite) {
    const hazStart = layout.gridLeft + Math.min(readA, readB) * colW
    const hazEnd = layout.gridLeft + (Math.max(readA, readB) + 1) * colW
    ctx.fillStyle = "rgba(255, 68, 92, 0.11)"
    ctx.fillRect(hazStart, layout.ch1Y, hazEnd - hazStart, layout.ch2Y + layout.chH - layout.ch1Y)
  }

  ctx.restore()
}

const RaceCycleMs = 3800

const RaceRunMs = RaceCycleMs * 0.78

const paintRaceScopeMode = (
  ctx: CrtBrush,
  width: number,
  height: number,
  state: CrtTextureState,
  run: PatchRun
): CrtOverlay | undefined => {
  const { resolved, budgetLimit, hoveredTraceId, selectedTraceId } = state
  const { traces } = run.result
  const layout = computeRaceLayout(width, height)
  const focusId = hoveredTraceId ?? selectedTraceId
  const inspected = (focusId === null ? undefined : traces.find((t) => t.id === focusId)) ?? defaultRaceTraceOf(traces)

  if (inspected === undefined) {
    return undefined
  }

  const totalCols = 6
  const capActive = resolved.status === "patched" && resolved.middleware === "budgetCap"
  const isSingle = run.request.handler === "singleRun"
  const isStep = isStepModeRun(run)
  const pending = pendingStepOf(run)
  const ghostMode = isGhostAnimating(state)
  drawRaceGridAndHazard(ctx, layout, inspected, totalCols)

  drawRaceVerdictStamp(ctx, layout, inspected, isSingle && !isStep)

  const drawLaneA = drawRaceLane(ctx, {
    layout,
    yTop: layout.ch1Y,
    label: "TX A · -$60",
    actor: "A",
    color: "#62f0ff",
    fillColor: "rgba(8, 22, 28, 0.72)",
    trace: inspected,
    totalCols,
  })

  const drawLaneB = drawRaceLane(ctx, {
    layout,
    yTop: layout.ch2Y,
    label: "TX B · -$60",
    actor: "B",
    color: "#ffcb6b",
    fillColor: "rgba(24, 18, 8, 0.68)",
    trace: inspected,
    totalCols,
  })

  const drawBalance = drawBalanceChannel(ctx, layout, inspected, budgetLimit, capActive, totalCols)

  const drawProgress: RaceAnimation = (target, position) => {
    drawLaneA(target, position)
    drawLaneB(target, position)
    drawRaceFlowArrows(target, layout, inspected, totalCols)
    drawBalance(target, position)
  }

  if (!ghostMode) {
    drawProgress(ctx, null)
  }

  if (isStep) {
    if (pending === null) {
      return undefined
    }

    return (target, time) => {
      drawRaceStepCursor(target, layout, pending, inspected.log.length, totalCols, time, state.reducedMotion === true)
    }
  }

  const capsules = computeRaceCapsules(traces, width, height)
  drawRaceCapsuleStrip(ctx, {
    layout,
    capsules,
    allTraces: traces,
    activeId: inspected.id,
    width,
    isSingle,
    capActive,
    budgetLimit,
  })

  if (!ghostMode) {
    return undefined
  }

  return (target, time) => {
    const elapsed = Math.max(0, time) % RaceCycleMs
    drawProgress(target, Math.min(1, elapsed / RaceRunMs) * (inspected.log.length + 0.5))
  }
}

interface OddsLayout {
  readonly compact: boolean
  readonly heroBox: RectBox
  readonly plotBox: RectBox
  readonly stripHeaderY: number
  readonly stripBox: RectBox
}

const compactOdds = (height: number): boolean => height < 700

const computeOddsLayout = (width: number, height: number): OddsLayout => {
  const compact = compactOdds(height)

  if (compact) {
    return {
      compact,
      heroBox: { x: 56, y: 94, w: 312, h: 164 },
      plotBox: { x: 426, y: 122, w: width - 482, h: 306 },
      stripHeaderY: 278,
      stripBox: { x: 56, y: 296, w: 312, h: 158 },
    }
  }

  return {
    compact,
    heroBox: { x: 66, y: 108, w: width - 132, h: 138 },
    plotBox: { x: 104, y: 318, w: width - 170, h: 374 },
    stripHeaderY: 756,
    stripBox: { x: 66, y: 782, w: width - 132, h: 262 },
  }
}

const xForOddsHp = (hp: number, plotBox: RectBox): number => {
  const clamped = Math.max(0, Math.min(OddsMaxHp, hp))

  return plotBox.x + 28 + (clamped / OddsMaxHp) * (plotBox.w - 56)
}

const computeOddsBars = (run: PatchRun, layout: OddsLayout): readonly OddsBar[] => {
  const { traces } = run.result
  const { handler } = run.request
  const search = isAStar(run.request)
  const totalWeight = handler === "branchAll" && !search ? OddsTotalBranchUnits : Math.max(1, traces.length)
  const buckets = new Map<string, { kind: OddsBar["kind"]; hp: number; weight: number; traces: PatchTrace[] }>()

  const pushBucket = (kind: OddsBar["kind"], hp: number, weight: number, trace: PatchTrace): void => {
    const rounded = Math.max(0, Math.min(OddsMaxHp, Math.round(hp)))
    const key = `${kind}:${rounded}`
    const prev = buckets.get(key)

    if (prev === undefined) {
      buckets.set(key, { kind, hp: rounded, weight, traces: [trace] })
    } else {
      prev.weight += weight
      prev.traces.push(trace)
    }
  }

  for (const trace of traces) {
    const w = oddsTraceWeight(trace, handler, run.request.branchMode)

    if (isOddsWin(trace)) {
      pushBucket("win", trace.balance, w, trace)
    } else if (isOddsClipped(trace)) {
      pushBucket("clipped", trace.balance, w, trace)
    } else if (isOddsTimeUp(trace)) {
      pushBucket("timeup", oddsEndHp(trace), w, trace)
    } else {
      pushBucket("ko", 0, w, trace)
    }
  }

  const kindOrder: Readonly<Record<OddsBar["kind"], number>> = { ko: 0, clipped: 1, timeup: 2, win: 3 }

  const rawEntries = [...buckets.values()]
    .toSorted((a, b) => (a.hp === b.hp ? kindOrder[a.kind] - kindOrder[b.kind] : a.hp - b.hp))
    .map((entry) => ({
      kind: entry.kind,
      hp: entry.hp,
      pct: (entry.weight / totalWeight) * 100,
      traces: entry.traces,
    }))

  const countByHp = new Map<number, number>()
  const indexByHp = new Map<number, number>()

  for (const item of rawEntries) {
    countByHp.set(item.hp, (countByHp.get(item.hp) ?? 0) + 1)
  }

  const maxPct = Math.max(25, ...rawEntries.map((item) => item.pct))
  const baseBarW = layout.compact ? 26 : 44
  const maxBarH = layout.plotBox.h - (layout.compact ? 48 : 66)

  return rawEntries.map((item) => {
    const groupCount = countByHp.get(item.hp) ?? 1
    const groupIdx = indexByHp.get(item.hp) ?? 0
    indexByHp.set(item.hp, groupIdx + 1)
    const barW = groupCount > 1 ? Math.max(14, (baseBarW * 1.15) / groupCount) : baseBarW
    const offset = groupCount > 1 ? (groupIdx - (groupCount - 1) * 0.5) * (barW + 4) : 0
    const cx = xForOddsHp(item.hp, layout.plotBox) + offset
    const h = Math.max(10, (item.pct / maxPct) * maxBarH)

    return {
      kind: item.kind,
      hp: item.hp,
      pct: item.pct,
      search,
      traces: item.traces,
      box: {
        x: cx - barW * 0.5,
        y: layout.plotBox.y + layout.plotBox.h - h,
        w: barW,
        h,
      },
    }
  })
}

const selectSpreadOddsTraces = (traces: readonly PatchTrace[], maxCount: number): readonly PatchTrace[] => {
  if (traces.length <= maxCount) {
    return traces
  }

  const fumbles: PatchTrace[] = []
  const misses: PatchTrace[] = []
  const hitAlive: PatchTrace[] = []
  const hitSlain: PatchTrace[] = []
  const critAlive: PatchTrace[] = []
  const critSlain: PatchTrace[] = []

  for (const trace of traces) {
    const cat = oddsRollCategory(trace)
    const won = isOddsWin(trace)

    if (cat === "fumble") {
      fumbles.push(trace)
    } else if (cat === "miss") {
      misses.push(trace)
    } else if (cat === "crit") {
      if (won) {
        critSlain.push(trace)
      } else {
        critAlive.push(trace)
      }
    } else if (won) {
      hitSlain.push(trace)
    } else {
      hitAlive.push(trace)
    }
  }

  const picked: PatchTrace[] = []
  const seen = new Set<number>()

  const takeFrom = (list: readonly PatchTrace[], limit: number, fromEnd = false): void => {
    let added = 0
    const step = list.length > limit && limit > 0 ? Math.max(1, Math.floor(list.length / limit)) : 1

    for (let i = 0; i < list.length && added < limit && picked.length < maxCount; i += step) {
      const idx = fromEnd ? list.length - 1 - i : i
      const item = list[idx]

      if (item !== undefined && !seen.has(item.id)) {
        seen.add(item.id)
        picked.push(item)
        added += 1
      }
    }
  }

  if (maxCount <= 6) {
    takeFrom(critSlain, 2, true)
    takeFrom(hitSlain, 1, true)
    takeFrom(hitAlive, 1)
    takeFrom(misses, 1)
    takeFrom(fumbles, 1)
  } else {
    const scale = maxCount / 18
    takeFrom(fumbles, Math.max(1, Math.round(1 * scale)))
    takeFrom(misses, Math.max(3, Math.round(3 * scale)))
    takeFrom(hitAlive, Math.max(4, Math.round(4 * scale)))
    takeFrom(hitSlain, Math.max(4, Math.round(4 * scale)), true)
    takeFrom(critAlive, Math.max(2, Math.round(2 * scale)))
    takeFrom(critSlain, Math.max(4, Math.round(4 * scale)), true)
  }

  for (const trace of traces) {
    if (picked.length >= maxCount) {
      break
    }

    if (!seen.has(trace.id)) {
      seen.add(trace.id)
      picked.push(trace)
    }
  }

  return picked
}

const computeOddsCapsules = (traces: readonly PatchTrace[], layout: OddsLayout): readonly TraceCapsule[] => {
  const visible = selectSpreadOddsTraces(traces, MaxMatrixAttempts)
  const count = visible.length

  if (count === 0) {
    return []
  }

  return buildProgressiveCapsules(visible, {
    stripBox: layout.stripBox,
    compact: layout.compact,
    cardCols: layout.compact ? 2 : Math.min(6, count),
    cardGapX: layout.compact ? 6 : 8,
    cardGapY: layout.compact ? 6 : 8,
    maxCardCellH: layout.compact ? 44 : 74,
  })
}

interface OddsHeroText {
  readonly bigValue: string
  readonly bigColor: string
  readonly headline: string
  readonly subline: string
}

const oddsHeroTextOf = (run: PatchRun, summary: ReturnType<typeof summarizeOdds>): OddsHeroText => {
  const { handler, samples } = run.request
  const isMc = handler === "monteCarlo"
  const [singleTrace] = run.result.traces

  if (isAStar(run.request) && singleTrace !== undefined) {
    return {
      bigValue: searchOutcome(run),
      bigColor: "#8cffc8",
      headline: formatOddsRoll(singleTrace),
      subline: "HIGHEST ROLLS FIRST · SWITCH TO ALL FOR EXACT ODDS",
    }
  }

  if (handler === "singleRun" && singleTrace !== undefined) {
    const pending = pendingStepOf(run)

    if (singleTrace.status === "paused" && pending !== null) {
      const rolls = singleTrace.rolls ?? []
      const secondRoll = rolls[1] === undefined ? "" : ` + d6=${rolls[1]}`
      const rollPrefix = rolls.length > 0 ? `ROLLED d20=${rolls[0]}${secondRoll}` : "HERO 24 HP vs DRAGON 8 HP"

      return {
        bigValue: pending.focusTarget === "d20" ? "d20?" : "d6?",
        bigColor: "#ffe296",
        headline: pending.prompt,
        subline: `${rollPrefix} · PICK DIE BELOW`,
      }
    }

    let bigValue = "KO · 0"
    let bigColor = "#ff96a6"

    if (isOddsWin(singleTrace)) {
      bigValue = `SLAIN · ${singleTrace.balance}`
      bigColor = "#8cffc8"
    } else if (isOddsClipped(singleTrace)) {
      bigValue = `CLIP · ${singleTrace.balance}`
    } else if (isOddsTimeUp(singleTrace)) {
      bigValue = `ALIVE · ${oddsEndHp(singleTrace)}`
      bigColor = "#ffe296"
    }

    return {
      bigValue,
      bigColor,
      headline: formatOddsRoll(singleTrace),
      subline: isStepModeRun(run)
        ? "REWIND TO RE-ROLL THIS CONTINUATION · OR RESTART"
        : "REPATCH TO BRANCH FOR EXACT 5e / d20 ODDS · OR RANDOM",
    }
  }

  if (!isMc) {
    const denom = Math.max(1, summary.totalUnits)
    const critPct = Math.round((summary.critUnits / denom) * 100)
    const hitPct = Math.round((summary.hitUnits / denom) * 100)
    const missPct = Math.round((summary.missUnits / denom) * 100)
    const fumblePct = Math.round((summary.fumbleUnits / denom) * 100)

    return {
      bigValue: `${summary.winRate.toFixed(1)}%`,
      bigColor: "#8efeff",
      headline: "EXACT SLAIN PROBABILITY · 5e / d20",
      subline: `CRIT ${critPct}% · HIT ${hitPct}% · MISS ${missPct}% · NAT1 ${fumblePct}%`,
    }
  }

  const nonWinParts: string[] = []

  if (summary.clippedUnits > 0) {
    nonWinParts.push(`${summary.clippedUnits} CLIP`)
  }

  if (summary.timeUpUnits > 0) {
    nonWinParts.push(`${summary.timeUpUnits} ALIVE`)
  }

  if (summary.koUnits > 0) {
    nonWinParts.push(`${summary.koUnits} KO`)
  }

  const nonWinSuffix = nonWinParts.length > 0 ? ` · ${nonWinParts.join(" / ")}` : ""

  return {
    bigValue: `${summary.winRate.toFixed(1)}%`,
    bigColor: "#ffe296",
    headline: `SAMPLED SLAIN RATE (${samples}×)`,
    subline: `${summary.winUnits} / ${summary.totalUnits} SLAIN${nonWinSuffix}`,
  }
}

const drawOddsHeroCard = (
  ctx: CrtBrush,
  layout: OddsLayout,
  run: PatchRun,
  summary: ReturnType<typeof summarizeOdds>
): void => {
  const { heroBox, compact } = layout
  const { handler } = run.request
  const isMc = handler === "monteCarlo"
  const { bigValue, bigColor, headline, subline } = oddsHeroTextOf(run, summary)

  ctx.save()
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"

  if (compact) {
    ctx.save()
    ctx.fillStyle = bigColor
    ctx.font = `700 48px ${MonoFont}`
    drawGlowingText(
      ctx,
      bigValue,
      heroBox.x + 4,
      heroBox.y + 42,
      isMc ? "rgba(248, 192, 78, 0.45)" : "rgba(72, 236, 250, 0.52)",
      12,
      heroBox.w - 8
    )
    ctx.restore()

    ctx.fillStyle = "#c8f6ea"
    ctx.font = `600 17px ${MonoFont}`
    ctx.fillText(headline, heroBox.x + 4, heroBox.y + 88, heroBox.w - 8)

    ctx.fillStyle = "rgba(182, 234, 224, 0.84)"
    ctx.font = `600 16px ${MonoFont}`
    ctx.fillText(subline, heroBox.x + 4, heroBox.y + 114, heroBox.w - 8)

    const barX = heroBox.x + 4
    const barW = heroBox.w - 8
    const barY = heroBox.y + 136
    const winRatio = Math.max(0, Math.min(1, summary.winRate / 100))
    drawRoundPill(ctx, barX, barY, barW, 8, 4)
    ctx.fillStyle = "rgba(255, 68, 92, 0.22)"
    ctx.fill()

    if (winRatio > 0) {
      drawRoundPill(ctx, barX, barY, Math.max(10, barW * winRatio), 8, 4)
      ctx.fillStyle = isMc ? "#f8c04e" : "#5cf2ff"
      ctx.fill()
    }

    ctx.restore()

    return
  }

  const bigFontSize = bigValue.length > 6 ? 56 : 78
  ctx.save()
  ctx.fillStyle = bigColor
  ctx.font = `700 ${bigFontSize}px ${MonoFont}`
  drawGlowingText(
    ctx,
    bigValue,
    heroBox.x + 4,
    heroBox.y + 66,
    isMc ? "rgba(248, 192, 78, 0.45)" : "rgba(72, 236, 250, 0.55)",
    14,
    296
  )
  ctx.restore()

  const divX = Math.round(heroBox.x + 318) + 0.5
  ctx.strokeStyle = "rgba(96, 224, 198, 0.2)"
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(divX, heroBox.y + 18)
  ctx.lineTo(divX, heroBox.y + heroBox.h - 18)
  ctx.stroke()

  const rightX = heroBox.x + 344
  const rightW = heroBox.x + heroBox.w - rightX - 4
  ctx.fillStyle = "#dcfbf2"
  ctx.font = `700 24px ${MonoFont}`
  ctx.fillText(headline, rightX, heroBox.y + 38, rightW)

  ctx.fillStyle = "rgba(184, 238, 228, 0.86)"
  ctx.font = `600 20px ${MonoFont}`
  ctx.fillText(subline, rightX, heroBox.y + 72, rightW)

  const barY = heroBox.y + 100
  const barH = 9
  const winRatio = Math.max(0, Math.min(1, summary.winRate / 100))
  drawRoundPill(ctx, rightX, barY, rightW, barH, 4.5)
  ctx.fillStyle = "rgba(255, 68, 92, 0.22)"
  ctx.fill()

  if (winRatio > 0) {
    const fillW = Math.max(12, rightW * winRatio)
    ctx.save()
    drawRoundPill(ctx, rightX, barY, fillW, barH, 4.5)
    drawPhosphorGlow(ctx, isMc ? "rgba(248, 192, 78, 0.5)" : "rgba(72, 236, 250, 0.55)", 8)
    ctx.fillStyle = isMc ? "#f8c04e" : "#5cf2ff"
    ctx.fill()
    ctx.restore()
  }

  drawHairlineRule(ctx, heroBox.x, heroBox.x + heroBox.w, heroBox.y + heroBox.h, 0.12)
  ctx.restore()
}

const drawOddsGaugePulse = (ctx: CrtBrush, layout: OddsLayout, winRate: number, progress: number): void => {
  if (layout.compact || winRate <= 0 || progress <= 0) {
    return
  }

  const { heroBox } = layout
  const rightX = heroBox.x + 344
  const fillW = Math.max(12, (heroBox.w - 348) * Math.min(1, winRate / 100))
  const barY = heroBox.y + 100
  const pulseX = rightX + fillW * progress
  const pulseGrad = ctx.createRadialGradient(pulseX, barY + 4.5, 2, pulseX, barY + 4.5, 36)
  pulseGrad.addColorStop(0, "rgba(255, 255, 255, 0.65)")
  pulseGrad.addColorStop(1, "rgba(255, 255, 255, 0)")
  ctx.fillStyle = pulseGrad
  ctx.fillRect(rightX, barY, fillW, 9)
}

const drawOddsLimitGate = (ctx: CrtBrush, layout: OddsLayout, budgetLimit: number): void => {
  const { plotBox, compact } = layout
  const limX = xForOddsHp(budgetLimit, plotBox)
  ctx.fillStyle = "rgba(255, 64, 92, 0.06)"
  ctx.fillRect(plotBox.x, plotBox.y, Math.max(0, limX - plotBox.x), plotBox.h)

  ctx.strokeStyle = "rgba(255, 92, 114, 0.72)"
  ctx.lineWidth = 1.8
  ctx.setLineDash([7, 7])
  ctx.beginPath()
  ctx.moveTo(limX, plotBox.y)
  ctx.lineTo(limX, plotBox.y + plotBox.h)
  ctx.stroke()
  ctx.setLineDash([])

  const limTag = `LIMIT ${budgetLimit} HP`
  ctx.save()
  ctx.font = `700 ${compact ? 16 : 19.5}px ${MonoFont}`
  const tw = ctx.measureText(limTag).width
  const tx = Math.min(plotBox.x + plotBox.w - tw * 0.5 - 4, Math.max(plotBox.x + tw * 0.5 + 4, limX))
  ctx.textAlign = "center"
  ctx.fillStyle = "#ffa6b4"
  drawGlowingText(ctx, limTag, tx, plotBox.y + (compact ? 14 : 16), "rgba(255, 72, 98, 0.5)", 7)
  ctx.restore()
}

const oddsBarStroke = (kind: OddsBar["kind"], focused: boolean, isMc: boolean): string => {
  if (focused) {
    return "#ffffff"
  }

  if (kind === "ko" || kind === "clipped") {
    return "#ff8d9e"
  }

  if (kind === "timeup") {
    return "#ffd87a"
  }

  return isMc ? "#ffe296" : "#96fbff"
}

const oddsBarLabelColor = (kind: OddsBar["kind"], focused: boolean): string => {
  if (focused) {
    return "#ffffff"
  }

  if (kind === "timeup") {
    return "#ffe59e"
  }

  return kind === "ko" || kind === "clipped" ? "#ffb8c2" : "#dcfff6"
}

const drawSingleOddsBar = (
  ctx: CrtBrush,
  bar: OddsBar,
  options: {
    readonly compact: boolean
    readonly isMc: boolean
    readonly focused: boolean
    readonly fillScale: number
    readonly maxLabelWidth: number | undefined
  }
): void => {
  const { box } = bar
  const { compact, isMc, focused, fillScale, maxLabelWidth } = options
  const animH = Math.max(4, box.h * fillScale)
  const animY = box.y + box.h - animH
  const grad = ctx.createLinearGradient(0, animY, 0, animY + animH)

  if (bar.kind === "ko" || bar.kind === "clipped") {
    grad.addColorStop(0, focused ? "#ffb4be" : "#ff627a")
    grad.addColorStop(1, "rgba(210, 32, 58, 0.34)")
  } else if (bar.kind === "timeup") {
    grad.addColorStop(0, focused ? "#fff0be" : "#f5c252")
    grad.addColorStop(1, "rgba(218, 146, 28, 0.32)")
  } else if (isMc) {
    grad.addColorStop(0, focused ? "#ffffff" : "#ffe086")
    grad.addColorStop(1, "rgba(245, 174, 48, 0.32)")
  } else {
    grad.addColorStop(0, focused ? "#ffffff" : "#7cf8ff")
    grad.addColorStop(1, "rgba(56, 224, 182, 0.3)")
  }

  drawRoundPill(ctx, box.x, animY, box.w, animH, 6)
  ctx.fillStyle = grad
  ctx.fill()
  ctx.strokeStyle = oddsBarStroke(bar.kind, focused, isMc)
  ctx.lineWidth = focused ? 2.8 : 1.6
  ctx.stroke()

  if (fillScale > 0.25) {
    ctx.textAlign = "center"
    ctx.fillStyle = oddsBarLabelColor(bar.kind, focused)

    if (bar.search) {
      ctx.font = `800 ${compact ? 14 : 19}px ${MonoFont}`
      ctx.fillText(`${bar.hp} HP`, box.x + box.w * 0.5, animY - 14)

      return
    }

    if (compact) {
      const labelText = bar.pct.toFixed(bar.pct >= 10 ? 0 : 1)
      let fontPx = 14
      ctx.font = `800 ${fontPx}px ${MonoFont}`

      if (maxLabelWidth !== undefined) {
        const measured = ctx.measureText(labelText).width

        if (measured > maxLabelWidth && measured > 0) {
          fontPx = Math.max(10, Math.floor((fontPx * maxLabelWidth) / measured))
          ctx.font = `800 ${fontPx}px ${MonoFont}`
        }
      }

      ctx.fillText(labelText, box.x + box.w * 0.5, animY - 12, maxLabelWidth)
    } else {
      ctx.font = `800 20px ${MonoFont}`
      ctx.fillText(`${bar.pct.toFixed(bar.pct >= 10 ? 0 : 1)}%`, box.x + box.w * 0.5, animY - 16)
    }
  }
}

const drawOddsHistogram = (
  ctx: CrtBrush,
  layout: OddsLayout,
  budgetLimit: number,
  capActive: boolean,
  search: boolean
): void => {
  const { plotBox, compact } = layout

  ctx.save()
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.fillStyle = "rgba(164, 238, 216, 0.8)"
  ctx.font = `600 ${compact ? 17 : 20.5}px ${MonoFont}`
  const distribution = compact ? "ENDING HP DISTRIBUTION (%)" : "ENDING HP DISTRIBUTION"
  ctx.fillText(search ? "WINNING ROLL · ENDING HP" : distribution, plotBox.x, plotBox.y - (compact ? 18 : 24))

  ctx.strokeStyle = "rgba(96, 226, 190, 0.1)"
  ctx.lineWidth = 1
  ctx.setLineDash([4, 8])

  for (const frac of [0.25, 0.5, 0.75] as const) {
    const gy = Math.round(plotBox.y + plotBox.h * frac) + 0.5
    ctx.beginPath()
    ctx.moveTo(plotBox.x, gy)
    ctx.lineTo(plotBox.x + plotBox.w, gy)
    ctx.stroke()
  }

  ctx.setLineDash([])
  ctx.strokeStyle = "rgba(104, 236, 196, 0.28)"
  ctx.lineWidth = 1.2
  const baseY = Math.round(plotBox.y + plotBox.h) + 0.5
  ctx.beginPath()
  ctx.moveTo(plotBox.x, baseY)
  ctx.lineTo(plotBox.x + plotBox.w, baseY)
  ctx.stroke()

  if (capActive) {
    drawOddsLimitGate(ctx, layout, budgetLimit)
  }

  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  ctx.fillStyle = "rgba(168, 238, 216, 0.82)"
  ctx.font = `700 ${compact ? 15.5 : 19}px ${MonoFont}`

  for (const tick of [0, 4, 8, 12, 16, 20, 24] as const) {
    const tx = xForOddsHp(tick, plotBox)
    ctx.fillText(tick === 0 ? "KO" : `${tick}`, tx, plotBox.y + plotBox.h + (compact ? 8 : 12))
  }

  ctx.restore()
}

const drawOddsBars = (
  ctx: CrtBrush,
  compact: boolean,
  bars: readonly OddsBar[],
  isMc: boolean,
  focusId: number | null,
  fillScale: number
): void => {
  ctx.save()
  ctx.textBaseline = "middle"

  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i]

    if (bar === undefined) {
      continue
    }

    let maxLabelWidth: number | undefined

    if (compact) {
      const cx = bar.box.x + bar.box.w * 0.5
      const animY = bar.box.y + bar.box.h - Math.max(4, bar.box.h * fillScale)
      let minDx = Infinity

      for (let j = 0; j < bars.length; j += 1) {
        if (i === j) {
          continue
        }

        const other = bars[j]

        if (other === undefined) {
          continue
        }

        const otherAnimY = other.box.y + other.box.h - Math.max(4, other.box.h * fillScale)

        if (Math.abs(animY - otherAnimY) < 28) {
          const otherCx = other.box.x + other.box.w * 0.5
          minDx = Math.min(minDx, Math.abs(cx - otherCx))
        }
      }

      if (Number.isFinite(minDx)) {
        maxLabelWidth = Math.max(14, minDx - 7)
      }
    }

    const focused = focusId !== null && bar.traces.some((t) => t.id === focusId)
    drawSingleOddsBar(ctx, bar, { compact, isMc, focused, fillScale, maxLabelWidth })
  }

  ctx.restore()
}

const oddsCapsuleTopLabel = (trace: PatchTrace): string => {
  const [atk, d1, d2] = trace.rolls ?? []

  if (atk === undefined) {
    return trace.log.join("·")
  }

  if (atk === 1) {
    return "d20=1 NAT1"
  }

  if (atk === 20 && d1 !== undefined && d2 !== undefined) {
    return `CRIT ${d1}+${d2}`
  }

  if (atk >= 10 && d1 !== undefined) {
    return `d20=${atk} +${d1}`
  }

  return `d20=${atk} MISS`
}

const oddsCapsuleOutcomeText = (trace: PatchTrace): string => {
  if (isOddsWin(trace)) {
    return `SLAIN ${trace.balance}HP`
  }

  if (isOddsClipped(trace)) {
    return `CLIP ${trace.balance}HP`
  }

  if (isOddsTimeUp(trace)) {
    return `ALIVE ${oddsEndHp(trace)}HP`
  }

  return "KO · 0HP"
}

interface ScopeCapsulePalette {
  readonly fill: string
  readonly stroke: string
  readonly accent: string
  readonly fg: string
  readonly sub: string
}

const oddsCapsulePalette = (won: boolean, timeUp: boolean, focused: boolean): ScopeCapsulePalette => {
  if (won) {
    return {
      fill: focused ? "rgba(56, 232, 214, 0.3)" : "rgba(6, 14, 17, 0.56)",
      stroke: focused ? "#96fbff" : "rgba(92, 232, 218, 0.24)",
      accent: focused ? "#96fbff" : "rgba(76, 232, 216, 0.68)",
      fg: focused ? "#ffffff" : "#b4f2e8",
      sub: focused ? "#ccfff0" : "rgba(126, 232, 192, 0.74)",
    }
  }

  if (timeUp) {
    return {
      fill: focused ? "rgba(245, 186, 66, 0.32)" : "rgba(8, 13, 16, 0.56)",
      stroke: focused ? "#ffda82" : "rgba(248, 200, 92, 0.24)",
      accent: focused ? "#ffda82" : "rgba(245, 190, 78, 0.72)",
      fg: focused ? "#ffffff" : "#ebd69e",
      sub: focused ? "#fff0c4" : "rgba(232, 198, 126, 0.72)",
    }
  }

  return {
    fill: focused ? "rgba(255, 68, 92, 0.34)" : "rgba(8, 12, 16, 0.56)",
    stroke: focused ? "#ff8fa0" : "rgba(255, 92, 114, 0.24)",
    accent: focused ? "#ff8fa0" : "rgba(255, 86, 108, 0.72)",
    fg: focused ? "#ffffff" : "#e8aab5",
    sub: focused ? "#ffd4dc" : "rgba(232, 146, 160, 0.72)",
  }
}

const oddsMatrixTone = (trace: PatchTrace): MatrixCellTone => {
  if (isOddsWin(trace)) {
    const [atk] = trace.rolls ?? []

    return atk === 20 ? "best" : "ok"
  }

  if (isOddsTimeUp(trace)) {
    return "warn"
  }

  return "alert"
}

const oddsMatrixGlyph = (trace: PatchTrace): string => {
  if (isOddsWin(trace)) {
    const [atk] = trace.rolls ?? []

    return atk === 20 ? "★" : "✓"
  }

  if (isOddsTimeUp(trace)) {
    return "·"
  }

  return "✕"
}

const oddsMatrixMetric = (trace: PatchTrace): string => {
  if (isOddsWin(trace)) {
    return `${trace.balance}HP`
  }

  if (isOddsTimeUp(trace)) {
    return `${oddsEndHp(trace)}HP`
  }

  return isOddsClipped(trace) ? "CLIP" : "KO"
}

const drawSingleOddsCapsule = (
  ctx: CrtBrush,
  cap: TraceCapsule,
  index: number,
  focused: boolean,
  pulsing: boolean,
  tier: TraceMatrixTier
): void => {
  const { trace, box } = cap

  if (tier === "telemetry" || tier === "matrix") {
    const endHp = isOddsWin(trace) ? trace.balance : oddsEndHp(trace)
    const heat = Math.max(0.1, Math.min(1, endHp / 24))
    drawLogicMatrixCell(ctx, {
      box,
      index,
      glyph: oddsMatrixGlyph(trace),
      metric: oddsMatrixMetric(trace),
      heat,
      tone: oddsMatrixTone(trace),
      focused,
      pulsing,
      tier,
    })

    return
  }

  const pal = oddsCapsulePalette(isOddsWin(trace), isOddsTimeUp(trace), focused)

  drawRoundPill(ctx, box.x, box.y, box.w, box.h, 5)
  ctx.fillStyle = pal.fill
  ctx.strokeStyle = pulsing ? "#ffffff" : pal.stroke
  ctx.lineWidth = focused || pulsing ? 1.8 : 1
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = pal.accent
  drawRoundPill(ctx, box.x + 1.5, box.y + 6, 2.2, Math.max(8, box.h - 12), 1.1)
  ctx.fill()

  const topText = oddsCapsuleTopLabel(trace)
  const outcomeText = oddsCapsuleOutcomeText(trace)
  const twoLine = tier === "cards" && box.h >= 50

  ctx.textAlign = "center"
  ctx.fillStyle = pal.fg
  ctx.font = `${focused ? 700 : 600} ${twoLine ? 18.5 : 15}px ${MonoFont}`
  ctx.fillText(topText, box.x + box.w * 0.5 + 1, box.y + (twoLine ? box.h * 0.35 : box.h * 0.52), box.w - 8)

  if (twoLine) {
    ctx.fillStyle = pal.sub
    ctx.font = `600 16.5px ${MonoFont}`
    ctx.fillText(outcomeText, box.x + box.w * 0.5 + 1, box.y + box.h * 0.73, box.w - 8)
  }
}

const drawOddsCapsules = (
  ctx: CrtBrush,
  layout: OddsLayout,
  capsules: readonly TraceCapsule[],
  focusId: number | null,
  totalTraces: number
): void => {
  ctx.save()
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.fillStyle = "rgba(164, 238, 216, 0.78)"
  ctx.font = `600 ${layout.compact ? 16.5 : 19}px ${MonoFont}`
  const tier = traceMatrixTierOf(capsules.length)
  const trunc = capsules.length < totalTraces ? ` · ${capsules.length} OF ${totalTraces}` : ""

  const traceCount = totalTraces === 1 ? "1 TRACE" : `${totalTraces} TRACES`
  const rightLabel = capsules.length < totalTraces ? `${capsules.length} OF ${totalTraces} CELLS` : traceCount

  const leftMaxW = layout.compact
    ? layout.stripBox.w
    : Math.max(120, layout.stripBox.w - ctx.measureText(rightLabel).width - 20)

  const desktopTitle =
    tier === "matrix"
      ? `5e / d20 ${capsules.length}-CELL MATRIX · HOVER / CLICK BAR OR CELL`
      : "5e / d20 ROLLOUTS · HOVER / CLICK BAR OR PILL"

  ctx.fillText(
    layout.compact ? `5e / d20 (${capsules.length})${trunc}` : desktopTitle,
    layout.stripBox.x,
    layout.stripHeaderY,
    leftMaxW
  )

  if (!layout.compact) {
    ctx.textAlign = "right"
    ctx.fillStyle = "rgba(156, 242, 220, 0.88)"
    ctx.fillText(rightLabel, layout.stripBox.x + layout.stripBox.w, layout.stripHeaderY)
  }

  for (let i = 0; i < capsules.length; i += 1) {
    const cap = capsules[i]

    if (cap !== undefined) {
      drawSingleOddsCapsule(ctx, cap, i, cap.trace.id === focusId, false, tier)
    }
  }

  ctx.restore()
}

const OddsCycleMs = 3600

const OddsFillMs = OddsCycleMs * 0.58

const paintOddsScopeMode = (
  ctx: CrtBrush,
  width: number,
  height: number,
  state: CrtTextureState,
  run: PatchRun,
  background: HTMLCanvasElement | OffscreenCanvas | null
): CrtOverlay | undefined => {
  const { resolved, budgetLimit, hoveredTraceId, selectedTraceId } = state
  const layout = computeOddsLayout(width, height)
  const capActive = resolved.status === "patched" && resolved.middleware === "budgetCap"
  const isMc = run.request.handler === "monteCarlo"
  const focusId = hoveredTraceId ?? selectedTraceId
  const summary = summarizeOdds(run.result.traces, run.request.handler, run.request.branchMode)
  const isStep = isStepModeRun(run)
  const ghostMode = isGhostAnimating(state)
  const bars = isStep && pendingStepOf(run) !== null ? [] : computeOddsBars(run, layout)

  drawOddsHeroCard(ctx, layout, run, summary)
  drawOddsHistogram(ctx, layout, budgetLimit, capActive, isAStar(run.request))

  if (!ghostMode) {
    drawOddsBars(ctx, layout.compact, bars, isMc, focusId, 1)
  }

  if (isStep) {
    return undefined
  }

  const capsules = computeOddsCapsules(run.result.traces, layout)
  drawOddsCapsules(ctx, layout, capsules, focusId, run.result.traces.length)

  if (!ghostMode) {
    return undefined
  }

  const tier = traceMatrixTierOf(capsules.length)
  const backdrop = background === null ? null : ctx.createPattern(background, "no-repeat")

  return (target, time) => {
    const elapsed = Math.max(0, time) % OddsCycleMs
    const fillScale = elapsed < OddsFillMs ? 0.16 + 0.84 * easeOutCubicCrt(elapsed / OddsFillMs) : 1
    drawOddsBars(target, layout.compact, bars, isMc, focusId, fillScale)

    if (elapsed >= OddsFillMs) {
      drawOddsGaugePulse(target, layout, summary.winRate, (elapsed - OddsFillMs) / (OddsCycleMs - OddsFillMs))

      return
    }

    const cascade = (elapsed / OddsFillMs) * capsules.length
    target.textBaseline = "middle"

    for (let i = Math.max(0, Math.floor(cascade - 1.2) + 1); i < Math.min(capsules.length, cascade + 1.2); i += 1) {
      const cap = capsules[i]

      if (cap !== undefined) {
        if (backdrop !== null) {
          const { x, y, w, h } = cap.box
          target.fillStyle = backdrop
          target.fillRect(x - 1, y - 1, w + 2, h + 2)
        }

        drawSingleOddsCapsule(target, cap, i, false, true, tier)
      }
    }
  }
}

interface ColorLayout {
  readonly compact: boolean
  readonly graphBox: RectBox
  readonly stripHeaderY: number
  readonly stripBox: RectBox
}

const computeColorLayout = (width: number, height: number): ColorLayout => {
  const compact = height < 700

  if (compact) {
    return {
      compact,
      graphBox: { x: 54, y: 102, w: 526, h: 416 },
      stripHeaderY: 104,
      stripBox: { x: 598, y: 124, w: width - 654, h: 394 },
    }
  }

  return {
    compact,
    graphBox: { x: 66, y: 128, w: width - 132, h: 584 },
    stripHeaderY: 756,
    stripBox: { x: 66, y: 782, w: width - 132, h: 262 },
  }
}

interface RegChannelStyle {
  readonly stroke: string
  readonly fill: string
  readonly glow: string
  readonly text: string
}

const RegChannelStyles: Readonly<Record<RegColor, RegChannelStyle>> = {
  R1: {
    stroke: "#5cf4ff",
    fill: "rgba(32, 206, 232, 0.24)",
    glow: "rgba(57, 229, 245, 0.48)",
    text: "#e6feff",
  },
  R2: {
    stroke: "#ffc95c",
    fill: "rgba(246, 186, 56, 0.24)",
    glow: "rgba(255, 198, 76, 0.46)",
    text: "#fff4d2",
  },
  R3: {
    stroke: "#c88cff",
    fill: "rgba(182, 110, 255, 0.28)",
    glow: "rgba(196, 126, 255, 0.5)",
    text: "#f4e6ff",
  },
}

const colorNodePoint = (nodeId: string, graphBox: RectBox): PlotPoint => {
  const spec = ColorGraphNodes.find((n) => n.id === nodeId)

  if (spec === undefined) {
    return [graphBox.x + graphBox.w * 0.5, graphBox.y + graphBox.h * 0.5]
  }

  const padX = graphBox.w * 0.06
  const padTop = graphBox.h * 0.165
  const padBot = graphBox.h * 0.165

  return [
    graphBox.x + padX + spec.x * (graphBox.w - padX * 2),
    graphBox.y + padTop + spec.y * (graphBox.h - padTop - padBot),
  ]
}

const drawConflictBolt = (ctx: CrtBrush, ax: number, ay: number, bx: number, by: number, compact: boolean): void => {
  const dx = bx - ax
  const dy = by - ay
  const len = Math.max(1, Math.hypot(dx, dy))
  const nx = -dy / len
  const ny = dx / len
  const segs = 7
  const amp = compact ? 10 : 14
  const pts: PlotPoint[] = [[ax, ay]]

  for (let i = 1; i < segs; i += 1) {
    const t = i / segs
    const zig = i % 2 === 0 ? -amp : amp
    pts.push([ax + dx * t + nx * zig, ay + dy * t + ny * zig])
  }

  pts.push([bx, by])

  ctx.save()
  ctx.globalCompositeOperation = "lighter"
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  const traceBolt = () => {
    const [first] = pts

    if (first === undefined) {
      return
    }

    ctx.beginPath()
    ctx.moveTo(first[0], first[1])

    for (let i = 1; i < pts.length; i += 1) {
      const pt = pts[i]

      if (pt !== undefined) {
        ctx.lineTo(pt[0], pt[1])
      }
    }

    ctx.stroke()
  }

  ctx.strokeStyle = "rgba(255, 56, 86, 0.55)"
  ctx.lineWidth = compact ? 10 : 14
  traceBolt()

  ctx.strokeStyle = "#ff4e6a"
  ctx.lineWidth = compact ? 4.2 : 5.6
  traceBolt()

  ctx.strokeStyle = "#fff0f2"
  ctx.lineWidth = compact ? 1.8 : 2.4
  traceBolt()
  ctx.restore()

  drawClipSpark(ctx, (ax + bx) * 0.5, (ay + by) * 0.5, true, compact)
}

const selectColorCapsules = (traces: readonly PatchTrace[], maxCount: number): readonly PatchTrace[] => {
  if (traces.length <= maxCount) {
    return traces
  }

  const valid = traces.filter(isColorValid).toSorted((a, b) => b.balance - a.balance)
  const clipped = traces.filter(isColorClipped)
  const conflicts = traces.filter(isColorConflict)
  const picked: PatchTrace[] = []
  const seen = new Set<number>()

  const pushUnique = (list: readonly PatchTrace[], limit: number): void => {
    let added = 0

    for (const item of list) {
      if (added >= limit || picked.length >= maxCount) {
        break
      }

      if (!seen.has(item.id)) {
        seen.add(item.id)
        picked.push(item)
        added += 1
      }
    }
  }

  pushUnique(valid, maxCount <= 6 ? 3 : 4)
  pushUnique(clipped, maxCount <= 6 ? 1 : 2)
  pushUnique(conflicts, maxCount - picked.length)
  pushUnique(traces, maxCount - picked.length)

  return picked
}

const computeColorCapsules = (traces: readonly PatchTrace[], layout: ColorLayout): readonly TraceCapsule[] => {
  const visible = selectColorCapsules(traces, MaxMatrixAttempts)
  const count = visible.length

  if (count === 0) {
    return []
  }

  if (count === 1) {
    const [only] = visible

    if (only === undefined) {
      return []
    }

    const capW = layout.compact ? layout.stripBox.w : Math.min(310, layout.stripBox.w * 0.34)
    const capH = Math.min(layout.compact ? 60 : 78, layout.stripBox.h)

    return [
      {
        trace: only,
        box: { x: layout.stripBox.x, y: layout.stripBox.y + (layout.stripBox.h - capH) * 0.5, w: capW, h: capH },
      },
    ]
  }

  return buildProgressiveCapsules(visible, {
    stripBox: layout.stripBox,
    compact: layout.compact,
    cardCols: layout.compact ? 2 : Math.min(6, count),
    cardGapX: layout.compact ? 8 : 10,
    cardGapY: layout.compact ? 8 : 10,
    maxCardCellH: 86,
  })
}

export const colorSingleRepatchPrompt = (capActive: boolean, budgetLimit: number): string =>
  capActive && budgetLimit > ColorOptimalBudget
    ? `CAP ${budgetLimit} pt PRUNES ALL VALID COLORINGS · LOWER LIMIT ≤ ${ColorOptimalBudget} pt →`
    : `GREEDY CLASHED · REPATCH TO BRANCH FOR OPTIMAL ${ColorOptimalBudget} pt COLORING →`

const drawColorGraphLegend = (ctx: CrtBrush, layout: ColorLayout, budgetLimit: number, capActive: boolean): void => {
  const { graphBox, compact } = layout
  const items: readonly RegColor[] = ["R1", "R2", "R3"]
  let lx = graphBox.x + (compact ? 4 : 6)
  const ly = graphBox.y + (compact ? 14 : 18)

  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.font = `700 ${compact ? 16.5 : 20}px ${MonoFont}`

  for (const reg of items) {
    const style = RegChannelStyles[reg]
    drawScopePip(ctx, lx + 5, ly, compact ? 4.5 : 5.5, style.stroke, style.glow)

    const label = `${reg}:${ColorRegCosts[reg]}pt`
    ctx.fillStyle = style.text
    ctx.fillText(label, lx + 17, ly + 0.5)
    lx += ctx.measureText(label).width + (compact ? 22 : 34)
  }

  if (capActive) {
    const capTag = `CAP ≥ ${budgetLimit}pt`
    ctx.font = `700 ${compact ? 16 : 19.5}px ${MonoFont}`
    const tw = ctx.measureText(capTag).width
    const rightX = graphBox.x + graphBox.w - 4
    drawScopePip(ctx, rightX - tw - 12, ly, 3.4, "#ff647d", "rgba(255, 72, 98, 0.6)")
    ctx.save()
    ctx.textAlign = "right"
    ctx.fillStyle = "#ffa6b4"
    drawGlowingText(ctx, capTag, rightX, ly + 0.5, "rgba(255, 72, 98, 0.45)", 7)
    ctx.restore()
  }
}

const drawColorGraphVerdictStamp = (
  ctx: CrtBrush,
  layout: ColorLayout,
  trace: PatchTrace,
  isOptimal: boolean
): void => {
  const { graphBox, compact } = layout
  let label = "CONFLICT CLASH"
  let pip = "#ff647d"
  let glow = "rgba(255, 72, 98, 0.6)"
  let fg = "#ffacb8"

  if (trace.status === "paused") {
    const nextNode = ColorNodeOrder[trace.log.length + 1] ?? "b"
    label = `PAUSED @ NODE ${nextNode.toUpperCase()} · ${trace.balance} pt LEFT`
    pip = "#f6c453"
    glow = "rgba(246, 196, 83, 0.62)"
    fg = "#ffe49e"
  } else if (isColorValid(trace)) {
    label = isOptimal ? `★ OPTIMAL · ${trace.balance} pt LEFT` : `VALID · ${trace.balance} pt LEFT`
    pip = "#5cf4ff"
    glow = "rgba(72, 236, 252, 0.58)"
    fg = "#b8feff"
  } else if (isColorClipped(trace)) {
    label = `BUDGET CAP PRUNE · ${trace.balance} pt`
  } else {
    const parsed = parseColorTrace(trace)
    const nb = parsed.conflictNeighbors.join(",")
    label =
      parsed.conflictNode !== null && nb !== ""
        ? `CLASH ${parsed.conflictNode}↔${nb} (${parsed.conflictReg ?? ""})`
        : "CONFLICT CLASH"
  }

  ctx.save()
  ctx.font = `700 ${compact ? 16.5 : 20}px ${MonoFont}`
  const tw = ctx.measureText(label).width
  const cx = graphBox.x + graphBox.w * 0.5
  const ty = graphBox.y + graphBox.h - (compact ? 16 : 22)
  const hasStar = label.startsWith("★")

  if (!hasStar) {
    drawScopePip(ctx, cx - tw * 0.5 - 12, ty, compact ? 3.2 : 3.8, pip, glow)
  }

  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = fg
  drawGlowingText(ctx, label, hasStar ? cx : cx + 6, ty, glow, 8)
  ctx.restore()
}

const clamp01Crt = (value: number): number => Math.max(0, Math.min(1, value))

const smoothstepCrt = (t: number): number => {
  const c = clamp01Crt(t)

  return c * c * (3 - 2 * c)
}

const colorLogNodeId = (entry: string, fallbackIndex: number): string => {
  const eqIdx = entry.indexOf("=")
  const bangIdx = entry.indexOf("!=")
  let end = -1

  if (bangIdx > 0) {
    end = bangIdx
  } else if (eqIdx > 0) {
    end = eqIdx
  }

  if (end > 0) {
    return entry.slice(0, end)
  }

  return ColorNodeOrder[fallbackIndex] ?? "a"
}

const drawColorGraphEdgesLayer = (
  ctx: CrtBrush,
  graphBox: RectBox,
  compact: boolean,
  parsed: ReturnType<typeof parseColorTrace>,
  showTerminal: boolean,
  nodeReveals: ReadonlyMap<string, number>
): void => {
  const conflictPairs = new Set<string>()

  if (showTerminal && parsed.conflictNode !== null) {
    for (const nb of parsed.conflictNeighbors) {
      conflictPairs.add(`${parsed.conflictNode}:${nb}`)
      conflictPairs.add(`${nb}:${parsed.conflictNode}`)
    }
  }

  for (const [u, v] of ColorGraphEdges) {
    const [ax, ay] = colorNodePoint(u, graphBox)
    const [bx, by] = colorNodePoint(v, graphBox)

    if (conflictPairs.has(`${u}:${v}`)) {
      drawConflictBolt(ctx, ax, ay, bx, by, compact)
      continue
    }

    const uRev = parsed.regs[u] === undefined ? 0 : (nodeReveals.get(u) ?? 1)
    const vRev = parsed.regs[v] === undefined ? 0 : (nodeReveals.get(v) ?? 1)
    const pairRev = Math.min(uRev, vRev)
    const baseWidth = compact ? 1.8 : 2.2
    const activeWidth = compact ? 2.8 : 3.6
    const edgeWidth = baseWidth + (activeWidth - baseWidth) * pairRev
    const edgeAlpha = 0.24 + 0.34 * pairRev
    const edgeR = Math.round(86 + 24 * pairRev)
    const edgeG = Math.round(206 + 39 * pairRev)
    const edgeB = Math.round(178 + 42 * pairRev)

    ctx.strokeStyle = `rgba(${edgeR}, ${edgeG}, ${edgeB}, ${edgeAlpha.toFixed(3)})`
    ctx.lineWidth = edgeWidth
    ctx.beginPath()
    ctx.moveTo(ax, ay)
    ctx.lineTo(bx, by)
    ctx.stroke()
  }
}

const drawColorPausedReticle = (
  ctx: CrtBrush,
  cx: number,
  cy: number,
  nodeR: number,
  compact: boolean,
  pausePulse: number
): void => {
  ctx.save()
  ctx.globalCompositeOperation = "lighter"
  const ringR = nodeR + (compact ? 6 : 9) + pausePulse * (compact ? 5 : 7)
  ctx.strokeStyle = `rgba(255, 218, 108, ${(0.58 + 0.4 * pausePulse).toFixed(3)})`
  ctx.lineWidth = compact ? 2.8 : 3.6
  ctx.setLineDash([7, 5])
  ctx.beginPath()
  ctx.arc(cx, cy, ringR, 0, Math.PI * 2)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.strokeStyle = "#fff2c0"
  ctx.lineWidth = compact ? 2.2 : 2.8
  ctx.beginPath()
  ctx.arc(cx, cy, nodeR + 2, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()
}

const drawAssignedColorNode = (
  ctx: CrtBrush,
  nodeId: string,
  cx: number,
  cy: number,
  nodeR: number,
  compact: boolean,
  reg: RegColor,
  reveal: number,
  eased: number,
  highlightOpt: boolean
): void => {
  const style = RegChannelStyles[reg]
  const arrivalPulse = reveal < 1 ? Math.sin(clamp01Crt(reveal) * Math.PI) : 0
  const haloRadius = nodeR * (1.25 + 0.72 * eased + 0.42 * arrivalPulse)

  ctx.save()
  ctx.globalCompositeOperation = "lighter"
  ctx.globalAlpha = clamp01Crt(eased * 0.92 + arrivalPulse * 0.38)
  const halo = ctx.createRadialGradient(cx, cy, nodeR * 0.28, cx, cy, haloRadius)
  halo.addColorStop(0, style.glow)
  halo.addColorStop(0.55, style.fill)
  halo.addColorStop(1, "rgba(0, 0, 0, 0)")
  ctx.fillStyle = halo
  ctx.beginPath()
  ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  const animatedR = nodeR * (0.86 + 0.14 * eased)
  ctx.save()
  ctx.globalAlpha = eased
  ctx.fillStyle = "#061614"
  ctx.beginPath()
  ctx.arc(cx, cy, animatedR, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = style.fill
  ctx.strokeStyle = highlightOpt ? "#ffffff" : style.stroke
  ctx.lineWidth = highlightOpt ? 3.4 : 2.8
  ctx.beginPath()
  ctx.arc(cx, cy, animatedR, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = "#ffffff"
  ctx.font = `800 ${compact ? 15.5 : 22}px ${MonoFont}`
  ctx.fillText(nodeId, cx, cy - (compact ? 6.5 : 9.5) * eased)

  ctx.fillStyle = style.text
  ctx.font = `800 ${compact ? 12 : 16.5}px ${MonoFont}`
  ctx.fillText(reg, cx, cy + (compact ? 9 : 13))
  ctx.restore()
}

const drawSingleColorNode = (
  ctx: CrtBrush,
  options: {
    readonly nodeId: string
    readonly cx: number
    readonly cy: number
    readonly nodeR: number
    readonly compact: boolean
    readonly reg: RegColor | undefined
    readonly reveal: number
    readonly isClashNode: boolean
    readonly conflictReg: RegColor | null
    readonly isClipNode: boolean
    readonly highlightOpt: boolean
  }
): void => {
  const { nodeId, cx, cy, nodeR, compact, reg, reveal, isClashNode, conflictReg, isClipNode, highlightOpt } = options

  const eased = easeOutCubicCrt(reveal)

  ctx.fillStyle = "rgba(8, 26, 22, 0.9)"
  ctx.strokeStyle = "rgba(112, 214, 188, 0.42)"
  ctx.lineWidth = 2.2
  ctx.beginPath()
  ctx.arc(cx, cy, nodeR, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  if (reg !== undefined && eased > 0.01) {
    drawAssignedColorNode(ctx, nodeId, cx, cy, nodeR, compact, reg, reveal, eased, highlightOpt)
  } else if (isClashNode) {
    ctx.fillStyle = "rgba(255, 58, 86, 0.34)"
    ctx.strokeStyle = "#ff6880"
    ctx.lineWidth = 3.2
    ctx.beginPath()
    ctx.arc(cx, cy, nodeR, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillStyle = "#ffffff"
    ctx.font = `800 ${compact ? 15.5 : 22}px ${MonoFont}`
    ctx.fillText(nodeId, cx, cy - (compact ? 6.5 : 9.5))

    ctx.fillStyle = "#ffc2cc"
    ctx.font = `800 ${compact ? 11.5 : 15.5}px ${MonoFont}`
    ctx.fillText(`!${conflictReg ?? "R1"}`, cx, cy + (compact ? 9 : 13))
  } else {
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillStyle = "rgba(170, 232, 214, 0.78)"
    ctx.font = `800 ${compact ? 15.5 : 21}px ${MonoFont}`
    ctx.fillText(nodeId, cx, cy)
  }

  if (isClipNode) {
    const sparkX = nodeId === "n" ? cx - nodeR * 0.22 : cx + nodeR * 0.94
    const sparkY = nodeId === "n" ? cy - nodeR * 1.28 : cy - nodeR * 1.04
    drawPruneCrossSpark(ctx, sparkX, sparkY, true, compact)
  }
}

const drawColorGhostBeam = (
  ctx: CrtBrush,
  graphBox: RectBox,
  compact: boolean,
  logNodeIds: readonly string[],
  visibleSteps: number
): void => {
  if (logNodeIds.length === 0) {
    return
  }

  const maxStep = Math.max(0, logNodeIds.length - 1)
  const clampedStep = Math.max(0, Math.min(maxStep, visibleSteps))
  const stepIdx = Math.min(maxStep, Math.floor(clampedStep))
  const rawFrac = clampedStep - stepIdx
  const smoothFrac = smoothstepCrt(rawFrac)
  const prevNode = logNodeIds[stepIdx] ?? "a"
  const nextNode = logNodeIds[Math.min(maxStep, stepIdx + 1)] ?? prevNode

  const [px, py] = colorNodePoint(prevNode, graphBox)
  const [nx, ny] = colorNodePoint(nextNode, graphBox)
  const hx = px + (nx - px) * smoothFrac
  const hy = py + (ny - py) * smoothFrac

  ctx.save()
  ctx.globalCompositeOperation = "lighter"
  ctx.lineCap = "round"

  if (stepIdx > 0) {
    const prevPrevNode = logNodeIds[stepIdx - 1]

    if (prevPrevNode !== undefined) {
      const [p0x, p0y] = colorNodePoint(prevPrevNode, graphBox)
      const wakeAlpha = (1 - smoothFrac) * 0.42

      if (wakeAlpha > 0.02) {
        ctx.strokeStyle = `rgba(88, 242, 255, ${wakeAlpha.toFixed(3)})`
        ctx.lineWidth = compact ? 3.5 : 5
        ctx.beginPath()
        ctx.moveTo(p0x, p0y)
        ctx.lineTo(px, py)
        ctx.stroke()
      }
    }
  }

  if (Math.hypot(hx - px, hy - py) > 1) {
    const beamGrad = ctx.createLinearGradient(px, py, hx, hy)
    beamGrad.addColorStop(0, "rgba(72, 232, 255, 0.12)")
    beamGrad.addColorStop(0.65, "rgba(116, 246, 255, 0.62)")
    beamGrad.addColorStop(1, "rgba(232, 255, 255, 0.96)")

    ctx.strokeStyle = beamGrad
    ctx.lineWidth = compact ? 4.5 : 6.5
    ctx.beginPath()
    ctx.moveTo(px, py)
    ctx.lineTo(hx, hy)
    ctx.stroke()
  }

  ctx.restore()

  drawPhosphorOrb(ctx, hx, hy, compact ? 7.5 : 10.5, "#f0ffff", "rgba(96, 248, 255, 0.9)")
}

const drawColorGraphCanvas = (
  ctx: CrtBrush,
  options: {
    readonly layout: ColorLayout
    readonly trace: PatchTrace
    readonly isOptimal: boolean
    readonly visibleSteps: number | null
  }
): void => {
  const { layout, trace, isOptimal, visibleSteps } = options
  const { graphBox, compact } = layout
  const fullParsed = parseColorTrace(trace)
  const logNodeIds = trace.log.map((entry, idx) => colorLogNodeId(entry, idx))
  const showTerminal = visibleSteps === null || visibleSteps >= trace.log.length
  const nodeR = compact ? 23 : 33

  const nodeReveals = new Map<string, number>()

  if (visibleSteps === null) {
    for (const nodeId of ColorNodeOrder) {
      nodeReveals.set(nodeId, 1)
    }
  } else {
    for (let i = 0; i < logNodeIds.length; i += 1) {
      const nodeId = logNodeIds[i]

      if (nodeId !== undefined) {
        const rev = clamp01Crt((visibleSteps - i) / 0.85)
        nodeReveals.set(nodeId, Math.max(nodeReveals.get(nodeId) ?? 0, rev))
      }
    }
  }

  ctx.save()

  drawColorGraphEdgesLayer(ctx, graphBox, compact, fullParsed, showTerminal, nodeReveals)

  if (visibleSteps !== null) {
    drawColorGhostBeam(ctx, graphBox, compact, logNodeIds, visibleSteps)
  }

  const clipNode = showTerminal && isColorClipped(trace) ? (trace.log.at(-1)?.split("=")[0] ?? null) : null

  for (const nodeId of ColorNodeOrder) {
    const [cx, cy] = colorNodePoint(nodeId, graphBox)
    const reveal = visibleSteps === null ? 1 : (nodeReveals.get(nodeId) ?? 0)
    drawSingleColorNode(ctx, {
      nodeId,
      cx,
      cy,
      nodeR,
      compact,
      reg: fullParsed.regs[nodeId],
      reveal,
      isClashNode: showTerminal && fullParsed.conflictNode === nodeId,
      conflictReg: fullParsed.conflictReg,
      isClipNode: clipNode === nodeId,
      highlightOpt: isOptimal && showTerminal,
    })
  }

  if (showTerminal) {
    drawColorGraphVerdictStamp(ctx, layout, trace, isOptimal)
  }

  ctx.restore()
}

const colorCapsulePalette = (valid: boolean, focused: boolean, isBest: boolean): Omit<ScopeCapsulePalette, "sub"> => {
  if (!valid) {
    return {
      fill: focused ? "rgba(255, 68, 92, 0.34)" : "rgba(8, 12, 16, 0.56)",
      stroke: focused ? "#ff8fa0" : "rgba(255, 92, 114, 0.24)",
      accent: focused ? "#ff8fa0" : "rgba(255, 86, 108, 0.72)",
      fg: focused ? "#ffffff" : "#e8aab5",
    }
  }

  if (focused) {
    return {
      fill: "rgba(52, 224, 245, 0.28)",
      stroke: "#8cf8ff",
      accent: "#9efaff",
      fg: "#ffffff",
    }
  }

  if (isBest) {
    return {
      fill: "rgba(42, 198, 220, 0.13)",
      stroke: "rgba(92, 238, 250, 0.44)",
      accent: "#5cf2ff",
      fg: "#d8feff",
    }
  }

  return {
    fill: "rgba(6, 14, 17, 0.56)",
    stroke: "rgba(92, 222, 190, 0.2)",
    accent: "rgba(76, 228, 186, 0.62)",
    fg: "#a8e8d6",
  }
}

const colorMatrixTone = (valid: boolean, clipped: boolean, isBest: boolean): MatrixCellTone => {
  if (!valid) {
    return clipped ? "warn" : "alert"
  }

  return isBest ? "best" : "ok"
}

const colorMatrixGlyph = (valid: boolean, clipped: boolean, isBest: boolean): string => {
  if (!valid) {
    return clipped ? "!" : "✕"
  }

  return isBest ? "★" : "✓"
}

const drawColorCapsulePips = (
  ctx: CrtBrush,
  box: RectBox,
  parsed: ReturnType<typeof parseColorTrace>,
  bright: boolean
): void => {
  const pipCount = ColorNodeOrder.length
  const pipGap = 2.5
  const pipW = (box.w - 18 - pipGap * (pipCount - 1)) / pipCount
  const pipY = box.y + box.h - 13

  for (let p = 0; p < pipCount; p += 1) {
    const node = ColorNodeOrder[p] ?? "a"
    const reg = parsed.regs[node]
    let color = "rgba(110, 170, 158, 0.2)"

    if (reg !== undefined) {
      color = RegChannelStyles[reg].stroke
    } else if (parsed.conflictNode === node) {
      color = "#ff5e78"
    }

    ctx.save()
    ctx.globalAlpha = bright ? 0.95 : 0.68
    ctx.fillStyle = color
    ctx.fillRect(box.x + 9 + p * (pipW + pipGap), pipY, Math.max(2.5, pipW), 5)
    ctx.restore()
  }
}

const colorCapsuleTitle = (
  trace: PatchTrace,
  parsed: ReturnType<typeof parseColorTrace>,
  valid: boolean,
  clipped: boolean,
  isBest: boolean
): string => {
  if (valid) {
    return isBest ? `★ ${trace.balance} pt` : `${trace.balance} pt`
  }

  if (clipped) {
    return `✕ ${trace.balance} pt`
  }

  return `CLASH ${parsed.conflictNode ?? "?"}`
}

const drawSingleColorCapsule = (
  ctx: CrtBrush,
  cap: TraceCapsule,
  index: number,
  focused: boolean,
  isBest: boolean,
  tier: TraceMatrixTier
): void => {
  const { trace, box } = cap
  const valid = isColorValid(trace)
  const clipped = isColorClipped(trace)

  if (tier === "telemetry" || tier === "matrix") {
    const heat = valid ? Math.max(0.2, Math.min(1, trace.balance / 100)) : Math.max(0.12, trace.log.length / 8)
    drawLogicMatrixCell(ctx, {
      box,
      index,
      glyph: colorMatrixGlyph(valid, clipped, isBest),
      metric: valid ? `${trace.balance}pt` : "CLASH",
      heat,
      tone: colorMatrixTone(valid, clipped, isBest),
      focused,
      pulsing: false,
      tier,
    })

    return
  }

  const parsed = parseColorTrace(trace)
  const pal = colorCapsulePalette(valid, focused, isBest)

  drawRoundPill(ctx, box.x, box.y, box.w, box.h, 5)
  ctx.fillStyle = pal.fill
  ctx.strokeStyle = pal.stroke
  ctx.lineWidth = focused ? 1.8 : 1
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = pal.accent
  drawRoundPill(ctx, box.x + 1.5, box.y + 6, 2.2, Math.max(8, box.h - 12), 1.1)
  ctx.fill()

  const title = colorCapsuleTitle(trace, parsed, valid, clipped, isBest)
  const twoLine = tier === "cards" && box.h >= 54
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = pal.fg
  ctx.font = `${focused || isBest ? 700 : 600} ${twoLine ? 20.5 : 15.5}px ${MonoFont}`
  ctx.fillText(title, box.x + box.w * 0.5 + 1, box.y + (twoLine ? box.h * 0.35 : box.h * 0.52), box.w - 10)

  if (twoLine) {
    drawColorCapsulePips(ctx, box, parsed, focused || isBest)
  }
}

const buildColorGhostReel = (traces: readonly PatchTrace[], best: PatchTrace | undefined): readonly PatchTrace[] => {
  const reel: PatchTrace[] = []
  const seen = new Set<number>()

  const add = (t: PatchTrace | undefined) => {
    if (t !== undefined && !seen.has(t.id)) {
      seen.add(t.id)
      reel.push(t)
    }
  }

  add(traces.find((t) => isColorConflict(t) && t.log.length <= 2))
  add(traces.find((t) => isColorConflict(t) && t.log.length >= 6))
  add(traces.find(isColorClipped))
  add(best ?? traces[0])

  return reel.length > 0 ? reel : traces.slice(0, 1)
}

interface ActiveColorSelection {
  readonly trace: PatchTrace | undefined
  readonly visibleSteps: number | null
}

const ColorSlotMs = 2050

const ColorRevealMs = ColorSlotMs * 0.62

const selectColorGhost = (reel: readonly PatchTrace[], time: number): ActiveColorSelection => {
  const t = Math.max(0, time)
  const elapsed = t % ColorSlotMs
  const picked = reel[Math.floor(t / ColorSlotMs) % reel.length]

  if (picked === undefined) {
    return { trace: undefined, visibleSteps: null }
  }

  const visibleSteps = elapsed < ColorRevealMs ? (elapsed / ColorRevealMs) * Math.max(1, picked.log.length) : null

  return { trace: picked, visibleSteps }
}

const drawColorCapsuleStrip = (
  ctx: CrtBrush,
  options: {
    readonly layout: ColorLayout
    readonly traces: readonly PatchTrace[]
    readonly reel: readonly PatchTrace[]
    readonly inspected: PatchTrace
    readonly best: PatchTrace | undefined
    readonly isSingle: boolean
    readonly capActive: boolean
    readonly budgetLimit: number
  }
): ((target: CrtBrush, traceId: number) => void) => {
  const { layout, traces, reel, inspected, best, isSingle, capActive, budgetLimit } = options
  const capsules = computeColorCapsules(traces, layout)

  ctx.save()
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.fillStyle = "rgba(164, 238, 216, 0.78)"
  ctx.font = `600 ${layout.compact ? 16.5 : 19}px ${MonoFont}`
  const tier = traceMatrixTierOf(capsules.length)
  const trunc = capsules.length < traces.length ? ` · ${capsules.length} OF ${traces.length}` : ""
  let headerText = "COLORING TRACES · HOVER / CLICK TO INSPECT"

  if (layout.compact) {
    headerText = `TRACES (${capsules.length})${trunc}`
  } else if (tier === "matrix" && trunc === "") {
    headerText = `${capsules.length}-CELL COLORING MATRIX · HOVER / CLICK CELL`
  } else if (trunc !== "") {
    headerText = `COLORING TRACES · HOVER / CLICK${trunc}`
  }

  const validCount = traces.filter(isColorValid).length
  const clashCount = traces.filter(isColorConflict).length
  const rightSummary = `${validCount} VALID · ${clashCount} CLASH`

  const leftMaxW = layout.compact
    ? layout.stripBox.w
    : Math.max(120, layout.stripBox.w - ctx.measureText(rightSummary).width - 20)

  ctx.fillText(headerText, layout.stripBox.x, layout.stripHeaderY, leftMaxW)

  if (!layout.compact) {
    ctx.textAlign = "right"
    ctx.fillStyle = validCount > 0 ? "rgba(154, 244, 252, 0.9)" : "rgba(255, 174, 184, 0.92)"
    ctx.fillText(rightSummary, layout.stripBox.x + layout.stripBox.w, layout.stripHeaderY)
  }

  const highlights: { readonly cap: TraceCapsule; readonly index: number }[] = []

  for (let i = 0; i < capsules.length; i += 1) {
    const cap = capsules[i]

    if (cap !== undefined) {
      if (reel.some((trace) => trace.id === cap.trace.id)) {
        highlights.push({ cap, index: i })
        continue
      }

      drawSingleColorCapsule(
        ctx,
        cap,
        i,
        reel.length === 0 && cap.trace.id === inspected.id,
        best !== undefined && cap.trace.id === best.id,
        tier
      )
    }
  }

  const [firstCap] = capsules

  if (isSingle && !isColorValid(inspected) && firstCap !== undefined) {
    const startX = firstCap.box.x + firstCap.box.w + 22
    ctx.textAlign = "left"
    ctx.fillStyle = "#ffd87a"
    ctx.font = `700 ${layout.compact ? 14.5 : 18}px ${MonoFont}`
    ctx.fillText(
      colorSingleRepatchPrompt(capActive, budgetLimit),
      startX,
      firstCap.box.y + firstCap.box.h * 0.52,
      Math.max(120, layout.stripBox.x + layout.stripBox.w - startX)
    )
  }

  ctx.restore()

  return (target, traceId) => {
    target.textBaseline = "middle"

    for (const { cap, index } of highlights) {
      drawSingleColorCapsule(target, cap, index, cap.trace.id === traceId, best?.id === cap.trace.id, tier)
    }
  }
}

const paintColorScopeMode = (
  ctx: CrtBrush,
  width: number,
  height: number,
  state: CrtTextureState,
  run: PatchRun
): CrtOverlay | undefined => {
  const { resolved, budgetLimit } = state
  const { traces } = run.result
  const layout = computeColorLayout(width, height)
  const capActive = resolved.status === "patched" && resolved.middleware === "budgetCap"
  const isSingle = run.request.handler === "singleRun"
  const best = bestColorTraceOf(traces)
  const focusId = state.hoveredTraceId ?? state.selectedTraceId
  const inspected = focusId === null ? (best ?? traces[0]) : traces.find((trace) => trace.id === focusId)

  if (inspected === undefined) {
    return undefined
  }

  ctx.save()
  drawColorGraphLegend(ctx, layout, budgetLimit, capActive)
  ctx.restore()

  const reel = isGhostAnimating(state) ? buildColorGhostReel(traces, best) : []

  if (reel.length === 0) {
    drawColorGraphCanvas(ctx, { layout, trace: inspected, isOptimal: inspected.id === best?.id, visibleSteps: null })
  }

  if (isStepModeRun(run)) {
    const pausedNode = pendingStepOf(run)?.focusTarget

    if (pausedNode === undefined || pausedNode === null) {
      return undefined
    }

    const [cx, cy] = colorNodePoint(pausedNode, layout.graphBox)

    return (target, time) => {
      const pulse = state.reducedMotion === true ? 0.72 : 0.52 + 0.48 * Math.sin(time * 0.006)
      drawColorPausedReticle(target, cx, cy, layout.compact ? 23 : 33, layout.compact, pulse)
    }
  }

  const drawHighlights = drawColorCapsuleStrip(ctx, {
    layout,
    traces,
    reel,
    inspected,
    best,
    isSingle,
    capActive,
    budgetLimit,
  })

  if (reel.length === 0) {
    return undefined
  }

  return (target, time) => {
    const { trace, visibleSteps } = selectColorGhost(reel, time)

    if (trace !== undefined) {
      drawColorGraphCanvas(target, { layout, trace, isOptimal: trace.id === best?.id, visibleSteps })
      drawHighlights(target, trace.id)
    }
  }
}

const LaunchProgressBuckets = 100

const launchKeyOf = (launch: CrtLaunchOverlay | null): string =>
  launch === null ? "-" : `${launch.work.id}:${launch.phase}:${Math.round(launch.progress * LaunchProgressBuckets)}`

const resolvedKeyOf = (resolved: ResolvedPatch): string =>
  resolved.status === "patched"
    ? `p:${resolved.handler}:${resolved.middleware}`
    : `${resolved.status}:${resolved.reason}`

const crtStaticLayerKey = (state: CrtTextureState): string => {
  const pending = pendingStepOf(state.run)

  return [
    resolvedKeyOf(state.resolved),
    state.wiring?.orange ?? "-",
    state.wiring?.cyan ?? "-",
    state.run === null
      ? "-"
      : `${state.run.request.programId}:${state.run.request.handler}:${state.run.request.branchMode ?? "all"}:${state.run.request.middleware}:${state.run.request.samples}:${state.run.request.seed}:${state.run.request.singleBias}:${(state.run.request.stepChoices ?? []).join(",")}:${state.run.result.traces.length}:${pending?.stepIndex ?? -1}`,
    state.budgetLimit,
    state.hoveredTraceId ?? "-",
    state.selectedTraceId ?? "-",
    state.hoveredWork?.id ?? "-",
    launchKeyOf(state.launchingWork),
    state.failure === null ? "-" : `!${state.failure}`,
    state.isTouchNarrow ? 1 : 0,
    state.aspectRatio,
    state.traceScope === true ? 1 : 0,
    state.reducedMotion === true ? 1 : 0,
  ].join("|")
}

type CrtSurfaceSize = Pick<HTMLCanvasElement, "width" | "height">

export const createCrtFrameMatcher = (state: CrtTextureState, { width, height }: CrtSurfaceSize) => {
  const { run } = state
  const key = crtStaticLayerKey(state)

  return (next: CrtTextureState, target: CrtSurfaceSize): boolean =>
    run === next.run && width === target.width && height === target.height && key === crtStaticLayerKey(next)
}

const ghostBucketOf = (state: CrtTextureState, time: number): string | number => {
  const program = state.run?.request.programId

  if (program === "color" && time % ColorSlotMs >= ColorRevealMs) {
    return `hold-${Math.floor(time / ColorSlotMs)}`
  }

  if (program === "race" && time % RaceCycleMs >= RaceRunMs) {
    return "hold"
  }

  if (
    program === "odds" &&
    time % OddsCycleMs >= OddsFillMs &&
    compactOdds(logicalHeightForAspect(state.aspectRatio))
  ) {
    return "hold"
  }

  return Math.floor(time / 8)
}

const crtMotionKey = (state: CrtTextureState): number | string => {
  const time = state.animTimeMs ?? 0

  if (isGhostAnimating(state)) {
    return ghostBucketOf(state, time)
  }

  return isStepCursorPulsing(state) ? Math.floor(time / 55) : -1
}

export const crtTextureKey = (state: CrtTextureState): string => `${crtStaticLayerKey(state)}|${crtMotionKey(state)}`

export type CrtDirtyRect = RectBox

export const crtGhostRect = (state: CrtTextureState, size: number): CrtDirtyRect | null => {
  if ((!state.isTouchNarrow && state.run?.request.programId !== "maze") || !isGhostAnimating(state)) {
    return null
  }

  const width = CrtLogicalWidth
  const height = logicalHeightForAspect(state.aspectRatio)

  const pixels = (left: number, top: number, right: number, bottom: number): CrtDirtyRect => {
    const x = Math.max(0, Math.floor((left * size) / width))
    const y = Math.max(0, Math.floor((top * size) / height))
    const x1 = Math.min(size, Math.ceil((right * size) / width))
    const y1 = Math.min(size, Math.ceil((bottom * size) / height))

    return { x, y, w: x1 - x, h: y1 - y }
  }

  const program = state.run?.request.programId

  if (program === "maze") {
    const { gridLeft, gridTop, gridSize, cellSize, compact } = computeMazeLayout(width, height)
    const pad = (compact ? 54 : 76) - cellSize / 2

    return pixels(gridLeft - pad, gridTop - pad, gridLeft + gridSize + pad, gridTop + gridSize + pad)
  }

  if (program === "race") {
    const { topY, stripTop } = computeRaceLayout(width, height)

    return pixels(0, topY - 54, width, stripTop + 12)
  }

  if (program === "odds") {
    const { heroBox, stripBox, plotBox } = computeOddsLayout(width, height)

    return pixels(0, heroBox.y - 16, width, Math.max(stripBox.y + stripBox.h, plotBox.y + plotBox.h) + 36)
  }

  const { graphBox, stripBox } = computeColorLayout(width, height)

  return pixels(0, graphBox.y - 48, width, stripBox.y + stripBox.h + 32)
}

export const crtAnimationBase = (
  canvas: HTMLCanvasElement,
  state: CrtTextureState,
  rect: CrtDirtyRect
): CrtAnimationBase | null => {
  const ctx = canvas.getContext("2d")

  if (ctx === null || state.run === null) {
    return null
  }

  return {
    rect,
    size: canvas.width,
    height: logicalHeightForAspect(state.aspectRatio),
    pixels: ctx.getImageData(rect.x, rect.y, rect.w, rect.h),
    state,
  }
}

export interface CrtAnimationBase {
  readonly pixels: ImageData
  readonly state: CrtTextureState
  readonly rect: CrtDirtyRect
  readonly height: number
  readonly size: number
}

export interface CrtAnimationRequest {
  readonly base: CrtAnimationBase | null
  readonly generation: number
  readonly time: number
}

export interface CrtAnimationFrame {
  readonly pixels: ImageData
  readonly rect: CrtDirtyRect
  readonly generation: number
}

export const createCrtUploadTracker = () => {
  let lastBase = ""
  let lastRun: CrtTextureState["run"] = null
  let lastMotion: number | string = -1

  return (state: CrtTextureState, dragging: boolean): { readonly dirtyRect: CrtDirtyRect | null } | null => {
    const base = crtStaticLayerKey(state)
    const motion = crtMotionKey(state)
    const changed = base !== lastBase || state.run !== lastRun

    if (!changed && (lastMotion === motion || (dragging && state.isTouchNarrow && isGhostAnimating(state)))) {
      return null
    }

    lastBase = base
    lastRun = state.run
    lastMotion = motion

    return { dirtyRect: changed ? null : crtGhostRect(state, crtTextureSize(state.isTouchNarrow)) }
  }
}

const paintCachedBackground = (ctx: CrtBrush, width: number, height: number, cache?: CrtStaticLayerCache): void => {
  const paintDirect = (target: CrtBrush): void => {
    target.save()
    target.globalCompositeOperation = "source-over"
    const bg = target.createRadialGradient(width * 0.5, height * 0.44, 30, width * 0.5, height * 0.5, width * 0.68)
    bg.addColorStop(0, "#051414")
    bg.addColorStop(0.55, "#030a0e")
    bg.addColorStop(1, "#010508")
    target.fillStyle = bg
    target.fillRect(0, 0, width, height)
    target.restore()
    drawGraticule(target, width, height)
  }

  if (cache === undefined || globalThis.document === undefined) {
    paintDirect(ctx)

    return
  }

  const key = `${width}x${height}`

  if (cache.bgCanvas === null || cache.bgKey !== key) {
    const offscreen = cache.bgCanvas ?? document.createElement("canvas")
    offscreen.width = width
    offscreen.height = height
    const offCtx = offscreen.getContext("2d")

    if (offCtx !== null) {
      paintDirect(offCtx)
      cache.bgCanvas = offscreen
      cache.bgKey = key
    }
  }

  if (cache.bgCanvas === null) {
    paintDirect(ctx)
  } else {
    ctx.drawImage(cache.bgCanvas, 0, 0, width, height)
  }
}

const paintCrtBase = (
  ctx: CrtBrush,
  width: number,
  height: number,
  state: CrtTextureState,
  cache: CrtStaticLayerCache | undefined
): CrtOverlay | undefined => {
  const { resolved, run } = state
  const backgroundCache = state.isTouchNarrow && run?.request.programId !== "odds" ? undefined : cache
  paintCachedBackground(ctx, width, height, backgroundCache)

  if (resolved.status !== "patched" || run === null) {
    const midY = height * 0.5
    ctx.save()
    ctx.globalCompositeOperation = "lighter"
    ctx.strokeStyle = "rgba(74, 238, 198, 0.8)"
    ctx.lineWidth = 4.2
    ctx.beginPath()
    ctx.moveTo(width * 0.08, midY)

    for (let i = 0; i <= 48; i += 1) {
      const t = i / 48
      const x = width * (0.08 + t * 0.84)
      const ripple = Math.sin(t * 24) * 4.5
      ctx.lineTo(x, midY + ripple)
    }

    ctx.stroke()
    ctx.restore()
    drawHud(ctx, width, height, state)

    return undefined
  }

  const overlay = paintScope(ctx, state, run, height, cache, backgroundCache?.bgCanvas ?? null)
  drawHud(ctx, width, height, state)

  return overlay
}

const paintScope = (
  ctx: CrtBrush,
  state: CrtTextureState,
  run: PatchRun,
  height: number,
  cache: CrtStaticLayerCache | undefined,
  background: HTMLCanvasElement | OffscreenCanvas | null
): CrtOverlay | undefined => {
  const width = CrtLogicalWidth

  if (run.request.programId === "maze") {
    return paintMazeScopeMode(ctx, width, height, state, run, state.isTouchNarrow ? undefined : cache)
  }

  if (run.request.programId === "race") {
    return paintRaceScopeMode(ctx, width, height, state, run)
  }

  if (run.request.programId === "color") {
    return paintColorScopeMode(ctx, width, height, state, run)
  }

  return paintOddsScopeMode(ctx, width, height, state, run, background)
}

const prepareCrtOverlay = (
  ctx: OffscreenCanvasRenderingContext2D,
  state: CrtTextureState,
  height: number
): CrtOverlay | undefined => {
  const { run } = state

  if (run === null) {
    return undefined
  }

  if (run.request.programId === "maze") {
    const { traces } = run.result

    return createMazeGhostOverlay(traces, bestMazeTraceOf(traces), computeMazeLayout(CrtLogicalWidth, height))
  }

  const backdrop = run.request.programId === "odds" ? new OffscreenCanvas(CrtLogicalWidth, height) : null
  const background = backdrop?.getContext("2d")

  if (background !== undefined && background !== null) {
    paintCachedBackground(background, CrtLogicalWidth, height)
  }

  ctx.save()
  ctx.beginPath()
  ctx.clip()
  const overlay = paintScope(ctx, state, run, height, undefined, backdrop)
  ctx.restore()

  return overlay
}

const makeCrtAnimation = ({ pixels, state, rect, height, size }: CrtAnimationBase) => {
  const ctx = new OffscreenCanvas(rect.w, rect.h).getContext("2d", { willReadFrequently: true })

  if (ctx === null) {
    return null
  }

  const overlay = prepareCrtOverlay(ctx, state, height)

  if (overlay === undefined) {
    return null
  }

  ctx.translate(-rect.x, -rect.y)
  ctx.scale(size / CrtLogicalWidth, size / height)

  return (time: number, generation: number): CrtAnimationFrame => {
    ctx.putImageData(pixels, 0, 0)
    overlay(ctx, time)

    return { generation, pixels: ctx.getImageData(0, 0, rect.w, rect.h), rect }
  }
}

if (globalThis.document === undefined && globalThis.self?.name === "forkscript-crt") {
  let paint: ReturnType<typeof makeCrtAnimation> = null

  if ("fonts" in globalThis.self && globalThis.self.fonts instanceof FontFaceSet) {
    for (const weight of ["400", "500", "600", "700"]) {
      const font = new FontFace("IBM Plex Mono", `url("/fonts/ibm-plex-mono-${weight}.woff2")`, { weight })
      globalThis.self.fonts.add(font)
    }
  }

  globalThis.addEventListener("message", ({ data }: MessageEvent<CrtAnimationRequest>) => {
    if (data.base !== null) {
      paint = makeCrtAnimation(data.base)
    }

    const frame = paint?.(data.time, data.generation)
    globalThis.postMessage(frame, { transfer: frame === undefined ? [] : [frame.pixels.data.buffer] })
  })
}

const cachedCrtFrame = (
  target: HTMLCanvasElement,
  height: number,
  state: CrtTextureState,
  cache: CrtStaticLayerCache
): CrtFrame | null => {
  const { frame } = cache

  if (frame?.matches(state, target) === true) {
    return frame
  }

  const canvas = frame?.canvas ?? document.createElement("canvas")

  if (canvas.width !== target.width || canvas.height !== target.height) {
    canvas.width = target.width
    canvas.height = target.height
  }

  const ctx = canvas.getContext("2d")

  if (ctx === null) {
    cache.frame = null

    return null
  }

  ctx.save()
  ctx.scale(canvas.width / CrtLogicalWidth, canvas.height / height)
  const overlay = paintCrtBase(ctx, CrtLogicalWidth, height, state, cache)
  ctx.restore()
  cache.frame = { matches: createCrtFrameMatcher(state, target), canvas, overlay }

  return cache.frame
}

const paintCrtRegion = (
  cache: CrtStaticLayerCache,
  frame: CrtFrame,
  state: CrtTextureState,
  { x, y, w, h }: CrtDirtyRect,
  height: number,
  readFrequently: boolean
): HTMLCanvasElement | null => {
  cache.region ??= document.createElement("canvas").getContext("2d", { willReadFrequently: readFrequently })

  const ctx = cache.region

  if (ctx === null) {
    return null
  }

  if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
    ctx.canvas.width = w
    ctx.canvas.height = h
  }

  ctx.drawImage(frame.canvas, x, y, w, h, 0, 0, w, h)
  ctx.save()
  ctx.translate(-x, -y)
  ctx.scale(frame.canvas.width / CrtLogicalWidth, frame.canvas.height / height)
  frame.overlay?.(ctx, state.animTimeMs ?? 0)
  ctx.restore()

  return ctx.canvas
}

export const paintCrtTexture = (
  ctx: CanvasRenderingContext2D,
  state: CrtTextureState,
  cache?: CrtStaticLayerCache,
  dirtyRect: CrtDirtyRect | null = null,
  readFrequently = false
): HTMLCanvasElement => {
  const width = CrtLogicalWidth
  const height = logicalHeightForAspect(state.aspectRatio)

  const frame =
    cache !== undefined && globalThis.document !== undefined && (isGhostAnimating(state) || isStepCursorPulsing(state))
      ? cachedCrtFrame(ctx.canvas, height, state, cache)
      : null

  if (cache !== undefined && frame?.overlay !== undefined && dirtyRect !== null) {
    const patch = paintCrtRegion(cache, frame, state, dirtyRect, height, readFrequently)

    if (patch !== null) {
      return patch
    }
  }

  ctx.save()

  if (frame !== null) {
    ctx.drawImage(frame.canvas, 0, 0)
  }

  ctx.scale(ctx.canvas.width / width, ctx.canvas.height / height)

  if (state.launchingWork !== null) {
    paintCrtRomBootScreen(ctx, width, height, state.launchingWork)
  } else if (state.hoveredWork === undefined) {
    const overlay = frame === null ? paintCrtBase(ctx, width, height, state, cache) : frame.overlay

    overlay?.(ctx, state.animTimeMs ?? 0)
  } else {
    paintCrtCartridgePreview(ctx, width, height, state.hoveredWork)
  }

  ctx.restore()

  return ctx.canvas
}

const distToSegment = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy

  if (lenSq <= 0.0001) {
    return Math.hypot(px - ax, py - ay)
  }

  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq))

  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

const hitBox = (px: number, py: number, box: RectBox, pad: number): boolean =>
  px >= box.x - pad && px <= box.x + box.w + pad && py >= box.y - pad && py <= box.y + box.h + pad

const pickMazeTrace = (px: number, py: number, run: PatchRun, width: number, height: number): number | null => {
  const layout = computeMazeLayout(width, height)
  const capsules = computeMazeCapsules(run.result.traces, layout)
  const pad = capsuleHitPad(capsules.length)

  for (const cap of capsules) {
    if (hitBox(px, py, cap.box, pad)) {
      return cap.trace.id
    }
  }

  let bestId: number | null = null
  let bestScore = 42

  for (let idx = 0; idx < run.result.traces.length; idx += 1) {
    const trace = run.result.traces[idx]

    if (trace === undefined) {
      continue
    }

    const jitter = ((idx % 5) - 2) * 4.5
    const pts = mazeTracePolyline(trace, layout, jitter)
    const end = pts.at(-1)

    if (end !== undefined) {
      const endDist = Math.hypot(px - end[0], py - end[1]) * 0.72

      if (endDist < bestScore) {
        bestScore = endDist
        bestId = trace.id
      }
    }

    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1]
      const b = pts[i]

      if (a === undefined || b === undefined) {
        continue
      }

      const d = distToSegment(px, py, a[0], a[1], b[0], b[1])

      if (d < bestScore) {
        bestScore = d
        bestId = trace.id
      }
    }
  }

  return bestId
}

const pickRaceTrace = (px: number, py: number, run: PatchRun, width: number, height: number): number | null => {
  const capsules = computeRaceCapsules(run.result.traces, width, height)
  const pad = capsuleHitPad(capsules.length)

  for (const cap of capsules) {
    if (hitBox(px, py, cap.box, pad)) {
      return cap.trace.id
    }
  }

  return null
}

const pickOddsTrace = (px: number, py: number, run: PatchRun, width: number, height: number): number | null => {
  const layout = computeOddsLayout(width, height)
  const capsules = computeOddsCapsules(run.result.traces, layout)
  const pad = capsuleHitPad(capsules.length)

  for (const cap of capsules) {
    if (hitBox(px, py, cap.box, pad)) {
      return cap.trace.id
    }
  }

  const bars = computeOddsBars(run, layout)

  for (const bar of bars) {
    if (hitBox(px, py, bar.box, 6)) {
      return bar.traces[0]?.id ?? null
    }
  }

  return null
}

const pickColorTrace = (px: number, py: number, run: PatchRun, width: number, height: number): number | null => {
  const layout = computeColorLayout(width, height)
  const capsules = computeColorCapsules(run.result.traces, layout)
  const pad = capsuleHitPad(capsules.length)

  for (const cap of capsules) {
    if (hitBox(px, py, cap.box, pad)) {
      return cap.trace.id
    }
  }

  return null
}

export const pickCrtTraceAtUv = (
  u: number,
  v: number,
  run: PatchRun | null,
  _budgetLimit: number,
  aspectRatio = 1
): number | null => {
  if (run === null) {
    return null
  }

  const logicalH = logicalHeightForAspect(aspectRatio)
  const px = u * CrtLogicalWidth
  const py = v * logicalH

  if (run.request.programId === "maze") {
    return pickMazeTrace(px, py, run, CrtLogicalWidth, logicalH)
  }

  if (run.request.programId === "race") {
    return pickRaceTrace(px, py, run, CrtLogicalWidth, logicalH)
  }

  if (run.request.programId === "color") {
    return pickColorTrace(px, py, run, CrtLogicalWidth, logicalH)
  }

  return pickOddsTrace(px, py, run, CrtLogicalWidth, logicalH)
}
