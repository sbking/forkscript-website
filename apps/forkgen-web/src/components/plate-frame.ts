import { sheets } from "#domain/sheet"

import { cx, cy, ink, n } from "./plate-geometry.ts"
import type { Geometry, Pen } from "./plate-geometry.ts"

const pattern = (h: Pen, id: string, pitch: number, paper: string, color: string, lines: string, width: string) =>
  h.pattern
    .attrs({ id, width: n(pitch), height: n(pitch), patternUnits: "userSpaceOnUse" })
    .children(
      h.rect.attrs({ width: n(pitch), height: n(pitch), fill: paper }),
      h.path.attrs({ d: lines, stroke: color, "stroke-width": width, fill: "none" })
    )

const defs = (h: Pen) =>
  h.defs.children(
    pattern(h, "fg-hatch", 8, "#E0E3DE", "#6D7F90", "M-1 1l2 -2M0 8l8 -8M7 9l2 -2", "0.78"),
    pattern(h, "fg-cross", 7, "#B8C7CC", "#395975", "M-1 1l2 -2M0 7l7 -7M6 8l2 -2M-1 6l2 2M0 0l7 7M6 -1l2 2", "0.88"),
    pattern(h, "fg-gate", 8, ink.line, "#A8BDD0", "M-1 1l2 -2M0 8l8 -8M7 9l2 -2", "1"),
    pattern(h, "fg-pin", 7, ink.pale, ink.ochre, "M-1 6l2 2M0 0l7 7M6 -1l2 2", "1.35"),
    pattern(h, "fg-leave", 9, "#EEEAE2", "#6D7F90", "M-1 1l2 -2M0 9l9 -9M8 10l2 -2", "0.95")
  )

const registration = (h: Pen, x: number, y: number) =>
  h.g
    .key(`registration-${x}-${y}`)
    .attrs({ transform: `translate(${x} ${y})`, stroke: ink.line, fill: "none" })
    .children(
      h.circle.attrs({ cx: "0", cy: "0", r: "7.25", fill: ink.paper, "stroke-width": "1.3" }),
      h.path.attrs({ d: "M-12 0H12M0 -12V12", "stroke-width": "1.2" }),
      h.circle.attrs({ cx: "0", cy: "0", r: "2.6", "stroke-width": ".8" })
    )

const graduations = (length: number, divisions: number, vertical: boolean) => {
  let path = ""

  for (let i = 0; i <= divisions; i += 1) {
    const distance = n((i * length) / divisions)
    const major = i % 10 === 0
    const minor = i % 5 === 0 ? 5 : 2.8
    const size = major ? 8 : minor
    path += vertical ? `M0 ${distance}h${size}` : `M${distance} 0v${size}`
  }

  return path
}

const ruler = (h: Pen, g: Geometry) => {
  const x = graduations(g.gridWidth, g.cols * 10, false)
  const y = graduations(g.gridHeight, g.rows * 10, true)

  return h.g
    .class("graduations")
    .attrs({ stroke: ink.line, "stroke-width": ".95" })
    .children(
      h.path.attrs({ d: x, transform: `translate(${g.ox} 15)` }),
      h.path.attrs({ d: x, transform: `translate(${g.ox} ${g.height - 15}) scale(1 -1)` }),
      h.path.attrs({ d: y, transform: `translate(15 ${g.oy})` }),
      h.path.attrs({ d: y, transform: `translate(${g.width - 15} ${g.oy}) scale(-1 1)` })
    )
}

const coordinates = (h: Pen, g: Geometry) => {
  const spec = sheets[g.sheet]

  return h.g
    .class("coordinates", "mono")
    .attrs({ fill: ink.label, "font-size": "16", "font-weight": "600", "text-anchor": "middle" })
    .children(
      spec.columns.map((name, col) =>
        h.g
          .key(name)
          .children(
            h.svgText.attrs({ x: n(cx(g, col)), y: "43" }).children(name),
            h.svgText.attrs({ x: n(cx(g, col)), y: n(g.height - 32) }).children(name)
          )
      ),
      spec.rows.map((name, row) =>
        h.g
          .key(`row-${name}`)
          .children(
            h.svgText.attrs({ x: "35", y: n(cy(g, row * g.cols) + 5) }).children(name),
            h.svgText.attrs({ x: n(g.width - 35), y: n(cy(g, row * g.cols) + 5) }).children(name)
          )
      )
    )
}

export const Grid = (h: Pen, g: Geometry) => {
  let lines = ""

  for (let i = 1; i < g.cols; i += 1) {
    lines += `M${n(g.ox + i * g.cw)} ${g.oy}v${g.gridHeight}`
  }

  for (let i = 1; i < g.rows; i += 1) {
    lines += `M${g.ox} ${n(g.oy + i * g.ch)}h${g.gridWidth}`
  }

  return h.g
    .class("drafting-grid")
    .attrs({ fill: "none" })
    .children(
      h.path.attrs({ d: lines, stroke: "#687B8F", "stroke-width": ".8" }),
      h.rect.attrs({
        x: n(g.ox),
        y: n(g.oy),
        width: n(g.gridWidth),
        height: n(g.gridHeight),
        stroke: ink.line,
        "stroke-width": "2",
      })
    )
}

export const Frame = (h: Pen, g: Geometry) =>
  h.g.class("frame").children(
    defs(h),
    h.rect.attrs({ x: "0", y: "0", width: n(g.width), height: n(g.height), fill: ink.paper }),
    h.rect.attrs({
      x: "9",
      y: "9",
      width: n(g.width - 18),
      height: n(g.height - 18),
      fill: "none",
      stroke: ink.line,
      "stroke-width": "1.6",
    }),
    h.rect.attrs({
      x: "15",
      y: "15",
      width: n(g.width - 30),
      height: n(g.height - 30),
      fill: "none",
      stroke: ink.line,
      "stroke-width": ".85",
    }),
    ruler(h, g),
    g.sheet !== "roster" && coordinates(h, g),
    registration(h, 15, 15),
    registration(h, g.width - 15, 15),
    registration(h, 15, g.height - 15),
    registration(h, g.width - 15, g.height - 15)
  )
