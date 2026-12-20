import type { Work, WorkId } from "#domain/catalog"
import { workById } from "#domain/catalog"
import type { BranchMode, PatchRun, PatchWiring, ProgramId, SingleBias } from "#domain/patchbay"
import {
  branchModeLabel,
  branchModes,
  cableConnectedToInput,
  formatBudgetValue,
  handlerExpression,
  handlerModeSummary,
  isInputJack,
  MaxSamples,
  MinSamples,
  programIds,
  programSpecs,
  resolvePatch,
} from "#domain/patchbay"

import { paintCartridgeSilkscreen } from "./cartridge-art.ts"
import {
  cartridgeStickerCell,
  ChassisFontPresets,
  LandscapeLayout,
  LiveAppsPlaqueCell,
  worldToAtlasUvFor,
} from "./layout.ts"
import type { ChassisFontPreset, RackLayoutSpec, Rect2D } from "./layout.ts"

export interface PanelAtlasState {
  readonly layout: RackLayoutSpec
  readonly fontPreset?: ChassisFontPreset
  readonly programId: ProgramId
  readonly wiring: PatchWiring
  readonly budgetLimit: number
  readonly samples: number
  readonly branchMode?: BranchMode
  readonly singleBias: SingleBias
  readonly traceScope?: boolean
  readonly audioEnabled: boolean
  readonly guideOpen: boolean
  readonly mobileCodeOpen: boolean
  readonly hoveredCartridge: WorkId | null
  readonly launchingCartridge: WorkId | null
  readonly run: PatchRun | null
}

const AtlasPixelScale = 1.5

interface AtlasProjector {
  readonly x: (worldX: number) => number
  readonly y: (worldY: number) => number
  readonly w: (worldW: number) => number
  readonly h: (worldH: number) => number
  readonly scale: number
  readonly aspectCompX: number
}

const makeProjector = (layout: RackLayoutSpec): AtlasProjector => {
  const spanX = layout.atlasWorldX1 - layout.atlasWorldX0
  const spanY = layout.atlasWorldY1 - layout.atlasWorldY0
  const pxPerUnitX = (layout.atlasUMax * (layout.atlasWidth / AtlasPixelScale)) / spanX
  const pxPerUnitY = (layout.atlasVMax * (layout.atlasHeight / AtlasPixelScale)) / spanY

  return {
    x: (worldX: number) => worldToAtlasUvFor(worldX, 0, layout)[0] * (layout.atlasWidth / AtlasPixelScale),
    y: (worldY: number) => worldToAtlasUvFor(0, worldY, layout)[1] * (layout.atlasHeight / AtlasPixelScale),
    w: (worldW: number) => worldW * pxPerUnitX,
    h: (worldH: number) => worldH * pxPerUnitY,
    scale: Math.min(pxPerUnitX, pxPerUnitY) / 148,
    aspectCompX: pxPerUnitX / pxPerUnitY,
  }
}

const drawRoundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void => {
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

const singleModeOf = (bias: SingleBias): "step" | "first" | "random" => {
  if (bias === "random") {
    return "random"
  }

  if (bias === "first" || bias === "high") {
    return "first"
  }

  return "step"
}

const stepDepthOf = (state: PanelAtlasState): number => {
  if (singleModeOf(state.singleBias) !== "step" || state.run?.request.handler !== "singleRun") {
    return 0
  }

  return state.run.request.stepChoices?.length ?? 0
}

const plainStepSummary = (depth: number, capNote: string): string =>
  depth > 0 ? `Step ${depth} · pause & rewind${capNote}` : `Step-by-step · pause & rewind${capNote}`

const plainRaceSummary = (
  handler: "branchAll" | "monteCarlo" | "singleRun",
  capActive: boolean,
  limitStr: string,
  state: PanelAtlasState
): string => {
  const capNote = capActive ? ` · guard < ${limitStr}` : ""

  if (handler === "singleRun") {
    const mode = singleModeOf(state.singleBias)

    if (mode === "step") {
      return plainStepSummary(stepDepthOf(state), capNote)
    }

    return mode === "random" ? "1 random Sched.next schedule" : "Sequential Sched.next · race bug hidden!"
  }

  return handler === "monteCarlo"
    ? `${state.samples} fuzz schedules${capNote}`
    : `All 20 Sched.next interleavings${capNote}`
}

const plainOddsSummary = (
  handler: "branchAll" | "monteCarlo" | "singleRun",
  capActive: boolean,
  limitStr: string,
  state: PanelAtlasState
): string => {
  const capNote = capActive ? ` · aborts < ${limitStr}` : ""

  if (handler === "branchAll") {
    return `Exact 5e d20+d6 odds${capNote}`
  }

  if (handler === "monteCarlo") {
    return `${state.samples} sampled 5e strikes${capNote}`
  }

  const mode = singleModeOf(state.singleBias)

  if (mode === "step") {
    return plainStepSummary(stepDepthOf(state), capNote)
  }

  return mode === "random" ? `1 random 5e strike${capNote}` : `1 first-choice 5e strike${capNote}`
}

const plainColorSummary = (
  handler: "branchAll" | "monteCarlo" | "singleRun",
  capActive: boolean,
  limitStr: string,
  state: PanelAtlasState
): string => {
  const capNote = capActive ? ` · prunes < ${limitStr}` : ""

  if (handler === "branchAll") {
    return capActive ? `Color.pick branch-and-bound${capNote}` : "Color.pick exhaustive 3-coloring"
  }

  if (handler === "monteCarlo") {
    return `${state.samples} random colorings${capNote}`
  }

  const mode = singleModeOf(state.singleBias)

  if (mode === "step") {
    return plainStepSummary(stepDepthOf(state), capNote)
  }

  return mode === "random" ? `1 random coloring${capNote}` : `1 R1-first coloring${capNote}`
}

export const plainPatchSummary = (state: PanelAtlasState): string => {
  const resolved = resolvePatch(state.wiring)

  if (resolved.status === "unpatched") {
    return "Plug EFFECT OUT into a handler to run"
  }

  if (resolved.status === "dangling-thru") {
    return "Plug BUDGET CAP THRU into a handler"
  }

  const limitStr = formatBudgetValue(state.programId, state.budgetLimit)
  const capActive = resolved.middleware === "budgetCap"

  if (resolved.handler === "branchAll" && state.branchMode === "astar") {
    const summary = handlerModeSummary({ ...state, handler: resolved.handler })

    return capActive ? `${summary} · cap ${limitStr}` : summary
  }

  if (state.programId === "race") {
    return plainRaceSummary(resolved.handler, capActive, limitStr, state)
  }

  if (state.programId === "odds") {
    return plainOddsSummary(resolved.handler, capActive, limitStr, state)
  }

  if (state.programId === "color") {
    return plainColorSummary(resolved.handler, capActive, limitStr, state)
  }

  const capSuffix = capActive ? ` · prunes < ${limitStr}` : ""

  if (resolved.handler === "branchAll") {
    return capActive ? `Nav.pick branch-and-bound${capSuffix}` : "Nav.pick exhaustive maze search"
  }

  if (resolved.handler === "monteCarlo") {
    return `${state.samples} random maze walks${capSuffix}`
  }

  const mode = singleModeOf(state.singleBias)

  if (mode === "step") {
    return plainStepSummary(stepDepthOf(state), capSuffix)
  }

  return mode === "random" ? `1 random walk${capSuffix}` : `1 first-choice walk${capSuffix}`
}

const presetOf = (state: PanelAtlasState): ChassisFontPreset => state.fontPreset ?? ChassisFontPresets.braun

const headingFontStr = (preset: ChassisFontPreset, weight: number, px: number): string =>
  `${weight} ${Math.max(10, Math.round(px * preset.headingScale))}px ${preset.headingFont}`

const monoFontStr = (preset: ChassisFontPreset, px: number, bold = true): string => {
  const weight = bold ? preset.monoBoldWeight : 500

  return `${weight} ${Math.max(9, Math.round(px * preset.monoScale))}px ${preset.monoFont}`
}

const monoWeightFontStr = (preset: ChassisFontPreset, weight: number, px: number): string => {
  const resolvedWeight = preset.monoBoldWeight === 400 ? 400 : weight

  return `${resolvedWeight} ${Math.max(9, Math.round(px * preset.monoScale))}px ${preset.monoFont}`
}

const drawAspectText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  aspectX: number,
  maxWidth?: number
): void => {
  if (Math.abs(aspectX - 1) < 0.01) {
    ctx.fillText(text, x, y, maxWidth)

    return
  }

  ctx.save()
  ctx.translate(x, y)
  ctx.scale(aspectX, 1)
  ctx.fillText(text, 0, 0, maxWidth === undefined ? undefined : maxWidth / aspectX)
  ctx.restore()
}

const drawTrackedText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  trackingPx: number,
  maxWidth?: number,
  aspectX = 1
): void => {
  if (trackingPx <= 0.05 || text.length <= 1) {
    drawAspectText(ctx, text, x, y, aspectX, maxWidth)

    return
  }

  const widths: number[] = []
  let rawWidth = trackingPx * (text.length - 1)

  for (let i = 0; i < text.length; i += 1) {
    const w = ctx.measureText(text.charAt(i)).width
    widths.push(w)
    rawWidth += w
  }

  const logicalWidth = rawWidth * aspectX
  const fitScale = maxWidth !== undefined && logicalWidth > maxWidth && logicalWidth > 0 ? maxWidth / logicalWidth : 1
  const totalScaleX = aspectX * fitScale
  const drawnWidth = rawWidth * totalScaleX
  let startX = x

  if (ctx.textAlign === "center") {
    startX = x - drawnWidth * 0.5
  } else if (ctx.textAlign === "right" || ctx.textAlign === "end") {
    startX = x - drawnWidth
  }

  ctx.save()
  ctx.textAlign = "left"
  let cursor = startX

  if (Math.abs(totalScaleX - 1) >= 0.005) {
    ctx.translate(startX, 0)
    ctx.scale(totalScaleX, 1)
    cursor = 0
  }

  for (let i = 0; i < text.length; i += 1) {
    ctx.fillText(text.charAt(i), cursor, y)
    cursor += (widths[i] ?? 0) + trackingPx
  }

  ctx.restore()
}

type VfdTone = "cyan" | "amber" | "mint"

interface VfdPalette {
  readonly activeBorder: string
  readonly idleBorder: string
  readonly ambientBottom: string
  readonly ghostColor: string
  readonly digitColor: string
  readonly idleDigitColor: string
  readonly glowColor: string
  readonly labelColor: string
}

const VfdPalettes: Readonly<Record<VfdTone, VfdPalette>> = {
  cyan: {
    activeBorder: "rgba(74, 232, 248, 0.56)",
    idleBorder: "rgba(38, 52, 66, 0.72)",
    ambientBottom: "rgba(57, 229, 245, 0.13)",
    ghostColor: "rgba(130, 214, 230, 0.11)",
    digitColor: "#98fbff",
    idleDigitColor: "#637b8e",
    glowColor: "rgba(57, 229, 245, 0.72)",
    labelColor: "#78c8d8",
  },
  amber: {
    activeBorder: "rgba(255, 132, 98, 0.8)",
    idleBorder: "rgba(46, 52, 62, 0.76)",
    ambientBottom: "rgba(255, 102, 72, 0.24)",
    ghostColor: "rgba(248, 158, 132, 0.13)",
    digitColor: "#ffe4c9",
    idleDigitColor: "#808f9e",
    glowColor: "rgba(255, 92, 66, 0.94)",
    labelColor: "#f2ab96",
  },
  mint: {
    activeBorder: "rgba(78, 244, 198, 0.56)",
    idleBorder: "rgba(36, 52, 56, 0.72)",
    ambientBottom: "rgba(74, 240, 196, 0.13)",
    ghostColor: "rgba(132, 228, 200, 0.11)",
    digitColor: "#92ffe0",
    idleDigitColor: "#667d84",
    glowColor: "rgba(64, 236, 190, 0.7)",
    labelColor: "#7ed2be",
  },
}

interface VfdFrame {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly r: number
  readonly ix: number
  readonly iy: number
  readonly iw: number
  readonly ih: number
  readonly ir: number
  readonly pal: VfdPalette
  readonly active: boolean
  readonly scale: number
}

const beginVfdWindow = (
  ctx: CanvasRenderingContext2D,
  options: {
    readonly x: number
    readonly y: number
    readonly w: number
    readonly h: number
    readonly radius: number
    readonly scale: number
    readonly active: boolean
    readonly tone: VfdTone
    readonly ghostText?: string
    readonly ghostFont?: string
    readonly ghostX?: number
    readonly ghostY?: number
    readonly dotMatrix?: boolean
  }
): VfdFrame => {
  const { x, y, w, h, radius, scale, active, tone } = options
  const pal = VfdPalettes[tone]
  const bezelPad = Math.max(2.2, 2.8 * scale)
  const ix = x + bezelPad
  const iy = y + bezelPad
  const iw = Math.max(8, w - bezelPad * 2)
  const ih = Math.max(8, h - bezelPad * 2)
  const ir = Math.max(2, radius - bezelPad * 0.55)

  ctx.save()

  drawRoundedRect(ctx, x - 1.2 * scale, y + 1.4 * scale, w + 2.4 * scale, h + 1.2 * scale, radius + 1.2 * scale)
  ctx.fillStyle = "rgba(232, 242, 252, 0.34)"
  ctx.fill()

  drawRoundedRect(ctx, x - 1 * scale, y - 1.2 * scale, w + 2 * scale, h + 1.2 * scale, radius + 1 * scale)
  ctx.fillStyle = "rgba(4, 7, 11, 0.78)"
  ctx.fill()

  drawRoundedRect(ctx, x, y, w, h, radius)
  const bezelGrad = ctx.createLinearGradient(0, y, 0, y + h)
  bezelGrad.addColorStop(0, "#05080c")
  bezelGrad.addColorStop(0.5, "#10161e")
  bezelGrad.addColorStop(1, "#1e2631")
  ctx.fillStyle = bezelGrad
  ctx.fill()

  drawRoundedRect(ctx, ix, iy, iw, ih, ir)
  const glassGrad = ctx.createLinearGradient(0, iy, 0, iy + ih)
  glassGrad.addColorStop(0, "#020508")
  glassGrad.addColorStop(0.45, "#050c12")
  glassGrad.addColorStop(1, "#03080d")
  ctx.fillStyle = glassGrad
  ctx.fill()

  ctx.save()
  drawRoundedRect(ctx, ix, iy, iw, ih, ir)
  ctx.clip()

  if (active) {
    const ambientGrad = ctx.createLinearGradient(0, iy + ih * 0.35, 0, iy + ih)
    ambientGrad.addColorStop(0, "rgba(0, 0, 0, 0)")
    ambientGrad.addColorStop(1, pal.ambientBottom)
    ctx.fillStyle = ambientGrad
    ctx.fillRect(ix, iy, iw, ih)
  }

  const lipGrad = ctx.createLinearGradient(0, iy, 0, iy + Math.min(ih * 0.45, 16 * scale))
  lipGrad.addColorStop(0, "rgba(0, 0, 0, 0.88)")
  lipGrad.addColorStop(1, "rgba(0, 0, 0, 0)")
  ctx.fillStyle = lipGrad
  ctx.fillRect(ix, iy, iw, Math.min(ih * 0.45, 16 * scale))

  const meshStep = Math.max(2, 2.6 * scale)
  ctx.fillStyle = "rgba(164, 218, 232, 0.045)"

  for (let sy = iy + 1.5; sy < iy + ih; sy += meshStep) {
    ctx.fillRect(ix, sy, iw, 0.85)
  }

  if (options.dotMatrix === true) {
    const colStep = Math.max(5, 6.5 * scale)
    ctx.fillStyle = "rgba(140, 216, 224, 0.036)"

    for (let sx = ix + colStep; sx < ix + iw; sx += colStep) {
      ctx.fillRect(sx, iy, 0.85, ih)
    }
  }

  if (options.ghostText !== undefined && options.ghostText !== "" && options.ghostFont !== undefined) {
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.font = options.ghostFont
    ctx.fillStyle = pal.ghostColor
    ctx.fillText(options.ghostText, options.ghostX ?? ix + iw * 0.5, options.ghostY ?? iy + ih * 0.52, iw - 6 * scale)
  }

  ctx.restore()
  ctx.restore()

  return { x, y, w, h, r: radius, ix, iy, iw, ih, ir, pal, active, scale }
}

const drawVfdGlowText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: {
    readonly font: string
    readonly color: string
    readonly glowColor?: string | undefined
    readonly glowBlur?: number | undefined
    readonly align?: CanvasTextAlign | undefined
    readonly maxWidth?: number | undefined
  }
): void => {
  ctx.save()
  ctx.textAlign = options.align ?? "center"
  ctx.textBaseline = "middle"
  ctx.font = options.font
  ctx.fillStyle = options.color

  if (options.glowColor !== undefined && (options.glowBlur ?? 0) > 0) {
    ctx.shadowColor = options.glowColor
    ctx.shadowBlur = options.glowBlur ?? 8
    ctx.fillText(text, x, y, options.maxWidth)
    ctx.shadowBlur = (options.glowBlur ?? 8) * 0.38
  }

  ctx.fillText(text, x, y, options.maxWidth)
  ctx.restore()
}

const finishVfdWindow = (ctx: CanvasRenderingContext2D, frame: VfdFrame): void => {
  const { ix, iy, iw, ih, ir, pal, active, scale } = frame

  ctx.save()
  drawRoundedRect(ctx, ix, iy, iw, ih, ir)
  ctx.clip()

  const sheen = ctx.createLinearGradient(ix, iy, ix + iw * 0.62, iy + ih * 1.15)
  sheen.addColorStop(0, "rgba(232, 248, 255, 0.18)")
  sheen.addColorStop(0.32, "rgba(208, 238, 255, 0.06)")
  sheen.addColorStop(0.47, "rgba(218, 244, 255, 0.015)")
  sheen.addColorStop(0.49, "rgba(255, 255, 255, 0)")
  sheen.addColorStop(1, "rgba(255, 255, 255, 0)")
  ctx.fillStyle = sheen
  ctx.beginPath()
  ctx.moveTo(ix, iy)
  ctx.lineTo(ix + iw * 0.56, iy)
  ctx.lineTo(ix + iw * 0.24, iy + ih)
  ctx.lineTo(ix, iy + ih)
  ctx.closePath()
  ctx.fill()

  const glint = ctx.createLinearGradient(ix + iw * 0.62, iy, ix + iw * 0.78, iy + ih)
  glint.addColorStop(0, "rgba(236, 250, 255, 0.085)")
  glint.addColorStop(0.5, "rgba(220, 244, 255, 0.025)")
  glint.addColorStop(1, "rgba(255, 255, 255, 0)")
  ctx.fillStyle = glint
  ctx.beginPath()
  ctx.moveTo(ix + iw * 0.64, iy)
  ctx.lineTo(ix + iw * 0.72, iy)
  ctx.lineTo(ix + iw * 0.44, iy + ih)
  ctx.lineTo(ix + iw * 0.38, iy + ih)
  ctx.closePath()
  ctx.fill()

  ctx.strokeStyle = "rgba(216, 242, 255, 0.14)"
  ctx.lineWidth = Math.max(1, 1.1 * scale)
  ctx.beginPath()
  ctx.moveTo(ix + ir, iy + 0.8)
  ctx.lineTo(ix + iw - ir, iy + 0.8)
  ctx.stroke()

  ctx.restore()

  drawRoundedRect(ctx, ix, iy, iw, ih, ir)
  ctx.strokeStyle = active ? pal.activeBorder : pal.idleBorder
  ctx.lineWidth = Math.max(1.2, 1.45 * scale)
  ctx.stroke()
}

type ButtonAccent = "cyan" | "emerald" | "amber"

const ButtonAccentGlow: Readonly<
  Record<
    ButtonAccent,
    {
      readonly spill: string
      readonly jewel: string
      readonly jewelCore: string
      readonly jewelGlow: string
      readonly textGlow: string
      readonly activeTop: string
      readonly activeMid: string
      readonly activeBottom: string
    }
  >
> = {
  cyan: {
    spill: "rgba(56, 224, 246, 0.16)",
    jewel: "#48e8fa",
    jewelCore: "#c6fcff",
    jewelGlow: "rgba(62, 232, 252, 0.85)",
    textGlow: "rgba(68, 230, 250, 0.48)",
    activeTop: "#122129",
    activeMid: "#0d1820",
    activeBottom: "#091218",
  },
  emerald: {
    spill: "rgba(66, 236, 166, 0.16)",
    jewel: "#4ef0a8",
    jewelCore: "#ccffe8",
    jewelGlow: "rgba(74, 242, 168, 0.82)",
    textGlow: "rgba(78, 242, 174, 0.46)",
    activeTop: "#10231c",
    activeMid: "#0c1914",
    activeBottom: "#08120e",
  },
  amber: {
    spill: "rgba(246, 190, 78, 0.16)",
    jewel: "#f6be4e",
    jewelCore: "#ffefc4",
    jewelGlow: "rgba(248, 196, 84, 0.82)",
    textGlow: "rgba(248, 198, 92, 0.46)",
    activeTop: "#241d11",
    activeMid: "#19140c",
    activeBottom: "#120e08",
  },
}

const drawHardwareButton = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  preset: ChassisFontPreset,
  rect: Rect2D,
  options: {
    readonly label: string
    readonly active: boolean
    readonly fillTop?: string
    readonly fillBottom?: string
    readonly textColor?: string
    readonly activeText?: string
    readonly accent?: ButtonAccent
    readonly fontPx?: number
    readonly hasLedBar?: boolean
    readonly accentRim?: string
  }
): void => {
  const bx = proj.x(rect.x0)
  const by = proj.y(rect.y1)
  const bw = proj.w(rect.x1 - rect.x0)
  const bh = proj.h(rect.y1 - rect.y0)
  const bleed = Math.max(2, 3 * proj.scale)
  const hasLed = options.hasLedBar !== false
  const accent = ButtonAccentGlow[options.accent ?? "cyan"]

  ctx.save()
  const grad = ctx.createLinearGradient(0, by, 0, by + bh)
  grad.addColorStop(0, options.fillTop ?? (options.active ? accent.activeTop : "#1d2229"))
  grad.addColorStop(0.54, options.active ? accent.activeMid : "#15191f")
  grad.addColorStop(1, options.fillBottom ?? (options.active ? accent.activeBottom : "#0f1217"))
  ctx.fillStyle = grad
  ctx.fillRect(bx - bleed, by - bleed, bw + bleed * 2, bh + bleed * 2)

  const dishCx = bx + bw * 0.5
  const dishCy = by + bh * (hasLed ? 0.56 : 0.52)
  const dishR = Math.max(bw, bh) * 0.58
  const dishGrad = ctx.createRadialGradient(dishCx, dishCy - bh * 0.06, dishR * 0.06, dishCx, dishCy, dishR)
  dishGrad.addColorStop(0, "rgba(0, 0, 0, 0.34)")
  dishGrad.addColorStop(0.58, "rgba(0, 0, 0, 0.1)")
  dishGrad.addColorStop(1, "rgba(255, 255, 255, 0.022)")
  ctx.fillStyle = dishGrad
  ctx.fillRect(bx, by, bw, bh)

  const topGlint = ctx.createLinearGradient(bx, 0, bx + bw, 0)
  topGlint.addColorStop(0, "rgba(210, 224, 240, 0)")
  topGlint.addColorStop(0.2, "rgba(210, 224, 240, 0.095)")
  topGlint.addColorStop(0.5, "rgba(226, 238, 250, 0.13)")
  topGlint.addColorStop(0.8, "rgba(210, 224, 240, 0.095)")
  topGlint.addColorStop(1, "rgba(210, 224, 240, 0)")
  ctx.fillStyle = topGlint
  ctx.fillRect(
    bx + 2 * proj.scale,
    by + 1 * proj.scale,
    Math.max(4, bw - 4 * proj.scale),
    Math.max(1, 1.3 * proj.scale)
  )

  const bottomShade = ctx.createLinearGradient(0, by + bh - 4 * proj.scale, 0, by + bh)
  bottomShade.addColorStop(0, "rgba(0, 0, 0, 0)")
  bottomShade.addColorStop(1, "rgba(0, 0, 0, 0.42)")
  ctx.fillStyle = bottomShade
  ctx.fillRect(bx, by + bh - 4 * proj.scale, bw, 4 * proj.scale)

  if (options.accentRim !== undefined) {
    ctx.strokeStyle = options.accentRim
    ctx.lineWidth = Math.max(1.2, 1.5 * proj.scale)
    ctx.strokeRect(
      bx + 1.2 * proj.scale,
      by + 1.2 * proj.scale,
      Math.max(4, bw - 2.4 * proj.scale),
      Math.max(4, bh - 2.4 * proj.scale)
    )
  }

  if (options.active) {
    const upwardWash = ctx.createLinearGradient(0, by + bh, 0, by + bh * 0.32)
    upwardWash.addColorStop(0, accent.spill)
    upwardWash.addColorStop(1, "rgba(0, 0, 0, 0)")
    ctx.fillStyle = upwardWash
    ctx.fillRect(bx, by, bw, bh)

    const barW = Math.min(bw * 0.46, Math.max(22 * proj.scale, bw * 0.38))
    const barH = Math.max(2, 2.3 * proj.scale)
    const barX = bx + (bw - barW) * 0.5
    const barY = by + bh - Math.max(4.5, 5.2 * proj.scale)

    ctx.save()
    ctx.shadowColor = accent.jewelGlow
    ctx.shadowBlur = 6.5 * proj.scale
    drawRoundedRect(ctx, barX, barY, barW, barH, barH * 0.5)
    ctx.fillStyle = accent.jewel
    ctx.fill()
    ctx.shadowBlur = 0
    drawRoundedRect(ctx, barX + barW * 0.14, barY + barH * 0.22, barW * 0.72, barH * 0.56, barH * 0.3)
    ctx.fillStyle = accent.jewelCore
    ctx.fill()
    ctx.restore()
  }

  const yOffset = hasLed ? 0.56 : 0.51
  const textX = bx + bw * 0.5
  const textY = by + bh * yOffset
  const maxW = bw - 10 * proj.scale
  const font = monoWeightFontStr(preset, 700, (options.fontPx ?? 16) * proj.scale)
  const labelColor = options.textColor ?? (options.active ? (options.activeText ?? "#c0f9ff") : "#eef4fa")
  const tracking = 0.55 * proj.scale

  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.font = font

  if (options.accentRim !== undefined) {
    ctx.strokeStyle = options.accentRim
    ctx.lineWidth = Math.max(1.2, 1.5 * proj.scale)
    ctx.strokeRect(
      bx + 1.2 * proj.scale,
      by + 1.2 * proj.scale,
      Math.max(4, bw - 2.4 * proj.scale),
      Math.max(4, bh - 2.4 * proj.scale)
    )
  }

  if (options.active) {
    ctx.shadowColor = accent.textGlow
    ctx.shadowBlur = 5.5 * proj.scale
    ctx.fillStyle = labelColor
    drawTrackedText(ctx, options.label, textX, textY, tracking, maxW)
    ctx.shadowBlur = 0
  } else {
    ctx.fillStyle = "rgba(3, 5, 8, 0.76)"
    drawTrackedText(ctx, options.label, textX, textY + 1.1 * proj.scale, tracking, maxW)
    ctx.fillStyle = labelColor
  }

  drawTrackedText(ctx, options.label, textX, textY, tracking, maxW)
  ctx.restore()
}

const drawEffectSticker = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  rect: Rect2D,
  preset: ChassisFontPreset
): void => {
  ctx.save()
  ctx.translate(proj.x((rect.x0 + rect.x1) / 2), proj.y((rect.y0 + rect.y1) / 2))
  ctx.scale(proj.aspectCompX, 1)
  ctx.rotate(-Math.PI / 60)
  ctx.scale(proj.h(rect.x1 - rect.x0) / 220, proj.h(rect.y1 - rect.y0) / 104)
  ctx.translate(-110, -52)

  const stock = ctx.createLinearGradient(0, 0, 24, 104)
  stock.addColorStop(0, "#f7f0df")
  stock.addColorStop(1, "#eadcc2")
  ctx.beginPath()
  ctx.moveTo(5, 0)
  ctx.lineTo(215, 0)
  ctx.quadraticCurveTo(220, 0, 220, 5)
  ctx.lineTo(220, 78)
  ctx.quadraticCurveTo(213, 96, 192, 104)
  ctx.lineTo(5, 104)
  ctx.quadraticCurveTo(0, 104, 0, 99)
  ctx.lineTo(0, 5)
  ctx.quadraticCurveTo(0, 0, 5, 0)
  ctx.save()
  ctx.shadowColor = "rgba(36, 15, 3, 0.95)"
  ctx.shadowOffsetY = 4
  ctx.shadowOffsetX = 2
  ctx.shadowBlur = 6
  ctx.fillStyle = stock
  ctx.fill()
  ctx.restore()
  ctx.strokeStyle = "#fffbeb"
  ctx.lineWidth = 1.6
  ctx.stroke()
  ctx.clip()

  ctx.fillStyle = "#b6281d"
  ctx.fillRect(5, 5, 210, 23)
  ctx.textAlign = "center"
  ctx.textBaseline = "alphabetic"
  ctx.fillStyle = "#fff8e6"
  ctx.font = monoWeightFontStr(preset, 700, 21)
  drawTrackedText(ctx, "BUILT WITH", 110, 24, 4.5, 180)
  ctx.fillStyle = "#191818"
  ctx.font = headingFontStr(preset, 700, 46)
  ctx.fillText("EFFECT v4", 110, 63, 204)
  ctx.font = monoWeightFontStr(preset, 700, 19)
  ctx.fillText("@effect/ui · ALCHEMY", 108, 83, 197)

  let grain = 41

  const random = () => {
    grain = (grain * 16_807) % 2_147_483_647

    return grain / 2_147_483_647
  }

  for (let x = 12; x < 191; x += 2 + Math.floor(random() * 4)) {
    const bar = 1 + Math.floor(random() * 5)
    ctx.fillRect(x, 89, bar, 10)
    x += bar
  }

  for (let i = 0; i < 640; i += 1) {
    ctx.fillStyle = i % 2 === 0 ? "rgba(92,47,13,0.09)" : "rgba(255,253,241,0.15)"
    ctx.fillRect(random() * 220, random() * 104, 1 + random() * 5, 0.8)
  }

  const curl = ctx.createLinearGradient(198, 82, 212, 97)
  curl.addColorStop(0, "#a97b4d")
  curl.addColorStop(0.45, "#fff8dd")
  curl.addColorStop(1, "#95765a")
  ctx.fillStyle = curl
  ctx.shadowColor = "rgba(70,37,9,0.65)"
  ctx.shadowBlur = 5
  ctx.beginPath()
  ctx.moveTo(192, 104)
  ctx.quadraticCurveTo(197, 81, 220, 78)
  ctx.lineTo(220, 104)
  ctx.fill()
  ctx.restore()
}

const drawHeaderSilkscreen = (ctx: CanvasRenderingContext2D, proj: AtlasProjector, state: PanelAtlasState): void => {
  const { layout } = state
  const preset = presetOf(state)
  const r = layout.headerRect
  const x0 = proj.x(r.x0)
  const y0 = proj.y(r.y1)
  const w = proj.w(r.x1 - r.x0)
  const h = proj.h(r.y1 - r.y0)

  const grad = ctx.createLinearGradient(0, y0, 0, y0 + h)
  grad.addColorStop(0, "#1d222a")
  grad.addColorStop(0.52, "#13171d")
  grad.addColorStop(1, "#0d1015")
  ctx.fillStyle = grad
  ctx.fillRect(x0, y0, w, h)

  ctx.fillStyle = "rgba(220, 232, 245, 0.06)"
  ctx.fillRect(x0, y0, w, Math.max(1, 1.2 * proj.scale))

  ctx.fillStyle = "rgba(0, 0, 0, 0.42)"
  ctx.fillRect(x0, y0 + h - Math.max(1.5, 1.8 * proj.scale), w, Math.max(1.5, 1.8 * proj.scale))

  drawEffectSticker(ctx, proj, layout.effectSticker, preset)

  if (layout.mode === "portrait") {
    const titleMaxW = proj.x(layout.effectSticker.x0) - x0 - 38 * proj.scale
    ctx.textBaseline = "alphabetic"
    ctx.textAlign = "left"
    ctx.fillStyle = "#b4c2d0"
    ctx.font = monoWeightFontStr(preset, 700, 19 * proj.scale)
    drawTrackedText(ctx, "FORKSCRIPT", x0 + 26 * proj.scale, y0 + h * 0.26, 4 * proj.scale, titleMaxW)

    ctx.fillStyle = "#f1f6fb"
    ctx.font = headingFontStr(preset, 600, 34 * proj.scale)
    ctx.fillText("Fork code", x0 + 24 * proj.scale, y0 + h * 0.58, titleMaxW)
    ctx.fillText("mid-loop.", x0 + 24 * proj.scale, y0 + h * 0.86, titleMaxW)

    if (layout.mobileCodeButton !== null) {
      drawHardwareButton(ctx, proj, preset, layout.mobileCodeButton.rect, {
        label: "CODE / SRC",
        active: state.mobileCodeOpen,
        fillTop: state.mobileCodeOpen ? "#122630" : "#182128",
        fillBottom: state.mobileCodeOpen ? "#0a171e" : "#10161c",
        textColor: state.mobileCodeOpen ? "#ccfbff" : "#a8eef9",
        accent: "cyan",
        fontPx: 20,
      })
    }

    drawHardwareButton(ctx, proj, preset, layout.guideButton.rect, {
      label: "? WTF",
      active: state.guideOpen,
      fillTop: state.guideOpen ? "#132934" : "#1f262f",
      fillBottom: state.guideOpen ? "#0a161d" : "#12171d",
      textColor: state.guideOpen ? "#c4fbff" : "#f4f8fc",
      accent: "cyan",
      fontPx: 23.5,
      hasLedBar: false,
      accentRim: state.guideOpen ? "rgba(92, 236, 250, 0.76)" : "rgba(202, 224, 238, 0.44)",
    })

    return
  }

  ctx.textBaseline = "alphabetic"
  ctx.textAlign = "left"
  ctx.fillStyle = "#b8c5d3"
  ctx.font = monoWeightFontStr(preset, 700, 16)
  drawTrackedText(ctx, "FORKSCRIPT", x0 + 30, y0 + h * 0.29, 4.6, w * 0.4, proj.aspectCompX)

  const titleX = x0 + 30
  const titleMaxW = proj.x(layout.effectSticker.x0) - titleX - 16
  ctx.fillStyle = "#f4f8fc"
  ctx.font = headingFontStr(preset, 600, 30)
  drawAspectText(ctx, "Fork running code mid-loop.", titleX, y0 + h * 0.79, proj.aspectCompX, titleMaxW)

  ctx.textAlign = "right"
  ctx.fillStyle = "#d2dde8"
  ctx.font = headingFontStr(preset, 500, 16)
  const noteRight = proj.x(layout.guideButton.rect.x0) - 16
  const noteMaxW = noteRight - proj.x(layout.effectSticker.x1) - 14
  drawAspectText(ctx, "One plain JS loop.", noteRight, y0 + h * 0.28, proj.aspectCompX, noteMaxW)
  drawAspectText(ctx, "Drag a cable to branch,", noteRight, y0 + h * 0.56, proj.aspectCompX, noteMaxW)
  drawAspectText(ctx, "fuzz, or prune every path.", noteRight, y0 + h * 0.84, proj.aspectCompX, noteMaxW)

  drawHardwareButton(ctx, proj, preset, layout.guideButton.rect, {
    label: "? WTF",
    active: state.guideOpen,
    fillTop: state.guideOpen ? "#132934" : "#1f262f",
    fillBottom: state.guideOpen ? "#0a161d" : "#12171d",
    textColor: state.guideOpen ? "#c4fbff" : "#f4f8fc",
    accent: "cyan",
    fontPx: 26.5,
    hasLedBar: false,
    accentRim: state.guideOpen ? "rgba(92, 236, 250, 0.76)" : "rgba(202, 224, 238, 0.44)",
  })
}

const drawCartridgeSlotPlate = (ctx: CanvasRenderingContext2D, proj: AtlasProjector, state: PanelAtlasState): void => {
  const { layout } = state
  const preset = presetOf(state)
  const { bayRect, mouthRect, labelY } = layout.cartridgeSlot
  const x0 = proj.x(bayRect.x0)
  const y0 = proj.y(bayRect.y1)
  const w = proj.w(bayRect.x1 - bayRect.x0)
  const h = proj.h(bayRect.y1 - bayRect.y0)

  const grad = ctx.createLinearGradient(0, y0, 0, y0 + h)
  grad.addColorStop(0, "#141920")
  grad.addColorStop(0.5, "#0f141a")
  grad.addColorStop(1, "#0b0f14")
  ctx.fillStyle = grad
  ctx.fillRect(x0, y0, w, h)

  ctx.strokeStyle = "#2b333f"
  ctx.lineWidth = Math.max(1.5, 2 * proj.scale)
  ctx.strokeRect(x0 + 1, y0 + 1, w - 2, h - 2)

  const activeWork = workById(state.launchingCartridge ?? state.hoveredCartridge)

  if (layout.mode === "portrait") {
    const padX = 12 * proj.scale
    const ledClear = 36 * proj.scale
    const innerW = Math.max(40, w - padX - ledClear)
    const centerX = x0 + padX + innerW * 0.5
    let topLine = "10 LIVE APPS"

    if (activeWork !== undefined) {
      topLine = state.launchingCartridge === null ? "SELECT" : "LOADING"
    }

    const botLine = activeWork === undefined ? "TAP CART ↓" : activeWork.label

    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillStyle = activeWork === undefined ? "#88c8d8" : "#98b8cc"
    ctx.font = monoWeightFontStr(preset, 600, 14.5 * proj.scale)
    ctx.fillText(topLine, centerX, y0 + h * 0.34, innerW)

    ctx.fillStyle = activeWork === undefined ? "#d8f6ff" : activeWork.bandTop
    ctx.font = monoFontStr(preset, 17 * proj.scale, true)
    ctx.fillText(botLine, centerX, y0 + h * 0.69, innerW)

    return
  }

  if (activeWork === undefined) {
    return
  }

  const textRight = proj.x(mouthRect.x0) - 20
  const maxW = Math.max(40, textRight - (x0 + 14))
  const labelText = state.launchingCartridge === null ? `INSERT ${activeWork.label}` : `LOADING ${activeWork.label}`

  ctx.textAlign = "right"
  ctx.textBaseline = "middle"
  ctx.fillStyle = activeWork.bandTop
  ctx.font = monoFontStr(preset, 16.5, true)
  ctx.fillText(labelText, textRight, proj.y(labelY), maxW)
}

const drawToggleLegends = (ctx: CanvasRenderingContext2D, proj: AtlasProjector, state: PanelAtlasState): void => {
  const { layout } = state
  const preset = presetOf(state)
  const isPortrait = layout.mode === "portrait"
  const traceBtn = layout.traceScopeButton.rect
  ctx.fillStyle = isPortrait ? "#c8d6e2" : "#0b0f14"
  ctx.font = monoWeightFontStr(preset, 700, (isPortrait ? 23.5 : 21) * proj.scale)
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  const y = proj.y(layout.audioSwitchCenter.y + 0.29)
  drawTrackedText(
    ctx,
    "AUDIO",
    proj.x(layout.audioSwitchCenter.x + 0.05),
    y,
    1.1 * proj.scale,
    116 * proj.scale,
    proj.aspectCompX
  )
  drawTrackedText(
    ctx,
    "TRACE",
    proj.x((traceBtn.x0 + traceBtn.x1) * 0.5),
    y,
    1.1 * proj.scale,
    116 * proj.scale,
    proj.aspectCompX
  )
}

const tickStrokeColor = (lit: boolean, tone: "crimson" | "silver"): string => {
  if (!lit) {
    return "rgba(23, 28, 35, 0.38)"
  }

  return tone === "crimson" ? "#a61c2b" : "#8f590e"
}

const drawKnobScale = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  worldX: number,
  worldY: number,
  radiusWorld: number,
  ratio: number,
  tone: "crimson" | "silver",
  dimmed: boolean
): void => {
  const cx = proj.x(worldX)
  const cy = proj.y(worldY)
  const rShadow = proj.w(radiusWorld * 1.24)

  const shadow = ctx.createRadialGradient(
    cx + 4 * proj.scale,
    cy + 12 * proj.scale,
    rShadow * 0.42,
    cx + 4 * proj.scale,
    cy + 12 * proj.scale,
    rShadow * 1.15
  )

  shadow.addColorStop(0, "rgba(0, 0, 0, 0.52)")
  shadow.addColorStop(0.7, "rgba(0, 0, 0, 0.18)")
  shadow.addColorStop(1, "rgba(0, 0, 0, 0)")
  ctx.fillStyle = shadow
  ctx.beginPath()
  ctx.arc(cx + 4 * proj.scale, cy + 12 * proj.scale, rShadow * 1.15, 0, Math.PI * 2)
  ctx.fill()

  const rInner = proj.w(radiusWorld * 1.22)
  const rOuter = proj.w(radiusWorld * 1.42)
  const ticks = 11
  const litIdx = Math.round(ratio * (ticks - 1))

  ctx.save()
  ctx.lineCap = "round"

  for (let i = 0; i < ticks; i += 1) {
    const deg = -135 + (i / (ticks - 1)) * 270
    const rad = ((deg - 90) * Math.PI) / 180
    const major = i === 0 || i === 5 || i === 10
    const r0 = major ? rInner - 5 * proj.scale : rInner
    const lit = !dimmed && i <= litIdx

    ctx.strokeStyle = tickStrokeColor(lit, tone)
    ctx.lineWidth = (major ? 2.5 : 1.7) * proj.scale
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(rad) * r0, cy + Math.sin(rad) * r0)
    ctx.lineTo(cx + Math.cos(rad) * rOuter, cy + Math.sin(rad) * rOuter)
    ctx.stroke()
  }

  ctx.restore()
}

const drawCodeModuleAtlas = (ctx: CanvasRenderingContext2D, proj: AtlasProjector, state: PanelAtlasState): void => {
  const { layout } = state
  const preset = presetOf(state)
  const codeMod = layout.modules.find((m) => m.id === "code")

  if (codeMod === undefined) {
    return
  }

  if (layout.mode === "portrait") {
    const cx = (codeMod.rect.x0 + codeMod.rect.x1) * 0.5
    const spec = programSpecs[state.programId]

    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillStyle = "#0b0f14"
    ctx.font = headingFontStr(preset, 700, 27 * proj.scale)
    drawTrackedText(
      ctx,
      "PROG",
      proj.x(cx),
      proj.y(0.64),
      1.2 * proj.scale,
      proj.w(codeMod.rect.x1 - codeMod.rect.x0) - 8 * proj.scale
    )

    const progIndex = Math.max(0, programIds.indexOf(state.programId)) + 1
    const badgeW = proj.w(0.98)
    const badgeH = proj.h(1)
    const badgeX = proj.x(cx) - badgeW * 0.5
    const badgeY = proj.y(-0.32) - badgeH * 0.5

    const frame = beginVfdWindow(ctx, {
      x: badgeX,
      y: badgeY,
      w: badgeW,
      h: badgeH,
      radius: 7 * proj.scale,
      scale: proj.scale,
      active: true,
      tone: "cyan",
    })

    drawVfdGlowText(ctx, spec.code, proj.x(cx), badgeY + badgeH * 0.24, {
      font: monoFontStr(preset, 25 * proj.scale, true),
      color: "#b4fcff",
      glowColor: frame.pal.glowColor,
      glowBlur: 7 * proj.scale,
      maxWidth: badgeW - 8 * proj.scale,
    })
    drawVfdGlowText(ctx, spec.label, proj.x(cx), badgeY + badgeH * 0.54, {
      font: monoFontStr(preset, 24 * proj.scale, true),
      color: "#a8fbff",
      glowColor: frame.pal.glowColor,
      glowBlur: 7 * proj.scale,
      maxWidth: badgeW - 8 * proj.scale,
    })
    drawVfdGlowText(ctx, `${progIndex}/${programIds.length} ▸`, proj.x(cx), badgeY + badgeH * 0.82, {
      font: monoFontStr(preset, 19 * proj.scale, true),
      color: "#80efff",
      glowColor: frame.pal.glowColor,
      glowBlur: 4 * proj.scale,
      maxWidth: badgeW - 8 * proj.scale,
    })
    finishVfdWindow(ctx, frame)

    drawHardwareButton(ctx, proj, preset, layout.resetPatchButton.rect, {
      label: "RESET",
      active: false,
      fillTop: "#1d2229",
      fillBottom: "#0f1217",
      textColor: "#eef5fc",
      fontPx: 21,
      hasLedBar: false,
    })

    return
  }

  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = "#0b0f14"
  ctx.font = headingFontStr(preset, 700, 21)
  drawTrackedText(ctx, "PROGRAM", proj.x(-7.6), proj.y(4.88), 1.2, proj.w(1.02), proj.aspectCompX)

  if (layout.programTabLayouts !== null) {
    for (const pid of programIds) {
      const tabLayout = layout.programTabLayouts[pid]
      const spec = programSpecs[pid]
      const active = pid === state.programId

      drawHardwareButton(ctx, proj, preset, tabLayout.rect, {
        label: `${spec.code} ${spec.label}`,
        active,
        fillTop: active ? "#122129" : "#1d2229",
        fillBottom: active ? "#091218" : "#0f1217",
        textColor: active ? "#d6fcff" : "#f0f6fc",
        accent: "cyan",
        fontPx: 28,
      })
    }
  }

  drawHardwareButton(ctx, proj, preset, layout.resetPatchButton.rect, {
    label: "DEFAULT PATCH",
    active: false,
    fillTop: "#1d2229",
    fillBottom: "#0f1217",
    textColor: "#eef5fc",
    fontPx: 25.5,
    hasLedBar: false,
  })
}

const drawSamplesModuleAtlas = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  state: PanelAtlasState,
  mcActive: boolean
): void => {
  const { layout } = state
  const preset = presetOf(state)
  const isPortrait = layout.mode === "portrait"
  const [, samplesKnob] = layout.knobs

  if (samplesKnob !== undefined) {
    const ratio = (state.samples - MinSamples) / Math.max(1, MaxSamples - MinSamples)
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillStyle = "#0b0f14"
    ctx.font = monoWeightFontStr(preset, 700, (isPortrait ? 25 : 21.5) * proj.scale)
    drawTrackedText(
      ctx,
      "SAMPLES",
      proj.x(samplesKnob.center.x),
      proj.y(samplesKnob.center.y + (isPortrait ? 0.66 : 0.54)),
      0.9 * proj.scale,
      proj.w(isPortrait ? 1.2 : 1.18),
      proj.aspectCompX
    )
    drawKnobScale(ctx, proj, samplesKnob.center.x, samplesKnob.center.y, samplesKnob.radius, ratio, "silver", !mcActive)

    const rw = (isPortrait ? 112 : 102) * proj.scale
    const rh = (isPortrait ? 50 : 44) * proj.scale
    const cx = proj.x(samplesKnob.center.x)
    const cy = proj.y(samplesKnob.readoutY)
    const rx = cx - rw * 0.5
    const ry = cy - rh * 0.5
    const digitFont = monoFontStr(preset, (isPortrait ? 30 : 27) * proj.scale, true)

    const frame = beginVfdWindow(ctx, {
      x: rx,
      y: ry,
      w: rw,
      h: rh,
      radius: 6.5 * proj.scale,
      scale: proj.scale,
      active: mcActive,
      tone: "mint",
      ghostText: "888",
      ghostFont: digitFont,
      ghostX: cx,
      ghostY: cy + 1 * proj.scale,
    })

    drawVfdGlowText(ctx, `${state.samples}×`, cx, cy + 1 * proj.scale, {
      font: digitFont,
      color: mcActive ? frame.pal.digitColor : frame.pal.idleDigitColor,
      glowColor: mcActive ? frame.pal.glowColor : undefined,
      glowBlur: mcActive ? 9 * proj.scale : 0,
      maxWidth: frame.iw - 6 * proj.scale,
    })
    finishVfdWindow(ctx, frame)
  }

  drawHardwareButton(ctx, proj, preset, layout.reseedButton.rect, {
    label: "RESEED",
    active: mcActive,
    fillTop: mcActive ? "#10231c" : "#1d2229",
    fillBottom: mcActive ? "#08120e" : "#0f1217",
    textColor: mcActive ? "#a8ffde" : "#eef5fc",
    accent: "emerald",
    fontPx: isPortrait ? 22 : 25.5,
  })
}

const drawBranchForkGlyph = (
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  gs: number,
  branchActive: boolean
): void => {
  ctx.save()
  ctx.strokeStyle = branchActive ? "#0b5466" : "#2f3843"
  ctx.fillStyle = branchActive ? "#0b5466" : "#2f3843"
  ctx.lineWidth = Math.max(2.2, 3 * gs)
  ctx.lineCap = "round"
  ctx.beginPath()
  ctx.moveTo(bx, by - 34 * gs)
  ctx.lineTo(bx, by - 8 * gs)
  ctx.moveTo(bx, by - 8 * gs)
  ctx.bezierCurveTo(bx, by + 10 * gs, bx - 22 * gs, by + 10 * gs, bx - 22 * gs, by + 30 * gs)
  ctx.moveTo(bx, by - 8 * gs)
  ctx.bezierCurveTo(bx, by + 10 * gs, bx + 22 * gs, by + 10 * gs, bx + 22 * gs, by + 30 * gs)
  ctx.moveTo(bx, by - 8 * gs)
  ctx.lineTo(bx, by + 33 * gs)
  ctx.stroke()

  for (const [dx, dy] of [
    [-22, 32],
    [0, 36],
    [22, 32],
  ] as const) {
    ctx.beginPath()
    ctx.arc(bx + dx * gs, by + dy * gs, 4.5 * gs, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()
}

const drawBranchModuleAtlas = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  state: PanelAtlasState,
  branchActive: boolean
): void => {
  const { layout } = state
  const preset = presetOf(state)
  const isPortrait = layout.mode === "portrait"
  const { all, astar } = layout.branchButtons

  for (const mode of branchModes) {
    const selected = (state.branchMode ?? "all") === mode

    drawHardwareButton(ctx, proj, preset, layout.branchButtons[mode].rect, {
      label: branchModeLabel(mode),
      active: selected && branchActive,
      accent: "cyan",
      textColor: selected && !branchActive ? "#9eb3c2" : "#eefaff",
      fontPx: 28,
    })
  }

  const left = proj.x(all.rect.x0)
  const right = proj.x(astar.rect.x1)
  const width = isPortrait ? right - left : proj.w(1.33)
  const height = proj.h(isPortrait ? 0.39 : 0.32)
  const x = right - width
  const y = proj.y(isPortrait ? -0.14 : -3.995)
  const digitX = x + width * 0.23
  const digitFont = monoFontStr(preset, 29 * proj.scale)

  if (!isPortrait) {
    drawBranchForkGlyph(ctx, (left + x) * 0.5, y, proj.scale * 0.65, branchActive)
  }

  const frame = beginVfdWindow(ctx, {
    x,
    y: y - height * 0.5,
    w: width,
    h: height,
    radius: 6 * proj.scale,
    scale: proj.scale,
    active: branchActive,
    tone: "cyan",
    ghostText: "88",
    ghostFont: digitFont,
    ghostX: digitX,
    ghostY: y,
  })

  const count = branchActive && state.run !== null ? String(state.run.result.forks) : "—"
  drawVfdGlowText(ctx, count, digitX, y, {
    font: digitFont,
    color: branchActive ? frame.pal.digitColor : frame.pal.idleDigitColor,
    glowColor: branchActive ? frame.pal.glowColor : undefined,
    glowBlur: branchActive ? 10 * proj.scale : 0,
    maxWidth: frame.iw * 0.35,
  })
  drawVfdGlowText(ctx, "FORKS", x + width * 0.67, y, {
    font: monoFontStr(preset, (isPortrait ? 20 : 21) * proj.scale),
    color: branchActive ? frame.pal.labelColor : "#7d90a0",
    glowColor: branchActive ? "rgba(57, 229, 245, 0.38)" : undefined,
    glowBlur: branchActive ? 4 * proj.scale : 0,
    maxWidth: frame.iw * 0.56,
  })
  finishVfdWindow(ctx, frame)
}

const biasStyle = (lit: boolean, singleActive: boolean) => {
  if (!lit) {
    return { fillTop: "#1d2229", fillBottom: "#0f1217", text: "#d8e1ea" }
  }

  if (singleActive) {
    return { fillTop: "#10231c", fillBottom: "#08120e", text: "#9cffd8" }
  }

  return { fillTop: "#171f25", fillBottom: "#0e1419", text: "#9eb3c2" }
}

const drawSingleJackLegend = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  state: PanelAtlasState,
  preset: ChassisFontPreset,
  isPortrait: boolean,
  jack: RackLayoutSpec["jacks"][number]
): void => {
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = "#0b0f14"
  ctx.font = monoWeightFontStr(preset, 700, (isPortrait ? 24 : 21) * proj.scale)

  let maxJackW = 0.88

  if (jack.id === "code-out") {
    maxJackW = 1.6
  } else if (jack.id === "cap-in" || jack.id === "cap-thru") {
    maxJackW = 0.62
  }

  drawTrackedText(
    ctx,
    jack.label,
    proj.x(jack.center.x),
    proj.y(jack.labelY),
    0.85 * proj.scale,
    proj.w(maxJackW),
    proj.aspectCompX
  )

  if (isInputJack(jack.id) && cableConnectedToInput(state.wiring, jack.id) === undefined) {
    const jx = proj.x(jack.center.x)
    const jy = proj.y(jack.center.y)
    const ringR = proj.w(jack.radius * (isPortrait ? 1.36 : 1.28))
    ctx.save()
    ctx.strokeStyle = isPortrait ? "rgba(12, 92, 112, 0.76)" : "rgba(12, 92, 112, 0.68)"
    ctx.lineWidth = Math.max(1.6, (isPortrait ? 2.6 : 1.8) * proj.scale)
    ctx.setLineDash([5 * proj.scale, 4.5 * proj.scale])
    ctx.beginPath()
    ctx.arc(jx, jy, ringR, 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.restore()

    if (jack.id !== "cap-in") {
      ctx.save()
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.fillStyle = "#0f151d"
      ctx.font = monoWeightFontStr(preset, 700, (isPortrait ? 21 : 17.5) * proj.scale)
      drawTrackedText(
        ctx,
        "PATCH",
        jx,
        proj.y(jack.center.y - (isPortrait ? 0.49 : 0.3)),
        0.85 * proj.scale,
        proj.w(0.88),
        proj.aspectCompX
      )
      ctx.restore()
    }
  }
}

const drawModuleJacks = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  state: PanelAtlasState,
  preset: ChassisFontPreset,
  isPortrait: boolean,
  jackIds: readonly RackLayoutSpec["jacks"][number]["id"][]
): void => {
  for (const jack of state.layout.jacks) {
    if (jackIds.includes(jack.id)) {
      drawSingleJackLegend(ctx, proj, state, preset, isPortrait, jack)
    }
  }
}

const drawSingleModuleAtlas = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  state: PanelAtlasState,
  singleActive: boolean
): void => {
  const { layout } = state
  const preset = presetOf(state)
  const isPortrait = layout.mode === "portrait"
  const singleMod = layout.modules.find((m) => m.id === "single")
  const singleCenterX = singleMod === undefined ? 1.04 : (singleMod.rect.x0 + singleMod.rect.x1) * 0.5
  const mode = singleModeOf(state.singleBias)

  const spanWorldX0 = Math.min(
    layout.biasSafeButton.rect.x0,
    layout.biasBoldButton.rect.x0,
    layout.rerollSingleButton.rect.x0
  )

  const spanWorldX1 = Math.max(
    layout.biasSafeButton.rect.x1,
    layout.biasBoldButton.rect.x1,
    layout.rerollSingleButton.rect.x1
  )

  const modeWorldCenterX = (spanWorldX0 + spanWorldX1) * 0.5
  const modeX = proj.x(isPortrait ? singleCenterX : modeWorldCenterX)
  const modeY = proj.y(isPortrait ? -0.1 : -4.03)

  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = "#0b0f14"
  ctx.font = monoWeightFontStr(preset, 700, (isPortrait ? 24 : 20) * proj.scale)
  drawTrackedText(ctx, "MODE", modeX, modeY, 1.1 * proj.scale, proj.w(1.3), proj.aspectCompX)

  if (!isPortrait) {
    const bx0 = Math.round(proj.x(spanWorldX0 + 0.04)) + 0.5
    const bx1 = Math.round(proj.x(spanWorldX1 - 0.04)) + 0.5
    const labelHalfW = ctx.measureText("MODE").width * 0.5 * proj.aspectCompX + 16 * proj.scale
    const leftInner = Math.max(bx0 + 6, modeX - labelHalfW)
    const rightInner = Math.min(bx1 - 6, modeX + labelHalfW)
    const by = Math.round(modeY) + 0.5
    const dropY = Math.round(proj.y(layout.biasSafeButton.rect.y1 + 0.085)) + 0.5

    ctx.save()
    ctx.strokeStyle = "rgba(255, 255, 255, 0.34)"
    ctx.lineWidth = Math.max(1, 1.1 * proj.scale)
    ctx.beginPath()
    ctx.moveTo(bx0, dropY + 1)
    ctx.lineTo(bx0, by + 1)
    ctx.lineTo(leftInner, by + 1)
    ctx.moveTo(rightInner, by + 1)
    ctx.lineTo(bx1, by + 1)
    ctx.lineTo(bx1, dropY + 1)
    ctx.stroke()

    ctx.strokeStyle = "rgba(14, 18, 24, 0.78)"
    ctx.lineWidth = Math.max(1.2, 1.45 * proj.scale)
    ctx.beginPath()
    ctx.moveTo(bx0, dropY)
    ctx.lineTo(bx0, by)
    ctx.lineTo(leftInner, by)
    ctx.moveTo(rightInner, by)
    ctx.lineTo(bx1, by)
    ctx.lineTo(bx1, dropY)
    ctx.stroke()
    ctx.restore()
  }

  const drawModeBtn = (rect: Rect2D, label: string, lit: boolean) => {
    const tone = biasStyle(lit, singleActive)
    drawHardwareButton(ctx, proj, preset, rect, {
      label,
      active: lit && singleActive,
      fillTop: tone.fillTop,
      fillBottom: tone.fillBottom,
      textColor: tone.text,
      accent: "emerald",
      fontPx: isPortrait ? 21 : 24,
    })
  }

  drawModeBtn(layout.biasSafeButton.rect, "STEP", mode === "step")
  drawModeBtn(layout.biasBoldButton.rect, "FIRST", mode === "first")
  drawModeBtn(layout.rerollSingleButton.rect, "RANDOM", mode === "random")
}

const drawLimitModuleAtlas = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  state: PanelAtlasState,
  capActive: boolean
): void => {
  const { layout } = state
  const preset = presetOf(state)
  const isPortrait = layout.mode === "portrait"
  const [limitKnob] = layout.knobs

  if (limitKnob === undefined) {
    return
  }

  const spec = programSpecs[state.programId]
  const span = Math.max(1, spec.maxLimit - spec.minLimit)
  const ratio = Math.max(0, Math.min(1, (state.budgetLimit - spec.minLimit) / span))
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = "#0b0f14"
  ctx.font = monoWeightFontStr(preset, 700, (isPortrait ? 25 : 21.5) * proj.scale)
  drawTrackedText(
    ctx,
    "LIMIT",
    proj.x(limitKnob.center.x),
    proj.y(limitKnob.center.y + (isPortrait ? 0.74 : 0.54)),
    0.9 * proj.scale,
    proj.w(isPortrait ? 1.15 : 1.12),
    proj.aspectCompX
  )
  drawKnobScale(ctx, proj, limitKnob.center.x, limitKnob.center.y, limitKnob.radius, ratio, "crimson", !capActive)

  const rw = (isPortrait ? 128 : 114) * proj.scale
  const rh = (isPortrait ? 50 : 44) * proj.scale
  const cx = proj.x(limitKnob.center.x)
  const cy = proj.y(limitKnob.readoutY)
  const rx = cx - rw * 0.5
  const ry = cy - rh * 0.5
  const digitFont = monoFontStr(preset, (isPortrait ? 30 : 27) * proj.scale, true)

  const frame = beginVfdWindow(ctx, {
    x: rx,
    y: ry,
    w: rw,
    h: rh,
    radius: 6.5 * proj.scale,
    scale: proj.scale,
    active: capActive,
    tone: "amber",
    ghostText: "8888",
    ghostFont: digitFont,
    ghostX: cx,
    ghostY: cy + 1 * proj.scale,
  })

  let limitReadout = `${state.budgetLimit}⚡`

  if (state.programId === "race") {
    limitReadout = `$${state.budgetLimit}`
  } else if (state.programId === "odds") {
    limitReadout = `${state.budgetLimit}HP`
  } else if (state.programId === "color") {
    limitReadout = `${state.budgetLimit}pt`
  }

  drawVfdGlowText(ctx, limitReadout, cx, cy + 1 * proj.scale, {
    font: digitFont,
    color: capActive ? frame.pal.digitColor : frame.pal.idleDigitColor,
    glowColor: capActive ? frame.pal.glowColor : undefined,
    glowBlur: capActive ? 11.5 * proj.scale : 0,
    maxWidth: frame.iw - 8 * proj.scale,
  })
  finishVfdWindow(ctx, frame)
}

const ModuleTitleSpecs: Readonly<
  Record<"cap" | "branch" | "mc" | "single", { readonly top: string; readonly portraitTop: string }>
> = {
  cap: { top: "BUDGET CAP", portraitTop: "CAP" },
  branch: { top: "BRANCH ALL", portraitTop: "BRANCH" },
  mc: { top: "MONTE CARLO", portraitTop: "MONTE" },
  single: { top: "SINGLE RUN", portraitTop: "SINGLE" },
}

const drawModulePlate = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  mod: RackLayoutSpec["modules"][number],
  bypassed: boolean
): void => {
  const x0 = proj.x(mod.rect.x0)
  const y0 = proj.y(mod.rect.y1)
  const w = proj.w(mod.rect.x1 - mod.rect.x0)
  const h = proj.h(mod.rect.y1 - mod.rect.y0)

  const grad = ctx.createLinearGradient(0, y0, 0, y0 + h)
  grad.addColorStop(0, bypassed ? "#bfc5cc" : "#d6dbe1")
  grad.addColorStop(0.55, bypassed ? "#abb2ba" : "#bcc2ca")
  grad.addColorStop(1, bypassed ? "#989fa8" : "#a5acb5")
  ctx.fillStyle = grad
  ctx.fillRect(x0, y0, w, h)

  ctx.strokeStyle = "rgba(255, 255, 255, 0.45)"
  ctx.lineWidth = 2 * proj.scale
  ctx.beginPath()
  ctx.moveTo(x0 + 2, y0 + 2)
  ctx.lineTo(x0 + w - 2, y0 + 2)
  ctx.stroke()
}

const drawModuleTitle = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  preset: ChassisFontPreset,
  mod: RackLayoutSpec["modules"][number],
  id: "cap" | "branch" | "mc" | "single",
  isPortrait: boolean
): void => {
  const titleYTop = isPortrait ? 0.64 : -3.57
  const item = ModuleTitleSpecs[id]
  const cx = (mod.rect.x0 + mod.rect.x1) * 0.5
  const maxW = proj.w(mod.rect.x1 - mod.rect.x0) - (isPortrait ? 8 : 48) * proj.scale
  ctx.textAlign = isPortrait ? "center" : "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = "#0b0f14"
  ctx.font = headingFontStr(preset, 700, (isPortrait ? 29 : 30.5) * proj.scale)
  drawTrackedText(
    ctx,
    isPortrait ? item.portraitTop : item.top,
    proj.x(isPortrait ? cx : mod.rect.x0 + 0.2),
    proj.y(titleYTop),
    (isPortrait ? 0.9 : 1.05) * proj.scale,
    maxW,
    proj.aspectCompX
  )
}

const drawPipelineStrip = (ctx: CanvasRenderingContext2D, proj: AtlasProjector, state: PanelAtlasState): void => {
  const { layout } = state
  const preset = presetOf(state)
  const r = layout.pipelineRect
  const x0 = proj.x(r.x0)
  const y0 = proj.y(r.y1)
  const w = proj.w(r.x1 - r.x0)
  const h = proj.h(r.y1 - r.y0)
  const resolved = resolvePatch(state.wiring)
  const isPatched = resolved.status === "patched"

  const expr = handlerExpression({
    wiring: state.wiring,
    programId: state.programId,
    budgetLimit: state.budgetLimit,
    samples: state.samples,
    branchMode: state.branchMode,
    singleBias: singleModeOf(state.singleBias),
    stepDepth: stepDepthOf(state),
    traceScope: state.traceScope !== false,
  })

  const frame = beginVfdWindow(ctx, {
    x: x0 + 2 * proj.scale,
    y: y0 + 2 * proj.scale,
    w: w - 4 * proj.scale,
    h: h - 4 * proj.scale,
    radius: 5.5 * proj.scale,
    scale: proj.scale,
    active: isPatched,
    tone: isPatched ? "mint" : "amber",
    dotMatrix: true,
  })

  if (layout.mode === "portrait") {
    const padX = Math.max(24, 28 * proj.scale)
    ctx.save()
    drawRoundedRect(ctx, frame.ix, frame.iy, frame.iw, frame.ih, frame.ir)
    ctx.clip()
    drawVfdGlowText(ctx, expr, frame.ix + padX, frame.iy + frame.ih * 0.52, {
      font: monoFontStr(preset, 24 * proj.scale, true),
      color: isPatched ? "#8efee8" : "#ffd078",
      glowColor: isPatched ? "rgba(72, 244, 202, 0.65)" : "rgba(255, 184, 72, 0.55)",
      glowBlur: 7 * proj.scale,
      align: "left",
      maxWidth: frame.iw - padX * 2,
    })
    ctx.restore()
    finishVfdWindow(ctx, frame)

    return
  }

  ctx.save()
  drawRoundedRect(ctx, frame.ix, frame.iy, frame.iw, frame.ih, frame.ir)
  ctx.clip()

  const badgeX = frame.ix + 10
  const badgeW = 106
  const badgeH = Math.max(24, frame.ih - 12)
  const badgeY = frame.iy + (frame.ih - badgeH) * 0.5
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 3.5)
  ctx.fillStyle = isPatched ? "rgba(68, 236, 194, 0.14)" : "rgba(255, 178, 72, 0.16)"
  ctx.fill()
  ctx.strokeStyle = isPatched ? "rgba(88, 244, 206, 0.38)" : "rgba(255, 192, 92, 0.4)"
  ctx.lineWidth = 1.3
  ctx.stroke()

  drawVfdGlowText(ctx, "PIPELINE", badgeX + badgeW * 0.5, frame.iy + frame.ih * 0.52, {
    font: monoFontStr(preset, 18, true),
    color: isPatched ? "#9cf2e2" : "#fad48a",
    maxWidth: badgeW - 8,
  })

  const summary = plainPatchSummary(state)
  const summaryFont = headingFontStr(preset, 600, 22.5)
  ctx.font = summaryFont
  const summaryW = Math.min(445, ctx.measureText(summary).width + 24)
  const exprStart = badgeX + badgeW + 14
  const exprMaxW = Math.max(240, frame.ix + frame.iw - exprStart - summaryW - 22)

  drawVfdGlowText(ctx, expr, exprStart, frame.iy + frame.ih * 0.52, {
    font: monoFontStr(preset, 23, true),
    color: isPatched ? "#98ffec" : "#ffd684",
    glowColor: isPatched ? "rgba(72, 244, 202, 0.65)" : "rgba(255, 184, 72, 0.55)",
    glowBlur: 8,
    align: "left",
    maxWidth: exprMaxW,
  })

  drawVfdGlowText(ctx, summary, frame.ix + frame.iw - 14, frame.iy + frame.ih * 0.52, {
    font: summaryFont,
    color: isPatched ? "#cef2ea" : "#ead6ad",
    align: "right",
    maxWidth: summaryW,
  })

  ctx.restore()
  finishVfdWindow(ctx, frame)
}

export const paintCartridgeSticker = (ctx: CanvasRenderingContext2D, index: number, work: Work): void => {
  const { x, y, w, h } = cartridgeStickerCell(index)
  paintCartridgeSilkscreen(ctx, x, y, w, h, work)
}

export const paintLiveAppsPlaque = (
  ctx: CanvasRenderingContext2D,
  fontPreset: ChassisFontPreset = ChassisFontPresets.braun
): void => {
  const { x, y, w, h } = LiveAppsPlaqueCell
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  const baseGrad = ctx.createLinearGradient(x, y, x, y + h)
  baseGrad.addColorStop(0, "#9ca6b4")
  baseGrad.addColorStop(0.45, "#8b96a6")
  baseGrad.addColorStop(1, "#7c8899")
  ctx.fillStyle = baseGrad
  ctx.fillRect(x, y, w, h)

  for (let row = 0; row < h; row += 2) {
    const shade = Math.sin(row * 0.73) * 0.5 + Math.cos(row * 1.91) * 0.5
    ctx.fillStyle = shade > 0 ? "rgba(255, 255, 255, 0.055)" : "rgba(18, 24, 34, 0.065)"
    ctx.fillRect(x, y + row, w, 1.5)
  }

  const insetX = 22
  const insetY = 20
  const innerW = w - insetX * 2
  const innerH = h - insetY * 2
  ctx.strokeStyle = "rgba(16, 20, 28, 0.58)"
  ctx.lineWidth = 4
  drawRoundedRect(ctx, x + insetX, y + insetY, innerW, innerH, 8)
  ctx.stroke()

  ctx.strokeStyle = "rgba(240, 246, 255, 0.34)"
  ctx.lineWidth = 2.5
  drawRoundedRect(ctx, x + insetX + 3, y + insetY + 3, innerW - 6, innerH - 6, 6)
  ctx.stroke()

  const label = "10 LIVE APPS"
  const cx = x + w * 0.5
  const cy = y + h * 0.52
  const fontSize = Math.round(134 * fontPreset.headingScale)
  ctx.font = `700 ${fontSize}px ${fontPreset.headingFont}`
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"

  const drawTracked = (text: string, dx: number, dy: number, fillStyle: string): void => {
    const tracking = 16
    const chars = text.split("")
    const widths = chars.map((ch) => ctx.measureText(ch).width)
    const total = widths.reduce((sum, width) => sum + width, 0) + tracking * Math.max(0, chars.length - 1)
    let cursor = cx - total * 0.5 + dx
    ctx.fillStyle = fillStyle

    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i]
      const cw = widths[i] ?? 0

      if (ch !== undefined) {
        ctx.fillText(ch, cursor + cw * 0.5, cy + dy)
      }

      cursor += cw + tracking
    }
  }

  drawTracked(label, 0, 4, "rgba(235, 244, 255, 0.36)")
  drawTracked(label, 0, -2, "rgba(8, 11, 16, 0.92)")
  drawTracked(label, 0, 0, "#12161d")

  ctx.restore()
}

export type AtlasWidgetId =
  | "header"
  | "code"
  | "cap"
  | "branch"
  | "mc"
  | "single"
  | "pipeline"
  | "cartridgeSlot"
  | "toggleLegends"

export interface AtlasPixelRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

const RegionPadWorld = 0.025

const moduleRectOf = (layout: RackLayoutSpec, id: RackLayoutSpec["modules"][number]["id"]): Rect2D | null =>
  layout.modules.find((m) => m.id === id)?.rect ?? null

const knobRectOf = (layout: RackLayoutSpec, index: number): Rect2D | null => {
  const knob = layout.knobs[index]

  if (knob === undefined) {
    return null
  }

  const reach = knob.radius * 1.6

  return {
    x0: knob.center.x - reach,
    y0: Math.min(knob.center.y - reach, knob.readoutY - 0.2),
    x1: knob.center.x + reach,
    y1: knob.center.y + reach + 0.3,
  }
}

const toggleLegendsWorldRect = (layout: RackLayoutSpec): Rect2D => {
  const trace = layout.traceScopeButton.rect
  const legendY = layout.audioSwitchCenter.y + 0.29

  return {
    x0: Math.min(layout.audioSwitchCenter.x - 0.5, trace.x0),
    y0: legendY - 0.16,
    x1: Math.max(layout.audioSwitchCenter.x + 0.65, trace.x1),
    y1: legendY + 0.16,
  }
}

const toAtlasPixels = (rect: Rect2D, layout: RackLayoutSpec): AtlasPixelRect => {
  const proj = makeProjector(layout)
  const left = Math.max(0, Math.floor(proj.x(rect.x0 - RegionPadWorld) * AtlasPixelScale))
  const right = Math.min(layout.atlasWidth, Math.ceil(proj.x(rect.x1 + RegionPadWorld) * AtlasPixelScale))
  const top = Math.max(0, Math.floor(proj.y(rect.y1 + RegionPadWorld) * AtlasPixelScale))
  const bottom = Math.min(layout.atlasHeight, Math.ceil(proj.y(rect.y0 - RegionPadWorld) * AtlasPixelScale))

  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) }
}

const toWidgetPixels = (rect: Rect2D, layout: RackLayoutSpec): AtlasPixelRect => {
  const proj = makeProjector(layout)
  const left = Math.max(0, Math.floor(proj.x(rect.x0) * AtlasPixelScale) - 2)
  const right = Math.min(layout.atlasWidth, Math.ceil(proj.x(rect.x1) * AtlasPixelScale) + 2)
  const top = Math.max(0, Math.floor(proj.y(rect.y1) * AtlasPixelScale) - 2)
  const bottom = Math.min(layout.atlasHeight, Math.ceil(proj.y(rect.y0) * AtlasPixelScale) + 2)

  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) }
}

const rectsOverlap = (a: AtlasPixelRect, b: AtlasPixelRect): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

const widgetWorldRect = (layout: RackLayoutSpec, widget: AtlasWidgetId): Rect2D | null => {
  if (widget === "header") {
    return layout.headerRect
  }

  if (widget === "pipeline") {
    return layout.pipelineRect
  }

  if (widget === "cartridgeSlot") {
    return layout.cartridgeSlot.bayRect
  }

  if (widget === "toggleLegends") {
    return toggleLegendsWorldRect(layout)
  }

  return moduleRectOf(layout, widget)
}

const AllAtlasWidgets: readonly AtlasWidgetId[] = [
  "header",
  "code",
  "cap",
  "branch",
  "mc",
  "single",
  "pipeline",
  "cartridgeSlot",
  "toggleLegends",
]

export const panelAtlasWidgetsForRects = (
  layout: RackLayoutSpec,
  rects: readonly AtlasPixelRect[]
): readonly AtlasWidgetId[] => {
  const hit: AtlasWidgetId[] = []

  for (const widget of AllAtlasWidgets) {
    const world = widgetWorldRect(layout, widget)

    if (world === null) {
      continue
    }

    const px = toWidgetPixels(world, layout)

    if (rects.some((r) => rectsOverlap(r, px))) {
      hit.push(widget)
    }
  }

  return hit
}

const paintModuleWidgets = (
  ctx: CanvasRenderingContext2D,
  proj: AtlasProjector,
  state: PanelAtlasState,
  shouldPaint: (id: AtlasWidgetId) => boolean
): void => {
  const layout = state.layout ?? LandscapeLayout
  const preset = presetOf(state)
  const isPortrait = layout.mode === "portrait"
  const resolved = resolvePatch(state.wiring)
  const capActive = resolved.status === "patched" && resolved.middleware === "budgetCap"
  const branchActive = resolved.status === "patched" && resolved.handler === "branchAll"
  const mcActive = resolved.status === "patched" && resolved.handler === "monteCarlo"
  const singleActive = resolved.status === "patched" && resolved.handler === "singleRun"

  for (const mod of layout.modules) {
    if (!shouldPaint(mod.id)) {
      continue
    }

    drawModulePlate(ctx, proj, mod, mod.id === "cap" && !capActive)

    if (mod.id === "code") {
      drawCodeModuleAtlas(ctx, proj, state)
      drawModuleJacks(ctx, proj, state, preset, isPortrait, ["code-out"])
    } else if (mod.id === "cap") {
      drawModuleTitle(ctx, proj, preset, mod, "cap", isPortrait)
      drawLimitModuleAtlas(ctx, proj, state, capActive)
      drawModuleJacks(ctx, proj, state, preset, isPortrait, ["cap-in", "cap-thru"])
    } else if (mod.id === "branch") {
      drawModuleTitle(ctx, proj, preset, mod, "branch", isPortrait)
      drawBranchModuleAtlas(ctx, proj, state, branchActive)
      drawModuleJacks(ctx, proj, state, preset, isPortrait, ["branch-in"])
    } else if (mod.id === "mc") {
      drawModuleTitle(ctx, proj, preset, mod, "mc", isPortrait)
      drawSamplesModuleAtlas(ctx, proj, state, mcActive)
      drawModuleJacks(ctx, proj, state, preset, isPortrait, ["mc-in"])
    } else {
      drawModuleTitle(ctx, proj, preset, mod, "single", isPortrait)
      drawSingleModuleAtlas(ctx, proj, state, singleActive)
      drawModuleJacks(ctx, proj, state, preset, isPortrait, ["single-in"])
    }
  }
}

const paintAtlasWidgets = (
  ctx: CanvasRenderingContext2D,
  state: PanelAtlasState,
  widgets: ReadonlySet<AtlasWidgetId> | null,
  dirtyRects: readonly AtlasPixelRect[] | null
): void => {
  const layout = state.layout ?? LandscapeLayout
  const proj = makeProjector(layout)
  const shouldPaint = (id: AtlasWidgetId): boolean => widgets === null || widgets.has(id)

  ctx.save()
  ctx.scale(AtlasPixelScale, AtlasPixelScale)
  ctx.fillStyle = "#12151a"

  if (dirtyRects === null) {
    ctx.fillRect(0, 0, layout.atlasWidth / AtlasPixelScale, layout.atlasHeight / AtlasPixelScale)
  } else {
    for (const r of dirtyRects) {
      ctx.fillRect(
        r.x / AtlasPixelScale - 1,
        r.y / AtlasPixelScale - 1,
        r.w / AtlasPixelScale + 2,
        r.h / AtlasPixelScale + 2
      )
    }
  }

  if (shouldPaint("header")) {
    drawHeaderSilkscreen(ctx, proj, state)
  }

  paintModuleWidgets(ctx, proj, state, shouldPaint)

  if (shouldPaint("pipeline")) {
    drawPipelineStrip(ctx, proj, state)
  }

  if (shouldPaint("cartridgeSlot")) {
    drawCartridgeSlotPlate(ctx, proj, state)
  }

  if (shouldPaint("toggleLegends")) {
    drawToggleLegends(ctx, proj, state)
  }

  ctx.restore()
}

export const paintPanelAtlas = (ctx: CanvasRenderingContext2D, state: PanelAtlasState): void => {
  paintAtlasWidgets(ctx, state, null, null)
}

const forkCountOf = (state: PanelAtlasState): number => state.run?.result.forks ?? -1

const changedWorldRegions = (prev: PanelAtlasState, next: PanelAtlasState): readonly (Rect2D | null)[] => {
  const { layout } = next
  const regions: (Rect2D | null)[] = []
  const wiringChanged = prev.wiring.orange !== next.wiring.orange || prev.wiring.cyan !== next.wiring.cyan

  if (wiringChanged) {
    regions.push(
      ...layout.modules.map((m) => m.rect),
      knobRectOf(layout, 0),
      knobRectOf(layout, 1),
      layout.pipelineRect
    )
  }

  if (prev.programId !== next.programId) {
    regions.push(moduleRectOf(layout, "code"), moduleRectOf(layout, "cap"), knobRectOf(layout, 0), layout.pipelineRect)
  }

  if (prev.budgetLimit !== next.budgetLimit) {
    regions.push(moduleRectOf(layout, "cap"), knobRectOf(layout, 0), layout.pipelineRect)
  }

  if (prev.samples !== next.samples) {
    regions.push(moduleRectOf(layout, "mc"), knobRectOf(layout, 1), layout.pipelineRect)
  }

  if (prev.branchMode !== next.branchMode) {
    regions.push(moduleRectOf(layout, "branch"), layout.pipelineRect)
  }

  if (prev.singleBias !== next.singleBias) {
    regions.push(moduleRectOf(layout, "single"), layout.pipelineRect)
  }

  if (stepDepthOf(prev) !== stepDepthOf(next)) {
    regions.push(layout.pipelineRect)
  }

  if ((prev.traceScope !== false) !== (next.traceScope !== false)) {
    regions.push(layout.traceScopeButton.rect, layout.pipelineRect)
  }

  if (prev.audioEnabled !== next.audioEnabled) {
    const audioBox: Rect2D = {
      x0: layout.audioSwitchCenter.x - 0.72,
      y0: layout.audioSwitchCenter.y - 0.34,
      x1: layout.audioSwitchCenter.x + 0.92,
      y1: layout.audioSwitchCenter.y + 0.34,
    }

    regions.push(layout.audioButtonRect ?? audioBox)
  }

  if (prev.guideOpen !== next.guideOpen || prev.mobileCodeOpen !== next.mobileCodeOpen) {
    regions.push(layout.headerRect)
  }

  const prevSlotWork = prev.launchingCartridge ?? prev.hoveredCartridge
  const nextSlotWork = next.launchingCartridge ?? next.hoveredCartridge

  if (prevSlotWork !== nextSlotWork || (prev.launchingCartridge === null) !== (next.launchingCartridge === null)) {
    regions.push(layout.cartridgeSlot.bayRect)
  }

  if (forkCountOf(prev) !== forkCountOf(next)) {
    regions.push(moduleRectOf(layout, "branch"))
  }

  return regions
}

const unionRect = (a: AtlasPixelRect, b: AtlasPixelRect): AtlasPixelRect => {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)

  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

const shouldMerge = (a: AtlasPixelRect, b: AtlasPixelRect): boolean => {
  const u = unionRect(a, b)

  return u.w * u.h <= (a.w * a.h + b.w * b.h) * 1.15
}

const mergeRects = (rects: readonly AtlasPixelRect[]): readonly AtlasPixelRect[] => {
  const pending = rects.filter((r) => r.w > 0 && r.h > 0)
  let merged = true

  while (merged) {
    merged = false

    for (let i = 0; i < pending.length && !merged; i += 1) {
      for (let j = i + 1; j < pending.length && !merged; j += 1) {
        const a = pending[i]
        const b = pending[j]

        if (a !== undefined && b !== undefined && shouldMerge(a, b)) {
          pending[i] = unionRect(a, b)
          pending.splice(j, 1)
          merged = true
        }
      }
    }
  }

  return pending
}

export const panelAtlasDirtyRects = (
  prev: PanelAtlasState | null,
  next: PanelAtlasState
): readonly AtlasPixelRect[] | null => {
  if (prev === null || prev.layout !== next.layout || presetOf(prev).id !== presetOf(next).id) {
    return null
  }

  const pixelRects: AtlasPixelRect[] = []

  for (const region of changedWorldRegions(prev, next)) {
    if (region !== null) {
      pixelRects.push(toAtlasPixels(region, next.layout))
    }
  }

  return mergeRects(pixelRects)
}

export const paintPanelAtlasRegions = (
  ctx: CanvasRenderingContext2D,
  state: PanelAtlasState,
  rects: readonly AtlasPixelRect[]
): void => {
  if (rects.length === 0) {
    return
  }

  const layout = state.layout ?? LandscapeLayout

  for (const r of rects) {
    const singleRect: readonly AtlasPixelRect[] = [r]
    const widgets = new Set(panelAtlasWidgetsForRects(layout, singleRect))

    if (widgets.size === 0) {
      continue
    }

    ctx.save()
    ctx.beginPath()
    ctx.rect(r.x, r.y, r.w, r.h)
    ctx.clip()
    paintAtlasWidgets(ctx, state, widgets, singleRect)
    ctx.restore()
  }
}
