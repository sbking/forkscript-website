import type { Work, WorkId } from "#domain/catalog"

import type { CartridgeLaunchPhase } from "./controls.ts"

export interface CrtBootOverlay {
  readonly work: Work
  readonly phase: CartridgeLaunchPhase
  readonly progress: number
}

interface PreviewPalette {
  readonly primary: string
  readonly bright: string
  readonly dim: string
  readonly glow: string
  readonly secondary: string
  readonly alert: string
}

interface PreviewFrameBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

const MonoFont = '"IBM Plex Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace'

const SansFont =
  '"Space Grotesk", "Barlow Semi Condensed", "Inter", "SF Pro Display", -apple-system, BlinkMacSystemFont, sans-serif'

const ObsidianBg = "#050a0f"

const BoneInk = "#eef7f4"

const PixelSprites: Readonly<Record<WorkId, readonly string[]>> = {
  forkflow: ["....11..", "111.121.", "..111221", "..1.121.", "..1.11..", "..1111..", "....1...", "....111."],
  forkprob: ["..1111..", ".1....1.", "1..11..1", "1.1221.1", "1.1221.1", "1..11..1", ".1....1.", "..1111.."],
  forksim: ["11111222", "11111122", "11111112", "11111122", "11111112", "........", "11112211", "....22.."],
  forkgen: ["11111111", "1..1...1", "1.21.2.1", "1..111.1", "111..1.1", "1....1.1", "1.222..1", "11111111"],
  forkrace: ["111.....", "..111.2.", "....1122", "1111..22", "....1122", "..111.2.", "111.....", "........"],
  forkcheck: ["...11...", "..1221..", ".12..21.", "12.11.21", "12.11.21", ".12..21.", "..1221..", "...11..."],
  forkparse: ["...11...", "..1221..", ".122221.", "11111111", "..1..1..", ".1.11.1.", "2..22..2", "........"],
  forkstory: ["1111111.", "1..2..1.", "1112111.", "1..2..1.", "1112111.", "1..2..1.", "1..22.1.", "111..11."],
  forkdeck: [".11111..", "1222221.", "12.1.21.", "1211121.", "12.1.21.", "1222221.", ".11111..", "........"],
  forkgame: ["..1111..", ".122221.", "12122121", "12222221", ".121121.", "..1111..", ".11..11.", "11....11"],
}

const palettesByWork: Readonly<Record<WorkId, PreviewPalette>> = {
  forkcheck: {
    primary: "#ff666b",
    bright: "#ffd2d4",
    dim: "rgba(255, 102, 107, 0.24)",
    glow: "rgba(255, 76, 86, 0.42)",
    secondary: "#7ef5d0",
    alert: "#ff4e64",
  },
  forkgame: {
    primary: "#ff9e46",
    bright: "#ffe2bc",
    dim: "rgba(255, 158, 70, 0.24)",
    glow: "rgba(255, 146, 52, 0.4)",
    secondary: "#6ef4ff",
    alert: "#ff6278",
  },
  forkrace: {
    primary: "#f2cf4e",
    bright: "#fff2bd",
    dim: "rgba(242, 207, 78, 0.24)",
    glow: "rgba(242, 207, 78, 0.38)",
    secondary: "#66f2ff",
    alert: "#ff5c72",
  },
  forkprob: {
    primary: "#6ee088",
    bright: "#d2ffe0",
    dim: "rgba(110, 224, 136, 0.24)",
    glow: "rgba(92, 224, 126, 0.42)",
    secondary: "#7ef7ff",
    alert: "#ffd470",
  },
  forkdeck: {
    primary: "#64b6f0",
    bright: "#d6f0ff",
    dim: "rgba(100, 182, 240, 0.24)",
    glow: "rgba(78, 168, 236, 0.42)",
    secondary: "#f6c968",
    alert: "#ff687c",
  },
  forkgen: {
    primary: "#58d9ac",
    bright: "#cefef0",
    dim: "rgba(88, 217, 172, 0.24)",
    glow: "rgba(69, 208, 160, 0.4)",
    secondary: "#ffd16c",
    alert: "#ff647c",
  },
  forkstory: {
    primary: "#d8ccb6",
    bright: "#fff6e6",
    dim: "rgba(216, 204, 182, 0.22)",
    glow: "rgba(217, 74, 56, 0.34)",
    secondary: "#eb5e4b",
    alert: "#ff5648",
  },
  forkflow: {
    primary: "#74aef0",
    bright: "#dceeff",
    dim: "rgba(116, 174, 240, 0.24)",
    glow: "rgba(92, 152, 228, 0.4)",
    secondary: "#f0c25e",
    alert: "#7cf8c8",
  },
  forkparse: {
    primary: "#bc8ef0",
    bright: "#efe0ff",
    dim: "rgba(188, 142, 240, 0.24)",
    glow: "rgba(168, 118, 228, 0.4)",
    secondary: "#7cf6ff",
    alert: "#ffcb6b",
  },
  forksim: {
    primary: "#f08264",
    bright: "#ffe0d4",
    dim: "rgba(240, 130, 100, 0.24)",
    glow: "rgba(232, 112, 82, 0.4)",
    secondary: "#7cf4d8",
    alert: "#ff546c",
  },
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

const fillDiamond = (ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void => {
  ctx.beginPath()
  ctx.moveTo(cx, cy - r)
  ctx.lineTo(cx + r, cy)
  ctx.lineTo(cx, cy + r)
  ctx.lineTo(cx - r, cy)
  ctx.closePath()
  ctx.fill()
}

const strokeDiamond = (ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void => {
  ctx.beginPath()
  ctx.moveTo(cx, cy - r)
  ctx.lineTo(cx + r, cy)
  ctx.lineTo(cx, cy + r)
  ctx.lineTo(cx - r, cy)
  ctx.closePath()
  ctx.stroke()
}

const drawPixelSprite = (
  ctx: CanvasRenderingContext2D,
  sprite: readonly string[],
  x: number,
  y: number,
  pixelSize: number,
  primary: string,
  secondary: string
): void => {
  for (let row = 0; row < sprite.length; row += 1) {
    const line = sprite[row]

    if (line === undefined) {
      continue
    }

    for (let col = 0; col < line.length; col += 1) {
      const ch = line[col]

      if (ch === "1") {
        ctx.fillStyle = primary
        ctx.fillRect(x + col * pixelSize, y + row * pixelSize, pixelSize - 0.5, pixelSize - 0.5)
      } else if (ch === "2") {
        ctx.fillStyle = secondary
        ctx.fillRect(x + col * pixelSize, y + row * pixelSize, pixelSize - 0.5, pixelSize - 0.5)
      }
    }
  }
}

const wrapText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number): readonly string[] => {
  const words = text.split(" ")
  const lines: string[] = []
  let current = ""

  for (const word of words) {
    const candidate = current === "" ? word : `${current} ${word}`

    if (current !== "" && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current)
      current = word
    } else {
      current = candidate
    }
  }

  if (current !== "") {
    lines.push(current)
  }

  return lines
}

const drawScopeGrid = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  cols: number,
  rows: number
): void => {
  ctx.save()
  ctx.strokeStyle = pal.dim
  ctx.lineWidth = 1.2

  for (let c = 0; c <= cols; c += 1) {
    const x = Math.round(box.x + (box.w * c) / cols) + 0.5
    ctx.beginPath()
    ctx.moveTo(x, box.y)
    ctx.lineTo(x, box.y + box.h)
    ctx.stroke()
  }

  for (let r = 0; r <= rows; r += 1) {
    const y = Math.round(box.y + (box.h * r) / rows) + 0.5
    ctx.beginPath()
    ctx.moveTo(box.x, y)
    ctx.lineTo(box.x + box.w, y)
    ctx.stroke()
  }

  const corner = 16
  ctx.strokeStyle = pal.primary
  ctx.lineWidth = 2.8
  ctx.beginPath()
  ctx.moveTo(box.x, box.y + corner)
  ctx.lineTo(box.x, box.y)
  ctx.lineTo(box.x + corner, box.y)
  ctx.moveTo(box.x + box.w - corner, box.y)
  ctx.lineTo(box.x + box.w, box.y)
  ctx.lineTo(box.x + box.w, box.y + corner)
  ctx.moveTo(box.x, box.y + box.h - corner)
  ctx.lineTo(box.x, box.y + box.h)
  ctx.lineTo(box.x + corner, box.y + box.h)
  ctx.moveTo(box.x + box.w - corner, box.y + box.h)
  ctx.lineTo(box.x + box.w, box.y + box.h)
  ctx.lineTo(box.x + box.w, box.y + box.h - corner)
  ctx.stroke()
  ctx.restore()
}

const drawPhosphorGlowLine = (
  ctx: CanvasRenderingContext2D,
  pts: readonly (readonly [number, number])[],
  core: string,
  halo: string,
  width: number
): void => {
  const [first] = pts

  if (first === undefined) {
    return
  }

  const trace = (): void => {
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

  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  ctx.strokeStyle = halo
  ctx.lineWidth = width * 2.7
  trace()
  ctx.strokeStyle = core
  ctx.lineWidth = width
  trace()
  ctx.restore()
}

const drawTagBadge = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  fg: string,
  border: string,
  compact: boolean,
  align: "left" | "right" = "left"
): void => {
  ctx.save()
  ctx.font = `800 ${compact ? 13 : 16}px ${MonoFont}`
  const w = ctx.measureText(text).width + 20
  const h = compact ? 24 : 30
  const bx = align === "right" ? x - w : x
  drawRoundedRect(ctx, bx, y, w, h, 5)
  ctx.fillStyle = "rgba(6, 14, 22, 0.9)"
  ctx.fill()
  ctx.strokeStyle = border
  ctx.lineWidth = 1.8
  ctx.stroke()
  ctx.fillStyle = fg
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(text, bx + w * 0.5, y + h * 0.52)
  ctx.restore()
}

const drawForkFlowHero = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  compact: boolean
): void => {
  drawScopeGrid(ctx, box, pal, 8, 4)
  const cy = box.y + box.h * 0.5
  const startX = box.x + box.w * 0.08
  const gateX = box.x + box.w * 0.42
  const endX = box.x + box.w * 0.91
  const topY = box.y + box.h * 0.24
  const botY = box.y + box.h * 0.76

  drawPhosphorGlowLine(
    ctx,
    [
      [startX, cy],
      [gateX, cy],
    ],
    pal.bright,
    pal.glow,
    compact ? 5 : 7
  )
  drawPhosphorGlowLine(
    ctx,
    [
      [gateX, cy],
      [gateX + box.w * 0.12, topY],
      [endX, topY],
    ],
    pal.primary,
    pal.glow,
    compact ? 4 : 5.5
  )
  drawPhosphorGlowLine(
    ctx,
    [
      [gateX, cy],
      [endX, cy],
    ],
    pal.secondary,
    "rgba(240, 194, 94, 0.36)",
    compact ? 4.5 : 6
  )
  drawPhosphorGlowLine(
    ctx,
    [
      [gateX, cy],
      [gateX + box.w * 0.12, botY],
      [endX, botY],
    ],
    pal.alert,
    "rgba(124, 248, 200, 0.32)",
    compact ? 4 : 5.5
  )

  const stations: readonly (readonly [number, number, string, string])[] = [
    [startX + box.w * 0.07, cy, pal.bright, "INTAKE"],
    [startX + box.w * 0.2, cy, pal.bright, "SCORE"],
    [endX - box.w * 0.14, topY, pal.primary, "APPROVE"],
    [endX, topY, pal.primary, "FAST"],
    [endX - box.w * 0.16, cy, pal.secondary, "REVIEW"],
    [endX, cy, pal.secondary, "HOLD"],
    [endX - box.w * 0.14, botY, pal.alert, "AUDIT"],
    [endX, botY, pal.alert, "SAFE"],
  ]

  for (const [sx, sy, color, label] of stations) {
    ctx.fillStyle = ObsidianBg
    ctx.beginPath()
    ctx.arc(sx, sy, compact ? 9 : 13, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    ctx.stroke()

    ctx.fillStyle = color
    ctx.textAlign = "center"
    ctx.textBaseline = "bottom"
    ctx.font = `700 ${compact ? 11.5 : 14.5}px ${MonoFont}`
    ctx.fillText(label, sx, sy - (compact ? 13 : 18))
  }

  const gateR = compact ? 24 : 36
  ctx.fillStyle = ObsidianBg
  fillDiamond(ctx, gateX, cy, gateR + 6)
  ctx.fillStyle = "rgba(240, 194, 94, 0.2)"
  fillDiamond(ctx, gateX, cy, gateR)
  ctx.strokeStyle = pal.secondary
  ctx.lineWidth = 3.6
  strokeDiamond(ctx, gateX, cy, gateR)
  ctx.fillStyle = BoneInk
  fillDiamond(ctx, gateX, cy, compact ? 7 : 10)

  ctx.textAlign = "right"
  ctx.textBaseline = "top"
  ctx.fillStyle = pal.secondary
  ctx.font = `800 ${compact ? 12 : 15.5}px ${MonoFont}`
  ctx.fillText("PAUSE · HUMAN INPUT", gateX - 8, cy + gateR + 14)

  drawTagBadge(ctx, box.x + 18, box.y + 16, "INTAKE 1× · 0 RE-RUNS", pal.bright, pal.primary, compact)
  drawTagBadge(
    ctx,
    box.x + box.w - 18,
    box.y + 16,
    "3 WHAT-IF TIMELINES",
    pal.secondary,
    pal.secondary,
    compact,
    "right"
  )
}

const drawForkProbHero = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  compact: boolean
): void => {
  drawScopeGrid(ctx, box, pal, 8, 4)

  const radarCx = box.x + box.w * 0.27
  const radarCy = box.y + box.h * 0.53
  const radarR = Math.min(box.w * 0.2, box.h * 0.38)

  for (let ring = 1; ring <= 3; ring += 1) {
    ctx.strokeStyle = ring === 3 ? pal.primary : pal.dim
    ctx.lineWidth = ring === 3 ? 2.4 : 1.5
    ctx.beginPath()
    ctx.arc(radarCx, radarCy, (radarR * ring) / 3, 0, Math.PI * 2)
    ctx.stroke()
  }

  ctx.strokeStyle = pal.dim
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.moveTo(radarCx - radarR, radarCy)
  ctx.lineTo(radarCx + radarR, radarCy)
  ctx.moveTo(radarCx, radarCy - radarR)
  ctx.lineTo(radarCx, radarCy + radarR)
  ctx.stroke()

  ctx.fillStyle = "rgba(110, 224, 136, 0.22)"
  ctx.beginPath()
  ctx.moveTo(radarCx, radarCy)
  ctx.arc(radarCx, radarCy, radarR, -0.95, -0.25)
  ctx.closePath()
  ctx.fill()

  drawPhosphorGlowLine(
    ctx,
    [
      [radarCx, radarCy],
      [radarCx + Math.cos(-0.25) * radarR, radarCy + Math.sin(-0.25) * radarR],
    ],
    pal.bright,
    pal.glow,
    2.6
  )

  const blips: readonly (readonly [number, number, number])[] = [
    [0.42, -0.58, 7],
    [-0.36, -0.24, 5],
    [0.54, 0.34, 5.5],
    [-0.18, 0.52, 4.5],
  ]

  for (const [bx, by, br] of blips) {
    const px = radarCx + bx * radarR
    const py = radarCy + by * radarR
    ctx.fillStyle = pal.glow
    ctx.beginPath()
    ctx.arc(px, py, br * 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = pal.bright
    ctx.fillRect(px - br * 0.5, py - br * 0.5, br, br)
  }

  const plotX = box.x + box.w * 0.52
  const plotW = box.w * 0.42
  const baseY = box.y + box.h * 0.8
  const amp = box.h * 0.52

  const priorPts: [number, number][] = []
  const postPts: [number, number][] = []

  for (let i = 0; i <= 48; i += 1) {
    const u = i / 48
    const x = plotX + u * plotW
    const zPrior = (u - 0.38) / 0.24
    const zPost = (u - 0.62) / 0.13
    priorPts.push([x, baseY - amp * 0.56 * Math.exp(-0.5 * zPrior * zPrior)])
    postPts.push([x, baseY - amp * Math.exp(-0.5 * zPost * zPost)])
  }

  ctx.save()
  ctx.setLineDash([7, 6])
  ctx.strokeStyle = "rgba(180, 232, 200, 0.55)"
  ctx.lineWidth = 2.4
  ctx.beginPath()

  for (let i = 0; i < priorPts.length; i += 1) {
    const pt = priorPts[i]

    if (pt !== undefined) {
      if (i === 0) {
        ctx.moveTo(pt[0], pt[1])
      } else {
        ctx.lineTo(pt[0], pt[1])
      }
    }
  }

  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()

  ctx.fillStyle = "rgba(110, 224, 136, 0.22)"
  ctx.beginPath()
  ctx.moveTo(plotX, baseY)

  for (const pt of postPts) {
    ctx.lineTo(pt[0], pt[1])
  }

  ctx.lineTo(plotX + plotW, baseY)
  ctx.closePath()
  ctx.fill()

  drawPhosphorGlowLine(ctx, postPts, pal.bright, pal.glow, compact ? 3 : 4)

  ctx.strokeStyle = pal.primary
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.moveTo(plotX, baseY)
  ctx.lineTo(plotX + plotW, baseY)
  ctx.stroke()

  const muX = plotX + plotW * 0.62
  ctx.strokeStyle = pal.secondary
  ctx.lineWidth = 2
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(muX, baseY - amp - 12)
  ctx.lineTo(muX, baseY)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.fillStyle = pal.secondary
  ctx.textAlign = "center"
  ctx.textBaseline = "bottom"
  ctx.font = `800 ${compact ? 12 : 15}px ${MonoFont}`
  ctx.fillText("P(θ | DATA) · μ=0.62", muX, baseY - amp - 16)

  drawTagBadge(ctx, box.x + 18, box.y + 16, "BAYESIAN SONAR", pal.bright, pal.primary, compact)
  drawTagBadge(
    ctx,
    box.x + box.w - 18,
    box.y + 16,
    "EXACT · IS · PARTICLE",
    pal.secondary,
    pal.secondary,
    compact,
    "right"
  )
}

const drawForkSimHero = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  compact: boolean
): void => {
  drawScopeGrid(ctx, box, pal, 8, 4)

  const cols = 10
  const rows = 5
  const gridX = box.x + box.w * 0.055
  const gridY = box.y + box.h * 0.23
  const gridW = box.w * 0.61
  const gridH = box.h * 0.56
  const gap = compact ? 4 : 6
  const cellW = (gridW - gap * (cols - 1)) / cols
  const cellH = (gridH - gap * (rows - 1)) / rows
  const breachSet = new Set([7, 8, 9, 18, 19, 29, 38, 39, 49])
  const edgeSet = new Set([6, 17, 28, 37, 48])

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const idx = row * cols + col
      const cx = gridX + col * (cellW + gap)
      const cy = gridY + row * (cellH + gap)
      const isBreach = breachSet.has(idx)
      const isEdge = edgeSet.has(idx)

      drawRoundedRect(ctx, cx, cy, cellW, cellH, 3)

      if (isBreach) {
        ctx.fillStyle = "rgba(255, 84, 108, 0.34)"
        ctx.fill()
        ctx.strokeStyle = pal.alert
        ctx.lineWidth = 2
        ctx.stroke()

        const pad = Math.min(cellW, cellH) * 0.28
        ctx.strokeStyle = pal.bright
        ctx.lineWidth = compact ? 1.5 : 2
        ctx.beginPath()
        ctx.moveTo(cx + pad, cy + pad)
        ctx.lineTo(cx + cellW - pad, cy + cellH - pad)
        ctx.moveTo(cx + cellW - pad, cy + pad)
        ctx.lineTo(cx + pad, cy + cellH - pad)
      } else if (isEdge) {
        ctx.fillStyle = "rgba(240, 130, 100, 0.24)"
        ctx.fill()
        ctx.strokeStyle = pal.primary
        ctx.lineWidth = 1.6
      } else {
        ctx.fillStyle = (row + col) % 3 === 0 ? "rgba(124, 244, 216, 0.22)" : "rgba(124, 244, 216, 0.13)"
        ctx.fill()
        ctx.strokeStyle = "rgba(124, 244, 216, 0.52)"
        ctx.lineWidth = 1.2
      }

      ctx.stroke()
    }
  }

  ctx.save()
  ctx.strokeStyle = BoneInk
  ctx.lineWidth = compact ? 2.2 : 2.8
  ctx.setLineDash([7, 5])
  const cutX = gridX + 6.95 * (cellW + gap)
  ctx.beginPath()
  ctx.moveTo(cutX, gridY - 8)
  ctx.lineTo(cutX, gridY + gridH + 8)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()

  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.font = `700 ${compact ? 11.5 : 14}px ${MonoFont}`
  ctx.fillStyle = pal.secondary
  ctx.fillText("41 PASS · 9 SLA BREACH · 50 FORKS", gridX, gridY + gridH + (compact ? 10 : 14))

  const tuneX = box.x + box.w * 0.72
  const tuneW = box.w * 0.225
  const tuneY = gridY
  const tuneH = gridH

  drawRoundedRect(ctx, tuneX, tuneY, tuneW, tuneH, 8)
  ctx.fillStyle = "rgba(6, 15, 22, 0.88)"
  ctx.fill()
  ctx.strokeStyle = pal.dim
  ctx.lineWidth = 1.6
  ctx.stroke()

  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  ctx.fillStyle = pal.bright
  ctx.font = `800 ${compact ? 12 : 14.5}px ${MonoFont}`
  ctx.fillText("AUTO-TUNE", tuneX + tuneW * 0.5, tuneY + (compact ? 10 : 14))

  const barW = Math.max(18, tuneW * 0.24)
  const barX = tuneX + tuneW * 0.24
  const barTop = tuneY + (compact ? 32 : 44)
  const barH = Math.max(40, tuneH - (compact ? 64 : 88))
  const tunedFrac = 0.72
  const tunedH = barH * tunedFrac

  drawRoundedRect(ctx, barX, barTop, barW, barH, 4)
  ctx.fillStyle = "rgba(255, 255, 255, 0.08)"
  ctx.fill()
  ctx.strokeStyle = "rgba(255, 255, 255, 0.24)"
  ctx.lineWidth = 1.4
  ctx.stroke()

  ctx.fillStyle = pal.secondary
  ctx.fillRect(barX + 3, barTop + barH - tunedH, barW - 6, tunedH - 3)

  ctx.fillStyle = pal.alert
  ctx.fillRect(barX + 3, barTop + 3, barW - 6, Math.max(4, barH - tunedH - 8))

  const sliderY = barTop + barH - tunedH
  ctx.strokeStyle = BoneInk
  ctx.lineWidth = 2.6
  ctx.beginPath()
  ctx.moveTo(barX - 7, sliderY)
  ctx.lineTo(barX + barW + 9, sliderY)
  ctx.stroke()

  ctx.fillStyle = pal.primary
  fillDiamond(ctx, barX + barW + 16, sliderY, compact ? 5.5 : 7)

  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = pal.secondary
  ctx.font = `800 ${compact ? 11.5 : 14}px ${MonoFont}`
  ctx.fillText("50/50", barX + barW + 26, sliderY - 6)
  ctx.fillStyle = pal.bright
  ctx.font = `700 ${compact ? 10 : 12}px ${MonoFont}`
  ctx.fillText("PASS", barX + barW + 26, sliderY + 10)

  ctx.textAlign = "center"
  ctx.textBaseline = "bottom"
  ctx.fillStyle = pal.primary
  ctx.font = `700 ${compact ? 11 : 13}px ${MonoFont}`
  ctx.fillText("THRESHOLD OPT", tuneX + tuneW * 0.5, tuneY + tuneH - (compact ? 8 : 12))

  drawTagBadge(ctx, box.x + 18, box.y + 16, "50 ISOLATED FORKS", pal.bright, pal.primary, compact)
  drawTagBadge(ctx, box.x + box.w - 18, box.y + 16, "AUTO-TUNE POLICY", pal.secondary, pal.secondary, compact, "right")
}

const drawForkGenHero = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  compact: boolean
): void => {
  drawScopeGrid(ctx, box, pal, 10, 5)
  const rx = box.x + box.w * 0.08
  const ry = box.y + box.h * 0.19
  const rw = box.w * 0.84
  const rh = box.h * 0.66

  const rooms: readonly (readonly [number, number, number, number, boolean])[] = [
    [0, 0.2, 0.24, 0.56, true],
    [0.24, 0.05, 0.3, 0.86, true],
    [0.54, 0.04, 0.44, 0.4, true],
    [0.54, 0.52, 0.38, 0.4, false],
  ]

  for (const [ux, uy, uw, uh, valid] of rooms) {
    const x = rx + ux * rw
    const y = ry + uy * rh
    const w = uw * rw
    const h = uh * rh
    ctx.fillStyle = valid ? "rgba(88, 217, 172, 0.14)" : "rgba(255, 100, 124, 0.11)"
    ctx.fillRect(x, y, w, h)
    ctx.strokeStyle = valid ? pal.bright : "rgba(255, 118, 138, 0.7)"
    ctx.lineWidth = valid ? 3.2 : 2.2
    ctx.strokeRect(x, y, w, h)
  }

  ctx.save()
  ctx.setLineDash([8, 6])
  ctx.strokeStyle = pal.secondary
  ctx.lineWidth = 3.6
  ctx.beginPath()
  ctx.moveTo(rx + rw * 0.39, ry + rh * 0.48)
  ctx.lineTo(rx + rw * 0.39, ry + rh * 0.72)
  ctx.lineTo(rx + rw * 0.73, ry + rh * 0.72)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()

  const cx = rx + rw * 0.82
  const cy = ry + rh * 0.72
  const arm = compact ? 10 : 14
  ctx.strokeStyle = pal.alert
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(cx - arm, cy - arm)
  ctx.lineTo(cx + arm, cy + arm)
  ctx.moveTo(cx + arm, cy - arm)
  ctx.lineTo(cx - arm, cy + arm)
  ctx.stroke()

  drawPhosphorGlowLine(
    ctx,
    [
      [rx + rw * 0.1, ry + rh * 0.48],
      [rx + rw * 0.39, ry + rh * 0.48],
      [rx + rw * 0.39, ry + rh * 0.24],
      [rx + rw * 0.86, ry + rh * 0.24],
    ],
    pal.bright,
    pal.glow,
    compact ? 5 : 6.5
  )

  ctx.fillStyle = BoneInk
  fillDiamond(ctx, rx + rw * 0.1, ry + rh * 0.48, compact ? 9 : 12)
  ctx.fillStyle = pal.primary
  ctx.fillRect(rx + rw * 0.86 - 12, ry + rh * 0.24 - 12, 24, 24)
  ctx.fillStyle = BoneInk
  ctx.fillRect(rx + rw * 0.86 - 5, ry + rh * 0.24 - 5, 10, 10)

  ctx.textAlign = "center"
  ctx.textBaseline = "bottom"
  ctx.fillStyle = pal.secondary
  ctx.font = `800 ${compact ? 12 : 15}px ${MonoFont}`
  ctx.fillText("« AUTO-REWIND", rx + rw * 0.63, ry + rh * 0.69)

  drawTagBadge(ctx, box.x + 18, box.y + 16, "CONSTRAINT BLUEPRINT", pal.bright, pal.primary, compact)
  drawTagBadge(
    ctx,
    box.x + box.w - 18,
    box.y + 16,
    "ZERO BACKTRACK CODE",
    pal.secondary,
    pal.secondary,
    compact,
    "right"
  )
}

const drawForkRaceHero = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  compact: boolean
): void => {
  drawScopeGrid(ctx, box, pal, 8, 4)
  const leftX = box.x + box.w * 0.08
  const splitX = box.x + box.w * 0.44
  const gateX = box.x + box.w * 0.78
  const laneAY = box.y + box.h * 0.36
  const laneBY = box.y + box.h * 0.66
  const midY = (laneAY + laneBY) * 0.5

  ctx.fillStyle = "rgba(255, 92, 114, 0.14)"
  ctx.fillRect(splitX - 24, laneAY - 28, box.w * 0.24, laneBY - laneAY + 56)

  drawPhosphorGlowLine(
    ctx,
    [
      [leftX, laneAY],
      [splitX, laneAY],
      [gateX, laneAY],
    ],
    pal.secondary,
    "rgba(102, 242, 255, 0.36)",
    compact ? 4.5 : 6
  )
  drawPhosphorGlowLine(
    ctx,
    [
      [leftX, laneBY],
      [splitX, laneBY],
      [gateX, laneBY],
    ],
    pal.primary,
    pal.glow,
    compact ? 4.5 : 6
  )

  const blocks: readonly (readonly [number, number, string, string])[] = [
    [leftX + box.w * 0.1, laneAY, "AWAIT A", pal.secondary],
    [splitX + box.w * 0.09, laneAY, "CHARGE A", pal.alert],
    [leftX + box.w * 0.18, laneBY, "AWAIT B", pal.primary],
    [splitX + box.w * 0.14, laneBY, "CHARGE B", pal.alert],
  ]

  for (const [bx, by, label, color] of blocks) {
    const bw = compact ? 84 : 112
    const bh = compact ? 28 : 38
    drawRoundedRect(ctx, bx - bw * 0.5, by - bh * 0.5, bw, bh, 6)
    ctx.fillStyle = ObsidianBg
    ctx.fill()
    ctx.strokeStyle = color
    ctx.lineWidth = 2.4
    ctx.stroke()
    ctx.fillStyle = color
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.font = `800 ${compact ? 12 : 15}px ${MonoFont}`
    ctx.fillText(label, bx, by + 1)
  }

  const tipX = box.x + box.w * 0.91
  const halfH = compact ? 42 : 66
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(gateX - 18, midY - halfH)
  ctx.lineTo(gateX + 18, midY - halfH)
  ctx.lineTo(tipX, midY)
  ctx.lineTo(gateX + 18, midY + halfH)
  ctx.lineTo(gateX - 18, midY + halfH)
  ctx.lineTo(tipX - 36, midY)
  ctx.closePath()
  ctx.fillStyle = "rgba(242, 207, 78, 0.2)"
  ctx.fill()
  ctx.strokeStyle = pal.primary
  ctx.lineWidth = 3.2
  ctx.stroke()
  ctx.restore()

  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = pal.alert
  ctx.font = `800 ${compact ? 12.5 : 15.5}px ${MonoFont}`
  ctx.fillText("TIE WINDOW · 2× CHARGE", splitX + box.w * 0.1, midY)

  drawTagBadge(ctx, box.x + 18, box.y + 16, "DUAL-LANE ASYNC RACE", pal.bright, pal.primary, compact)
  drawTagBadge(ctx, box.x + box.w - 18, box.y + 16, "EVERY AWAIT TIE TESTED", pal.alert, pal.alert, compact, "right")
}

const drawForkCheckHero = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  compact: boolean
): void => {
  drawScopeGrid(ctx, box, pal, 8, 4)
  const cy = box.y + box.h * 0.52
  const leftX = box.x + box.w * 0.08
  const midX = box.x + box.w * 0.44
  const targetX = box.x + box.w * 0.76
  const ys = [box.y + box.h * 0.28, cy, box.y + box.h * 0.76] as const

  for (const ty of ys) {
    drawPhosphorGlowLine(
      ctx,
      [
        [leftX, ty],
        [midX, ty],
        [targetX, cy],
      ],
      ty === cy ? pal.primary : BoneInk,
      ty === cy ? pal.glow : "rgba(238, 247, 244, 0.18)",
      compact ? 3 : 4.2
    )
  }

  const nodes: readonly (readonly [number, number, boolean])[] = [
    [leftX + box.w * 0.09, ys[0], true],
    [leftX + box.w * 0.24, ys[0], true],
    [leftX + box.w * 0.13, ys[1], false],
    [leftX + box.w * 0.29, ys[1], false],
    [leftX + box.w * 0.1, ys[2], true],
    [leftX + box.w * 0.26, ys[2], true],
  ]

  for (const [nx, ny, safe] of nodes) {
    const r = compact ? 7 : 10
    ctx.fillStyle = ObsidianBg
    ctx.fillRect(nx - r - 2, ny - r - 2, (r + 2) * 2, (r + 2) * 2)
    ctx.strokeStyle = safe ? pal.secondary : pal.primary
    ctx.lineWidth = 2.8
    ctx.strokeRect(nx - r, ny - r, r * 2, r * 2)
    ctx.fillStyle = safe ? pal.secondary : pal.primary
    ctx.fillRect(nx - r * 0.45, ny - r * 0.45, r * 0.9, r * 0.9)
  }

  const ringR = compact ? 42 : 64
  ctx.fillStyle = "rgba(255, 78, 100, 0.16)"
  fillDiamond(ctx, targetX, cy, ringR)
  ctx.strokeStyle = pal.primary
  ctx.lineWidth = 3.6
  strokeDiamond(ctx, targetX, cy, ringR)

  ctx.strokeStyle = pal.bright
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.arc(targetX, cy, ringR + 12, 0.25, Math.PI * 0.5 - 0.25)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(targetX, cy, ringR + 12, Math.PI * 0.5 + 0.25, Math.PI - 0.25)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(targetX, cy, ringR + 12, Math.PI + 0.25, Math.PI * 1.5 - 0.25)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(targetX, cy, ringR + 12, Math.PI * 1.5 + 0.25, Math.PI * 2 - 0.25)
  ctx.stroke()

  ctx.fillStyle = pal.bright
  fillDiamond(ctx, targetX, cy, compact ? 9 : 13)
  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  ctx.fillStyle = pal.bright
  ctx.font = `800 ${compact ? 12 : 15}px ${MonoFont}`
  ctx.fillText("FAIL @ STEP 4", targetX, cy + ringR + 18)

  drawTagBadge(ctx, box.x + 18, box.y + 16, "STATE-SPACE VERIFIER", pal.bright, pal.primary, compact)
  drawTagBadge(
    ctx,
    box.x + box.w - 18,
    box.y + 16,
    "COUNTEREXAMPLE SCRUB",
    pal.secondary,
    pal.secondary,
    compact,
    "right"
  )
}

const drawForkParseHero = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  compact: boolean
): void => {
  drawScopeGrid(ctx, box, pal, 8, 4)
  const cy = box.y + box.h * 0.5
  const prismX = box.x + box.w * 0.23
  const prismH = compact ? 54 : 84

  drawPhosphorGlowLine(
    ctx,
    [
      [box.x + box.w * 0.06, cy],
      [prismX - 18, cy],
    ],
    BoneInk,
    "rgba(238, 247, 244, 0.28)",
    compact ? 4 : 5.5
  )

  ctx.fillStyle = "rgba(188, 142, 240, 0.22)"
  ctx.beginPath()
  ctx.moveTo(prismX, cy - prismH)
  ctx.lineTo(prismX + prismH * 0.72, cy + prismH * 0.72)
  ctx.lineTo(prismX - prismH * 0.72, cy + prismH * 0.72)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = BoneInk
  ctx.lineWidth = 3.4
  ctx.stroke()

  const rootX = box.x + box.w * 0.44
  const midX = box.x + box.w * 0.64
  const leafX = box.x + box.w * 0.85
  const midYs = [box.y + box.h * 0.3, box.y + box.h * 0.7] as const
  const leafYs = [box.y + box.h * 0.2, box.y + box.h * 0.4, box.y + box.h * 0.6, box.y + box.h * 0.8] as const

  drawPhosphorGlowLine(
    ctx,
    [
      [prismX + 26, cy],
      [rootX, cy],
    ],
    pal.primary,
    pal.glow,
    compact ? 4 : 5.5
  )

  for (let m = 0; m < midYs.length; m += 1) {
    const my = midYs[m] ?? cy
    const branchColor = m === 0 ? pal.primary : pal.secondary
    drawPhosphorGlowLine(
      ctx,
      [
        [rootX, cy],
        [midX, my],
      ],
      branchColor,
      m === 0 ? pal.glow : "rgba(124, 246, 255, 0.34)",
      compact ? 3.2 : 4.2
    )

    const l0 = leafYs[m * 2] ?? my
    const l1 = leafYs[m * 2 + 1] ?? my
    drawPhosphorGlowLine(
      ctx,
      [
        [midX, my],
        [leafX, l0],
      ],
      branchColor,
      pal.dim,
      compact ? 2.4 : 3.2
    )
    drawPhosphorGlowLine(
      ctx,
      [
        [midX, my],
        [leafX, l1],
      ],
      BoneInk,
      pal.dim,
      compact ? 2.4 : 3.2
    )
  }

  const drawTreeNode = (nx: number, ny: number, label: string, color: string): void => {
    const r = compact ? 13 : 18
    ctx.fillStyle = ObsidianBg
    fillDiamond(ctx, nx, ny, r + 3)
    ctx.strokeStyle = color
    ctx.lineWidth = 2.8
    strokeDiamond(ctx, nx, ny, r)
    ctx.fillStyle = color
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.font = `800 ${compact ? 11 : 13.5}px ${MonoFont}`
    ctx.fillText(label, nx, ny + 1)
  }

  drawTreeNode(rootX, cy, "S", pal.bright)
  drawTreeNode(midX, midYs[0], "VP", pal.primary)
  drawTreeNode(midX, midYs[1], "NP", pal.secondary)
  drawTreeNode(leafX, leafYs[0], "V", pal.primary)
  drawTreeNode(leafX, leafYs[1], "PP", BoneInk)
  drawTreeNode(leafX, leafYs[2], "N", pal.secondary)
  drawTreeNode(leafX, leafYs[3], "PP", BoneInk)

  drawTagBadge(ctx, box.x + 18, box.y + 16, "AMBIGUOUS PARSE FOREST", pal.bright, pal.primary, compact)
  drawTagBadge(
    ctx,
    box.x + box.w - 18,
    box.y + 16,
    "2 TREES · 1 PARSER",
    pal.secondary,
    pal.secondary,
    compact,
    "right"
  )
}

const drawForkStoryHero = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  compact: boolean
): void => {
  drawScopeGrid(ctx, box, pal, 8, 4)
  const docX = box.x + box.w * 0.07
  const docY = box.y + box.h * 0.2
  const docW = box.w * 0.34
  const docH = box.h * 0.64

  drawRoundedRect(ctx, docX, docY, docW, docH, 8)
  ctx.fillStyle = "rgba(216, 204, 182, 0.1)"
  ctx.fill()
  ctx.strokeStyle = pal.primary
  ctx.lineWidth = 2.6
  ctx.stroke()

  ctx.fillStyle = pal.secondary
  ctx.fillRect(docX + docW - 28, docY - 8, 12, docH * 0.56)

  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = pal.bright
  ctx.font = `800 ${compact ? 13 : 16}px ${MonoFont}`
  ctx.fillText("ROOM 4B · DOSSIER", docX + 16, docY + 24, docW - 56)

  ctx.fillStyle = "rgba(216, 204, 182, 0.5)"

  for (let i = 0; i < 5; i += 1) {
    const lw = (docW - 60) * (i % 2 === 0 ? 0.92 : 0.72)
    ctx.fillRect(docX + 16, docY + (compact ? 44 : 56) + i * (compact ? 16 : 24), lw, 5)
  }

  const cy = box.y + box.h * 0.52
  const forkX = box.x + box.w * 0.58
  const endX = box.x + box.w * 0.88

  const ends: readonly (readonly [number, string, string])[] = [
    [box.y + box.h * 0.26, "CONFESSION", pal.bright],
    [cy, "ALIBI", pal.secondary],
    [box.y + box.h * 0.78, "COVER-UP", pal.primary],
  ]

  drawPhosphorGlowLine(
    ctx,
    [
      [docX + docW, cy],
      [forkX, cy],
    ],
    pal.secondary,
    pal.glow,
    compact ? 5 : 6.5
  )

  for (const [ey, label, color] of ends) {
    drawPhosphorGlowLine(
      ctx,
      [
        [forkX, cy],
        [forkX + box.w * 0.08, ey],
        [endX - 18, ey],
      ],
      pal.secondary,
      pal.glow,
      compact ? 3.5 : 4.5
    )

    ctx.fillStyle = ObsidianBg
    fillDiamond(ctx, endX - 12, ey, compact ? 10 : 14)
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    strokeDiamond(ctx, endX - 12, ey, compact ? 10 : 14)

    ctx.textAlign = "right"
    ctx.textBaseline = "bottom"
    ctx.fillStyle = color
    ctx.font = `800 ${compact ? 12 : 15}px ${MonoFont}`
    ctx.fillText(label, endX, ey - (compact ? 14 : 18))
  }

  ctx.fillStyle = ObsidianBg
  fillDiamond(ctx, forkX, cy, compact ? 14 : 19)
  ctx.fillStyle = pal.bright
  fillDiamond(ctx, forkX, cy, compact ? 8 : 11)

  drawTagBadge(ctx, box.x + 18, box.y + 16, "CASE FILE · ROOM 4B", pal.bright, pal.secondary, compact)
  drawTagBadge(ctx, box.x + box.w - 18, box.y + 16, "3/3 ENDINGS VERIFIED", pal.primary, pal.primary, compact, "right")
}

const drawForkDeckHero = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  compact: boolean
): void => {
  drawScopeGrid(ctx, box, pal, 8, 4)
  const cx = box.x + box.w * 0.5
  const cy = box.y + box.h * 0.55
  const cardW = compact ? 98 : 148
  const cardH = compact ? 132 : 204

  const cards: readonly {
    readonly dx: number
    readonly dy: number
    readonly deg: number
    readonly title: string
    readonly stat: string
    readonly color: string
    readonly glyph: "tri" | "bolt" | "hex"
  }[] = [
    { dx: -cardW * 1.12, dy: 12, deg: -11, title: "STRIKE", stat: "6 DMG", color: pal.primary, glyph: "tri" },
    { dx: cardW * 1.12, dy: 12, deg: 11, title: "AEGIS", stat: "+5 BLK", color: pal.secondary, glyph: "hex" },
    { dx: 0, dy: -8, deg: 0, title: "OVERCLOCK", stat: "2× DRAW", color: pal.bright, glyph: "bolt" },
  ]

  for (const card of cards) {
    ctx.save()
    ctx.translate(cx + card.dx, cy + card.dy)
    ctx.rotate((card.deg * Math.PI) / 180)
    drawRoundedRect(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, 10)
    ctx.fillStyle = "rgba(8, 20, 34, 0.94)"
    ctx.fill()
    ctx.strokeStyle = card.color
    ctx.lineWidth = 3.2
    ctx.stroke()

    ctx.strokeStyle = pal.dim
    ctx.lineWidth = 1.4
    ctx.strokeRect(-cardW * 0.42, -cardH * 0.42, cardW * 0.84, cardH * 0.84)

    ctx.fillStyle = card.color
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.font = `800 ${compact ? 12 : 16}px ${MonoFont}`
    ctx.fillText(card.title, 0, -cardH * 0.32)

    const gr = compact ? 22 : 34
    ctx.strokeStyle = card.color
    ctx.lineWidth = 3.4
    ctx.beginPath()

    if (card.glyph === "tri") {
      ctx.moveTo(0, -gr)
      ctx.lineTo(gr * 0.9, gr * 0.72)
      ctx.lineTo(-gr * 0.9, gr * 0.72)
    } else if (card.glyph === "hex") {
      for (let i = 0; i < 6; i += 1) {
        const a = (i * Math.PI) / 3 - Math.PI * 0.5
        const hx = Math.cos(a) * gr
        const hy = Math.sin(a) * gr

        if (i === 0) {
          ctx.moveTo(hx, hy)
        } else {
          ctx.lineTo(hx, hy)
        }
      }
    } else {
      ctx.moveTo(gr * 0.35, -gr)
      ctx.lineTo(-gr * 0.42, 4)
      ctx.lineTo(gr * 0.12, 4)
      ctx.lineTo(-gr * 0.35, gr)
      ctx.lineTo(gr * 0.48, -6)
      ctx.lineTo(-gr * 0.08, -6)
    }

    ctx.closePath()
    ctx.stroke()

    ctx.fillStyle = BoneInk
    ctx.font = `800 ${compact ? 12.5 : 17}px ${MonoFont}`
    ctx.fillText(card.stat, 0, cardH * 0.33)
    ctx.restore()
  }

  drawTagBadge(ctx, box.x + 18, box.y + 16, "EXPECTIMAX SOLVER", pal.bright, pal.primary, compact)
  drawTagBadge(
    ctx,
    box.x + box.w - 18,
    box.y + 16,
    "LETHAL 87.4% EXACT",
    pal.secondary,
    pal.secondary,
    compact,
    "right"
  )
}

const drawForkGameHero = (
  ctx: CanvasRenderingContext2D,
  box: PreviewFrameBox,
  pal: PreviewPalette,
  compact: boolean
): void => {
  drawScopeGrid(ctx, box, pal, 8, 4)
  const cols = 6
  const rows = 4
  const cell = Math.min((box.w * 0.78) / cols, (box.h * 0.66) / rows)
  const gridW = cell * cols
  const gridH = cell * rows
  const gx = box.x + (box.w - gridW) * 0.5
  const gy = box.y + (box.h - gridH) * 0.56

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const tx = gx + c * cell
      const ty = gy + r * cell
      const blocked = (c === 2 && r === 1) || (c === 3 && r === 2)
      let cellFill = (r + c) % 2 === 0 ? "rgba(18, 28, 38, 0.85)" : "rgba(11, 18, 26, 0.85)"

      if (blocked) {
        cellFill = "rgba(255, 158, 70, 0.2)"
      }

      ctx.fillStyle = cellFill
      ctx.fillRect(tx, ty, cell, cell)
      ctx.strokeStyle = "rgba(255, 158, 70, 0.32)"
      ctx.lineWidth = 1.6
      ctx.strokeRect(tx, ty, cell, cell)
    }
  }

  const centerOf = (c: number, r: number): readonly [number, number] => [gx + (c + 0.5) * cell, gy + (r + 0.5) * cell]

  const mirrors: readonly (readonly [number, number, boolean])[] = [
    [1, 3, true],
    [1, 0, false],
    [4, 0, true],
  ]

  for (const [mc, mr, slash] of mirrors) {
    const [mx, my] = centerOf(mc, mr)
    const arm = cell * 0.32
    drawPhosphorGlowLine(
      ctx,
      slash
        ? [
            [mx - arm, my + arm],
            [mx + arm, my - arm],
          ]
        : [
            [mx - arm, my - arm],
            [mx + arm, my + arm],
          ],
      pal.secondary,
      "rgba(110, 244, 255, 0.42)",
      compact ? 3.5 : 4.6
    )
  }

  const beamPts = [centerOf(0, 3), centerOf(1, 3), centerOf(1, 0), centerOf(4, 0), centerOf(4, 2), centerOf(5, 2)]
  drawPhosphorGlowLine(ctx, beamPts, pal.primary, pal.glow, compact ? 3.5 : 5)

  const [tx, ty] = centerOf(5, 2)
  ctx.fillStyle = pal.secondary
  fillDiamond(ctx, tx, ty, cell * 0.26)
  ctx.fillStyle = BoneInk
  fillDiamond(ctx, tx, ty, cell * 0.11)

  const echoes: readonly (readonly [number, number, boolean])[] = [
    [0, 1, false],
    [1, 1, false],
    [2, 2, true],
  ]

  for (const [ec, er, solid] of echoes) {
    const [px, py] = centerOf(ec, er)
    const pr = cell * 0.25
    ctx.beginPath()
    ctx.arc(px, py, pr, 0, Math.PI * 2)

    if (solid) {
      ctx.fillStyle = BoneInk
      ctx.fill()
      ctx.fillStyle = pal.primary
      ctx.fillRect(px - pr * 0.5, py - pr * 0.2, pr, pr * 0.35)
    } else {
      ctx.strokeStyle = pal.primary
      ctx.lineWidth = 2.4
      ctx.setLineDash([4, 3])
      ctx.stroke()
      ctx.setLineDash([])
    }
  }

  drawTagBadge(ctx, box.x + 18, box.y + 16, "LASER-MIRROR TACTICS", pal.bright, pal.primary, compact)
  drawTagBadge(
    ctx,
    box.x + box.w - 18,
    box.y + 16,
    "ZERO-UNDO TIMELINES",
    pal.secondary,
    pal.secondary,
    compact,
    "right"
  )
}

const heroDrawers: Readonly<
  Record<WorkId, (ctx: CanvasRenderingContext2D, box: PreviewFrameBox, pal: PreviewPalette, compact: boolean) => void>
> = {
  forkflow: drawForkFlowHero,
  forkprob: drawForkProbHero,
  forksim: drawForkSimHero,
  forkgen: drawForkGenHero,
  forkrace: drawForkRaceHero,
  forkcheck: drawForkCheckHero,
  forkparse: drawForkParseHero,
  forkstory: drawForkStoryHero,
  forkdeck: drawForkDeckHero,
  forkgame: drawForkGameHero,
}

export const paintCrtCartridgePreview = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  work: Work
): void => {
  const pal = palettesByWork[work.id]
  const compact = height < 700
  const padX = 44

  ctx.save()
  ctx.globalCompositeOperation = "source-over"
  ctx.fillStyle = ObsidianBg
  ctx.fillRect(0, 0, width, height)

  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.44,
    24,
    width * 0.5,
    height * 0.46,
    Math.max(width, height) * 0.65
  )

  glow.addColorStop(0, pal.dim)
  glow.addColorStop(0.58, "rgba(7, 16, 24, 0.35)")
  glow.addColorStop(1, "rgba(3, 6, 10, 0)")
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, height)

  const headerY = compact ? 34 : 46
  const spritePx = compact ? 3.5 : 4.8
  drawPixelSprite(ctx, PixelSprites[work.id], padX, headerY - spritePx * 4, spritePx, pal.primary, pal.secondary)

  const titleStartX = padX + spritePx * 8 + 16
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.fillStyle = pal.primary
  ctx.font = `800 ${compact ? 18 : 22}px ${MonoFont}`
  ctx.fillText(`ROM-${work.slot} · ${work.code}`, titleStartX, headerY)

  ctx.textAlign = "right"
  ctx.fillStyle = pal.bright
  ctx.font = `800 ${compact ? 17 : 20}px ${MonoFont}`
  ctx.fillText(work.category, width - padX, headerY)

  const heroTop = compact ? 64 : 88
  const footerReserve = compact ? 156 : 264

  const heroBox: PreviewFrameBox = {
    x: padX,
    y: heroTop,
    w: width - padX * 2,
    h: Math.max(180, height - heroTop - footerReserve),
  }

  drawRoundedRect(ctx, heroBox.x, heroBox.y, heroBox.w, heroBox.h, 12)
  ctx.fillStyle = "rgba(6, 13, 20, 0.92)"
  ctx.fill()
  ctx.strokeStyle = pal.dim
  ctx.lineWidth = 2
  ctx.stroke()

  heroDrawers[work.id](ctx, heroBox, pal, compact)

  const textTop = heroBox.y + heroBox.h + (compact ? 22 : 34)
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillStyle = BoneInk
  ctx.font = `800 ${compact ? 32 : 48}px ${MonoFont}`
  ctx.fillText(work.label, padX, textTop)

  ctx.textAlign = "right"
  ctx.fillStyle = pal.primary
  ctx.font = `700 ${compact ? 16 : 21}px ${MonoFont}`
  ctx.fillText(`SLOT ${work.slot} / 10`, width - padX, textTop + (compact ? 10 : 18))

  ctx.textAlign = "left"
  ctx.fillStyle = "rgba(222, 242, 238, 0.92)"
  ctx.font = `500 ${compact ? 18 : 25}px ${SansFont}`
  const taglineY = textTop + (compact ? 42 : 62)
  const lines = wrapText(ctx, work.preview, width - padX * 2)

  for (let i = 0; i < Math.min(2, lines.length); i += 1) {
    const line = lines[i]

    if (line !== undefined) {
      ctx.fillText(line, padX, taglineY + i * (compact ? 23 : 33))
    }
  }

  const promptH = compact ? 44 : 58
  const promptY = height - promptH - (compact ? 18 : 30)
  drawRoundedRect(ctx, padX, promptY, width - padX * 2, promptH, 10)
  ctx.fillStyle = "rgba(10, 22, 30, 0.96)"
  ctx.fill()
  ctx.strokeStyle = pal.primary
  ctx.lineWidth = 2.6
  ctx.stroke()

  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = pal.bright
  ctx.font = `800 ${compact ? 18 : 23}px ${MonoFont}`
  ctx.fillText("▶  CLICK TO INSERT & LAUNCH  ◀", width * 0.5, promptY + promptH * 0.52)

  ctx.restore()
}

const drawCornerBrackets = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  arm: number,
  color: string
): void => {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 2.6
  ctx.beginPath()
  ctx.moveTo(x, y + arm)
  ctx.lineTo(x, y)
  ctx.lineTo(x + arm, y)
  ctx.moveTo(x + w - arm, y)
  ctx.lineTo(x + w, y)
  ctx.lineTo(x + w, y + arm)
  ctx.moveTo(x + w, y + h - arm)
  ctx.lineTo(x + w, y + h)
  ctx.lineTo(x + w - arm, y + h)
  ctx.moveTo(x + arm, y + h)
  ctx.lineTo(x, y + h)
  ctx.lineTo(x, y + h - arm)
  ctx.stroke()
  ctx.restore()
}

const drawSplashHeader = (
  ctx: CanvasRenderingContext2D,
  options: {
    readonly work: Work
    readonly pal: PreviewPalette
    readonly frameX: number
    readonly frameY: number
    readonly frameW: number
    readonly innerPad: number
    readonly headerH: number
    readonly compact: boolean
  }
): void => {
  const { work, pal, frameX, frameY, frameW, innerPad, headerH, compact } = options
  const headerCy = frameY + innerPad + headerH * 0.38
  const spritePx = compact ? 3.8 : 5.2
  drawPixelSprite(
    ctx,
    PixelSprites[work.id],
    frameX + innerPad,
    headerCy - spritePx * 4,
    spritePx,
    pal.primary,
    pal.secondary
  )

  const headLeft = frameX + innerPad + spritePx * 8 + (compact ? 12 : 18)
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.fillStyle = pal.primary
  ctx.font = `700 ${compact ? 14 : 18}px ${MonoFont}`
  ctx.fillText(`ROM-${work.slot} · ${work.code} · TRINITRON LOCK`, headLeft, headerCy, frameW * 0.52)

  ctx.textAlign = "right"
  ctx.fillStyle = pal.bright
  ctx.font = `700 ${compact ? 13 : 16}px ${MonoFont}`
  ctx.fillText(`${work.category} · 48kHz SYNC`, frameX + frameW - innerPad, headerCy, frameW * 0.34)

  const dividerY = frameY + innerPad + headerH
  ctx.strokeStyle = pal.dim
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.moveTo(frameX + innerPad, dividerY)
  ctx.lineTo(frameX + frameW - innerPad, dividerY)
  ctx.stroke()
}

const drawSplashDeck = (
  ctx: CanvasRenderingContext2D,
  options: {
    readonly work: Work
    readonly pal: PreviewPalette
    readonly frameX: number
    readonly frameY: number
    readonly frameW: number
    readonly frameH: number
    readonly innerPad: number
    readonly deckTop: number
    readonly fillRatio: number
    readonly headline: string
    readonly statusRight: string
    readonly busLine: string
    readonly compact: boolean
  }
): void => {
  const {
    work,
    pal,
    frameX,
    frameY,
    frameW,
    frameH,
    innerPad,
    deckTop,
    fillRatio,
    headline,
    statusRight,
    busLine,
    compact,
  } = options

  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.save()
  ctx.shadowColor = pal.glow
  ctx.shadowBlur = 14
  ctx.fillStyle = BoneInk
  ctx.font = `700 ${compact ? 24 : 38}px ${MonoFont}`
  ctx.fillText(headline, frameX + innerPad, deckTop, frameW * 0.62)
  ctx.restore()

  ctx.textAlign = "right"
  ctx.textBaseline = "top"
  ctx.fillStyle = pal.secondary
  ctx.font = `700 ${compact ? 14 : 18}px ${MonoFont}`
  ctx.fillText(statusRight, frameX + frameW - innerPad, deckTop + (compact ? 5 : 10), frameW * 0.34)

  ctx.textAlign = "left"
  ctx.fillStyle = "rgba(218, 240, 236, 0.88)"
  ctx.font = `500 ${compact ? 14 : 19}px ${SansFont}`
  ctx.fillText(work.preview, frameX + innerPad, deckTop + (compact ? 32 : 48), frameW - innerPad * 2)

  const barX = frameX + innerPad
  const barW = frameW - innerPad * 2
  const barH = compact ? 14 : 18
  const barY = frameY + frameH - innerPad - barH - (compact ? 22 : 28)

  drawRoundedRect(ctx, barX, barY, barW, barH, 5)
  ctx.fillStyle = "rgba(255, 255, 255, 0.08)"
  ctx.fill()
  ctx.strokeStyle = pal.dim
  ctx.lineWidth = 1.5
  ctx.stroke()

  const segCount = compact ? 18 : 28
  const segGap = 4
  const segW = (barW - 8 - segGap * (segCount - 1)) / segCount
  const litSegs = Math.max(1, Math.round(fillRatio * segCount))

  for (let s = 0; s < litSegs; s += 1) {
    ctx.fillStyle = s === litSegs - 1 ? pal.bright : pal.primary
    ctx.fillRect(barX + 4 + s * (segW + segGap), barY + 3.5, segW, barH - 7)
  }

  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillStyle = pal.primary
  ctx.font = `600 ${compact ? 11 : 13.5}px ${MonoFont}`
  ctx.fillText(busLine, barX, barY + barH + 7, barW * 0.68)

  ctx.textAlign = "right"
  ctx.fillStyle = "rgba(182, 224, 232, 0.72)"
  ctx.fillText(`SLOT ${work.slot}/10 · APERTURE GRILLE`, barX + barW, barY + barH + 7, barW * 0.3)
}

const drawSplashBeamFlare = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pal: PreviewPalette,
  beamStrength: number,
  compact: boolean
): void => {
  if (beamStrength <= 0.02) {
    return
  }

  const strength = Math.max(0, Math.min(1, beamStrength))
  const beamHalfH = Math.max(2.5, (compact ? 16 : 26) * strength * strength)
  const beamCy = height * 0.5
  ctx.save()
  ctx.globalCompositeOperation = "lighter"
  const beamGrad = ctx.createLinearGradient(0, beamCy - beamHalfH * 2.4, 0, beamCy + beamHalfH * 2.4)
  beamGrad.addColorStop(0, "rgba(0, 0, 0, 0)")
  beamGrad.addColorStop(0.35, pal.dim)
  beamGrad.addColorStop(0.5, pal.bright)
  beamGrad.addColorStop(0.65, pal.dim)
  beamGrad.addColorStop(1, "rgba(0, 0, 0, 0)")
  ctx.globalAlpha = strength * 0.68
  ctx.fillStyle = beamGrad
  ctx.fillRect(0, beamCy - beamHalfH * 2.4, width, beamHalfH * 4.8)

  ctx.fillStyle = "#ffffff"
  ctx.globalAlpha = strength * 0.72
  ctx.fillRect(0, beamCy - 1, width, 2)
  ctx.restore()
}

const smoothClamp01 = (value: number): number => {
  const t = Math.max(0, Math.min(1, value))

  return t * t * (3 - 2 * t)
}

interface UnifiedSplashOptions {
  readonly width: number
  readonly height: number
  readonly work: Work
  readonly fillRatio: number
  readonly revealProgress: number
  readonly headline: string
  readonly statusRight: string
  readonly busLine: string
  readonly sweepProgress: number
  readonly beamStrength: number
}

const paintUnifiedLaunchFrame = (ctx: CanvasRenderingContext2D, options: UnifiedSplashOptions): void => {
  const {
    width,
    height,
    work,
    fillRatio,
    revealProgress,
    headline,
    statusRight,
    busLine,
    sweepProgress,
    beamStrength,
  } = options

  const pal = palettesByWork[work.id]
  const compact = width < 680 || height < 560
  const reveal = smoothClamp01(revealProgress)
  const clampedFill = Math.max(0.06, Math.min(1, fillRatio))

  ctx.save()
  ctx.globalCompositeOperation = "source-over"
  ctx.fillStyle = ObsidianBg
  ctx.fillRect(0, 0, width, height)

  const radial = ctx.createRadialGradient(
    width * 0.5,
    height * 0.46,
    Math.min(width, height) * 0.04,
    width * 0.5,
    height * 0.48,
    Math.max(width, height) * 0.62
  )

  radial.addColorStop(0, pal.dim)
  radial.addColorStop(0.5, "rgba(7, 16, 24, 0.36)")
  radial.addColorStop(1, "rgba(5, 10, 15, 0)")
  ctx.fillStyle = radial
  ctx.fillRect(0, 0, width, height)

  const padX = Math.max(20, Math.min(72, width * 0.055))
  const padY = Math.max(18, Math.min(54, height * 0.055))
  const frameW = Math.min(1140, width - padX * 2)
  const frameH = Math.min(760, height - padY * 2)
  const frameX = (width - frameW) * 0.5
  const frameY = (height - frameH) * 0.5
  const innerPad = compact ? 16 : 28
  const headerH = compact ? 46 : 58
  const footerH = compact ? 132 : 164

  drawRoundedRect(ctx, frameX, frameY, frameW, frameH, compact ? 12 : 16)
  ctx.fillStyle = "rgba(5, 11, 17, 0.94)"
  ctx.fill()
  ctx.strokeStyle = pal.dim
  ctx.lineWidth = 2
  ctx.stroke()
  drawCornerBrackets(ctx, frameX + 8, frameY + 8, frameW - 16, frameH - 16, compact ? 16 : 24, pal.primary)

  drawSplashHeader(ctx, { work, pal, frameX, frameY, frameW, innerPad, headerH, compact })

  const dividerY = frameY + innerPad + headerH

  const heroBox: PreviewFrameBox = {
    x: frameX + innerPad,
    y: dividerY + (compact ? 12 : 18),
    w: frameW - innerPad * 2,
    h: Math.max(140, frameH - innerPad * 2 - headerH - footerH - (compact ? 22 : 34)),
  }

  drawRoundedRect(ctx, heroBox.x, heroBox.y, heroBox.w, heroBox.h, 10)
  ctx.fillStyle = "#04090e"
  ctx.fill()
  ctx.strokeStyle = pal.primary
  ctx.lineWidth = 1.8
  ctx.stroke()

  ctx.save()
  drawRoundedRect(ctx, heroBox.x + 1, heroBox.y + 1, heroBox.w - 2, heroBox.h - 2, 9)
  ctx.clip()

  const heroAlpha = 0.16 + 0.84 * reveal
  ctx.globalAlpha = heroAlpha
  heroDrawers[work.id](ctx, heroBox, pal, compact)
  ctx.globalAlpha = 1

  if (reveal < 0.99) {
    const maskTop = heroBox.y + heroBox.h * reveal
    ctx.fillStyle = "rgba(4, 9, 14, 0.72)"
    ctx.fillRect(heroBox.x, maskTop, heroBox.w, Math.max(0, heroBox.y + heroBox.h - maskTop))
  }

  const sweepY = heroBox.y + Math.max(0, Math.min(1, sweepProgress)) * heroBox.h
  const sweepGrad = ctx.createLinearGradient(0, sweepY - 72, 0, sweepY + 14)
  sweepGrad.addColorStop(0, "rgba(5, 10, 15, 0)")
  sweepGrad.addColorStop(0.75, pal.dim)
  sweepGrad.addColorStop(0.95, pal.primary)
  sweepGrad.addColorStop(1, "rgba(255, 255, 255, 0)")
  ctx.fillStyle = sweepGrad
  ctx.fillRect(heroBox.x, Math.max(heroBox.y, sweepY - 72), heroBox.w, 86)
  ctx.restore()

  drawSplashDeck(ctx, {
    work,
    pal,
    frameX,
    frameY,
    frameW,
    frameH,
    innerPad,
    deckTop: heroBox.y + heroBox.h + (compact ? 14 : 22),
    fillRatio: clampedFill,
    headline,
    statusRight,
    busLine,
    compact,
  })
  drawSplashBeamFlare(ctx, width, height, pal, beamStrength, compact)

  const vignette = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    Math.min(width, height) * 0.38,
    width * 0.5,
    height * 0.5,
    Math.hypot(width, height) * 0.56
  )

  vignette.addColorStop(0, "rgba(5, 10, 15, 0)")
  vignette.addColorStop(0.74, "rgba(4, 8, 12, 0.14)")
  vignette.addColorStop(1, "rgba(2, 5, 8, 0.68)")
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, width, height)

  ctx.restore()
}

export const paintCrtRomBootScreen = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  overlay: CrtBootOverlay
): void => {
  const { work, phase, progress } = overlay
  const clamped = Math.max(0, Math.min(1, progress))
  let bootT = 1

  if (phase === "inserting") {
    bootT = clamped * 0.78
  } else if (phase === "lockin") {
    bootT = 0.78 + clamped * 0.22
  }

  const fillRatio = 0.12 + bootT * 0.74
  const pct = Math.min(86, Math.round(fillRatio * 100))
  const revealProgress = Math.min(1, 0.15 + bootT / 0.68)
  const headline = bootT < 0.65 ? `SEATING ${work.label}` : `LOADING ${work.label}`
  const statusRight = bootT < 0.78 ? `BUS SYNC · ${pct}%` : `CRC32 OK · ${pct}%`
  const bankHex = (4096 + Math.round(bootT * 28_672)).toString(16).toUpperCase().padStart(4, "0")

  const busLine =
    bootT < 0.78
      ? `ADDR 0x0040..0x${bankHex} · GOLD PINS ENGAGED · SEATING ROM`
      : `ADDR 0x0040..0x${bankHex} · MOUNTING FORKSCRIPT ROM IMAGE`

  const degaussPulse = bootT < 0.28 ? Math.sin((bootT / 0.28) * Math.PI) * 0.45 : 0
  const lockPulse = phase === "lockin" ? Math.sin(clamped * Math.PI) * 0.26 : 0

  paintUnifiedLaunchFrame(ctx, {
    width,
    height,
    work,
    fillRatio,
    revealProgress,
    headline,
    statusRight,
    busLine,
    sweepProgress: bootT,
    beamStrength: Math.max(degaussPulse, lockPulse),
  })
}

export const paintCrtLaunchSplash = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  work: Work,
  expandProgress: number
): void => {
  const clamped = Math.max(0, Math.min(1, expandProgress))
  const fillRatio = 0.86 + clamped * 0.14
  const pct = Math.min(100, Math.round(fillRatio * 100))
  const bankHex = (32_768 + Math.round(clamped * 32_512)).toString(16).toUpperCase().padStart(4, "0")

  paintUnifiedLaunchFrame(ctx, {
    width,
    height,
    work,
    fillRatio,
    revealProgress: 1,
    headline: `LOADING ${work.label}`,
    statusRight: `CRC32 OK · ${pct}%`,
    busLine: `ADDR 0x0040..0x${bankHex} · MOUNTING FORKSCRIPT ROM IMAGE`,
    sweepProgress: 0.25 + clamped * 0.75,
    beamStrength: Math.sin(clamped * Math.PI) * 0.38,
  })
}
