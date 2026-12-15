export type G = CanvasRenderingContext2D

export type Point = readonly [number, number]

export type Pigment = string | CanvasGradient

export const tau = 2 * Math.PI

export const clamp = (value: number) => Math.min(1, Math.max(0, value))

export const mix = (a: number, b: number, ratio: number) => a + (b - a) * ratio

export const noise = (seed: number) => {
  const hash = Math.sin(127.1 * seed + 311.7) * 43_758.5453

  return hash - Math.floor(hash)
}

const gradient = (g: CanvasGradient, colors: readonly string[]) => {
  for (const [index, color] of colors.entries()) {
    g.addColorStop(index / (colors.length - 1), color)
  }

  return g
}

export const linear = (g: G, x1: number, y1: number, x2: number, y2: number, ...colors: string[]) =>
  gradient(g.createLinearGradient(x1, y1, x2, y2), colors)

export const radial = (g: G, x: number, y: number, radius: number, ...colors: string[]) =>
  gradient(g.createRadialGradient(x, y, 0, x, y, radius), colors)

export const brass = (g: G, radius: number) =>
  linear(g, -radius, -radius, radius, radius, "#956036", "#ffeeb0", "#cc914b", "#72411d", "#e7b869", "#70442a")

export const steel = (g: G, radius: number) =>
  linear(g, -radius, -radius, radius, radius, "#c1bdb0", "#68696a", "#3c4046", "#191d24", "#626363", "#282a2d")

export const at = (g: G, x: number, y: number, draw: () => void, rotation = 0) => {
  g.save()
  g.translate(x, y)

  if (rotation !== 0) {
    g.rotate(rotation)
  }

  draw()
  g.restore()
}

export const fill = (g: G, color: Pigment, contour?: Path2D) => {
  g.fillStyle = color

  if (contour === undefined) {
    g.fill()
  } else {
    g.fill(contour)
  }
}

export const stroke = (g: G, color: Pigment, width: number) => {
  g.strokeStyle = color
  g.lineWidth = width
  g.stroke()
}

export const mark = (g: G, path: string, face: Pigment | null, edge?: Pigment, width = 1) => {
  const contour = new Path2D(path)

  if (face !== null) {
    fill(g, face, contour)
  }

  if (edge !== undefined) {
    g.strokeStyle = edge
    g.lineWidth = width
    g.stroke(contour)
  }
}

export const line = (g: G, x: number, y: number, ex: number, ey: number, color: Pigment, width = 1) => {
  g.beginPath()
  g.moveTo(x, y)
  g.lineTo(ex, ey)
  stroke(g, color, width)
}

export const oval = (g: G, x: number, y: number, rx: number, ry: number, color: Pigment) => {
  g.beginPath()
  g.ellipse(x, y, rx, ry, 0, 0, tau)
  fill(g, color)
}

export const disk = (g: G, x: number, y: number, r: number, color: Pigment) => {
  oval(g, x, y, r, r, color)
}

export const ring = (g: G, x: number, y: number, r: number, color: Pigment, width = 1) => {
  g.beginPath()
  g.arc(x, y, r, 0, tau)
  stroke(g, color, width)
}

export const box = (g: G, x: number, y: number, w: number, h: number, r: number, color: Pigment) => {
  g.beginPath()
  g.roundRect(x, y, w, h, r)
  fill(g, color)
}

export const chamfer = (g: G, x: number, y: number, w: number, h: number, cut: number, color: Pigment) => {
  g.beginPath()
  g.moveTo(x + cut, y)
  g.lineTo(x + w - cut, y)
  g.lineTo(x + w, y + cut)
  g.lineTo(x + w, y + h - cut)
  g.lineTo(x + w - cut, y + h)
  g.lineTo(x + cut, y + h)
  g.lineTo(x, y + h - cut)
  g.lineTo(x, y + cut)
  g.closePath()
  fill(g, color)
}

export const glow = (g: G, x: number, y: number, radius: number, color: string) => {
  disk(g, x, y, radius, radial(g, x, y, radius, color, `${color.slice(0, 7)}00`))
}

export const screw = (g: G, x: number, y: number, r: number, angle = Math.PI / 4) => {
  at(
    g,
    x,
    y,
    () => {
      disk(g, 0, 0, r + 1, "#090b0e")
      disk(g, 0, 0, r, linear(g, 0, -r, 0, r, "#ffdc96", "#866539", "#45311d"))
      line(g, -r * 0.76, 0, r * 0.76, 0, "#20180f", Math.max(0.9, r * 0.34))
    },
    angle
  )
}

export const ticks = (g: G, r: number, n: number, length: number, color: Pigment, weight = 1) => {
  g.beginPath()

  for (let i = 0; i < n; i += 1) {
    const angle = (tau * i) / n
    const x = Math.cos(angle)
    const y = Math.sin(angle)
    const inner = r - length * (i % 3 === 0 ? 1 : 0.55)
    g.moveTo(r * x, r * y)
    g.lineTo(inner * x, inner * y)
  }

  stroke(g, color, weight)
}
