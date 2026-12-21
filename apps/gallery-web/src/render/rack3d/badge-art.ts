import { badgeArt, stars, glints, effectLayers, effectBase, psychoScriptArt, alchemyTriangle } from "#domain/badges"
import type { Badge } from "#domain/badges"

export const drawRoundedRect = (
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

const drawBadgeLogo = (ctx: CanvasRenderingContext2D, badge: Badge): void => {
  ctx.save()
  ctx.lineJoin = "round"
  const fillPath = ctx.fill.bind(ctx)

  if (badge === "psychoscript") {
    for (const { x, y, angle, sx, sy, paths } of psychoScriptArt) {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate((angle * Math.PI) / 180)
      ctx.scale(sx, sy)

      for (const { d, fill } of paths) {
        ctx.fillStyle = fill
        fillPath(new Path2D(d))
      }

      ctx.restore()
    }
  } else if (badge === "alchemy") {
    ctx.translate(66, 5)
    ctx.scale(2, 2)
    ctx.strokeStyle = "#a3c473"
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(12, 12, 9.5, 0, 2 * Math.PI)
    ctx.stroke()
    ctx.stroke(new Path2D(alchemyTriangle))
    ctx.beginPath()
    ctx.arc(12, 12, 1.3, 0, 2 * Math.PI)
    ctx.fillStyle = "#d8835a"
    ctx.fill()
  } else {
    ctx.translate(badge === "effect" ? 32 : 90, badge === "effect" ? 33 : 29)
    const scale = badge === "effect" ? 0.255 : 0.3
    ctx.scale(scale, scale)
    ctx.translate(-90, -90)
    ctx.fillStyle = "white"
    fillPath(new Path2D(effectLayers), "evenodd")
    fillPath(new Path2D(effectBase))
  }

  ctx.restore()
}

export const drawBadge = (
  ctx: CanvasRenderingContext2D,
  badge: Badge,
  left: number,
  top: number,
  width: number,
  height: number
): void => {
  const art = badgeArt[badge]
  ctx.save()
  ctx.translate(left, top)
  ctx.scale(width / 180, height / 100)
  ctx.translate(90, 50)
  ctx.rotate((art.tilt * Math.PI) / 180)
  ctx.translate(-90, -50)

  const metal = ctx.createLinearGradient(0, 0, 172, 105)
  metal.addColorStop(0, art.edge)
  metal.addColorStop(0.22, "#ffffff")
  metal.addColorStop(0.46, "#646771")
  metal.addColorStop(0.8, art.edge)
  metal.addColorStop(1, "#7b7975")
  ctx.fillStyle = metal
  drawRoundedRect(ctx, 1.5, 0.5, 177, 97, 11.5)
  ctx.fill()

  const foil = ctx.createLinearGradient(20, 0, 162, 94)
  foil.addColorStop(0, art.base)
  foil.addColorStop(0.4, art.mid)
  foil.addColorStop(1, art.end)
  ctx.fillStyle = foil
  drawRoundedRect(ctx, 6, 5, 168, 88, 7)
  ctx.fill()
  ctx.clip()

  if (badge === "effect") {
    const fillStar = ctx.fill.bind(ctx, new Path2D(glints))

    for (const [x, y, scale, color] of stars) {
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(scale, scale)
      ctx.fillStyle = color
      fillStar()
      ctx.restore()
    }

    ctx.fillStyle = metal
    ctx.fillRect(8, 57, 164, 4)
  } else if (badge === "effect-ui") {
    ctx.fillStyle = "#b8c2cf"
    ctx.fillRect(0, 54, 180, 46)
  } else if (badge === "alchemy") {
    ctx.fillStyle = "#171812"
    ctx.fillRect(0, 54, 180, 40)
  } else {
    ctx.fillStyle = "#c57748"
    ctx.fillRect(89, 58, 77, 1.5)
  }

  drawBadgeLogo(ctx, badge)
  ctx.textAlign = "center"
  ctx.textBaseline = "alphabetic"
  ctx.fillStyle = art.ink

  if ("wordmark" in art) {
    const fillPath = ctx.fill.bind(ctx)

    fillPath(new Path2D(art.wordmark))
  } else {
    ctx.font = `bold ${art.size}px Arial, sans-serif`
    ctx.fillText(art.name, art.x, art.y, 154)
  }

  if (art.caption !== "") {
    ctx.fillStyle = "#dcf6ff"
    ctx.font = "bold 26px Arial, sans-serif"
    ctx.fillText(art.caption, 90, 86, 116)
  }

  ctx.restore()
}
