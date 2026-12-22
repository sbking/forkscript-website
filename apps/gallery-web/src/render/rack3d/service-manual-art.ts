import { alchemyTriangle, badgeArt } from "#domain/badges"

export const serviceCoverWidth = 768

export const serviceCoverHeight = 1024

export const serviceCoverFonts = ['700 100px "Barlow Semi Condensed"', '600 40px "IBM Plex Mono"'] as const

const cameraStretch = 2.55

const spineWidth = 54

const column = { left: 222, right: 716, width: 494 } as const

const wordmarkBox = { left: 30.75, top: 58, bottom: 90, width: 118.5 } as const

const strip = { top: 297, height: 37, baseline: 327 } as const

const displayFont = '"Barlow Semi Condensed", "Space Grotesk", sans-serif'

const monoFont = '"IBM Plex Mono", monospace'

const Slate = "#21272b"

const Cloth = "#161b1e"

const Brass = "#edc888"

const Copper = "#c98f55"

const Sage = "#a3c473"

const Ivory = "#fff0c9"

const Ink = "#1b1a14"

const testPoints = [
  { x: 236, label: "TP1 R2" },
  { x: 340, label: "TP2 DO-SQLITE" },
  { x: 506, label: "TP3 HMAC" },
] as const

const traces = [
  "M180 118V340L200 360H226",
  "M164 126.5V352L184 372H318L330 360",
  "M148 129V361L170 383H473L496 360",
  "M132 126.5V214L108 238V362",
  "M116 118V170L92 194V276",
  "M604 360H664",
] as const

const vias = [
  [108, 366],
  [92, 280],
] as const

const grainFrom = (seed: number) => {
  let state = seed

  return () => {
    state = (state * 48_271) % 2_147_483_647

    return state / 2_147_483_647
  }
}

const press = (ctx: CanvasRenderingContext2D, paint: () => void) => {
  ctx.save()
  ctx.shadowColor = "#04070ad9"
  ctx.shadowBlur = 3
  ctx.shadowOffsetY = 6
  paint()
  ctx.shadowColor = "transparent"
  paint()
  ctx.restore()
}

const paintStock = (ctx: CanvasRenderingContext2D) => {
  const grain = grainFrom(4091)
  ctx.fillStyle = Slate
  ctx.fillRect(0, 0, serviceCoverWidth, serviceCoverHeight)

  for (let y = 0; y < serviceCoverHeight; y += 4) {
    ctx.fillStyle = grain() > 0.5 ? "#ffffff07" : "#0000001a"
    ctx.fillRect(0, y, serviceCoverWidth, 2)
  }

  for (let x = 0; x < serviceCoverWidth; x += 4) {
    ctx.fillStyle = grain() > 0.5 ? "#ffffff06" : "#00000016"
    ctx.fillRect(x, 0, 2, serviceCoverHeight)
  }

  ctx.lineWidth = 1.5

  for (let i = 0; i < 340; i += 1) {
    const x = grain() * serviceCoverWidth
    const y = grain() * serviceCoverHeight
    const angle = grain() * Math.PI
    const length = 5 + grain() * 13
    ctx.strokeStyle = grain() > 0.5 ? "#f3e3c217" : "#05080a2e"
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length)
    ctx.stroke()
  }

  const sheen = ctx.createLinearGradient(0, 0, serviceCoverWidth, serviceCoverHeight)
  sheen.addColorStop(0, "#fff3d614")
  sheen.addColorStop(0.45, "#fff3d600")
  sheen.addColorStop(1, "#0000002e")
  ctx.fillStyle = sheen
  ctx.fillRect(0, 0, serviceCoverWidth, serviceCoverHeight)
}

const paintSpine = (ctx: CanvasRenderingContext2D) => {
  ctx.fillStyle = Cloth
  ctx.fillRect(0, 0, spineWidth, serviceCoverHeight)

  for (let y = 0; y < serviceCoverHeight; y += 6) {
    ctx.fillStyle = y % 12 === 0 ? "#ffffff0d" : "#00000038"
    ctx.fillRect(0, y, spineWidth, 3)
  }

  ctx.fillStyle = "#05080a99"
  ctx.fillRect(spineWidth, 0, 4, serviceCoverHeight)
  ctx.fillStyle = "#fff3d624"
  ctx.fillRect(spineWidth + 4, 0, 3, serviceCoverHeight)

  for (const y of [228, 716]) {
    press(ctx, () => {
      ctx.fillStyle = "#b9bfbd"
      ctx.beginPath()
      ctx.roundRect(25, y, 7, 80, 3)
      ctx.fill()
    })
  }
}

const paintWear = (ctx: CanvasRenderingContext2D) => {
  const side = ctx.createLinearGradient(serviceCoverWidth - 16, 0, serviceCoverWidth, 0)
  side.addColorStop(0, "#e4cfa400")
  side.addColorStop(1, "#e4cfa42e")
  ctx.fillStyle = side
  ctx.fillRect(serviceCoverWidth - 16, 0, 16, serviceCoverHeight)

  const foot = ctx.createLinearGradient(0, serviceCoverHeight - 22, 0, serviceCoverHeight)
  foot.addColorStop(0, "#e4cfa400")
  foot.addColorStop(1, "#e4cfa438")
  ctx.fillStyle = foot
  ctx.fillRect(0, serviceCoverHeight - 22, serviceCoverWidth, 22)
}

const paintRule = (ctx: CanvasRenderingContext2D) => {
  press(ctx, () => {
    ctx.strokeStyle = "#c69a5b"
    ctx.lineWidth = 3.5
    ctx.strokeRect(80, 13, 656, 378)
  })
  ctx.strokeStyle = "#c69a5b8c"
  ctx.lineWidth = 1.2
  ctx.strokeRect(87, 17, 642, 370)
}

const paintTraces = (ctx: CanvasRenderingContext2D) => {
  ctx.strokeStyle = Copper
  ctx.lineWidth = 4
  ctx.lineJoin = "round"
  ctx.lineCap = "butt"

  for (const trace of traces) {
    ctx.stroke(new Path2D(trace))
  }

  ctx.strokeStyle = Brass
  ctx.lineWidth = 2.6

  for (const [x, y] of vias) {
    ctx.beginPath()
    ctx.arc(x, y, 4.4, 0, 2 * Math.PI)
    ctx.stroke()
  }
}

const paintCrest = (ctx: CanvasRenderingContext2D, x: number, y: number, scale: number) => {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  ctx.translate(-12, -12)
  ctx.lineWidth = 1.75
  ctx.lineJoin = "round"
  ctx.strokeStyle = Sage
  ctx.beginPath()
  ctx.arc(12, 12, 9.5, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.strokeStyle = Brass
  ctx.stroke(new Path2D(alchemyTriangle))
  ctx.fillStyle = "#d8835a"
  ctx.beginPath()
  ctx.arc(12, 12, 1.7, 0, 2 * Math.PI)
  ctx.fill()
  ctx.restore()
}

const paintWordmark = (ctx: CanvasRenderingContext2D) => {
  const letters = new Path2D(badgeArt.alchemy.wordmark)
  const fillPath = ctx.fill.bind(ctx)
  const scale = column.width / wordmarkBox.width
  const foil = ctx.createLinearGradient(0, wordmarkBox.top, 0, wordmarkBox.bottom)
  foil.addColorStop(0, "#fffbec")
  foil.addColorStop(0.5, badgeArt.alchemy.ink)
  foil.addColorStop(1, "#f0cb83")
  ctx.save()
  ctx.translate(column.left, 22)
  ctx.scale(scale, scale)
  ctx.translate(-wordmarkBox.left, -wordmarkBox.top)
  ctx.fillStyle = foil
  ctx.strokeStyle = foil
  ctx.lineWidth = 0.55
  ctx.lineJoin = "round"
  fillPath(letters)
  ctx.stroke(letters)
  ctx.restore()
}

const paintTitle = (ctx: CanvasRenderingContext2D) => {
  ctx.font = `700 100px ${displayFont}`
  const size = Math.min(88, (100 * column.width) / ctx.measureText("INSTALLATION").width)
  ctx.font = `700 ${size}px ${displayFont}`
  ctx.fillStyle = Ivory
  ctx.fillText("INSTALLATION", column.left, 210)
  ctx.fillText("GUIDE", column.left, 283)
  const packageLeft = column.left + ctx.measureText("GUIDE").width + 26
  ctx.font = `600 22px ${monoFont}`
  ctx.fillStyle = Brass
  ctx.textAlign = "right"
  ctx.fillText("@forkscript/alchemy", column.right, 283, column.right - packageLeft)
  ctx.textAlign = "left"
}

const paintStrip = (ctx: CanvasRenderingContext2D) => {
  const foil = ctx.createLinearGradient(0, strip.top, 0, strip.top + strip.height)
  foil.addColorStop(0, "#f5cd8a")
  foil.addColorStop(0.55, "#dfab5c")
  foil.addColorStop(1, "#c08c45")
  press(ctx, () => {
    ctx.fillStyle = foil
    ctx.fillRect(spineWidth + 7, strip.top, serviceCoverWidth, strip.height)
  })
  ctx.fillStyle = Ink
  ctx.font = `600 29px ${monoFont}`
  ctx.fillText("EFFECT CLOUD · DO + R2", column.left, strip.baseline, 392)
  ctx.font = `600 20px ${monoFont}`
  ctx.textAlign = "right"
  ctx.fillText("REV 2.0", column.right, strip.baseline, 100)
  ctx.textAlign = "left"
}

const paintTestPoints = (ctx: CanvasRenderingContext2D) => {
  ctx.font = `600 15px ${monoFont}`

  for (const { x, label } of testPoints) {
    ctx.beginPath()
    ctx.arc(x, 360, 8.5, 0, 2 * Math.PI)
    ctx.fillStyle = Cloth
    ctx.fill()
    ctx.strokeStyle = Brass
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.fillStyle = Ivory
    ctx.fillText(label, x + 16, 365)
  }
}

const paintSeal = (ctx: CanvasRenderingContext2D) => {
  ctx.save()
  ctx.translate(686, 363)
  ctx.beginPath()
  ctx.arc(0, 0, 21, 0, 2 * Math.PI)
  ctx.fillStyle = "#2b382c"
  ctx.fill()
  ctx.strokeStyle = Brass
  ctx.lineWidth = 3
  ctx.stroke()
  ctx.strokeStyle = Sage
  ctx.lineWidth = 2
  ctx.setLineDash([2.4, 2.3])
  ctx.beginPath()
  ctx.arc(0, 0, 17, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.scale(1.15, 1.15)
  ctx.translate(-12, -12.6)
  ctx.lineWidth = 2
  ctx.lineJoin = "round"
  ctx.stroke(new Path2D(alchemyTriangle))
  ctx.restore()
}

export const paintServiceManualCover = (ctx: CanvasRenderingContext2D): void => {
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, serviceCoverWidth, serviceCoverHeight)
  ctx.clip()
  ctx.textAlign = "left"
  ctx.textBaseline = "alphabetic"
  paintStock(ctx)
  paintSpine(ctx)

  ctx.save()
  ctx.scale(1, cameraStretch)
  paintRule(ctx)
  paintTraces(ctx)
  press(ctx, () => {
    paintCrest(ctx, 148, 76, 5.1)
    paintWordmark(ctx)
    paintTitle(ctx)
  })
  paintStrip(ctx)
  paintTestPoints(ctx)
  paintSeal(ctx)
  ctx.restore()

  paintWear(ctx)
  ctx.restore()
}
