import { at, box, brass, chamfer, disk, glow, line, linear, mark, screw, stroke } from "./palette.ts"
import type { G } from "./palette.ts"

export interface Aperture {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export const rim = 26

const fastener = (g: G, index: number) => {
  mark(g, "M -23 -12 L -12 -23 H 29 L 23 -17 H 2 L -17 2 V 23 L -23 29 Z", brass(g, 30), "#170e0a", 1.2)
  mark(g, "M -21 -11 L -11 -21 H 21 M -21 -11 V 21", null, "#fff0b188", 0.9)
  mark(g, "M -15 -3 L -3 -15 H 2 L -15 2 Z", "#523720")
  screw(g, -12.5, -12.5, 5.1, 0.4 + index * 1.6)
}

const rail = (g: G, length: number) => {
  const size = length / 2
  const metal = linear(g, -size, 0, size, 0, "#714e28", "#e5bd73", "#8e612f", "#f4d98d", "#5a381a")
  line(g, -size + 22, -19, size - 22, -19, "#060708", 4)
  line(g, -size + 22, -19, size - 22, -19, metal, 1.4)
  line(g, -size + 16, -7, size - 16, -7, "#ffffff1a", 0.85)
  const sectors = Math.floor(size / 10)

  for (let i = 4; i <= sectors * 2 - 4; i += 1) {
    const x = ((i - sectors) * size) / sectors
    const depth = i % 5 === 0 ? 4.8 : 2.3
    line(g, x, -14.6, x, -14.6 + depth, "#b2935b77", 1)
  }

  mark(g, "M -18 -20 H 18 L 12 -14 H 6 L 0 -8 L -6 -14 H -12 Z", "#101115", metal)
  mark(g, "M -4 -17 L 0 -13 L 4 -17 Z", "#f6d797")

  for (const sign of [-1, 1]) {
    disk(g, sign * (size - 30), -12.4, 1.7, metal)
  }
}

export const casing = (g: G, aperture: Aperture) => {
  const { x, y, w, h } = aperture

  const ledge = (offset: number, cut: number, color: string | CanvasGradient, depth = 0) => {
    chamfer(g, x - offset, y - offset + depth, w + 2 * offset, h + 2 * offset, cut, color)
  }

  const highlight = linear(g, x, y, x + w, y + h, "#d6b271", "#8b693f", "#3f3123", "#ad864a", "#443129")
  glow(g, x + w * 0.45, y + h * 0.44, Math.min(w, h) * 0.75, "#d39a4310")
  g.save()
  const unit = g.getTransform().a
  g.shadowColor = "#000d"
  g.shadowBlur = 18 * unit
  g.shadowOffsetY = unit * 9
  ledge(rim, 15, "#08090c", 5)
  g.restore()
  ledge(rim, 15, linear(g, x, y, x, y + h, "#1c1e22", "#131315", "#3c3328", "#0a0c10"), 4)
  stroke(g, "#040509", 1.8)
  ledge(rim, 15, linear(g, x, y, x + w, y + h, "#ae9d81", "#46474a", "#1c1a19", "#101114"))
  ledge(rim - 1.8, 14, linear(g, x, y, x + w, y + h, "#40434a", "#1c1f25", "#131419", "#353333"))
  ledge(rim - 4, 13, "#0a0b0e")
  ledge(rim - 4.8, 13, linear(g, x, y, x + w, y + h, "#35353a", "#1a1c20", "#2b2c2f", "#14161a"))
  ledge(6, 5, highlight)
  ledge(4.6, 4, linear(g, x, y, x + w, y + h, "#08090a", "#16171a", "#695942"))
  ledge(0, 1, "#080a0d")
  at(g, x + w / 2, y, () => {
    rail(g, w)
  })
  at(
    g,
    x + w,
    y + h / 2,
    () => {
      rail(g, h)
    },
    Math.PI / 2
  )
  at(
    g,
    x + w / 2,
    y + h,
    () => {
      rail(g, w)
    },
    Math.PI
  )
  at(
    g,
    x,
    y + h / 2,
    () => {
      rail(g, h)
    },
    -Math.PI / 2
  )

  for (let i = 0; i < 4; i += 1) {
    const cx = i === 1 || i === 2 ? x + w : x
    const cy = i > 1 ? y + h : y
    at(
      g,
      cx,
      cy,
      () => {
        fastener(g, i)
      },
      (i * Math.PI) / 2
    )
  }
}

export const inside = (g: G, { x, y, w, h }: Aperture) => {
  g.beginPath()
  g.rect(x, y, w, h)
  g.clip()
}

export const falloff = (g: G, { x, y, w, h }: Aperture) => {
  const lamp = g.createRadialGradient(x + 32, y + 8, 0, x + 32, y + 8, Math.hypot(w, h))
  lamp.addColorStop(0, "#ffce8b17")
  lamp.addColorStop(0.46, "#c4a88204")
  lamp.addColorStop(1, "#03051642")
  box(g, x, y, w, h, 0, lamp)
  box(g, x, y, w, h, 0, linear(g, x, y, x, y + 16, "#020307b0", "#06090b00"))
  box(g, x, y, w, h, 0, linear(g, x, y, x + 12, y, "#02030784", "#06090b00"))
}
