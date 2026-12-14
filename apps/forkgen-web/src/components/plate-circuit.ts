import type { Snapshot } from "#domain/solve"
import { hopsOf } from "#domain/verify"

import { cx, cy, flowTicks, ink, n, point, transform, x0, y0 } from "./plate-geometry.ts"
import type { Geometry, Pen } from "./plate-geometry.ts"

export const netInks = [ink.line, ink.cobalt, ink.teal, ink.ochre, "#7A2E8C"] as const

const copper = (h: Pen, g: Geometry, path: readonly number[], index: number) => {
  const points = path.map((cell) => point(g, cell)).join(" ")
  const color = netInks[index] ?? ink.line
  const name = String.fromCodePoint(65 + index)

  if (path.length < 2) {
    return null
  }

  return h.g
    .key(`trace-${name}`)
    .class("copper-net")
    .attrs({ "data-net": name, fill: "none", "stroke-linejoin": "round" })
    .children(
      h.polyline.attrs({ points, stroke: ink.paper, "stroke-width": "17.5" }),
      h.polyline.attrs({ points, stroke: color, "stroke-width": "12" }),
      flowTicks(h, g, path, 2),
      hopsOf(path, g.cols).map((cell) =>
        h.g
          .key(`via-${cell}`)
          .attrs({ transform: transform(g, cell) })
          .children(
            h.circle.attrs({ cx: "0", cy: "0", r: "12", stroke: color, "stroke-width": "3", fill: ink.paper }),
            h.circle.attrs({ cx: "0", cy: "0", r: "6", fill: color }),
            h.circle.attrs({ cx: "0", cy: "0", r: "2.5", fill: ink.paper })
          )
      )
    )
}

const pad = (h: Pen, g: Geometry, name: string, cell: number, hasBadge: boolean) => {
  const color = netInks[(name.codePointAt(0) ?? 65) - 65] ?? ink.line
  const anchor = transform(g, cell)

  return h.g
    .key(name)
    .class("contact-pad")
    .attrs({ transform: hasBadge ? `${anchor} translate(-13 6) scale(.86)` : anchor })
    .children(
      h.circle.attrs({ cx: "0", cy: "0", r: "22", fill: ink.paper, stroke: color, "stroke-width": "2" }),
      h.circle.attrs({ cx: "0", cy: "0", r: "18", fill: color }),
      h.svgText
        .class("mono")
        .attrs({ x: "0", y: "6", "font-size": "18", "font-weight": "600", "text-anchor": "middle", fill: ink.paper })
        .children(name)
    )
}

const keepOut = (h: Pen, g: Geometry, snap: Snapshot) => {
  const cells = g.cells.filter((cell) => snap.cells[cell] === "#")

  if (cells.length === 0) {
    return null
  }

  const x = Math.min(...cells.map((cell) => x0(g, cell)))
  const y = Math.min(...cells.map((cell) => y0(g, cell)))
  const w = Math.max(...cells.map((cell) => x0(g, cell))) - x + g.cw
  const height = Math.max(...cells.map((cell) => y0(g, cell))) - y + g.ch

  return h.g
    .class("keep-out")
    .attrs({ transform: `translate(${n(x + w / 2)} ${n(y + height / 2)})` })
    .children(
      h.rect.attrs({
        x: n(-w / 2 + 3),
        y: n(-height / 2 + 3),
        width: n(w - 6),
        height: n(height - 6),
        fill: "url(#fg-hatch)",
        stroke: ink.line,
        "stroke-dasharray": "6 4",
        "stroke-width": "2",
      }),
      h.rect.attrs({ x: "-46", y: "-13", width: "92", height: "26", fill: ink.paper, stroke: ink.line }),
      h.svgText
        .class("mono")
        .attrs({ x: "0", y: "5", "text-anchor": "middle", "font-size": "16", "font-weight": "600", fill: ink.line })
        .children("KEEP OUT")
    )
}

export const Circuit = (h: Pen, g: Geometry, snap: Snapshot, hasBadge: (cell: number) => boolean) =>
  h.g.class("sheet-pcb").children(
    g.cells.map((cell) =>
      h.circle.key(`drill-${cell}`).attrs({
        cx: n(cx(g, cell)),
        cy: n(cy(g, cell)),
        r: "2.7",
        fill: ink.paper,
        stroke: ink.label,
        "stroke-width": "1",
      })
    ),
    keepOut(h, g, snap),
    snap.paths.map((path, index) => copper(h, g, path, index)),
    Object.entries(snap.marks).map(([name, cell]) => pad(h, g, name, cell, hasBadge(cell)))
  )
