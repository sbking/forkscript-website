import { AuthorProfile, CargoInstallCommand, ForkScriptRepository, NpmInstallCommand } from "#domain/install"

export const PostitStockRgb = [
  [0.969, 0.89, 0.443],
  [0.682, 0.91, 0.722],
  [0.62, 0.831, 0.933],
] as const

export const PostitNoteCount = PostitStockRgb.length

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
  readonly copiedFill: string
}

interface MarkerTextOptions {
  readonly font: string
  readonly ink: InkStyle
  readonly align?: CanvasTextAlign
  readonly tiltRad?: number
  readonly maxWidth?: number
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
    copiedFill: "rgba(22, 154, 78, 0.18)",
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

const noteArea = (left: number, top: number, right: number, bottom: number) => ({
  u0: left / 768,
  v0: top / 768,
  u1: right / 768,
  v1: bottom / 768,
})

const NpmZone: PostitHitZone = {
  id: "copy-npm",
  kind: "copy-npm",
  label: `Copy ${NpmInstallCommand}`,
  ...noteArea(31, 145, 737, 258),
}

const CargoZone: PostitHitZone = {
  id: "copy-cargo",
  kind: "copy-cargo",
  label: `Copy ${CargoInstallCommand}`,
  ...noteArea(31, 265, 737, 379),
}

const PackageLinks = [
  {
    id: "link-github",
    kind: "link",
    label: "GitHub",
    href: ForkScriptRepository,
    ...noteArea(32, 394, 341, 504),
  },
  {
    id: "link-npm",
    kind: "link",
    label: "npm",
    href: "https://www.npmjs.com/package/forkscript",
    ...noteArea(390, 394, 622, 504),
  },
  {
    id: "link-crates",
    kind: "link",
    label: "crates.io",
    href: "https://crates.io/crates/forkscript",
    ...noteArea(32, 513, 371, 623),
  },
  {
    id: "link-author",
    kind: "link",
    label: "@sbkingio",
    href: AuthorProfile,
    ...noteArea(390, 513, 748, 623),
  },
] as const satisfies readonly PostitHitZone[]

const SupportZone: PostitHitZone = {
  id: "link-support-matrix",
  kind: "link",
  label: "Support matrix",
  href: `${ForkScriptRepository}/blob/main/interpreter-support.md`,
  u0: 0.055,
  v0: 0.68,
  u1: 0.632,
  v1: 0.828,
}

const PsychoZone: PostitHitZone = {
  id: "link-psychoscript",
  kind: "link",
  label: "PsychoScript",
  href: "https://github.com/anomalyco/psychoscript",
  u0: 0.06,
  v0: 0.392,
  u1: 0.574,
  v1: 0.54,
}

const PeelZone: PostitHitZone = {
  id: "peel",
  kind: "peel",
  label: "Peel to next note",
  u0: 0.61,
  v0: 0.835,
  u1: 1,
  v1: 1,
}

const NoteHitZones: readonly (readonly PostitHitZone[])[] = [
  [NpmZone, CargoZone, ...PackageLinks, PeelZone],
  [SupportZone, PeelZone],
  [PsychoZone, PeelZone],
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

  ctx.save()
  ctx.translate(x, y)

  if (tilt !== 0) {
    ctx.rotate(tilt)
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

const drawHandLine = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  rng: () => number,
  options: MarkerTextOptions
): number => {
  ctx.save()
  ctx.font = options.font
  const natural = ctx.measureText(text).width
  const width = Math.min(options.maxWidth ?? natural, natural)
  ctx.translate(x, y)
  ctx.rotate(options.tiltRad ?? 0)

  if (options.align === "center") {
    ctx.translate(-width / 2, 0)
  }

  ctx.scale(width / natural, 1)
  let pen = 0
  const space = ctx.measureText(" ").width

  for (const word of text.split(" ")) {
    drawMarkerWord(ctx, word, pen, (rng() - 0.5) * 2.8, {
      font: options.font,
      ink: options.ink,
      tiltRad: (rng() - 0.5) * 0.012,
    })
    pen += ctx.measureText(word).width + space
  }

  ctx.restore()

  return width
}

const drawHighlighterSwipe = (
  ctx: CanvasRenderingContext2D,
  left: number,
  right: number,
  y: number,
  tilt: number,
  color: string
): void => {
  ctx.save()
  ctx.translate((left + right) / 2, y)
  ctx.rotate(tilt)
  ctx.globalCompositeOperation = "multiply"
  ctx.fillStyle = color
  const edge = (right - left) / 2

  for (const offset of [-21, 15]) {
    ctx.beginPath()
    ctx.moveTo(-edge + 9, offset - 21)
    ctx.quadraticCurveTo(-45, offset - 26, edge, offset - 18)
    ctx.lineTo(edge - 12, offset + 20)
    ctx.quadraticCurveTo(58, offset + 17, -edge, offset + 24)
    ctx.closePath()
    ctx.fill()
  }

  ctx.restore()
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
  noteIndex: number,
  inks: NoteInkSet,
  peelHover: boolean
): void => {
  const rng = makeSeededRng(411_809 + noteIndex * 1613)
  drawMarkerWord(ctx, `${noteIndex + 1}/${PostitNoteCount}`, 52, 698, {
    font: `700 57px ${CodeHandFont}`,
    ink: inks.primary,
  })

  for (let i = 0; i < PostitNoteCount; i += 1) {
    const x = 166 + i * 26

    if (i === noteIndex) {
      drawFilledMarkerDot(ctx, x, 696, 8, inks.primary)
    } else {
      drawHollowMarkerDot(ctx, x, 696, 7, inks.secondary)
    }
  }

  const ink = peelHover ? inks.accentB : inks.primary
  drawMarkerWord(ctx, "peel", PeelZone.u0 * 768 + 10, 683, {
    font: `700 70px ${HandFont}`,
    ink,
    tiltRad: -0.035,
  })
  drawCurvedArrow(
    ctx,
    [
      { x: 608, y: 668 },
      { x: 661, y: 678 },
      { x: 695, y: 710 },
    ],
    22,
    6,
    ink,
    rng
  )
}

type DoodleLink = (typeof PackageLinks)[number]

const drawLinkDoodle = (
  ctx: CanvasRenderingContext2D,
  id: DoodleLink["id"],
  x: number,
  y: number,
  inks: NoteInkSet,
  rng: () => number
): void => {
  const stroke = (ink: InkStyle, width: number, ...points: readonly [number, number][]) => {
    strokeFeltPath(
      ctx,
      points.map(([dx, dy]) => ({ x: x + dx, y: y + dy })),
      { ink, width, rng, taperEnd: 0.75 }
    )
  }

  const { primary, accentB } = inks

  switch (id) {
    case "link-github": {
      stroke(
        primary,
        8,
        [-29, -8],
        [-29, -30],
        [-12, -22],
        [10, -23],
        [29, -32],
        [28, -10],
        [33, 4],
        [26, 19],
        [4, 25],
        [-20, 23],
        [-32, 11],
        [-29, -9]
      )
      drawFilledMarkerDot(ctx, x - 11, y + 2, 5, primary)
      drawFilledMarkerDot(ctx, x + 12, y + 1, 5, primary)
      stroke(primary, 5, [-40, 10], [-22, 8])
      stroke(primary, 5, [23, 7], [41, 10])
      stroke(primary, 4, [-5, 11], [0, 14], [5, 10])
      break
    }

    case "link-npm": {
      stroke(accentB, 8, [-32, -15], [-1, -32])
      stroke(accentB, 8, [-1, -32], [31, -17])
      stroke(accentB, 8, [31, -17], [1, -1])
      stroke(accentB, 8, [1, -1], [-32, -15])
      stroke(accentB, 8, [-32, -15], [-29, 15])
      stroke(accentB, 8, [-29, 15], [2, 32])
      stroke(accentB, 8, [2, 32], [30, 15])
      stroke(accentB, 8, [30, 15], [31, -17])
      stroke(accentB, 7, [1, -1], [2, 32])
      stroke(accentB, 7, [-16, -23], [16, -9], [16, 3])
      break
    }

    case "link-crates": {
      stroke(primary, 7, [-33, -24], [31, -28])
      stroke(primary, 7, [29, -27], [32, 26])
      stroke(primary, 7, [34, 24], [-31, 29])
      stroke(primary, 7, [-29, 30], [-31, -25])
      stroke(primary, 6, [-28, -12], [29, -17])
      stroke(primary, 6, [-28, 18], [30, 13])
      stroke(accentB, 8, [-24, 17], [22, -16])
      stroke(accentB, 8, [-24, -13], [24, 14])
      break
    }

    case "link-author": {
      stroke(primary, 8, [-28, -28], [-10, -29])
      stroke(primary, 8, [-10, -29], [29, 27])
      stroke(primary, 8, [-28, -28], [11, 28])
      stroke(primary, 8, [11, 28], [29, 27])
      stroke(primary, 8, [-29, 30], [27, -31])
      break
    }

    default: {
      break
    }
  }
}

const drawHandLinkRow = (
  ctx: CanvasRenderingContext2D,
  zone: PostitHitZone,
  ink: InkStyle,
  rng: () => number,
  withDoodle = false
): void => {
  const left = zone.u0 * 768 + (withDoodle ? 94 : 10)
  const y = (zone.v0 + zone.v1) * 384 - 4

  const width = drawHandLine(ctx, zone.label, left, y, rng, {
    font: `700 ${withDoodle ? 79 : 70}px ${HandFont}`,
    ink,
    tiltRad: -0.02,
    maxWidth: zone.u1 * 768 - left - (withDoodle ? 12 : 56),
  })

  drawSweepUnderline(ctx, left - 3, y + 42, left + width + 3, y + 38, 7, ink, rng, false)

  if (!withDoodle) {
    drawSmallExternalFlick(ctx, left + width + 12, y + 9, 34, ink, rng)
  }
}

const drawInstallNote = (ctx: CanvasRenderingContext2D, inks: NoteInkSet, options: SharpiePostitOptions): void => {
  const rng = makeSeededRng(912_341)
  drawHandLine(ctx, "INSTALL FORKSCRIPT", 42, 81, rng, {
    font: `400 69px ${HeadingFont}`,
    ink: inks.primary,
    tiltRad: -0.018,
    maxWidth: 586,
  })
  drawForkDoodle(ctx, 644, 31, 85, inks, rng)

  const commandLine = (zone: PostitHitZone, command: string, copied: boolean, tilt: number): void => {
    const left = zone.u0 * 768
    const right = zone.u1 * 768
    const y = (zone.v0 + zone.v1) * 384
    drawHighlighterSwipe(ctx, left, right, y, tilt, copied ? inks.copiedFill : "rgba(255, 143, 45, 0.32)")
    drawHandLine(ctx, copied ? "Copied!" : command, (left + right) / 2, y + 3, rng, {
      font: `700 91px ${CodeHandFont}`,
      ink: copied ? inks.accentC : inks.primary,
      align: "center",
      tiltRad: tilt,
      maxWidth: right - left - 40,
    })
  }

  commandLine(NpmZone, NpmInstallCommand, options.copiedTarget === "npm", -0.012)
  commandLine(CargoZone, CargoInstallCommand, options.copiedTarget === "cargo", 0.006)

  for (const zone of PackageLinks) {
    drawLinkDoodle(ctx, zone.id, zone.u0 * 768 + 47, (zone.v0 + zone.v1) * 384, inks, rng)
    drawHandLinkRow(ctx, zone, inks.accentA, rng, true)
  }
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

const drawJsSubsetNote = (ctx: CanvasRenderingContext2D, inks: NoteInkSet): void => {
  const rng = makeSeededRng(918_421)
  drawMarkerWord(ctx, "JS Subset", 54, 84, { font: `400 76px ${HeadingFont}`, ink: inks.primary })
  drawSweepUnderline(ctx, 54, 137, 534, 133, 5, inks.accentC, rng, true)
  drawSandboxBoxDoodle(ctx, 655, 95, 96, inks, rng)

  const body = `700 56px ${CodeHandFont}`
  drawMarkerWord(ctx, "✓ In", 48, 194, { font: `700 58px ${CodeHandFont}`, ink: inks.accentC, maxWidth: 133 })
  drawMarkerWord(ctx, "async/await · classes", 208, 194, { font: body, ink: inks.primary, maxWidth: 520 })
  drawMarkerWord(ctx, "generators · Map / Set", 70, 258, { font: body, ink: inks.primary, maxWidth: 638 })
  drawMarkerWord(ctx, "Fx effects · TS types", 70, 322, { font: body, ink: inks.accentA, maxWidth: 638 })
  drawSweepUnderline(ctx, 52, 370, 716, 368, 4, inks.secondary, rng, false)
  drawMarkerWord(ctx, "✕ Out", 48, 418, { font: `700 58px ${CodeHandFont}`, ink: inks.accentB, maxWidth: 146 })
  drawMarkerWord(ctx, "eval · Proxy · #private", 208, 418, { font: body, ink: inks.primary, maxWidth: 520 })
  drawMarkerWord(ctx, "fetch · fs · timers (host opt-in)", 70, 484, { font: body, ink: inks.primary, maxWidth: 650 })
  drawHandLinkRow(ctx, SupportZone, inks.accentA, rng)
}

const drawAboutNote = (ctx: CanvasRenderingContext2D, inks: NoteInkSet): void => {
  const rng = makeSeededRng(920_779)
  drawMarkerWord(ctx, "About · MIT", 58, 86, { font: `400 76px ${HeadingFont}`, ink: inks.primary, maxWidth: 528 })
  drawSweepUnderline(ctx, 58, 144, 555, 139, 6, inks.primary, rng, true)
  drawSharpieSpark(ctx, 650, 89, 32, 6, inks.accentA, rng)

  const body = `700 58px ${CodeHandFont}`
  drawMarkerWord(ctx, "Independent, MIT-licensed", 58, 215, { font: body, ink: inks.primary, maxWidth: 660 })
  drawMarkerWord(ctx, "fork of", 58, 281, { font: body, ink: inks.primary })
  drawHandLinkRow(ctx, PsychoZone, inks.accentB, rng)
  drawMarkerWord(ctx, "Same pure code.", 58, 470, { font: body, ink: inks.primary })
  drawMarkerWord(ctx, "Swap the handler,", 58, 540, { font: body, ink: inks.accentA })
  drawMarkerWord(ctx, "fork every timeline.", 58, 610, { font: body, ink: inks.primary, maxWidth: 490 })
  drawForkTreeDoodle(ctx, 544, 422, 192, inks, rng)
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

  ctx.scale(width / 768, height / 768)

  if (idx === 0) {
    drawInstallNote(ctx, inks, options ?? {})
  } else if (idx === 1) {
    drawJsSubsetNote(ctx, inks)
  } else {
    drawAboutNote(ctx, inks)
  }

  drawPeelFooter(ctx, idx, inks, peelHover)

  ctx.restore()
}
