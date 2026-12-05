import type { Work, WorkId } from "#domain/catalog"

const LabelBg = "#12161D"

const HeaderBg = "#141922"

const FooterBg = "#0F131A"

const ArtBg = "#0C1016"

const Bone = "#F3EFE6"

const MutedInk = "#A6B3C2"

const StoryParchment = "#C4B9A5"

const StoryVermilion = "#D94A38"

const StoryVermilionFold = "#9C2F22"

const FlowBrass = "#E0B45A"

const ParseBright = "#B88CE2"

const MonoFont = '"JetBrains Mono", Menlo, Consolas, monospace'

export const CartridgeArtWindow = {
  x: 16,
  y: 72,
  w: 480,
  h: 204,
} as const

const fillDiamond = (ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void => {
  ctx.beginPath()
  ctx.moveTo(cx, cy - r)
  ctx.lineTo(cx + r, cy)
  ctx.lineTo(cx, cy + r)
  ctx.lineTo(cx - r, cy)
  ctx.closePath()
  ctx.fill()
}

const drawRoundedBox = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void => {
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

const drawForkCheckArt = (ctx: CanvasRenderingContext2D, w: number, h: number, accent: string): void => {
  ctx.strokeStyle = "rgba(243, 239, 230, 0.09)"
  ctx.lineWidth = 1

  for (let gx = 32; gx < w; gx += 32) {
    ctx.beginPath()
    ctx.moveTo(gx, 0)
    ctx.lineTo(gx, h)
    ctx.stroke()
  }

  for (let gy = 34; gy < h; gy += 34) {
    ctx.beginPath()
    ctx.moveTo(0, gy)
    ctx.lineTo(w, gy)
    ctx.stroke()
  }

  const cy = h * 0.5
  const trackYs = [42, cy, h - 42] as const
  const forkX = 186
  const targetX = 362

  ctx.strokeStyle = Bone
  ctx.lineWidth = 11
  ctx.lineCap = "butt"
  ctx.lineJoin = "miter"

  for (const ty of trackYs) {
    ctx.beginPath()
    ctx.moveTo(16, ty)
    ctx.lineTo(forkX, ty)
    ctx.stroke()
  }

  ctx.strokeStyle = accent
  ctx.lineWidth = 12

  ctx.beginPath()
  ctx.moveTo(forkX - 2, trackYs[0])
  ctx.lineTo(forkX + 46, trackYs[0])
  ctx.lineTo(targetX - 58, cy)
  ctx.lineTo(targetX, cy)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(forkX - 2, trackYs[2])
  ctx.lineTo(forkX + 46, trackYs[2])
  ctx.lineTo(targetX - 58, cy)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(forkX - 2, cy)
  ctx.lineTo(targetX, cy)
  ctx.stroke()

  const timelineNodes: readonly (readonly [number, number, boolean])[] = [
    [54, trackYs[0], true],
    [130, trackYs[0], false],
    [82, cy, true],
    [152, cy, true],
    [66, trackYs[2], false],
    [126, trackYs[2], true],
  ]

  for (const [nx, ny, solid] of timelineNodes) {
    ctx.fillStyle = ArtBg
    ctx.fillRect(nx - 10, ny - 10, 20, 20)

    if (solid) {
      ctx.fillStyle = Bone
      ctx.fillRect(nx - 7, ny - 7, 14, 14)
    } else {
      ctx.strokeStyle = Bone
      ctx.lineWidth = 3.5
      ctx.strokeRect(nx - 7, ny - 7, 14, 14)
    }
  }

  ctx.fillStyle = Bone
  fillDiamond(ctx, forkX + 46, trackYs[0], 7)
  fillDiamond(ctx, forkX + 46, trackYs[2], 7)

  ctx.fillStyle = ArtBg
  fillDiamond(ctx, targetX, cy, 68)

  ctx.fillStyle = accent
  fillDiamond(ctx, targetX, cy, 58)

  ctx.fillStyle = ArtBg
  fillDiamond(ctx, targetX, cy, 33)

  ctx.strokeStyle = Bone
  ctx.lineWidth = 4

  for (let q = 0; q < 4; q += 1) {
    const start = q * (Math.PI * 0.5) + 0.24
    const end = (q + 1) * (Math.PI * 0.5) - 0.24
    ctx.beginPath()
    ctx.arc(targetX, cy, 71, start, end)
    ctx.stroke()
  }

  ctx.strokeStyle = Bone
  ctx.lineWidth = 4.5
  const armOuter = 84
  const armInner = 16

  ctx.beginPath()
  ctx.moveTo(targetX - armOuter, cy)
  ctx.lineTo(targetX - armInner, cy)
  ctx.moveTo(targetX + armInner, cy)
  ctx.lineTo(targetX + armOuter, cy)
  ctx.moveTo(targetX, cy - armOuter)
  ctx.lineTo(targetX, cy - armInner)
  ctx.moveTo(targetX, cy + armInner)
  ctx.lineTo(targetX, cy + armOuter)
  ctx.stroke()

  ctx.fillStyle = Bone
  fillDiamond(ctx, targetX, cy, 12)
  ctx.fillStyle = accent
  ctx.fillRect(targetX - 4, cy - 4, 8, 8)
}

const drawMechaPawn = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  mode: { readonly solid: boolean; readonly accent: string; readonly fillAlpha: number; readonly strokeWidth: number }
): void => {
  ctx.save()
  ctx.translate(x, y)

  const traceBody = (): void => {
    ctx.beginPath()
    ctx.moveTo(-18, 4)
    ctx.lineTo(-11, -18)
    ctx.lineTo(-18, -26)
    ctx.lineTo(-9, -46)
    ctx.lineTo(9, -46)
    ctx.lineTo(18, -26)
    ctx.lineTo(11, -18)
    ctx.lineTo(18, 4)
    ctx.lineTo(0, 11)
    ctx.closePath()
  }

  if (mode.solid) {
    ctx.fillStyle = ArtBg
    ctx.beginPath()
    ctx.moveTo(-22, 6)
    ctx.lineTo(-14, -19)
    ctx.lineTo(-22, -27)
    ctx.lineTo(-11, -50)
    ctx.lineTo(11, -50)
    ctx.lineTo(22, -27)
    ctx.lineTo(14, -19)
    ctx.lineTo(22, 6)
    ctx.lineTo(0, 15)
    ctx.closePath()
    ctx.fill()

    traceBody()
    ctx.fillStyle = Bone
    ctx.fill()

    ctx.fillStyle = mode.accent
    ctx.fillRect(-9, -38, 18, 8)
    ctx.beginPath()
    ctx.moveTo(-9, -15)
    ctx.lineTo(9, -15)
    ctx.lineTo(12, -3)
    ctx.lineTo(0, 2)
    ctx.lineTo(-12, -3)
    ctx.closePath()
    ctx.fill()

    ctx.fillStyle = ArtBg
    ctx.fillRect(-3, -36, 6, 4)
  } else {
    traceBody()
    ctx.fillStyle = `rgba(220, 134, 52, ${mode.fillAlpha})`
    ctx.fill()
    ctx.strokeStyle = mode.accent
    ctx.lineWidth = mode.strokeWidth
    ctx.lineJoin = "miter"
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(-7, -34)
    ctx.lineTo(7, -34)
    ctx.moveTo(-8, -9)
    ctx.lineTo(8, -9)
    ctx.stroke()
  }

  ctx.restore()
}

const drawForkGameArt = (ctx: CanvasRenderingContext2D, w: number, h: number, accent: string): void => {
  const originX = w * 0.5
  const originY = h * 0.6
  const stepX = 66
  const stepY = 23

  const iso = (u: number, v: number): readonly [number, number] => [
    originX + (u - v) * stepX,
    originY + (u + v - 3) * stepY,
  ]

  for (let u = 0; u < 3; u += 1) {
    for (let v = 0; v < 3; v += 1) {
      const p0 = iso(u, v)
      const p1 = iso(u + 1, v)
      const p2 = iso(u + 1, v + 1)
      const p3 = iso(u, v + 1)

      const isRoute =
        (u === 0 && v === 2) ||
        (u === 1 && v === 2) ||
        (u === 1 && v === 1) ||
        (u === 2 && v === 1) ||
        (u === 2 && v === 0)

      ctx.beginPath()
      ctx.moveTo(p0[0], p0[1])
      ctx.lineTo(p1[0], p1[1])
      ctx.lineTo(p2[0], p2[1])
      ctx.lineTo(p3[0], p3[1])
      ctx.closePath()

      if (u === 0 && v === 2) {
        ctx.fillStyle = "rgba(220, 134, 52, 0.36)"
      } else if (isRoute) {
        ctx.fillStyle = "rgba(220, 134, 52, 0.16)"
      } else {
        ctx.fillStyle = (u + v) % 2 === 0 ? "#17202D" : "#121822"
      }

      ctx.fill()
      ctx.strokeStyle = isRoute ? accent : "rgba(243, 239, 230, 0.34)"
      ctx.lineWidth = isRoute ? 2.4 : 1.5
      ctx.stroke()
    }
  }

  const b0 = iso(0, 0)
  const b1 = iso(3, 0)
  const b2 = iso(3, 3)
  const b3 = iso(0, 3)
  ctx.beginPath()
  ctx.moveTo(b0[0], b0[1])
  ctx.lineTo(b1[0], b1[1])
  ctx.lineTo(b2[0], b2[1])
  ctx.lineTo(b3[0], b3[1])
  ctx.closePath()
  ctx.strokeStyle = Bone
  ctx.lineWidth = 2.8
  ctx.stroke()

  const pathTiles: readonly (readonly [number, number])[] = [
    [0.5, 2.5],
    [1.5, 2.5],
    [1.5, 1.5],
    [2.5, 1.5],
    [2.5, 0.5],
  ]

  ctx.strokeStyle = accent
  ctx.lineWidth = 4
  ctx.setLineDash([8, 5])
  ctx.beginPath()

  for (const [idx, [pu, pv]] of pathTiles.entries()) {
    const pt = iso(pu, pv)

    if (idx === 0) {
      ctx.moveTo(pt[0], pt[1])
    } else {
      ctx.lineTo(pt[0], pt[1])
    }
  }

  ctx.stroke()
  ctx.setLineDash([])

  const goalPt = iso(2.5, 0.5)
  ctx.fillStyle = accent
  fillDiamond(ctx, goalPt[0], goalPt[1], 11)
  ctx.fillStyle = Bone
  fillDiamond(ctx, goalPt[0], goalPt[1], 4.5)

  const echo2 = iso(1.5, 1.5)
  drawMechaPawn(ctx, echo2[0], echo2[1] - 4, { solid: false, accent, fillAlpha: 0.28, strokeWidth: 3.3 })

  const heroPt = iso(0.5, 2.5)
  drawMechaPawn(ctx, heroPt[0], heroPt[1] - 4, { solid: true, accent, fillAlpha: 1, strokeWidth: 0 })

  const echo1 = iso(1.5, 2.5)
  drawMechaPawn(ctx, echo1[0], echo1[1] - 4, { solid: false, accent, fillAlpha: 0.36, strokeWidth: 3.6 })

  const echo3 = iso(2.5, 1.5)
  drawMechaPawn(ctx, echo3[0], echo3[1] - 4, { solid: false, accent, fillAlpha: 0.2, strokeWidth: 3 })

  ctx.fillStyle = Bone
  ctx.fillRect(20, 18, 30, 4)
  ctx.fillStyle = accent
  ctx.fillRect(20, 26, 20, 4)

  ctx.fillStyle = accent
  ctx.fillRect(w - 50, h - 28, 30, 4)
  ctx.fillStyle = Bone
  ctx.fillRect(w - 38, h - 20, 18, 4)
}

const drawForkRaceArt = (ctx: CanvasRenderingContext2D, w: number, h: number, accent: string): void => {
  ctx.strokeStyle = "rgba(243, 239, 230, 0.08)"
  ctx.lineWidth = 1.5

  for (let sx = -40; sx < w + 80; sx += 28) {
    ctx.beginPath()
    ctx.moveTo(sx, h)
    ctx.lineTo(sx + 68, 0)
    ctx.stroke()
  }

  const cy = h * 0.5

  ctx.fillStyle = accent
  ctx.beginPath()
  ctx.moveTo(-10, cy - 36)
  ctx.lineTo(156, cy - 36)
  ctx.lineTo(224, 18)
  ctx.lineTo(w + 10, 18)
  ctx.lineTo(w + 10, 48)
  ctx.lineTo(234, 48)
  ctx.lineTo(166, cy - 6)
  ctx.lineTo(-10, cy - 6)
  ctx.closePath()
  ctx.fill()

  ctx.beginPath()
  ctx.moveTo(-10, cy + 6)
  ctx.lineTo(166, cy + 6)
  ctx.lineTo(234, h - 48)
  ctx.lineTo(w + 10, h - 48)
  ctx.lineTo(w + 10, h - 18)
  ctx.lineTo(224, h - 18)
  ctx.lineTo(156, cy + 36)
  ctx.lineTo(-10, cy + 36)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = Bone
  ctx.beginPath()
  ctx.moveTo(-10, cy - 46)
  ctx.lineTo(150, cy - 46)
  ctx.lineTo(214, 10)
  ctx.lineTo(w + 10, 10)
  ctx.lineTo(w + 10, 14)
  ctx.lineTo(216, 14)
  ctx.lineTo(152, cy - 42)
  ctx.lineTo(-10, cy - 42)
  ctx.closePath()
  ctx.fill()

  ctx.beginPath()
  ctx.moveTo(-10, cy + 42)
  ctx.lineTo(152, cy + 42)
  ctx.lineTo(216, h - 14)
  ctx.lineTo(w + 10, h - 14)
  ctx.lineTo(w + 10, h - 10)
  ctx.lineTo(214, h - 10)
  ctx.lineTo(150, cy + 46)
  ctx.lineTo(-10, cy + 46)
  ctx.closePath()
  ctx.fill()

  for (let s = 0; s < 3; s += 1) {
    const sx = 34 + s * 28
    ctx.fillStyle = ArtBg
    ctx.beginPath()
    ctx.moveTo(sx, cy - 36)
    ctx.lineTo(sx + 10, cy - 36)
    ctx.lineTo(sx - 6, cy + 36)
    ctx.lineTo(sx - 16, cy + 36)
    ctx.closePath()
    ctx.fill()
  }

  const traceChevron = (tipX: number, halfH: number, armW: number): void => {
    ctx.beginPath()
    ctx.moveTo(tipX - halfH - armW, cy - halfH)
    ctx.lineTo(tipX - halfH, cy - halfH)
    ctx.lineTo(tipX, cy)
    ctx.lineTo(tipX - halfH, cy + halfH)
    ctx.lineTo(tipX - halfH - armW, cy + halfH)
    ctx.lineTo(tipX - armW, cy)
    ctx.closePath()
  }

  const tipX = 368
  const halfH = 62
  const armW = 64

  ctx.save()
  traceChevron(tipX, halfH, armW)
  ctx.fillStyle = ArtBg
  ctx.fill()
  ctx.clip()

  const cell = 15.5
  const startX = tipX - halfH - armW
  const startY = cy - halfH

  for (let col = 0; col < 10; col += 1) {
    for (let row = 0; row < 8; row += 1) {
      ctx.fillStyle = (col + row) % 2 === 0 ? Bone : ArtBg
      ctx.fillRect(startX + col * cell, startY + row * cell, cell + 0.5, cell + 0.5)
    }
  }

  ctx.restore()

  traceChevron(tipX, halfH, armW)
  ctx.strokeStyle = accent
  ctx.lineWidth = 4.5
  ctx.lineJoin = "miter"
  ctx.stroke()

  ctx.fillStyle = Bone
  ctx.beginPath()
  ctx.moveTo(392, 56)
  ctx.lineTo(406, 56)
  ctx.lineTo(440, cy)
  ctx.lineTo(406, h - 56)
  ctx.lineTo(392, h - 56)
  ctx.lineTo(425, cy)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = accent
  ctx.fillRect(452, 60, 7, h - 120)
}

const drawForkProbArt = (ctx: CanvasRenderingContext2D, w: number, h: number, accent: string): void => {
  const pegOriginX = 108
  const pegTopY = 34
  const pegDx = 28
  const pegDy = 26

  ctx.fillStyle = accent
  ctx.beginPath()
  ctx.moveTo(pegOriginX - 20, 11)
  ctx.lineTo(pegOriginX + 20, 11)
  ctx.lineTo(pegOriginX, 24)
  ctx.closePath()
  ctx.fill()

  const sampleCols = [0, 1, 1, 2, 2, 3] as const
  ctx.strokeStyle = accent
  ctx.lineWidth = 4.5
  ctx.lineJoin = "miter"
  ctx.beginPath()

  for (let row = 0; row < 6; row += 1) {
    const col = sampleCols[row] ?? 0
    const px = pegOriginX + (col - row * 0.5) * pegDx
    const py = pegTopY + row * pegDy

    if (row === 0) {
      ctx.moveTo(px, 22)
    }

    ctx.lineTo(px, py)
  }

  ctx.lineTo(pegOriginX + 0.5 * pegDx, h - 18)
  ctx.stroke()

  for (let row = 0; row < 6; row += 1) {
    const py = pegTopY + row * pegDy

    for (let col = 0; col <= row; col += 1) {
      const px = pegOriginX + (col - row * 0.5) * pegDx
      const onPath = sampleCols[row] === col
      ctx.beginPath()
      ctx.arc(px, py, onPath ? 6.8 : 5.2, 0, Math.PI * 2)
      ctx.fillStyle = onPath ? accent : Bone
      ctx.fill()

      if (onPath) {
        ctx.beginPath()
        ctx.arc(px, py, 2.5, 0, Math.PI * 2)
        ctx.fillStyle = ArtBg
        ctx.fill()
      }
    }
  }

  for (let c = 0; c < 3; c += 1) {
    const cx = 194 + c * 12
    ctx.fillStyle = c === 2 ? Bone : accent
    ctx.beginPath()
    ctx.moveTo(cx, 92)
    ctx.lineTo(cx + 8, 102)
    ctx.lineTo(cx, 112)
    ctx.lineTo(cx - 4, 112)
    ctx.lineTo(cx + 4, 102)
    ctx.lineTo(cx - 4, 92)
    ctx.closePath()
    ctx.fill()
  }

  const baseY = h - 30
  const curveLeft = 232
  const curveRight = w - 18
  const muX = (curveLeft + curveRight) * 0.5
  const sigma = 46
  const amp = 134

  const bellY = (x: number): number => {
    const z = (x - muX) / sigma

    return baseY - amp * Math.exp(-0.5 * z * z)
  }

  const traceBell = (x0: number, x1: number): void => {
    ctx.beginPath()
    ctx.moveTo(x0, baseY)

    for (let x = x0; x <= x1; x += 2) {
      ctx.lineTo(x, bellY(x))
    }

    ctx.lineTo(x1, bellY(x1))
    ctx.lineTo(x1, baseY)
    ctx.closePath()
  }

  traceBell(curveLeft, curveRight)
  ctx.fillStyle = "rgba(106, 182, 108, 0.26)"
  ctx.fill()

  traceBell(muX - sigma, muX + sigma)
  ctx.fillStyle = accent
  ctx.fill()

  ctx.strokeStyle = ArtBg
  ctx.lineWidth = 2.5

  for (let bx = muX - sigma + 16; bx < muX + sigma; bx += 16) {
    ctx.beginPath()
    ctx.moveTo(bx, baseY)
    ctx.lineTo(bx, bellY(bx))
    ctx.stroke()
  }

  ctx.beginPath()

  for (let x = curveLeft; x <= curveRight; x += 2) {
    const y = bellY(x)

    if (x === curveLeft) {
      ctx.moveTo(x, y)
    } else {
      ctx.lineTo(x, y)
    }
  }

  ctx.strokeStyle = Bone
  ctx.lineWidth = 4.2
  ctx.stroke()

  ctx.strokeStyle = Bone
  ctx.lineWidth = 2
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(muX, 22)
  ctx.lineTo(muX, baseY)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.fillStyle = Bone
  fillDiamond(ctx, muX, bellY(muX), 7.5)

  ctx.strokeStyle = Bone
  ctx.lineWidth = 3.2
  ctx.beginPath()
  ctx.moveTo(curveLeft - 4, baseY)
  ctx.lineTo(curveRight + 4, baseY)
  ctx.stroke()

  ctx.lineWidth = 2.2

  for (let t = 0; t <= 10; t += 1) {
    const tx = curveLeft + ((curveRight - curveLeft) * t) / 10
    const major = t === 0 || t === 5 || t === 10
    ctx.beginPath()
    ctx.moveTo(tx, baseY)
    ctx.lineTo(tx, baseY + (major ? 12 : 7))
    ctx.stroke()
  }
}

const drawForkDeckArt = (ctx: CanvasRenderingContext2D, w: number, h: number, accent: string): void => {
  ctx.fillStyle = "rgba(78, 150, 201, 0.22)"

  for (let gx = 20; gx < w; gx += 22) {
    for (let gy = 18; gy < h; gy += 22) {
      ctx.fillRect(gx - 1, gy - 1, 2.5, 2.5)
    }
  }

  ctx.strokeStyle = "rgba(78, 150, 201, 0.42)"
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.moveTo(16, h * 0.5)
  ctx.lineTo(w - 16, h * 0.5)
  ctx.stroke()

  const cardW = 106
  const cardH = 146

  const drawCardFrame = (cx: number, cy: number, angleDeg: number, bg: string, border: string | null): void => {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate((angleDeg * Math.PI) / 180)
    drawRoundedBox(ctx, -cardW * 0.5 - 5, -cardH * 0.5 - 5, cardW + 10, cardH + 10, 10)
    ctx.fillStyle = ArtBg
    ctx.fill()

    drawRoundedBox(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, 7)
    ctx.fillStyle = bg
    ctx.fill()

    if (border !== null) {
      ctx.strokeStyle = border
      ctx.lineWidth = 5.5
      ctx.stroke()
    }
  }

  drawCardFrame(124, 108, -14, accent, null)
  ctx.fillStyle = ArtBg
  ctx.fillRect(-cardW * 0.5 + 10, -cardH * 0.5 + 10, 16, 5)
  ctx.fillRect(cardW * 0.5 - 26, cardH * 0.5 - 15, 16, 5)
  ctx.fillStyle = Bone
  ctx.beginPath()
  ctx.moveTo(0, -35)
  ctx.lineTo(35, 28)
  ctx.lineTo(-35, 28)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = ArtBg
  ctx.beginPath()
  ctx.moveTo(0, -10)
  ctx.lineTo(14, 16)
  ctx.lineTo(-14, 16)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  drawCardFrame(356, 108, 14, "#182436", accent)
  ctx.fillStyle = Bone
  ctx.fillRect(-cardW * 0.5 + 12, -cardH * 0.5 + 12, 16, 5)
  ctx.fillRect(cardW * 0.5 - 28, cardH * 0.5 - 17, 16, 5)
  ctx.fillStyle = accent
  ctx.beginPath()

  for (let i = 0; i < 6; i += 1) {
    const a = (i * Math.PI) / 3 - Math.PI * 0.5
    const hx = Math.cos(a) * 35
    const hy = Math.sin(a) * 37

    if (i === 0) {
      ctx.moveTo(hx, hy)
    } else {
      ctx.lineTo(hx, hy)
    }
  }

  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = Bone
  ctx.beginPath()
  ctx.moveTo(0, -18)
  ctx.lineTo(16, -7)
  ctx.lineTo(16, 9)
  ctx.lineTo(0, 21)
  ctx.lineTo(-16, 9)
  ctx.lineTo(-16, -7)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = "#182436"
  ctx.fillRect(-4, -9, 8, 18)
  ctx.restore()

  drawCardFrame(240, 100, -1.5, Bone, null)
  ctx.fillStyle = accent
  ctx.fillRect(-cardW * 0.5 + 10, -cardH * 0.5 + 10, 18, 6)
  ctx.fillRect(cardW * 0.5 - 28, cardH * 0.5 - 16, 18, 6)

  ctx.fillStyle = ArtBg
  ctx.beginPath()
  ctx.moveTo(36, -48)
  ctx.lineTo(14, 6)
  ctx.lineTo(-34, 48)
  ctx.lineTo(-12, -8)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = accent
  ctx.beginPath()
  ctx.moveTo(36, -48)
  ctx.lineTo(26, -12)
  ctx.lineTo(-34, 48)
  ctx.lineTo(8, 2)
  ctx.closePath()
  ctx.fill()

  ctx.strokeStyle = ArtBg
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(-26, -24)
  ctx.lineTo(-10, -8)
  ctx.moveTo(10, 12)
  ctx.lineTo(26, 28)
  ctx.stroke()
  ctx.restore()
}

const drawForkGenArt = (ctx: CanvasRenderingContext2D, w: number, h: number, accent: string): void => {
  ctx.fillStyle = "#091316"
  ctx.fillRect(0, 0, w, h)

  ctx.strokeStyle = "rgba(69, 176, 139, 0.15)"
  ctx.lineWidth = 1

  for (let gx = 20; gx < w; gx += 20) {
    ctx.beginPath()
    ctx.moveTo(gx, 0)
    ctx.lineTo(gx, h)
    ctx.stroke()
  }

  for (let gy = 20; gy < h; gy += 20) {
    ctx.beginPath()
    ctx.moveTo(0, gy)
    ctx.lineTo(w, gy)
    ctx.stroke()
  }

  ctx.fillStyle = "rgba(69, 176, 139, 0.16)"
  ctx.fillRect(34, 54, 94, 96)
  ctx.fillRect(128, 28, 128, 148)
  ctx.fillRect(256, 24, 190, 68)
  ctx.fillStyle = "rgba(243, 239, 230, 0.06)"
  ctx.fillRect(256, 110, 156, 68)

  ctx.save()
  ctx.beginPath()
  ctx.rect(256, 110, 156, 68)
  ctx.clip()
  ctx.strokeStyle = "rgba(243, 239, 230, 0.12)"
  ctx.lineWidth = 2

  for (let hx = 240; hx < 444; hx += 14) {
    ctx.beginPath()
    ctx.moveTo(hx, 110)
    ctx.lineTo(hx - 48, 178)
    ctx.stroke()
  }

  ctx.restore()

  ctx.strokeStyle = Bone
  ctx.lineWidth = 5
  ctx.lineCap = "square"

  const wallSegments: readonly (readonly [number, number, number, number])[] = [
    [34, 54, 128, 54],
    [34, 54, 34, 150],
    [34, 150, 128, 150],
    [128, 28, 256, 28],
    [128, 176, 256, 176],
    [128, 28, 128, 84],
    [128, 120, 128, 176],
    [256, 24, 446, 24],
    [446, 24, 446, 92],
    [256, 92, 446, 92],
    [256, 24, 256, 44],
    [256, 76, 256, 124],
    [256, 162, 256, 178],
    [256, 110, 412, 110],
    [412, 110, 412, 178],
    [256, 178, 412, 178],
  ]

  for (const [x0, y0, x1, y1] of wallSegments) {
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.lineTo(x1, y1)
    ctx.stroke()
  }

  ctx.fillStyle = accent
  ctx.fillRect(124, 84, 8, 5)
  ctx.fillRect(124, 115, 8, 5)
  ctx.fillRect(252, 44, 8, 5)
  ctx.fillRect(252, 71, 8, 5)
  ctx.fillRect(252, 124, 8, 5)
  ctx.fillRect(252, 157, 8, 5)

  ctx.fillStyle = Bone
  ctx.fillRect(158, 48, 12, 12)
  ctx.fillRect(158, 144, 12, 12)

  ctx.strokeStyle = "rgba(69, 176, 139, 0.72)"
  ctx.lineWidth = 5.5
  ctx.lineJoin = "miter"
  ctx.setLineDash([8, 6])
  ctx.beginPath()
  ctx.moveTo(202, 102)
  ctx.lineTo(202, 156)
  ctx.lineTo(342, 156)
  ctx.lineTo(342, 132)
  ctx.lineTo(212, 132)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.strokeStyle = Bone
  ctx.lineWidth = 5
  ctx.beginPath()
  ctx.moveTo(368, 132)
  ctx.lineTo(392, 156)
  ctx.moveTo(392, 132)
  ctx.lineTo(368, 156)
  ctx.stroke()

  ctx.strokeStyle = accent
  ctx.lineWidth = 8.5
  ctx.lineCap = "butt"
  ctx.lineJoin = "miter"
  ctx.beginPath()
  ctx.moveTo(56, 102)
  ctx.lineTo(202, 102)
  ctx.lineTo(202, 58)
  ctx.lineTo(396, 58)
  ctx.stroke()

  ctx.fillStyle = Bone
  fillDiamond(ctx, 56, 102, 11)

  const drawLeftChevron = (cx: number, cy: number): void => {
    ctx.beginPath()
    ctx.moveTo(cx + 9, cy - 10)
    ctx.lineTo(cx - 1, cy)
    ctx.lineTo(cx + 9, cy + 10)
    ctx.lineTo(cx + 1, cy + 10)
    ctx.lineTo(cx - 9, cy)
    ctx.lineTo(cx + 1, cy - 10)
    ctx.closePath()
    ctx.fill()
  }

  ctx.fillStyle = Bone
  drawLeftChevron(284, 132)
  drawLeftChevron(302, 132)

  ctx.fillStyle = accent
  ctx.fillRect(398, 42, 30, 32)
  ctx.fillStyle = Bone
  ctx.fillRect(407, 50, 12, 16)
}

const drawForkStoryArt = (ctx: CanvasRenderingContext2D, w: number, h: number): void => {
  ctx.strokeStyle = "rgba(196, 185, 165, 0.1)"
  ctx.lineWidth = 1

  for (let gy = 26; gy < h; gy += 26) {
    ctx.beginPath()
    ctx.moveTo(0, gy)
    ctx.lineTo(w, gy)
    ctx.stroke()
  }

  ctx.fillStyle = "#5F584D"
  ctx.fillRect(24, 38, 212, 134)

  ctx.fillStyle = Bone
  ctx.beginPath()
  ctx.moveTo(34, 30)
  ctx.lineTo(126, 38)
  ctx.lineTo(126, 166)
  ctx.lineTo(34, 158)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = StoryParchment
  ctx.beginPath()
  ctx.moveTo(134, 38)
  ctx.lineTo(226, 30)
  ctx.lineTo(226, 158)
  ctx.lineTo(134, 166)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = ArtBg
  ctx.fillRect(126, 36, 8, 132)

  ctx.fillStyle = "#2A2E36"
  const leftLines = [66, 58, 70, 50, 62] as const

  for (const [idx, len] of leftLines.entries()) {
    ctx.fillRect(46, 52 + idx * 20, len, 5)
  }

  ctx.fillStyle = "rgba(17, 21, 28, 0.35)"

  for (let i = 0; i < 4; i += 1) {
    ctx.fillRect(148, 52 + i * 24, 62, 4)
  }

  const cy = h * 0.5

  ctx.fillStyle = StoryVermilion
  ctx.beginPath()
  ctx.moveTo(123, 12)
  ctx.lineTo(130, 19)
  ctx.lineTo(137, 12)
  ctx.lineTo(137, cy + 7)
  ctx.lineTo(123, cy + 7)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = StoryVermilionFold
  ctx.beginPath()
  ctx.moveTo(123, cy - 7)
  ctx.lineTo(137, cy - 7)
  ctx.lineTo(137, cy + 7)
  ctx.closePath()
  ctx.fill()

  ctx.strokeStyle = StoryVermilion
  ctx.lineWidth = 14
  ctx.lineCap = "butt"
  ctx.lineJoin = "miter"
  ctx.beginPath()
  ctx.moveTo(137, cy)
  ctx.lineTo(258, cy)
  ctx.stroke()

  ctx.lineWidth = 10.5
  ctx.beginPath()
  ctx.moveTo(254, cy)
  ctx.lineTo(308, 44)
  ctx.lineTo(432, 44)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(254, cy)
  ctx.lineTo(426, cy)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(254, cy)
  ctx.lineTo(308, h - 44)
  ctx.lineTo(432, h - 44)
  ctx.stroke()

  ctx.fillStyle = StoryVermilion
  ctx.beginPath()
  ctx.moveTo(418, cy - 11)
  ctx.lineTo(458, cy - 11)
  ctx.lineTo(444, cy)
  ctx.lineTo(458, cy + 11)
  ctx.lineTo(418, cy + 11)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = ArtBg
  fillDiamond(ctx, 256, cy, 18)
  ctx.fillStyle = Bone
  fillDiamond(ctx, 256, cy, 11.5)

  ctx.fillStyle = Bone
  fillDiamond(ctx, 434, 44, 12.5)

  ctx.fillStyle = ArtBg
  ctx.beginPath()
  ctx.arc(354, cy, 10.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = Bone
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.arc(354, cy, 10.5, 0, Math.PI * 2)
  ctx.stroke()

  ctx.fillStyle = ArtBg
  ctx.beginPath()
  ctx.arc(434, h - 44, 12.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = StoryParchment
  ctx.lineWidth = 4.5
  ctx.beginPath()
  ctx.arc(434, h - 44, 12.5, 0, Math.PI * 2)
  ctx.stroke()
}

const drawStationCircle = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  ringColor: string,
  outerKnockout = false
): void => {
  if (outerKnockout) {
    ctx.fillStyle = ArtBg
    ctx.beginPath()
    ctx.arc(cx, cy, r + 4.5, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.fillStyle = ArtBg
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = ringColor
  ctx.lineWidth = 4.5
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.stroke()
}

const drawForkFlowArt = (ctx: CanvasRenderingContext2D, w: number, h: number, accent: string): void => {
  ctx.strokeStyle = "rgba(92, 133, 184, 0.14)"
  ctx.lineWidth = 1.5

  for (const vx of [96, 198, 300, 402]) {
    ctx.beginPath()
    ctx.moveTo(vx, 0)
    ctx.lineTo(vx, h)
    ctx.stroke()
  }

  const cy = h * 0.5
  const gateX = 198

  ctx.strokeStyle = accent
  ctx.lineWidth = 18
  ctx.lineCap = "butt"
  ctx.beginPath()
  ctx.moveTo(12, cy)
  ctx.lineTo(gateX - 10, cy)
  ctx.stroke()

  ctx.strokeStyle = Bone
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(12, cy)
  ctx.lineTo(gateX - 36, cy)
  ctx.stroke()

  ctx.strokeStyle = accent
  ctx.lineWidth = 13
  ctx.lineJoin = "miter"
  ctx.beginPath()
  ctx.moveTo(gateX, cy - 20)
  ctx.lineTo(gateX + 58, 42)
  ctx.lineTo(w - 30, 42)
  ctx.stroke()

  ctx.strokeStyle = FlowBrass
  ctx.lineWidth = 13
  ctx.beginPath()
  ctx.moveTo(gateX + 20, cy)
  ctx.lineTo(w - 28, cy)
  ctx.stroke()

  ctx.strokeStyle = Bone
  ctx.lineWidth = 13
  ctx.beginPath()
  ctx.moveTo(gateX, cy + 20)
  ctx.lineTo(gateX + 58, h - 42)
  ctx.lineTo(w - 30, h - 42)
  ctx.stroke()

  drawStationCircle(ctx, 60, cy, 12, Bone)
  drawStationCircle(ctx, 122, cy, 12, Bone)

  drawStationCircle(ctx, 340, 42, 11, Bone)
  drawStationCircle(ctx, w - 34, 42, 13, Bone)

  drawStationCircle(ctx, 326, cy, 11, Bone)
  drawStationCircle(ctx, 392, cy, 11, Bone)
  ctx.fillStyle = FlowBrass
  ctx.fillRect(w - 46, cy - 13, 26, 26)
  ctx.fillStyle = ArtBg
  ctx.fillRect(w - 39, cy - 6, 12, 12)

  drawStationCircle(ctx, 340, h - 42, 11, accent, true)
  drawStationCircle(ctx, w - 34, h - 42, 13, accent, true)

  ctx.fillStyle = ArtBg
  fillDiamond(ctx, gateX, cy, 48)
  ctx.fillStyle = FlowBrass
  fillDiamond(ctx, gateX, cy, 41)
  ctx.fillStyle = ArtBg
  fillDiamond(ctx, gateX, cy, 21)
  ctx.fillStyle = Bone
  fillDiamond(ctx, gateX, cy, 9)
}

const drawForkParseArt = (ctx: CanvasRenderingContext2D, w: number, h: number, accent: string): void => {
  ctx.strokeStyle = "rgba(152, 109, 194, 0.15)"
  ctx.lineWidth = 1

  for (const gy of [30, 66, 102, 138, 174]) {
    ctx.beginPath()
    ctx.moveTo(0, gy)
    ctx.lineTo(w, gy)
    ctx.stroke()
  }

  const cy = h * 0.5
  const apexX = 122
  const apexY = 28
  const baseLeftX = 70
  const baseRightX = 174
  const baseY = 172

  ctx.strokeStyle = Bone
  ctx.lineWidth = 10
  ctx.beginPath()
  ctx.moveTo(14, cy)
  ctx.lineTo(97, cy)
  ctx.stroke()

  ctx.fillStyle = "rgba(152, 109, 194, 0.28)"
  ctx.beginPath()
  ctx.moveTo(apexX, apexY)
  ctx.lineTo(baseRightX, baseY)
  ctx.lineTo(baseLeftX, baseY)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = "rgba(184, 140, 226, 0.52)"
  ctx.beginPath()
  ctx.moveTo(96, cy)
  ctx.lineTo(150, cy - 26)
  ctx.lineTo(158, cy + 26)
  ctx.closePath()
  ctx.fill()

  ctx.strokeStyle = Bone
  ctx.lineWidth = 6.5
  ctx.lineJoin = "miter"
  ctx.beginPath()
  ctx.moveTo(apexX, apexY)
  ctx.lineTo(baseRightX, baseY)
  ctx.lineTo(baseLeftX, baseY)
  ctx.closePath()
  ctx.stroke()

  const rootX = 236
  const midX = 326
  const leafX = 414
  const midYs = [52, 152] as const
  const leafYs = [28, 76, 128, 176] as const

  ctx.strokeStyle = ParseBright
  ctx.lineWidth = 7.5
  ctx.beginPath()
  ctx.moveTo(153, cy)
  ctx.lineTo(rootX, cy)
  ctx.stroke()

  ctx.strokeStyle = ParseBright
  ctx.lineWidth = 5.5

  for (const my of midYs) {
    ctx.beginPath()
    ctx.moveTo(rootX, cy)
    ctx.lineTo(midX, my)
    ctx.stroke()
  }

  ctx.strokeStyle = Bone
  ctx.lineWidth = 4

  for (const [mIdx, my] of midYs.entries()) {
    const l0 = leafYs[mIdx * 2] ?? cy
    const l1 = leafYs[mIdx * 2 + 1] ?? cy
    ctx.beginPath()
    ctx.moveTo(midX, my)
    ctx.lineTo(leafX, l0)
    ctx.moveTo(midX, my)
    ctx.lineTo(leafX, l1)
    ctx.stroke()
  }

  for (const [idx, ly] of leafYs.entries()) {
    ctx.strokeStyle = idx % 2 === 0 ? ParseBright : Bone
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(leafX + 13, ly)
    ctx.lineTo(w - 16, ly)
    ctx.stroke()
  }

  ctx.fillStyle = ArtBg
  fillDiamond(ctx, rootX, cy, 27)
  ctx.fillStyle = ParseBright
  fillDiamond(ctx, rootX, cy, 23)
  ctx.fillStyle = Bone
  fillDiamond(ctx, rootX, cy, 9.5)

  for (const my of midYs) {
    ctx.fillStyle = ArtBg
    fillDiamond(ctx, midX, my, 20)
    ctx.fillStyle = Bone
    fillDiamond(ctx, midX, my, 16.5)
    ctx.fillStyle = accent
    fillDiamond(ctx, midX, my, 7.5)
  }

  for (const [idx, ly] of leafYs.entries()) {
    const isAccent = idx % 2 === 0
    ctx.fillStyle = ArtBg
    fillDiamond(ctx, leafX, ly, 16)
    ctx.fillStyle = isAccent ? ParseBright : Bone
    fillDiamond(ctx, leafX, ly, 13)
    ctx.fillStyle = ArtBg
    fillDiamond(ctx, leafX, ly, 4.5)
  }
}

const drawForkSimArt = (ctx: CanvasRenderingContext2D, w: number, h: number, accent: string): void => {
  const cols = 10
  const rows = 5
  const gridX = 20
  const gridY = 22
  const gridW = 312
  const gridH = h - 44
  const gap = 5
  const cellW = (gridW - gap * (cols - 1)) / cols
  const cellH = (gridH - gap * (rows - 1)) / rows

  const breachSet = new Set([7, 8, 9, 18, 19, 29, 38, 39, 49])
  const edgeSet = new Set([6, 17, 28, 37, 48])

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const idx = row * cols + col
      const x = gridX + col * (cellW + gap)
      const y = gridY + row * (cellH + gap)
      const isBreach = breachSet.has(idx)
      const isEdge = edgeSet.has(idx)

      if (isBreach) {
        ctx.fillStyle = accent
        ctx.fillRect(x, y, cellW, cellH)
        ctx.strokeStyle = Bone
        ctx.lineWidth = 2.2
        ctx.beginPath()
        ctx.moveTo(x + 6, y + 6)
        ctx.lineTo(x + cellW - 6, y + cellH - 6)
        ctx.moveTo(x + cellW - 6, y + 6)
        ctx.lineTo(x + 6, y + cellH - 6)
        ctx.stroke()
      } else if (isEdge) {
        ctx.fillStyle = "rgba(211, 105, 80, 0.36)"
        ctx.fillRect(x, y, cellW, cellH)
        ctx.strokeStyle = accent
        ctx.lineWidth = 2
        ctx.strokeRect(x + 1, y + 1, cellW - 2, cellH - 2)
      } else {
        ctx.fillStyle = (row + col) % 3 === 0 ? "#244743" : "#1A3535"
        ctx.fillRect(x, y, cellW, cellH)
        ctx.fillStyle = "#6CE2BC"
        ctx.fillRect(x + 4, y + cellH - 6, cellW - 8, 3)
      }
    }
  }

  ctx.strokeStyle = Bone
  ctx.lineWidth = 3.5
  ctx.beginPath()
  ctx.moveTo(gridX + 6.95 * (cellW + gap), gridY - 6)
  ctx.lineTo(gridX + 6.95 * (cellW + gap), gridY + gridH * 0.24)
  ctx.lineTo(gridX + 7.95 * (cellW + gap), gridY + gridH * 0.44)
  ctx.lineTo(gridX + 8.95 * (cellW + gap), gridY + gridH * 0.64)
  ctx.lineTo(gridX + 7.95 * (cellW + gap), gridY + gridH + 6)
  ctx.stroke()

  const panelX = 352
  const panelW = w - panelX - 18
  const barX = panelX + 20
  const barW = 24
  const barY = 58
  const barH = h - 98

  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = Bone
  ctx.font = `800 28px ${MonoFont}`
  ctx.fillText("50×", panelX, 34)

  ctx.fillStyle = accent
  ctx.font = `800 14px ${MonoFont}`
  ctx.fillText("TUNE", panelX + 58, 36)

  ctx.fillStyle = "#18212C"
  ctx.fillRect(barX, barY, barW, barH)
  ctx.strokeStyle = "rgba(243, 239, 230, 0.34)"
  ctx.lineWidth = 2
  ctx.strokeRect(barX, barY, barW, barH)

  const tunedH = Math.round(barH * 0.66)
  ctx.fillStyle = "#6CE2BC"
  ctx.fillRect(barX + 3, barY + barH - tunedH, barW - 6, tunedH - 3)

  ctx.fillStyle = accent
  ctx.fillRect(barX + 3, barY + 3, barW - 6, barH - tunedH - 8)

  const handleY = barY + barH - tunedH
  ctx.strokeStyle = Bone
  ctx.lineWidth = 3.5
  ctx.beginPath()
  ctx.moveTo(barX - 9, handleY)
  ctx.lineTo(barX + barW + 10, handleY)
  ctx.stroke()

  ctx.fillStyle = Bone
  fillDiamond(ctx, barX + barW + 18, handleY, 8)
  ctx.fillStyle = accent
  fillDiamond(ctx, barX + barW + 18, handleY, 3.5)

  for (let t = 0; t <= 6; t += 1) {
    const ty = barY + (barH * t) / 6
    const major = t === 0 || t === 3 || t === 6
    ctx.strokeStyle = t <= 2 ? accent : Bone
    ctx.lineWidth = major ? 2.6 : 1.6
    ctx.beginPath()
    ctx.moveTo(barX + barW + 30, ty)
    ctx.lineTo(barX + barW + (major ? 48 : 40), ty)
    ctx.stroke()
  }

  ctx.fillStyle = "rgba(108, 226, 188, 0.85)"
  ctx.fillRect(panelX, h - 26, panelW, 5)
}

const motifDrawers: Readonly<
  Record<WorkId, (ctx: CanvasRenderingContext2D, w: number, h: number, accent: string) => void>
> = {
  forkcheck: drawForkCheckArt,
  forkgame: drawForkGameArt,
  forkrace: drawForkRaceArt,
  forkprob: drawForkProbArt,
  forkdeck: drawForkDeckArt,
  forkgen: drawForkGenArt,
  forkstory: (ctx, w, h) => {
    drawForkStoryArt(ctx, w, h)
  },
  forkflow: drawForkFlowArt,
  forkparse: drawForkParseArt,
  forksim: drawForkSimArt,
}

const drawMotifById = (ctx: CanvasRenderingContext2D, id: WorkId, w: number, h: number, accent: string): void => {
  motifDrawers[id](ctx, w, h, accent)
}

const accentStripeColor = (work: Work): string => (work.id === "forkstory" ? StoryParchment : work.accent)

const secondaryMarkColor = (work: Work): string => {
  if (work.id === "forkstory") {
    return StoryVermilion
  }

  if (work.id === "forkflow") {
    return FlowBrass
  }

  if (work.id === "forkparse") {
    return ParseBright
  }

  return work.accent
}

const drawCornerBrackets = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
): void => {
  const len = 9
  ctx.strokeStyle = color
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.moveTo(x, y + len)
  ctx.lineTo(x, y)
  ctx.lineTo(x + len, y)
  ctx.moveTo(x + w - len, y)
  ctx.lineTo(x + w, y)
  ctx.lineTo(x + w, y + len)
  ctx.moveTo(x, y + h - len)
  ctx.lineTo(x, y + h)
  ctx.lineTo(x + len, y + h)
  ctx.moveTo(x + w - len, y + h)
  ctx.lineTo(x + w, y + h)
  ctx.lineTo(x + w, y + h - len)
  ctx.stroke()
}

export const paintCartridgeSilkscreen = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  work: Work
): void => {
  const primaryAccent = accentStripeColor(work)
  const badgeAccent = secondaryMarkColor(work)

  ctx.save()
  ctx.translate(x, y)

  ctx.fillStyle = LabelBg
  ctx.fillRect(0, 0, w, h)

  ctx.fillStyle = HeaderBg
  ctx.fillRect(0, 0, w, CartridgeArtWindow.y)

  ctx.fillStyle = primaryAccent
  ctx.fillRect(0, 0, w, 16)

  if (badgeAccent !== primaryAccent) {
    ctx.fillStyle = badgeAccent
    ctx.fillRect(w - 118, 0, 118, 16)
  }

  ctx.fillStyle = HeaderBg
  ctx.fillRect(w - 46, 9, 5, 7)
  ctx.fillRect(w - 35, 9, 5, 7)
  ctx.fillRect(w - 24, 9, 5, 7)

  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = Bone
  ctx.font = `800 54px ${MonoFont}`
  ctx.fillText(work.label, 18, 44, w - 116)

  const badgeX = w - 86
  const badgeY = 30
  const badgeW = 68
  const badgeH = 28
  ctx.fillStyle = "rgba(243, 239, 230, 0.08)"
  ctx.fillRect(badgeX, badgeY, badgeW, badgeH)
  ctx.strokeStyle = badgeAccent
  ctx.lineWidth = 2.2
  ctx.strokeRect(badgeX, badgeY, badgeW, badgeH)
  ctx.textAlign = "center"
  ctx.fillStyle = Bone
  ctx.font = `800 19.5px ${MonoFont}`
  ctx.fillText("ROM", badgeX + badgeW * 0.5, badgeY + badgeH * 0.5 + 1)

  ctx.fillStyle = ArtBg
  ctx.fillRect(CartridgeArtWindow.x, CartridgeArtWindow.y, CartridgeArtWindow.w, CartridgeArtWindow.h)

  ctx.save()
  ctx.beginPath()
  ctx.rect(CartridgeArtWindow.x, CartridgeArtWindow.y, CartridgeArtWindow.w, CartridgeArtWindow.h)
  ctx.clip()
  ctx.translate(CartridgeArtWindow.x, CartridgeArtWindow.y)
  drawMotifById(ctx, work.id, CartridgeArtWindow.w, CartridgeArtWindow.h, work.accent)
  ctx.restore()

  ctx.strokeStyle = "rgba(243, 239, 230, 0.22)"
  ctx.lineWidth = 1.5
  ctx.strokeRect(
    CartridgeArtWindow.x + 0.75,
    CartridgeArtWindow.y + 0.75,
    CartridgeArtWindow.w - 1.5,
    CartridgeArtWindow.h - 1.5
  )
  drawCornerBrackets(
    ctx,
    CartridgeArtWindow.x,
    CartridgeArtWindow.y,
    CartridgeArtWindow.w,
    CartridgeArtWindow.h,
    badgeAccent
  )

  const footerY = CartridgeArtWindow.y + CartridgeArtWindow.h
  ctx.fillStyle = FooterBg
  ctx.fillRect(0, footerY, w, h - footerY)

  ctx.fillStyle = "rgba(243, 239, 230, 0.16)"
  ctx.fillRect(16, footerY, w - 32, 1.5)

  const footerCenterY = (footerY + h) / 2
  ctx.fillStyle = badgeAccent
  ctx.fillRect(18, footerCenterY - 12, 8, 24)

  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = Bone
  ctx.font = `800 34px ${MonoFont}`
  ctx.fillText(work.code, 34, footerCenterY + 1)

  ctx.textAlign = "right"
  ctx.fillStyle = MutedInk
  ctx.font = `700 19.5px ${MonoFont}`
  ctx.fillText(work.category, w - 76, footerCenterY + 1, 210)

  const barWidths = [3, 6, 2, 4, 7, 3] as const
  let barX = w - 62
  ctx.fillStyle = primaryAccent

  for (const bw of barWidths) {
    ctx.fillRect(barX, footerCenterY - 9, bw, 18)
    barX += bw + 4
  }

  ctx.strokeStyle = "rgba(243, 239, 230, 0.12)"
  ctx.lineWidth = 1.5
  ctx.strokeRect(8.75, 8.75, w - 17.5, h - 17.5)

  ctx.restore()
}
