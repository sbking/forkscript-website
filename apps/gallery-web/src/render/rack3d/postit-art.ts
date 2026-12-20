export const PostitNoteCount = 4

export const PostitStockRgb: readonly (readonly [number, number, number])[] = [
  [0.969, 0.89, 0.443],
  [0.965, 0.682, 0.769],
  [0.682, 0.91, 0.722],
  [0.62, 0.831, 0.933],
]

export interface PostitHitZone {
  readonly id: string
  readonly label: string
  readonly u0: number
  readonly v0: number
  readonly u1: number
  readonly v1: number
  readonly kind: "copy-npm" | "copy-cargo" | "link" | "peel"
  readonly href?: string
}

export interface SharpiePostitOptions {
  readonly copiedTarget?: "npm" | "cargo" | null
  readonly peelHover?: boolean
  readonly showPeelCorner?: boolean
  readonly paperPixels?: ImageData | undefined
}

interface PaperPalette {
  readonly topRgb: readonly [number, number, number]
  readonly midRgb: readonly [number, number, number]
  readonly bottomRgb: readonly [number, number, number]
  readonly dyeShift: readonly [number, number, number]
  readonly lightShift: readonly [number, number, number]
  readonly fiberDark: string
  readonly fiberMid: string
  readonly fiberLight: string
  readonly pulpFleck: string
  readonly edgeShade: string
  readonly cutLight: string
  readonly cutDark: string
}

interface InkStyle {
  readonly dye: string
  readonly surface: string
  readonly bleed: string
  readonly streak: string
}

interface NoteInkSet {
  readonly primary: InkStyle
  readonly secondary: InkStyle
  readonly accentA: InkStyle
  readonly accentB: InkStyle
  readonly accentC: InkStyle
  readonly highlighterA: string
  readonly copiedFill: string
}

interface MarkerTextOptions {
  readonly font: string
  readonly ink: InkStyle
  readonly align?: CanvasTextAlign
  readonly tiltRad?: number
  readonly maxWidth?: number
  readonly wobble?: number
  readonly scaleY?: number
}

interface Point2D {
  readonly x: number
  readonly y: number
}

interface FeltStrokeOptions {
  readonly width: number
  readonly ink: InkStyle
  readonly rng: () => number
  readonly taperStart?: number
  readonly taperEnd?: number
  readonly jitter?: number
  readonly poolStart?: boolean
  readonly poolEnd?: boolean
}

const HeadingFont = '"Permanent Marker", "Marker Felt", "Chalkboard SE", cursive'

const HandFont = '"Caveat", "Bradley Hand", "Segoe Print", cursive'

const CodeHandFont = '"Kalam", "Caveat", "Bradley Hand", cursive'

const makeInkStyle = (
  dye: string,
  surface: string,
  bleed: string,
  streakRgb: string,
  streakAlpha: number
): InkStyle => ({
  dye,
  surface,
  bleed,
  streak: `rgba(${streakRgb}, ${streakAlpha})`,
})

const CanaryStreakRgb = "247, 227, 113"

const PinkStreakRgb = "246, 174, 196"

const MintStreakRgb = "174, 232, 184"

const BlueStreakRgb = "158, 212, 238"

const NoteInks: readonly NoteInkSet[] = [
  {
    primary: makeInkStyle("#090b0f", "#12151c", "rgba(20, 18, 12, 0.27)", CanaryStreakRgb, 0.16),
    secondary: makeInkStyle(
      "rgba(28, 34, 44, 0.78)",
      "rgba(38, 45, 56, 0.8)",
      "rgba(32, 36, 44, 0.12)",
      CanaryStreakRgb,
      0.1
    ),
    accentA: makeInkStyle("#0c2e6e", "#134399", "rgba(18, 58, 136, 0.22)", CanaryStreakRgb, 0.14),
    accentB: makeInkStyle("#8c160f", "#b52319", "rgba(164, 30, 22, 0.21)", CanaryStreakRgb, 0.13),
    accentC: makeInkStyle("#0c4f29", "#13733c", "rgba(18, 104, 54, 0.22)", CanaryStreakRgb, 0.14),
    highlighterA: "rgba(24, 162, 82, 0.15)",
    copiedFill: "rgba(22, 154, 78, 0.18)",
  },
  {
    primary: makeInkStyle("#0d0a12", "#17131e", "rgba(30, 14, 24, 0.28)", PinkStreakRgb, 0.18),
    secondary: makeInkStyle(
      "rgba(38, 28, 46, 0.8)",
      "rgba(48, 36, 58, 0.83)",
      "rgba(48, 24, 44, 0.13)",
      PinkStreakRgb,
      0.11
    ),
    accentA: makeInkStyle("#102466", "#19368c", "rgba(20, 42, 122, 0.23)", PinkStreakRgb, 0.16),
    accentB: makeInkStyle("#5c0d38", "#7a144b", "rgba(104, 18, 66, 0.22)", PinkStreakRgb, 0.15),
    accentC: makeInkStyle("#09433d", "#0f5c54", "rgba(12, 82, 74, 0.22)", PinkStreakRgb, 0.15),
    highlighterA: "rgba(38, 56, 168, 0.11)",
    copiedFill: "rgba(15, 92, 84, 0.18)",
  },
  {
    primary: makeInkStyle("#08100c", "#101c16", "rgba(12, 28, 18, 0.28)", MintStreakRgb, 0.18),
    secondary: makeInkStyle(
      "rgba(22, 44, 32, 0.8)",
      "rgba(30, 56, 42, 0.83)",
      "rgba(18, 42, 28, 0.13)",
      MintStreakRgb,
      0.11
    ),
    accentA: makeInkStyle("#0c2b66", "#143f91", "rgba(16, 48, 118, 0.23)", MintStreakRgb, 0.16),
    accentB: makeInkStyle("#8c1812", "#b3241c", "rgba(156, 30, 22, 0.22)", MintStreakRgb, 0.15),
    accentC: makeInkStyle("#0a4a2a", "#10683c", "rgba(14, 92, 52, 0.22)", MintStreakRgb, 0.15),
    highlighterA: "rgba(22, 118, 72, 0.12)",
    copiedFill: "rgba(16, 104, 60, 0.18)",
  },
  {
    primary: makeInkStyle("#080c12", "#101720", "rgba(10, 22, 34, 0.28)", BlueStreakRgb, 0.18),
    secondary: makeInkStyle(
      "rgba(20, 34, 48, 0.8)",
      "rgba(28, 44, 62, 0.83)",
      "rgba(18, 36, 52, 0.13)",
      BlueStreakRgb,
      0.11
    ),
    accentA: makeInkStyle("#0b245c", "#123682", "rgba(14, 46, 114, 0.23)", BlueStreakRgb, 0.16),
    accentB: makeInkStyle("#841712", "#a8241a", "rgba(148, 30, 22, 0.22)", BlueStreakRgb, 0.15),
    accentC: makeInkStyle("#084528", "#0e6139", "rgba(12, 86, 50, 0.22)", BlueStreakRgb, 0.15),
    highlighterA: "rgba(28, 102, 188, 0.11)",
    copiedFill: "rgba(14, 97, 57, 0.18)",
  },
]

const PaperPalettes: readonly PaperPalette[] = [
  {
    topRgb: [250, 232, 122],
    midRgb: [247, 227, 113],
    bottomRgb: [244, 223, 105],
    dyeShift: [-7, -10, -16],
    lightShift: [6, 9, 15],
    fiberDark: "rgba(164, 124, 22, 0.095)",
    fiberMid: "rgba(198, 156, 34, 0.085)",
    fiberLight: "rgba(255, 253, 232, 0.14)",
    pulpFleck: "rgba(128, 92, 18, 0.16)",
    edgeShade: "rgba(144, 106, 18, 0.07)",
    cutLight: "rgba(255, 253, 234, 0.36)",
    cutDark: "rgba(138, 100, 18, 0.11)",
  },
  {
    topRgb: [249, 180, 201],
    midRgb: [246, 174, 196],
    bottomRgb: [243, 168, 191],
    dyeShift: [-6, -13, -10],
    lightShift: [6, 12, 10],
    fiberDark: "rgba(162, 76, 108, 0.092)",
    fiberMid: "rgba(202, 112, 144, 0.082)",
    fiberLight: "rgba(255, 244, 248, 0.145)",
    pulpFleck: "rgba(132, 62, 90, 0.155)",
    edgeShade: "rgba(144, 68, 96, 0.068)",
    cutLight: "rgba(255, 242, 247, 0.36)",
    cutDark: "rgba(142, 66, 94, 0.105)",
  },
  {
    topRgb: [181, 235, 190],
    midRgb: [174, 232, 184],
    bottomRgb: [168, 227, 178],
    dyeShift: [-12, -7, -11],
    lightShift: [12, 7, 10],
    fiberDark: "rgba(44, 118, 66, 0.095)",
    fiberMid: "rgba(78, 156, 98, 0.085)",
    fiberLight: "rgba(242, 255, 245, 0.15)",
    pulpFleck: "rgba(42, 98, 58, 0.15)",
    edgeShade: "rgba(42, 108, 62, 0.07)",
    cutLight: "rgba(240, 255, 244, 0.36)",
    cutDark: "rgba(42, 104, 58, 0.11)",
  },
  {
    topRgb: [164, 216, 241],
    midRgb: [158, 212, 238],
    bottomRgb: [152, 208, 235],
    dyeShift: [-12, -8, -6],
    lightShift: [12, 8, 6],
    fiberDark: "rgba(54, 114, 152, 0.095)",
    fiberMid: "rgba(86, 154, 196, 0.085)",
    fiberLight: "rgba(240, 251, 255, 0.15)",
    pulpFleck: "rgba(50, 96, 128, 0.15)",
    edgeShade: "rgba(48, 102, 138, 0.07)",
    cutLight: "rgba(238, 250, 255, 0.36)",
    cutDark: "rgba(48, 100, 136, 0.11)",
  },
]

const PeelZone: PostitHitZone = {
  id: "peel",
  label: "Peel to next note",
  u0: 0.64,
  v0: 0.815,
  u1: 0.99,
  v1: 0.99,
  kind: "peel",
}

const NoteHitZones: readonly (readonly PostitHitZone[])[] = [
  [
    {
      id: "copy-npm",
      label: "Copy npm install forkscript@alpha",
      u0: 0.05,
      v0: 0.305,
      u1: 0.93,
      v1: 0.535,
      kind: "copy-npm",
    },
    {
      id: "copy-cargo",
      label: 'Copy forkscript = "0.2.0-alpha.1"',
      u0: 0.05,
      v0: 0.595,
      u1: 0.93,
      v1: 0.795,
      kind: "copy-cargo",
    },
    PeelZone,
  ],
  [
    {
      id: "link-github",
      label: "GitHub",
      u0: 0.06,
      v0: 0.5,
      u1: 0.92,
      v1: 0.598,
      kind: "link",
      href: "https://github.com/sbking/forkscript",
    },
    {
      id: "link-npm",
      label: "npm",
      u0: 0.06,
      v0: 0.604,
      u1: 0.76,
      v1: 0.702,
      kind: "link",
      href: "https://www.npmjs.com/package/forkscript",
    },
    {
      id: "link-crates",
      label: "crates.io",
      u0: 0.06,
      v0: 0.708,
      u1: 0.78,
      v1: 0.806,
      kind: "link",
      href: "https://crates.io/crates/forkscript",
    },
    PeelZone,
  ],
  [
    {
      id: "link-support-matrix",
      label: "Support matrix",
      u0: 0.06,
      v0: 0.71,
      u1: 0.78,
      v1: 0.81,
      kind: "link",
      href: "https://github.com/sbking/forkscript/blob/main/interpreter-support.md",
    },
    PeelZone,
  ],
  [
    {
      id: "link-psychoscript",
      label: "PsychoScript",
      u0: 0.07,
      v0: 0.41,
      u1: 0.72,
      v1: 0.54,
      kind: "link",
      href: "https://github.com/anomalyco/psychoscript",
    },
    PeelZone,
  ],
]

const normalizedNoteIndex = (noteIndex: number): number => {
  const safe = Math.trunc(Number.isFinite(noteIndex) ? noteIndex : 0)

  return ((safe % PostitNoteCount) + PostitNoteCount) % PostitNoteCount
}

export const getPostitHitZones = (noteIndex: number): readonly PostitHitZone[] =>
  NoteHitZones[normalizedNoteIndex(noteIndex)] ?? NoteHitZones[0] ?? []

const makeSeededRng = (seedInput: number): (() => number) => {
  let state = Math.abs(Math.trunc(seedInput)) % 4_294_967_296

  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296

    return state / 4_294_967_296
  }
}

const catmullRomPoint = (p0: Point2D, p1: Point2D, p2: Point2D, p3: Point2D, t: number): Point2D => {
  const t2 = t * t
  const t3 = t2 * t

  const x =
    0.5 *
    (2 * p1.x +
      (-p0.x + p2.x) * t +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3)

  const y =
    0.5 *
    (2 * p1.y +
      (-p0.y + p2.y) * t +
      (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
      (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)

  return { x, y }
}

const sampleSpline = (pts: readonly Point2D[], subdivisions: number, jitter: number, rng: () => number): Point2D[] => {
  const [first] = pts

  if (first === undefined || pts.length < 2) {
    return first === undefined ? [] : [first]
  }

  const out: Point2D[] = []
  const count = pts.length

  for (let i = 0; i < count - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)] ?? first
    const p1 = pts[i] ?? first
    const p2 = pts[i + 1] ?? p1
    const p3 = pts[Math.min(count - 1, i + 2)] ?? p2

    for (let s = 0; s < subdivisions; s += 1) {
      const t = s / subdivisions
      const base = catmullRomPoint(p0, p1, p2, p3, t)
      const isEdge = i === 0 && s === 0
      const amp = isEdge ? 0 : jitter
      out.push({
        x: base.x + (rng() - 0.5) * amp,
        y: base.y + (rng() - 0.5) * amp,
      })
    }
  }

  const last = pts.at(-1)

  if (last !== undefined) {
    out.push(last)
  }

  return out
}

const fillTaperedRibbon = (
  ctx: CanvasRenderingContext2D,
  sampled: readonly Point2D[],
  radii: readonly number[],
  ox: number,
  oy: number,
  radiusScale: number
): void => {
  const count = sampled.length

  if (count < 2) {
    return
  }

  const leftSide: Point2D[] = []
  const rightSide: Point2D[] = []

  for (let i = 0; i < count; i += 1) {
    const curr = sampled[i]
    const prev = sampled[Math.max(0, i - 1)]
    const next = sampled[Math.min(count - 1, i + 1)]
    const rBase = radii[i] ?? 1

    if (curr === undefined || prev === undefined || next === undefined) {
      continue
    }

    const dx = next.x - prev.x
    const dy = next.y - prev.y
    const len = Math.hypot(dx, dy)
    const nx = len > 0.0001 ? -dy / len : 0
    const ny = len > 0.0001 ? dx / len : 1
    const r = Math.max(0.45, rBase * radiusScale)

    leftSide.push({ x: curr.x + ox + nx * r, y: curr.y + oy + ny * r })
    rightSide.push({ x: curr.x + ox - nx * r, y: curr.y + oy - ny * r })
  }

  const [leftFirst] = leftSide
  const [firstPt] = sampled
  const lastPt = sampled.at(-1)

  if (leftFirst === undefined || firstPt === undefined || lastPt === undefined) {
    return
  }

  const firstR = Math.max(0.45, (radii[0] ?? 1) * radiusScale)
  const lastR = Math.max(0.45, (radii.at(-1) ?? 1) * radiusScale)

  ctx.beginPath()
  ctx.moveTo(leftFirst.x, leftFirst.y)

  for (let i = 1; i < leftSide.length; i += 1) {
    const pt = leftSide[i]

    if (pt !== undefined) {
      ctx.lineTo(pt.x, pt.y)
    }
  }

  for (let i = rightSide.length - 1; i >= 0; i -= 1) {
    const pt = rightSide[i]

    if (pt !== undefined) {
      ctx.lineTo(pt.x, pt.y)
    }
  }

  ctx.closePath()
  ctx.fill()

  ctx.beginPath()
  ctx.arc(firstPt.x + ox, firstPt.y + oy, firstR, 0, Math.PI * 2)
  ctx.fill()

  ctx.beginPath()
  ctx.arc(lastPt.x + ox, lastPt.y + oy, lastR, 0, Math.PI * 2)
  ctx.fill()
}

const strokeFeltPath = (
  ctx: CanvasRenderingContext2D,
  controlPoints: readonly Point2D[],
  options: FeltStrokeOptions
): void => {
  const sampled = sampleSpline(controlPoints, 8, options.jitter ?? options.width * 0.08, options.rng)
  const [first] = sampled
  const last = sampled.at(-1)

  if (first === undefined || last === undefined || sampled.length < 2) {
    return
  }

  const taperStart = options.taperStart ?? 0.72
  const taperEnd = options.taperEnd ?? 0.42
  const phase = options.rng() * Math.PI * 2
  const count = sampled.length
  const radii: number[] = []

  for (let i = 0; i < count; i += 1) {
    const u = i / Math.max(1, count - 1)
    const startRamp = Math.min(1, u / 0.11)
    const endRamp = Math.min(1, (1 - u) / 0.16)
    const startFactor = taperStart + (1 - taperStart) * startRamp
    const endFactor = taperEnd + (1 - taperEnd) * endRamp
    const pressure = 0.93 + 0.12 * Math.sin(u * Math.PI * 2.8 + phase)
    radii.push(Math.max(0.55, options.width * 0.5 * startFactor * endFactor * pressure))
  }

  ctx.save()

  ctx.globalCompositeOperation = "multiply"
  ctx.fillStyle = options.ink.bleed
  ctx.globalAlpha = 0.98
  fillTaperedRibbon(ctx, sampled, radii, 0.75, 0.9, 1.52)

  ctx.fillStyle = options.ink.dye
  ctx.globalAlpha = 0.68
  fillTaperedRibbon(ctx, sampled, radii, 0, 0, 1.02)

  ctx.globalCompositeOperation = "source-over"
  ctx.fillStyle = options.ink.surface
  ctx.globalAlpha = 0.8
  fillTaperedRibbon(ctx, sampled, radii, -0.15, -0.1, 0.9)

  if (options.width >= 3.6) {
    ctx.fillStyle = options.ink.streak
    ctx.globalAlpha = 0.58
    fillTaperedRibbon(ctx, sampled, radii, 0.26, -0.2, 0.24)
  }

  if (options.width >= 4.4) {
    ctx.fillStyle = options.ink.streak
    ctx.globalAlpha = 0.36
    fillTaperedRibbon(ctx, sampled, radii, -0.34, 0.28, 0.13)
  }

  if (options.poolStart !== false) {
    ctx.globalCompositeOperation = "multiply"
    ctx.fillStyle = options.ink.dye
    ctx.globalAlpha = 0.48
    ctx.beginPath()
    ctx.arc(first.x, first.y, Math.max(1.25, options.width * 0.52), 0, Math.PI * 2)
    ctx.fill()
  }

  if (options.poolEnd === true) {
    ctx.globalCompositeOperation = "multiply"
    ctx.fillStyle = options.ink.dye
    ctx.globalAlpha = 0.36
    ctx.beginPath()
    ctx.arc(last.x, last.y, Math.max(1.05, options.width * 0.38), 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()
}

const strokeFeltSegment = (
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  options: FeltStrokeOptions
): void => {
  const dist = Math.hypot(x1 - x0, y1 - y0)
  const steps = Math.max(3, Math.min(8, Math.round(dist / 56)))
  const bow = (options.rng() - 0.5) * Math.min(6.5, dist * 0.026)
  const nx = dist > 0.001 ? -(y1 - y0) / dist : 0
  const ny = dist > 0.001 ? (x1 - x0) / dist : 0
  const pts: Point2D[] = []

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const arch = Math.sin(t * Math.PI) * bow
    const wobble = i === 0 || i === steps ? 0 : (options.rng() - 0.5) * Math.min(2.4, options.width * 0.45)
    pts.push({
      x: x0 + (x1 - x0) * t + nx * (arch + wobble),
      y: y0 + (y1 - y0) * t + ny * (arch + wobble),
    })
  }

  strokeFeltPath(ctx, pts, options)
}

const drawHighlighterSwipe = (
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thickness: number,
  fillStyle: string,
  rng: () => number
): void => {
  ctx.save()
  ctx.globalCompositeOperation = "multiply"
  ctx.strokeStyle = fillStyle
  ctx.lineWidth = thickness
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  const midX = (x0 + x1) * 0.5
  const midY = (y0 + y1) * 0.5 + (rng() - 0.5) * thickness * 0.12

  ctx.beginPath()
  ctx.moveTo(x0, y0)
  ctx.quadraticCurveTo(midX, midY, x1, y1)
  ctx.stroke()

  ctx.fillStyle = fillStyle
  ctx.globalAlpha = 0.22
  ctx.beginPath()
  ctx.arc(x0, y0, thickness * 0.4, 0, Math.PI * 2)
  ctx.arc(x1, y1, thickness * 0.36, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

const drawMarkerWord = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: MarkerTextOptions
): void => {
  const { ink } = options
  const align = options.align ?? "left"
  const tilt = options.tiltRad ?? 0
  const scaleY = options.scaleY ?? 1

  ctx.save()
  ctx.translate(x, y)

  if (tilt !== 0) {
    ctx.rotate(tilt)
  }

  if (scaleY !== 1) {
    ctx.scale(1, scaleY)
  }

  ctx.font = options.font
  ctx.textAlign = align
  ctx.textBaseline = "middle"

  const paintAt = (
    dx: number,
    dy: number,
    fillStyle: string,
    alpha: number,
    composite: GlobalCompositeOperation
  ): void => {
    ctx.globalCompositeOperation = composite
    ctx.fillStyle = fillStyle
    ctx.globalAlpha = alpha

    if (options.maxWidth === undefined) {
      ctx.fillText(text, dx, dy)
    } else {
      ctx.fillText(text, dx, dy, options.maxWidth)
    }
  }

  paintAt(1.3, 1.35, ink.bleed, 0.96, "multiply")
  paintAt(-0.85, 0.7, ink.bleed, 0.8, "multiply")
  paintAt(0.55, 0.28, ink.dye, 0.78, "multiply")
  paintAt(-0.45, 0.12, ink.dye, 0.58, "multiply")
  paintAt(0, 0, ink.surface, 0.94, "source-over")
  paintAt(-0.18, -0.14, ink.dye, 0.4, "multiply")

  ctx.restore()
}

const measureLineWidth = (ctx: CanvasRenderingContext2D, font: string, text: string): number => {
  ctx.save()
  ctx.font = font
  const { width } = ctx.measureText(text)
  ctx.restore()

  return width
}

const drawHandLine = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  rng: () => number,
  options: MarkerTextOptions
): number => {
  const tilt = options.tiltRad ?? 0
  const wobble = options.wobble ?? 1.6

  if (options.align === "center" || options.align === "right" || options.maxWidth !== undefined) {
    drawMarkerWord(ctx, text, x, y, options)

    return measureLineWidth(ctx, options.font, text)
  }

  ctx.save()
  ctx.font = options.font
  const { width: spaceWidth } = ctx.measureText(" ")
  const words = text.split(" ")
  let cursor = 0

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]

    if (word === undefined || word.length === 0) {
      cursor += spaceWidth
      continue
    }

    const { width: wordWidth } = ctx.measureText(word)
    const driftY = Math.sin((i + 0.5) * 1.15) * wobble + (rng() - 0.5) * wobble * 0.75
    const wordTilt = tilt + (rng() - 0.5) * 0.014
    const wx = x + cursor * Math.cos(tilt) - driftY * Math.sin(tilt)
    const wy = y + cursor * Math.sin(tilt) + driftY * Math.cos(tilt)

    drawMarkerWord(ctx, word, wx, wy, {
      font: options.font,
      ink: options.ink,
      align: "left",
      tiltRad: wordTilt,
      scaleY: options.scaleY ?? 1,
    })

    cursor += wordWidth + (i < words.length - 1 ? spaceWidth * (0.94 + rng() * 0.12) : 0)
  }

  ctx.restore()

  return cursor
}

const drawSweepUnderline = (
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  ink: InkStyle,
  rng: () => number,
  doubleSwipe: boolean
): void => {
  const midX = (x0 + x1) * 0.5
  const midY = (y0 + y1) * 0.5 - width * 0.65

  strokeFeltPath(
    ctx,
    [
      { x: x0, y: y0 + width * 0.18 },
      { x: x0 + (x1 - x0) * 0.28, y: midY + (rng() - 0.5) * width * 0.42 },
      { x: midX, y: midY - width * 0.26 },
      { x: x0 + (x1 - x0) * 0.78, y: y1 + (rng() - 0.5) * width * 0.42 },
      { x: x1, y: y1 - width * 0.32 },
    ],
    {
      width,
      ink,
      rng,
      taperStart: 0.76,
      taperEnd: 0.3,
      poolEnd: true,
    }
  )

  if (doubleSwipe) {
    const x2Start = x0 + (x1 - x0) * 0.06
    const x2End = x1 - (x1 - x0) * 0.04
    const dy = width * 1.85

    strokeFeltPath(
      ctx,
      [
        { x: x2Start, y: y0 + dy + (rng() - 0.5) * 1.8 },
        { x: (x2Start + x2End) * 0.52, y: (y0 + y1) * 0.5 + dy - width * 0.42 },
        { x: x2End, y: y1 + dy - width * 0.8 },
      ],
      {
        width: width * 0.64,
        ink,
        rng,
        taperStart: 0.55,
        taperEnd: 0.26,
        poolStart: false,
      }
    )
  }
}

const drawHandCircle = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  tiltRad: number,
  width: number,
  ink: InkStyle,
  rng: () => number
): void => {
  const steps = 18
  const startAngle = -Math.PI * 0.58 + (rng() - 0.5) * 0.14
  const sweep = Math.PI * 2.15
  const pts: Point2D[] = []

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const a = startAngle + sweep * t
    const overshootLift = t > 0.86 ? (t - 0.86) * 1.42 : 0
    const radJitter = 1 + (rng() - 0.5) * 0.048 + Math.sin(a * 2.1) * 0.026
    const lx = Math.cos(a) * rx * (radJitter + overshootLift * 0.08)
    const ly = Math.sin(a) * ry * (radJitter - overshootLift * 0.17) - overshootLift * ry * 0.22
    const rxRot = lx * Math.cos(tiltRad) - ly * Math.sin(tiltRad)
    const ryRot = lx * Math.sin(tiltRad) + ly * Math.cos(tiltRad)
    pts.push({ x: cx + rxRot, y: cy + ryRot })
  }

  strokeFeltPath(ctx, pts, {
    width,
    ink,
    rng,
    taperStart: 0.74,
    taperEnd: 0.34,
    jitter: width * 0.075,
    poolEnd: true,
  })
}

const drawHandBrackets = (
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  cy: number,
  halfH: number,
  width: number,
  ink: InkStyle,
  rng: () => number
): void => {
  const lip = halfH * 0.38

  strokeFeltPath(
    ctx,
    [
      { x: x0 + lip, y: cy - halfH },
      { x: x0 + width * 0.32, y: cy - halfH * 0.52 },
      { x: x0 - width * 0.16, y: cy + halfH * 0.04 },
      { x: x0 + width * 0.28, y: cy + halfH * 0.62 },
      { x: x0 + lip * 1.06, y: cy + halfH * 0.98 },
    ],
    {
      width,
      ink,
      rng,
      taperStart: 0.66,
      taperEnd: 0.42,
      poolEnd: true,
    }
  )

  strokeFeltPath(
    ctx,
    [
      { x: x1 - lip, y: cy - halfH * 0.95 },
      { x: x1 - width * 0.25, y: cy - halfH * 0.44 },
      { x: x1 + width * 0.2, y: cy + halfH * 0.08 },
      { x: x1 - width * 0.2, y: cy + halfH * 0.58 },
      { x: x1 - lip * 1.04, y: cy + halfH },
    ],
    {
      width,
      ink,
      rng,
      taperStart: 0.66,
      taperEnd: 0.42,
      poolEnd: true,
    }
  )
}

const drawCurvedArrow = (
  ctx: CanvasRenderingContext2D,
  pts: readonly Point2D[],
  headLen: number,
  width: number,
  ink: InkStyle,
  rng: () => number
): void => {
  strokeFeltPath(ctx, pts, {
    width,
    ink,
    rng,
    taperStart: 0.68,
    taperEnd: 0.58,
  })

  const tip = pts.at(-1)
  const prev = pts.at(-2)

  if (tip === undefined || prev === undefined) {
    return
  }

  const ang = Math.atan2(tip.y - prev.y, tip.x - prev.x)
  const wingA = ang + Math.PI * 0.78
  const wingB = ang - Math.PI * 0.74

  strokeFeltSegment(ctx, tip.x + Math.cos(wingA) * headLen, tip.y + Math.sin(wingA) * headLen, tip.x, tip.y, {
    width: width * 0.9,
    ink,
    rng,
    taperStart: 0.45,
    taperEnd: 0.84,
    poolStart: false,
  })

  strokeFeltSegment(
    ctx,
    tip.x,
    tip.y,
    tip.x + Math.cos(wingB) * headLen * 0.92,
    tip.y + Math.sin(wingB) * headLen * 0.92,
    {
      width: width * 0.86,
      ink,
      rng,
      taperStart: 0.82,
      taperEnd: 0.36,
      poolStart: false,
    }
  )
}

const drawSmallExternalFlick = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  ink: InkStyle,
  rng: () => number
): void => {
  const x1 = x + size
  const y1 = y - size

  strokeFeltSegment(ctx, x, y, x1, y1, {
    width: Math.max(2.1, size * 0.18),
    ink,
    rng,
    taperStart: 0.6,
    taperEnd: 0.68,
  })
  strokeFeltSegment(ctx, x1 - size * 0.6, y1 + size * 0.04, x1, y1, {
    width: Math.max(1.9, size * 0.16),
    ink,
    rng,
    poolStart: false,
  })
  strokeFeltSegment(ctx, x1, y1, x1 - size * 0.04, y1 + size * 0.58, {
    width: Math.max(1.9, size * 0.16),
    ink,
    rng,
    poolStart: false,
  })
}

const drawSharpieSpark = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  width: number,
  ink: InkStyle,
  rng: () => number
): void => {
  strokeFeltSegment(ctx, cx - radius * 0.12, cy - radius, cx + radius * 0.1, cy + radius, {
    width,
    ink,
    rng,
    taperStart: 0.4,
    taperEnd: 0.35,
  })
  strokeFeltSegment(ctx, cx - radius * 0.92, cy - radius * 0.38, cx + radius * 0.88, cy + radius * 0.42, {
    width: width * 0.9,
    ink,
    rng,
    taperStart: 0.4,
    taperEnd: 0.35,
    poolStart: false,
  })
  strokeFeltSegment(ctx, cx - radius * 0.84, cy + radius * 0.46, cx + radius * 0.94, cy - radius * 0.34, {
    width: width * 0.88,
    ink,
    rng,
    taperStart: 0.4,
    taperEnd: 0.35,
    poolStart: false,
  })
}

const drawFilledMarkerDot = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  ink: InkStyle
): void => {
  ctx.save()
  ctx.globalCompositeOperation = "multiply"
  ctx.fillStyle = ink.bleed
  ctx.beginPath()
  ctx.arc(cx + 0.5, cy + 0.6, radius * 1.35, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = ink.dye
  ctx.globalAlpha = 0.66
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.fill()

  ctx.globalCompositeOperation = "source-over"
  ctx.fillStyle = ink.surface
  ctx.globalAlpha = 0.86
  ctx.beginPath()
  ctx.arc(cx - 0.15, cy - 0.15, radius * 0.9, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

const drawHollowMarkerDot = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  ink: InkStyle
): void => {
  ctx.save()
  ctx.globalCompositeOperation = "multiply"
  ctx.strokeStyle = ink.surface
  ctx.lineWidth = Math.max(1.7, radius * 0.38)
  ctx.globalAlpha = 0.62
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()
}

const drawForkDoodle = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  inks: NoteInkSet,
  rng: () => number
): void => {
  const strokeW = Math.max(2.6, size * 0.068)
  const splitX = x + size * 0.36
  const midY = y + size * 0.52

  strokeFeltPath(
    ctx,
    [
      { x, y: midY + size * 0.04 },
      { x: x + size * 0.18, y: midY },
      { x: splitX, y: midY - size * 0.02 },
    ],
    { width: strokeW * 1.04, ink: inks.primary, rng }
  )

  strokeFeltPath(
    ctx,
    [
      { x: splitX, y: midY - size * 0.02 },
      { x: x + size * 0.6, y: y + size * 0.22 },
      { x: x + size * 0.93, y: y + size * 0.14 },
    ],
    { width: strokeW * 0.96, ink: inks.accentA, rng, poolStart: false }
  )

  strokeFeltPath(
    ctx,
    [
      { x: splitX, y: midY - size * 0.02 },
      { x: x + size * 0.62, y: y + size * 0.74 },
      { x: x + size * 0.91, y: y + size * 0.84 },
    ],
    { width: strokeW * 0.96, ink: inks.accentB, rng, poolStart: false }
  )

  drawFilledMarkerDot(ctx, splitX, midY - size * 0.02, strokeW * 1.08, inks.primary)
  drawFilledMarkerDot(ctx, x + size * 0.93, y + size * 0.14, strokeW * 1.24, inks.accentA)
  drawFilledMarkerDot(ctx, x + size * 0.91, y + size * 0.84, strokeW * 1.24, inks.accentB)
}

const drawForkTreeDoodle = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  inks: NoteInkSet,
  rng: () => number
): void => {
  const w = Math.max(2.4, size * 0.032)
  const root: Point2D = { x: x + size * 0.44, y: y + size * 0.06 }
  const split1: Point2D = { x: x + size * 0.42, y: y + size * 0.34 }
  const leftLeaf: Point2D = { x: x + size * 0.14, y: y + size * 0.64 }
  const rightMid: Point2D = { x: x + size * 0.68, y: y + size * 0.55 }
  const subLeft: Point2D = { x: x + size * 0.48, y: y + size * 0.9 }
  const subRight: Point2D = { x: x + size * 0.9, y: y + size * 0.86 }

  strokeFeltSegment(ctx, root.x, root.y, split1.x, split1.y, { width: w, ink: inks.primary, rng })
  strokeFeltPath(ctx, [split1, { x: x + size * 0.25, y: y + size * 0.46 }, leftLeaf], {
    width: w * 0.96,
    ink: inks.accentA,
    rng,
    poolStart: false,
  })
  strokeFeltPath(ctx, [split1, { x: x + size * 0.58, y: y + size * 0.42 }, rightMid], {
    width: w * 0.96,
    ink: inks.primary,
    rng,
    poolStart: false,
  })
  strokeFeltPath(ctx, [rightMid, { x: x + size * 0.56, y: y + size * 0.72 }, subLeft], {
    width: w * 0.92,
    ink: inks.accentC,
    rng,
    poolStart: false,
  })
  strokeFeltPath(ctx, [rightMid, { x: x + size * 0.82, y: y + size * 0.7 }, subRight], {
    width: w * 0.92,
    ink: inks.accentB,
    rng,
    poolStart: false,
  })

  drawCurvedArrow(
    ctx,
    [
      { x: x + size * 0.2, y: y + size * 0.15 },
      { x: x + size * 0.12, y: y + size * 0.28 },
      { x: x + size * 0.31, y: y + size * 0.32 },
    ],
    size * 0.08,
    w * 0.65,
    inks.secondary,
    rng
  )

  drawMarkerWord(ctx, "k", x + size * 0.17, y + size * 0.08, {
    font: `700 ${Math.round(size * 0.19)}px ${CodeHandFont}`,
    ink: inks.accentA,
    align: "center",
    tiltRad: -0.07,
  })

  drawFilledMarkerDot(ctx, root.x, root.y, w * 1.18, inks.primary)
  drawFilledMarkerDot(ctx, split1.x, split1.y, w * 1.08, inks.primary)
  drawFilledMarkerDot(ctx, leftLeaf.x, leftLeaf.y, w * 1.38, inks.accentA)
  drawFilledMarkerDot(ctx, rightMid.x, rightMid.y, w * 1.05, inks.primary)
  drawFilledMarkerDot(ctx, subLeft.x, subLeft.y, w * 1.34, inks.accentC)
  drawFilledMarkerDot(ctx, subRight.x, subRight.y, w * 1.38, inks.accentB)
}

const drawMiniCartridgeDoodle = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  tiltRad: number,
  inks: NoteInkSet,
  rng: () => number
): void => {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(tiltRad)

  const x0 = -w * 0.5
  const y0 = -h * 0.5
  const strokeW = Math.max(2.6, w * 0.048)

  strokeFeltPath(
    ctx,
    [
      { x: x0 + w * 0.14, y: y0 },
      { x: x0 + w * 0.86, y: y0 + h * 0.01 },
      { x: x0 + w * 0.98, y: y0 + h * 0.12 },
      { x: x0 + w * 0.96, y: y0 + h * 0.93 },
      { x: x0 + w * 0.04, y: y0 + h * 0.95 },
      { x: x0 + w * 0.01, y: y0 + h * 0.11 },
      { x: x0 + w * 0.16, y: y0 + h * 0.01 },
    ],
    { width: strokeW, ink: inks.primary, rng }
  )

  strokeFeltSegment(ctx, x0 + w * 0.24, y0 + h * 0.095, x0 + w * 0.74, y0 + h * 0.09, {
    width: strokeW * 0.65,
    ink: inks.secondary,
    rng,
    poolStart: false,
  })

  strokeFeltPath(
    ctx,
    [
      { x: x0 + w * 0.16, y: y0 + h * 0.21 },
      { x: x0 + w * 0.84, y: y0 + h * 0.2 },
      { x: x0 + w * 0.82, y: y0 + h * 0.64 },
      { x: x0 + w * 0.15, y: y0 + h * 0.66 },
      { x: x0 + w * 0.17, y: y0 + h * 0.22 },
    ],
    { width: strokeW * 0.82, ink: inks.accentA, rng }
  )

  strokeFeltSegment(ctx, x0 + w * 0.26, y0 + h * 0.36, x0 + w * 0.72, y0 + h * 0.34, {
    width: strokeW * 0.85,
    ink: inks.accentB,
    rng,
  })
  strokeFeltSegment(ctx, x0 + w * 0.27, y0 + h * 0.5, x0 + w * 0.64, y0 + h * 0.49, {
    width: strokeW * 0.68,
    ink: inks.secondary,
    rng,
    poolStart: false,
  })

  for (let i = 0; i < 4; i += 1) {
    const px = x0 + w * (0.24 + i * 0.17)
    strokeFeltSegment(ctx, px, y0 + h * 0.77, px + (rng() - 0.5) * 1.2, y0 + h * 0.9, {
      width: strokeW * 0.88,
      ink: inks.accentC,
      rng,
      poolStart: false,
    })
  }

  ctx.restore()
}

const drawCopiedStamp = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  tiltRad: number,
  inks: NoteInkSet,
  seed: number
): void => {
  const rng = makeSeededRng(seed)

  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(tiltRad)
  ctx.globalCompositeOperation = "multiply"
  ctx.fillStyle = inks.copiedFill
  ctx.beginPath()
  ctx.ellipse(0, 0, 102 * scale, 29 * scale, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  drawHandCircle(ctx, cx, cy, 102 * scale, 29 * scale, tiltRad, 3.6 * scale, inks.accentC, rng)

  ctx.save()
  ctx.translate(cx - 69 * scale, cy)
  ctx.rotate(tiltRad)
  strokeFeltPath(
    ctx,
    [
      { x: -12 * scale, y: 1 * scale },
      { x: -2 * scale, y: 12 * scale },
      { x: 16 * scale, y: -13 * scale },
    ],
    {
      width: 4.9 * scale,
      ink: inks.accentC,
      rng,
      taperStart: 0.7,
      taperEnd: 0.36,
      poolEnd: true,
    }
  )
  ctx.restore()

  drawMarkerWord(ctx, "COPIED!", cx + 15 * scale, cy + 1 * scale, {
    font: `400 ${Math.round(31 * scale)}px ${HeadingFont}`,
    ink: inks.accentC,
    align: "center",
    tiltRad,
  })

  const burstX = cx + 98 * scale
  const burstY = cy - 22 * scale

  const ticks: readonly (readonly [number, number, number, number])[] = [
    [4, -8, 16, -20],
    [11, 0, 26, -4],
    [8, 10, 20, 16],
  ]

  for (const [ax, ay, bx, by] of ticks) {
    strokeFeltSegment(ctx, burstX + ax * scale, burstY + ay * scale, burstX + bx * scale, burstY + by * scale, {
      width: 2.8 * scale,
      ink: inks.accentC,
      rng,
      taperStart: 0.75,
      taperEnd: 0.28,
      poolStart: false,
    })
  }
}

const smoothstep01 = (edge0: number, edge1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))

  return t * t * (3 - 2 * t)
}

const clampByte = (value: number): number => Math.max(0, Math.min(255, Math.round(value)))

const makeNoiseGrid = (cols: number, rows: number, rng: () => number): Float32Array => {
  const grid = new Float32Array((cols + 1) * (rows + 1))

  for (let i = 0; i < grid.length; i += 1) {
    grid[i] = rng() * 2 - 1
  }

  return grid
}

const sampleNoiseGrid = (grid: Float32Array, cols: number, rows: number, u: number, v: number): number => {
  const gx = u * cols
  const gy = v * rows
  const x0 = Math.min(cols - 1, Math.floor(gx))
  const y0 = Math.min(rows - 1, Math.floor(gy))
  const fx = gx - x0
  const fy = gy - y0
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const stride = cols + 1
  const row0 = y0 * stride + x0
  const row1 = row0 + stride
  const n00 = grid[row0] ?? 0
  const n10 = grid[row0 + 1] ?? 0
  const n01 = grid[row1] ?? 0
  const n11 = grid[row1 + 1] ?? 0
  const top = n00 + (n10 - n00) * sx
  const bot = n01 + (n11 - n01) * sx

  return top + (bot - top) * sy
}

const interpolateStockChannel = (top: number, mid: number, bottom: number, t: number): number => {
  if (t <= 0.5) {
    return top + (mid - top) * (t * 2)
  }

  return mid + (bottom - mid) * ((t - 0.5) * 2)
}

interface PaperNoiseGrids {
  readonly macro: Float32Array
  readonly meso: Float32Array
  readonly micro: Float32Array
}

const makePaperNoiseGrids = (rng: () => number): PaperNoiseGrids => ({
  macro: makeNoiseGrid(12, 16, rng),
  meso: makeNoiseGrid(44, 64, rng),
  micro: makeNoiseGrid(160, 216, rng),
})

const renderPaperPixels = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: PaperPalette,
  noteIndex: number,
  rng: () => number
): ImageData => {
  const image = ctx.createImageData(width, height)
  const { data } = image
  const { macro, meso, micro } = makePaperNoiseGrids(rng)
  const [tr, tg, tb] = palette.topRgb
  const [mr, mg, mb] = palette.midRgb
  const [br, bg, bb] = palette.bottomRgb
  const [dr, dg, db] = palette.dyeShift
  const [lr, lg, lb] = palette.lightShift
  const invW = 1 / Math.max(1, width - 1)
  const invH = 1 / Math.max(1, height - 1)
  const wavePhase = noteIndex * 1.9
  const edgeWave = new Float32Array(width)

  for (let x = 0; x < width; x += 1) {
    const u = x * invW
    edgeWave[x] = 0.145 + Math.sin(u * Math.PI * 5 + wavePhase) * 0.0013 + Math.cos(u * Math.PI * 11) * 0.0006
  }

  let lcg = Math.abs(Math.trunc(812_347 + noteIndex * 14_713)) % 4_294_967_296

  for (let y = 0; y < height; y += 1) {
    const v = y * invH
    const rowBaseR = interpolateStockChannel(tr, mr, br, v)
    const rowBaseG = interpolateStockChannel(tg, mg, bg, v)
    const rowBaseB = interpolateStockChannel(tb, mb, bb, v)
    let tooth = 0

    for (let x = 0; x < width; x += 1) {
      const u = x * invW

      const formation =
        sampleNoiseGrid(macro, 12, 16, u, v) * 0.34 +
        sampleNoiseGrid(meso, 44, 64, u, v) * 0.36 +
        sampleNoiseGrid(micro, 160, 216, u, v) * 0.3

      lcg = (lcg * 1_664_525 + 1_013_904_223) % 4_294_967_296
      const white = (lcg / 4_294_967_296) * 2 - 1
      tooth = tooth * 0.34 + white * 0.66

      const edgeV = edgeWave[x] ?? 0.145
      const adhMask = 1 - smoothstep01(edgeV - 0.01, edgeV + 0.007, v)
      const distEdge = (v - edgeV) / 0.0042
      const lipShadow = Math.abs(distEdge) < 28 ? Math.exp(-distEdge * distEdge) : 0
      const distStep = (v - (edgeV + 0.005)) / 0.0036
      const lipSheen = Math.abs(distStep) < 28 ? Math.exp(-distStep * distStep) : 0

      const dyeWeight = Math.max(0, -formation) + adhMask * 0.24
      const lightWeight = Math.max(0, formation)
      const toothGain = (4.6 + adhMask * 1.4) * tooth + lipSheen * 2.1 - lipShadow * 3.1
      const offset = (y * width + x) * 4

      data[offset] = clampByte(rowBaseR + dr * dyeWeight + lr * lightWeight + toothGain)
      data[offset + 1] = clampByte(rowBaseG + dg * dyeWeight + lg * lightWeight + toothGain)
      data[offset + 2] = clampByte(rowBaseB + db * dyeWeight + lb * lightWeight + toothGain)
      data[offset + 3] = 255
    }
  }

  return image
}

const pickFiberTone = (index: number, palette: PaperPalette): string => {
  if (index % 3 === 0) {
    return palette.fiberDark
  }

  if (index % 3 === 1) {
    return palette.fiberMid
  }

  return palette.fiberLight
}

const drawPaperFibers = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: PaperPalette,
  scale: number,
  rng: () => number
): void => {
  ctx.lineCap = "round"

  for (let i = 0; i < 760; i += 1) {
    const fx = rng() * width
    const fy = rng() * height
    const len = (3 + rng() * 8.5) * scale
    const ang = i % 5 === 0 ? (rng() - 0.5) * 2.6 : (rng() - 0.5) * 0.52

    ctx.strokeStyle = pickFiberTone(i, palette)
    ctx.lineWidth = Math.max(0.5, (0.5 + rng() * 0.42) * scale)
    ctx.beginPath()
    ctx.moveTo(fx, fy)
    ctx.lineTo(fx + Math.cos(ang) * len, fy + Math.sin(ang) * len)
    ctx.stroke()
  }

  for (let i = 0; i < 190; i += 1) {
    const fx = rng() * width
    const fy = rng() * height
    const len = (9 + rng() * 14) * scale
    const ang = (rng() - 0.5) * 2
    const bend = (rng() - 0.5) * 4.5 * scale
    const ex = fx + Math.cos(ang) * len
    const ey = fy + Math.sin(ang) * len

    ctx.strokeStyle = pickFiberTone(i, palette)
    ctx.lineWidth = Math.max(0.55, (0.55 + rng() * 0.38) * scale)
    ctx.beginPath()
    ctx.moveTo(fx, fy)
    ctx.quadraticCurveTo((fx + ex) * 0.5 - bend, (fy + ey) * 0.5 + bend, ex, ey)
    ctx.stroke()
  }

  for (let i = 0; i < 34; i += 1) {
    const px = rng() * width
    const py = rng() * height
    const r = (0.7 + rng() * 1.05) * scale

    ctx.fillStyle = palette.pulpFleck
    ctx.beginPath()
    ctx.ellipse(px, py, r * 1.4, r * 0.62, rng() * Math.PI, 0, Math.PI * 2)
    ctx.fill()
  }
}

const drawDieCutPerimeter = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: PaperPalette,
  scale: number,
  rng: () => number
): void => {
  const minDim = Math.min(width, height)

  const edgeGrad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    minDim * 0.38,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.75
  )

  edgeGrad.addColorStop(0, "rgba(255, 255, 255, 0)")
  edgeGrad.addColorStop(0.76, "rgba(255, 255, 255, 0)")
  edgeGrad.addColorStop(1, palette.edgeShade)
  ctx.fillStyle = edgeGrad
  ctx.fillRect(0, 0, width, height)

  const topHighlight = ctx.createLinearGradient(0, 0, 0, 4 * scale)
  topHighlight.addColorStop(0, palette.cutLight)
  topHighlight.addColorStop(1, "rgba(255, 255, 255, 0)")
  ctx.fillStyle = topHighlight
  ctx.fillRect(0, 0, width, 4 * scale)

  const leftHighlight = ctx.createLinearGradient(0, 0, 3.5 * scale, 0)
  leftHighlight.addColorStop(0, palette.cutLight)
  leftHighlight.addColorStop(1, "rgba(255, 255, 255, 0)")
  ctx.fillStyle = leftHighlight
  ctx.fillRect(0, 0, 3.5 * scale, height)

  const rightShade = ctx.createLinearGradient(width - 4 * scale, 0, width, 0)
  rightShade.addColorStop(0, "rgba(0, 0, 0, 0)")
  rightShade.addColorStop(1, palette.cutDark)
  ctx.fillStyle = rightShade
  ctx.fillRect(width - 4 * scale, 0, 4 * scale, height)

  const bottomShade = ctx.createLinearGradient(0, height - 4.5 * scale, 0, height)
  bottomShade.addColorStop(0, "rgba(0, 0, 0, 0)")
  bottomShade.addColorStop(1, palette.cutDark)
  ctx.fillStyle = bottomShade
  ctx.fillRect(0, height - 4.5 * scale, width, 4.5 * scale)

  for (let i = 0; i < 80; i += 1) {
    const side = i % 4
    const pos = rng()
    const inset = (0.5 + rng() * 2.2) * scale
    const len = (3 + rng() * 6) * scale
    let ex0 = 0
    let ey0 = 0
    let ex1 = 0
    let ey1 = 0

    if (side === 0) {
      ex0 = pos * width
      ey0 = inset
      ex1 = ex0 + len
      ey1 = inset + (rng() - 0.5) * scale
    } else if (side === 1) {
      ex0 = pos * width
      ey0 = height - inset
      ex1 = ex0 + len
      ey1 = ey0 + (rng() - 0.5) * scale
    } else if (side === 2) {
      ex0 = inset
      ey0 = pos * height
      ex1 = inset + (rng() - 0.5) * scale
      ey1 = ey0 + len
    } else {
      ex0 = width - inset
      ey0 = pos * height
      ex1 = ex0 + (rng() - 0.5) * scale
      ey1 = ey0 + len
    }

    ctx.strokeStyle = i % 2 === 0 ? palette.fiberLight : palette.fiberDark
    ctx.lineWidth = Math.max(0.55, 0.72 * scale)
    ctx.beginPath()
    ctx.moveTo(ex0, ey0)
    ctx.lineTo(ex1, ey1)
    ctx.stroke()
  }
}

const paperSubstrateSeed = (noteIndex: number): number => 704_211 + noteIndex * 9973

const drawPaperSubstrate = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: PaperPalette,
  noteIndex: number,
  paperPixels: ImageData | undefined
): void => {
  const scale = Math.min(width, height) / 768
  const rng = makeSeededRng(paperSubstrateSeed(noteIndex))
  const cached = paperPixels?.width === width && paperPixels.height === height ? paperPixels : undefined

  if (cached !== undefined) {
    makePaperNoiseGrids(rng)
  }

  ctx.save()
  ctx.putImageData(cached ?? renderPaperPixels(ctx, width, height, palette, noteIndex, rng), 0, 0)
  drawPaperFibers(ctx, width, height, palette, scale, rng)
  drawDieCutPerimeter(ctx, width, height, palette, scale, rng)
  ctx.restore()
}

const drawPeelFooter = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  noteIndex: number,
  inks: NoteInkSet,
  peelHover: boolean
): void => {
  const scale = Math.min(width, height) / 768
  const rng = makeSeededRng(411_809 + noteIndex * 1613)
  const idxText = `${noteIndex + 1}/${PostitNoteCount}`

  drawMarkerWord(ctx, idxText, width * 0.082, height * 0.918, {
    font: `700 ${Math.round(37 * scale)}px ${HandFont}`,
    ink: inks.primary,
    tiltRad: -0.042,
  })

  for (let i = 0; i < PostitNoteCount; i += 1) {
    const dotX = width * 0.175 + i * 16 * scale
    const dotY = height * 0.916 - i * 0.8 * scale

    if (i === noteIndex) {
      drawFilledMarkerDot(ctx, dotX, dotY, 4.4 * scale, inks.primary)
    } else {
      drawHollowMarkerDot(ctx, dotX, dotY, 3.8 * scale, inks.secondary)
    }
  }

  const peelInk = peelHover ? inks.accentB : inks.primary

  drawMarkerWord(ctx, "peel", width * 0.728, height * 0.892, {
    font: `700 ${Math.round(41 * scale)}px ${HandFont}`,
    ink: peelInk,
    align: "center",
    tiltRad: -0.095,
  })

  drawCurvedArrow(
    ctx,
    [
      { x: width * 0.802, y: height * 0.874 },
      { x: width * 0.858, y: height * 0.896 },
      { x: width * 0.902, y: height * 0.93 },
    ],
    19 * scale,
    4.1 * scale,
    peelInk,
    rng
  )
}

const drawInstallNote = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  inks: NoteInkSet,
  options: SharpiePostitOptions
): void => {
  const scale = Math.min(width, height) / 768
  const headRng = makeSeededRng(912_341)
  const npmRng = makeSeededRng(912_557)
  const cargoRng = makeSeededRng(912_883)
  const npmCopied = options.copiedTarget === "npm"
  const cargoCopied = options.copiedTarget === "cargo"

  drawHandLine(ctx, "Install ForkScript", width * 0.092, height * 0.145, headRng, {
    font: `400 ${Math.round(48 * scale)}px ${HeadingFont}`,
    ink: inks.primary,
    tiltRad: -0.025,
    wobble: 1.45 * scale,
  })
  drawSweepUnderline(
    ctx,
    width * 0.09,
    height * 0.212,
    width * 0.765,
    height * 0.193,
    5.4 * scale,
    inks.primary,
    headRng,
    true
  )
  drawForkDoodle(ctx, width * 0.816, height * 0.094, 92 * scale, inks, headRng)

  drawHandLine(ctx, "TS / Node:", width * 0.078, height * 0.28, npmRng, {
    font: `700 ${Math.round(47 * scale)}px ${HandFont}`,
    ink: inks.accentA,
    tiltRad: -0.018,
    wobble: 1.3 * scale,
  })

  const npmTextX = width * 0.104
  const npmTextY = height * 0.388
  const npmTilt = -0.013
  const npmFont = `700 ${Math.round(46 * scale)}px ${CodeHandFont}`

  if (npmCopied) {
    const estNpmW = measureLineWidth(ctx, npmFont, "npm i forkscript@alpha")
    drawHighlighterSwipe(
      ctx,
      npmTextX + 4 * scale,
      npmTextY + 2 * scale,
      npmTextX + estNpmW - 6 * scale,
      npmTextY + estNpmW * Math.sin(npmTilt) + 1 * scale,
      48 * scale,
      inks.highlighterA,
      makeSeededRng(104_011)
    )
  }

  const npmWidth = drawHandLine(ctx, "npm i forkscript@alpha", npmTextX, npmTextY, npmRng, {
    font: npmFont,
    ink: inks.primary,
    tiltRad: npmTilt,
    wobble: 1.2 * scale,
  })

  const npmCx = npmTextX + npmWidth * 0.5 * Math.cos(npmTilt)
  const npmCy = npmTextY + npmWidth * 0.5 * Math.sin(npmTilt) - 1 * scale

  drawHandCircle(
    ctx,
    npmCx,
    npmCy,
    npmWidth * 0.545,
    height * 0.07,
    npmTilt - 0.004,
    (npmCopied ? 5.2 : 4.5) * scale,
    npmCopied ? inks.accentC : inks.accentA,
    npmRng
  )

  if (npmCopied) {
    drawCopiedStamp(ctx, npmCx + npmWidth * 0.24, height * 0.504, scale, -0.068, inks, 104_729)
  } else {
    const cueRng = makeSeededRng(104_551)
    drawCurvedArrow(
      ctx,
      [
        { x: npmCx + npmWidth * 0.08, y: height * 0.502 },
        { x: npmCx + npmWidth * 0.02, y: height * 0.488 },
        { x: npmCx - npmWidth * 0.01, y: height * 0.456 },
      ],
      14 * scale,
      3.3 * scale,
      inks.accentA,
      cueRng
    )
    drawHandLine(ctx, "tap to copy!", npmCx + npmWidth * 0.11, height * 0.498, cueRng, {
      font: `700 ${Math.round(39 * scale)}px ${HandFont}`,
      ink: inks.accentA,
      tiltRad: -0.032,
      wobble: 1 * scale,
    })
  }

  drawHandLine(ctx, "Rust:", width * 0.08, height * 0.576, cargoRng, {
    font: `700 ${Math.round(47 * scale)}px ${HandFont}`,
    ink: inks.accentB,
    tiltRad: 0.01,
    wobble: 1.25 * scale,
  })
  drawMarkerWord(ctx, "(Cargo.toml)", width * 0.236, height * 0.58, {
    font: `700 ${Math.round(35 * scale)}px ${HandFont}`,
    ink: inks.secondary,
    tiltRad: 0.008,
  })

  const cargoTextX = width * 0.098
  const cargoTextY = height * 0.674
  const cargoTilt = -0.01
  const cargoFont = `700 ${Math.round(42 * scale)}px ${CodeHandFont}`

  if (cargoCopied) {
    const estCargoW = measureLineWidth(ctx, cargoFont, 'forkscript = "0.2.0-alpha.1"')
    drawHighlighterSwipe(
      ctx,
      cargoTextX + 4 * scale,
      cargoTextY + 2 * scale,
      cargoTextX + estCargoW - 4 * scale,
      cargoTextY + estCargoW * Math.sin(cargoTilt) + 1 * scale,
      46 * scale,
      inks.highlighterA,
      makeSeededRng(204_011)
    )
  }

  const cargoWidth = drawHandLine(ctx, 'forkscript = "0.2.0-alpha.1"', cargoTextX, cargoTextY, cargoRng, {
    font: cargoFont,
    ink: inks.primary,
    tiltRad: cargoTilt,
    wobble: 1.15 * scale,
  })

  const cargoEndX = cargoTextX + cargoWidth * Math.cos(cargoTilt)
  const cargoEndY = cargoTextY + cargoWidth * Math.sin(cargoTilt)

  drawHandBrackets(
    ctx,
    cargoTextX - 24 * scale,
    cargoEndX + 24 * scale,
    (cargoTextY + cargoEndY) * 0.5,
    height * 0.058,
    (cargoCopied ? 4.8 : 4.3) * scale,
    cargoCopied ? inks.accentC : inks.accentB,
    cargoRng
  )

  drawSweepUnderline(
    ctx,
    cargoTextX - 4 * scale,
    cargoTextY + 37 * scale,
    cargoEndX + 4 * scale,
    cargoEndY + 35 * scale,
    (cargoCopied ? 4.4 : 3.9) * scale,
    cargoCopied ? inks.accentC : inks.accentB,
    cargoRng,
    false
  )

  if (cargoCopied) {
    drawCopiedStamp(ctx, cargoTextX + cargoWidth * 0.66, height * 0.778, scale, -0.065, inks, 204_729)
  } else {
    const cueRng = makeSeededRng(204_551)
    drawHandLine(ctx, "↑ tap to copy", cargoTextX + cargoWidth * 0.48, height * 0.774, cueRng, {
      font: `700 ${Math.round(38 * scale)}px ${HandFont}`,
      ink: inks.accentB,
      tiltRad: -0.02,
      wobble: 1 * scale,
    })
  }
}

const drawHandLinkRow = (
  ctx: CanvasRenderingContext2D,
  options: {
    readonly x: number
    readonly y: number
    readonly text: string
    readonly textInk: InkStyle
    readonly underlineInk: InkStyle
    readonly tiltRad: number
    readonly fontSize: number
    readonly scale: number
    readonly rng: () => number
  }
): void => {
  const { x, y, text, textInk, underlineInk, tiltRad, fontSize, scale, rng } = options

  drawCurvedArrow(
    ctx,
    [
      { x, y: y + 2 * scale },
      { x: x + 15 * scale, y: y - 1 * scale },
      { x: x + 29 * scale, y: y + 0.5 * scale },
    ],
    11.5 * scale,
    3.2 * scale,
    underlineInk,
    rng
  )

  const textX = x + 42 * scale

  const textWidth = drawHandLine(ctx, text, textX, y, rng, {
    font: `700 ${Math.round(fontSize * scale)}px ${CodeHandFont}`,
    ink: textInk,
    tiltRad,
    wobble: 1.15 * scale,
  })

  const endX = textX + textWidth * Math.cos(tiltRad)
  const endY = y + textWidth * Math.sin(tiltRad)

  drawSmallExternalFlick(ctx, endX + 8 * scale, endY - 5 * scale, 15 * scale, underlineInk, rng)

  drawSweepUnderline(
    ctx,
    textX - 4 * scale,
    y + 24 * scale,
    endX + 4 * scale,
    endY + 21 * scale,
    3.2 * scale,
    underlineInk,
    rng,
    false
  )
}

const drawQuickRefNote = (ctx: CanvasRenderingContext2D, width: number, height: number, inks: NoteInkSet): void => {
  const scale = Math.min(width, height) / 768
  const rng = makeSeededRng(916_560)
  const headX = width * 0.092
  const headY = height * 0.136
  const headTilt = -0.024

  const titleW = drawHandLine(ctx, "Quick Ref", headX, headY, rng, {
    font: `400 ${Math.round(50 * scale)}px ${HeadingFont}`,
    ink: inks.primary,
    tiltRad: headTilt,
    wobble: 1.45 * scale,
  })

  drawMarkerWord(
    ctx,
    "& links",
    headX + (titleW + 22 * scale) * Math.cos(headTilt),
    headY + (titleW + 22 * scale) * Math.sin(headTilt) + 6 * scale,
    {
      font: `700 ${Math.round(42 * scale)}px ${HandFont}`,
      ink: inks.accentA,
      tiltRad: headTilt - 0.02,
    }
  )

  drawSweepUnderline(
    ctx,
    width * 0.09,
    height * 0.198,
    width * 0.76,
    height * 0.181,
    4.6 * scale,
    inks.accentC,
    rng,
    true
  )
  drawSharpieSpark(ctx, width * 0.855, height * 0.14, 20 * scale, 3.3 * scale, inks.accentB, rng)

  strokeFeltPath(
    ctx,
    [
      { x: width * 0.088, y: height * 0.236 },
      { x: width * 0.083, y: height * 0.342 },
      { x: width * 0.089, y: height * 0.442 },
    ],
    {
      width: 4.4 * scale,
      ink: inks.accentA,
      rng,
      taperStart: 0.72,
      taperEnd: 0.62,
      poolEnd: true,
    }
  )

  const useFont = `700 ${Math.round(37 * scale)}px ${CodeHandFont}`
  const estUseW = measureLineWidth(ctx, useFont, "Fx.use(h).run(fn)")

  drawHighlighterSwipe(
    ctx,
    width * 0.118,
    height * 0.338,
    width * 0.116 + estUseW - 4 * scale,
    height * 0.334,
    38 * scale,
    inks.highlighterA,
    rng
  )

  const defW = drawHandLine(ctx, 'Fx.define("Nav")', width * 0.116, height * 0.26, rng, {
    font: `700 ${Math.round(37 * scale)}px ${CodeHandFont}`,
    ink: inks.primary,
    tiltRad: -0.012,
    wobble: 1.1 * scale,
  })

  drawMarkerWord(ctx, "← effect", width * 0.116 + defW + 16 * scale, height * 0.258, {
    font: `700 ${Math.round(35 * scale)}px ${HandFont}`,
    ink: inks.accentA,
    tiltRad: -0.02,
  })

  const useW = drawHandLine(ctx, "Fx.use(h).run(fn)", width * 0.116, height * 0.338, rng, {
    font: useFont,
    ink: inks.primary,
    tiltRad: -0.01,
    wobble: 1.1 * scale,
  })

  drawMarkerWord(ctx, "← swap!", width * 0.116 + useW + 16 * scale, height * 0.336, {
    font: `700 ${Math.round(36 * scale)}px ${HandFont}`,
    ink: inks.accentB,
    tiltRad: -0.028,
  })

  const resumeW = drawHandLine(ctx, "k.resume(v)", width * 0.116, height * 0.414, rng, {
    font: `700 ${Math.round(36 * scale)}px ${CodeHandFont}`,
    ink: inks.accentC,
    tiltRad: -0.012,
    wobble: 1 * scale,
  })

  drawHandLine(ctx, "= fork & replay!", width * 0.116 + resumeW + 14 * scale, height * 0.414, rng, {
    font: `700 ${Math.round(36 * scale)}px ${HandFont}`,
    ink: inks.secondary,
    tiltRad: -0.016,
    wobble: 1 * scale,
  })

  strokeFeltPath(
    ctx,
    [
      { x: width * 0.085, y: height * 0.478 },
      { x: width * 0.28, y: height * 0.472 },
      { x: width * 0.52, y: height * 0.481 },
      { x: width * 0.76, y: height * 0.473 },
      { x: width * 0.91, y: height * 0.478 },
    ],
    {
      width: 2.6 * scale,
      ink: inks.secondary,
      rng,
      taperStart: 0.45,
      taperEnd: 0.32,
      poolStart: false,
    }
  )

  drawHandLinkRow(ctx, {
    x: width * 0.072,
    y: height * 0.548,
    text: "github.com/sbking/forkscript",
    textInk: inks.primary,
    underlineInk: inks.accentA,
    tiltRad: -0.012,
    fontSize: 36,
    scale,
    rng,
  })

  drawHandLinkRow(ctx, {
    x: width * 0.076,
    y: height * 0.652,
    text: "npmjs / forkscript",
    textInk: inks.primary,
    underlineInk: inks.accentB,
    tiltRad: -0.008,
    fontSize: 38,
    scale,
    rng,
  })

  drawHandLinkRow(ctx, {
    x: width * 0.074,
    y: height * 0.756,
    text: "crates.io / forkscript",
    textInk: inks.primary,
    underlineInk: inks.accentC,
    tiltRad: -0.012,
    fontSize: 38,
    scale,
    rng,
  })

  drawMiniCartridgeDoodle(ctx, width * 0.87, height * 0.706, 80 * scale, 96 * scale, 0.08, inks, rng)
}

const drawSandboxBoxDoodle = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  inks: NoteInkSet,
  rng: () => number
): void => {
  const half = size * 0.5
  const w = Math.max(2.6, size * 0.05)

  strokeFeltPath(
    ctx,
    [
      { x: cx - half, y: cy - half * 0.72 },
      { x: cx + half, y: cy - half * 0.78 },
      { x: cx + half * 0.96, y: cy + half * 0.82 },
      { x: cx - half * 0.94, y: cy + half * 0.86 },
      { x: cx - half * 0.98, y: cy - half * 0.68 },
    ],
    { width: w, ink: inks.primary, rng }
  )

  strokeFeltPath(
    ctx,
    [
      { x: cx - half * 0.42, y: cy - half * 0.72 },
      { x: cx - half * 0.36, y: cy - half * 1.24 },
      { x: cx + half * 0.36, y: cy - half * 1.26 },
      { x: cx + half * 0.42, y: cy - half * 0.74 },
    ],
    { width: w * 0.9, ink: inks.accentC, rng, poolStart: false }
  )

  drawMarkerWord(ctx, "JS", cx, cy + half * 0.08, {
    font: `700 ${Math.round(size * 0.42)}px ${CodeHandFont}`,
    ink: inks.accentA,
    align: "center",
    tiltRad: -0.05,
  })
}

const drawJsSubsetNote = (ctx: CanvasRenderingContext2D, width: number, height: number, inks: NoteInkSet): void => {
  const scale = Math.min(width, height) / 768
  const rng = makeSeededRng(918_421)
  const headX = width * 0.088
  const headY = height * 0.134
  const headTilt = -0.022

  const titleW = drawHandLine(ctx, "JS Subset", headX, headY, rng, {
    font: `400 ${Math.round(48 * scale)}px ${HeadingFont}`,
    ink: inks.primary,
    tiltRad: headTilt,
    wobble: 1.45 * scale,
  })

  drawMarkerWord(
    ctx,
    "confined",
    headX + (titleW + 18 * scale) * Math.cos(headTilt),
    headY + (titleW + 18 * scale) * Math.sin(headTilt) + 6 * scale,
    {
      font: `700 ${Math.round(37 * scale)}px ${HandFont}`,
      ink: inks.accentC,
      tiltRad: headTilt - 0.02,
    }
  )

  drawSweepUnderline(
    ctx,
    width * 0.088,
    height * 0.194,
    width * 0.74,
    height * 0.178,
    4.6 * scale,
    inks.accentC,
    rng,
    true
  )
  drawSandboxBoxDoodle(ctx, width * 0.858, height * 0.156, 74 * scale, inks, rng)

  const inLabelX = width * 0.078
  const inY = height * 0.262

  drawHighlighterSwipe(
    ctx,
    inLabelX + 4 * scale,
    inY + 1 * scale,
    width * 0.255,
    inY - 2 * scale,
    34 * scale,
    inks.highlighterA,
    rng
  )

  drawHandLine(ctx, "✓ In:", inLabelX, inY, rng, {
    font: `700 ${Math.round(42 * scale)}px ${HandFont}`,
    ink: inks.accentC,
    tiltRad: -0.018,
    wobble: 1.1 * scale,
  })

  drawHandLine(ctx, "async/await · classes", width * 0.228, inY, rng, {
    font: `700 ${Math.round(34 * scale)}px ${CodeHandFont}`,
    ink: inks.primary,
    tiltRad: -0.011,
    wobble: 1 * scale,
  })

  drawHandLine(ctx, "generators · Map / Set", width * 0.118, height * 0.34, rng, {
    font: `700 ${Math.round(34 * scale)}px ${CodeHandFont}`,
    ink: inks.primary,
    tiltRad: -0.01,
    wobble: 1 * scale,
  })

  drawHandLine(ctx, "Fx effects · TS types", width * 0.118, height * 0.416, rng, {
    font: `700 ${Math.round(35 * scale)}px ${CodeHandFont}`,
    ink: inks.accentA,
    tiltRad: -0.012,
    wobble: 1 * scale,
  })

  strokeFeltPath(
    ctx,
    [
      { x: width * 0.085, y: height * 0.482 },
      { x: width * 0.29, y: height * 0.476 },
      { x: width * 0.54, y: height * 0.485 },
      { x: width * 0.77, y: height * 0.477 },
      { x: width * 0.91, y: height * 0.482 },
    ],
    {
      width: 2.6 * scale,
      ink: inks.secondary,
      rng,
      taperStart: 0.45,
      taperEnd: 0.32,
      poolStart: false,
    }
  )

  drawHandLine(ctx, "✕ Out:", width * 0.078, height * 0.548, rng, {
    font: `700 ${Math.round(42 * scale)}px ${HandFont}`,
    ink: inks.accentB,
    tiltRad: -0.014,
    wobble: 1.1 * scale,
  })

  drawHandLine(ctx, "eval · Proxy · #private", width * 0.254, height * 0.548, rng, {
    font: `700 ${Math.round(33 * scale)}px ${CodeHandFont}`,
    ink: inks.primary,
    tiltRad: -0.01,
    wobble: 1 * scale,
  })

  drawHandLine(ctx, "fetch · fs · timers", width * 0.118, height * 0.626, rng, {
    font: `700 ${Math.round(34 * scale)}px ${CodeHandFont}`,
    ink: inks.primary,
    tiltRad: -0.012,
    wobble: 1 * scale,
  })

  drawMarkerWord(ctx, "(host opt-in)", width * 0.618, height * 0.628, {
    font: `700 ${Math.round(33 * scale)}px ${HandFont}`,
    ink: inks.secondary,
    tiltRad: -0.02,
  })

  drawHandLinkRow(ctx, {
    x: width * 0.076,
    y: height * 0.758,
    text: "Support matrix",
    textInk: inks.accentA,
    underlineInk: inks.accentA,
    tiltRad: -0.012,
    fontSize: 38,
    scale,
    rng,
  })
}

const drawAboutNote = (ctx: CanvasRenderingContext2D, width: number, height: number, inks: NoteInkSet): void => {
  const scale = Math.min(width, height) / 768
  const rng = makeSeededRng(920_779)

  drawHandLine(ctx, "About · MIT", width * 0.092, height * 0.144, rng, {
    font: `400 ${Math.round(52 * scale)}px ${HeadingFont}`,
    ink: inks.primary,
    tiltRad: -0.024,
    wobble: 1.6 * scale,
  })
  drawSweepUnderline(
    ctx,
    width * 0.09,
    height * 0.205,
    width * 0.68,
    height * 0.189,
    4.7 * scale,
    inks.primary,
    rng,
    true
  )
  drawSharpieSpark(ctx, width * 0.84, height * 0.148, 19 * scale, 3.2 * scale, inks.accentA, rng)

  drawHandLine(ctx, "Independent, MIT-licensed", width * 0.086, height * 0.286, rng, {
    font: `700 ${Math.round(47 * scale)}px ${HandFont}`,
    ink: inks.primary,
    tiltRad: -0.016,
    wobble: 1.5 * scale,
  })

  drawHandLine(ctx, "fork of", width * 0.09, height * 0.362, rng, {
    font: `700 ${Math.round(47 * scale)}px ${HandFont}`,
    ink: inks.primary,
    tiltRad: -0.012,
    wobble: 1.4 * scale,
  })

  const psychoX = width * 0.102
  const psychoY = height * 0.464
  const psychoFont = `700 ${Math.round(48 * scale)}px ${CodeHandFont}`
  const estPsychoW = measureLineWidth(ctx, psychoFont, "PsychoScript")

  drawHighlighterSwipe(
    ctx,
    psychoX + 4 * scale,
    psychoY + 2 * scale,
    psychoX + estPsychoW + 6 * scale,
    psychoY - 3 * scale,
    46 * scale,
    inks.highlighterA,
    rng
  )

  const psychoW = drawHandLine(ctx, "PsychoScript", psychoX, psychoY, rng, {
    font: psychoFont,
    ink: inks.accentB,
    tiltRad: -0.015,
    wobble: 1.3 * scale,
  })

  drawSmallExternalFlick(ctx, psychoX + psychoW + 10 * scale, psychoY - 8 * scale, 16 * scale, inks.accentB, rng)
  drawSweepUnderline(
    ctx,
    psychoX - 4 * scale,
    psychoY + 28 * scale,
    psychoX + psychoW + 6 * scale,
    psychoY + 23 * scale,
    3.7 * scale,
    inks.accentB,
    rng,
    true
  )

  strokeFeltPath(
    ctx,
    [
      { x: width * 0.095, y: height * 0.56 },
      { x: width * 0.22, y: height * 0.552 },
      { x: width * 0.36, y: height * 0.563 },
      { x: width * 0.49, y: height * 0.553 },
      { x: width * 0.61, y: height * 0.562 },
    ],
    {
      width: 2.5 * scale,
      ink: inks.secondary,
      rng,
      taperStart: 0.45,
      taperEnd: 0.3,
      poolStart: false,
    }
  )

  drawHandLine(ctx, "Same pure code.", width * 0.088, height * 0.624, rng, {
    font: `700 ${Math.round(44 * scale)}px ${HandFont}`,
    ink: inks.primary,
    tiltRad: -0.014,
    wobble: 1.4 * scale,
  })
  drawHandLine(ctx, "Swap the handler,", width * 0.092, height * 0.692, rng, {
    font: `700 ${Math.round(44 * scale)}px ${HandFont}`,
    ink: inks.accentA,
    tiltRad: -0.008,
    wobble: 1.4 * scale,
  })
  drawHandLine(ctx, "fork every timeline.", width * 0.088, height * 0.76, rng, {
    font: `700 ${Math.round(44 * scale)}px ${HandFont}`,
    ink: inks.primary,
    tiltRad: -0.015,
    wobble: 1.4 * scale,
  })
  drawHandLine(ctx, "TS + Rust · 10 live carts ↑", width * 0.094, height * 0.824, rng, {
    font: `700 ${Math.round(31 * scale)}px ${CodeHandFont}`,
    ink: inks.accentC,
    tiltRad: -0.018,
    wobble: 1.1 * scale,
  })

  drawForkTreeDoodle(ctx, width * 0.695, height * 0.532, 174 * scale, inks, rng)
}

export const renderPostitPaperPixels = (
  ctx: CanvasRenderingContext2D,
  noteIndex: number,
  width: number,
  height: number
): ImageData | undefined => {
  const idx = normalizedNoteIndex(noteIndex)
  const palette = PaperPalettes[idx] ?? PaperPalettes[0]

  return palette === undefined
    ? undefined
    : renderPaperPixels(ctx, width, height, palette, idx, makeSeededRng(paperSubstrateSeed(idx)))
}

export const paintSharpiePostit = (
  ctx: CanvasRenderingContext2D,
  noteIndex: number,
  width: number,
  height: number,
  options?: SharpiePostitOptions
): void => {
  const idx = normalizedNoteIndex(noteIndex)
  const palette = PaperPalettes[idx] ?? PaperPalettes[0]
  const inks = NoteInks[idx] ?? NoteInks[0]

  if (palette === undefined || inks === undefined) {
    return
  }

  const peelHover = options?.peelHover === true

  ctx.save()
  ctx.globalCompositeOperation = "source-over"

  drawPaperSubstrate(ctx, width, height, palette, idx, options?.paperPixels)

  if (idx === 0) {
    drawInstallNote(ctx, width, height, inks, options ?? {})
  } else if (idx === 1) {
    drawQuickRefNote(ctx, width, height, inks)
  } else if (idx === 2) {
    drawJsSubsetNote(ctx, width, height, inks)
  } else {
    drawAboutNote(ctx, width, height, inks)
  }

  drawPeelFooter(ctx, width, height, idx, inks, peelHover)

  ctx.restore()
}
