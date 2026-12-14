import type { Snapshot } from "#domain/solve"
import { flowCells, hasPort, superposition, tileMask } from "#domain/verify"

import { arrowAt, cy, ink, n, transform } from "./plate-geometry.ts"
import type { Geometry, Pen } from "./plate-geometry.ts"

const outlets = [
  { bit: 1, x: 0, y: -1 },
  { bit: 2, x: 1, y: 0 },
  { bit: 4, x: 0, y: 1 },
  { bit: 8, x: -1, y: 0 },
] as const

const pipePath = (mask: number, g: Geometry) => {
  const open = outlets.filter(({ bit }) => hasPort(mask, bit))
  const [a, b] = open
  const edge = ({ x, y }: (typeof outlets)[number]) => `${n((x * g.cw) / 2)} ${n((y * g.ch) / 2)}`

  if (a !== undefined && b !== undefined && open.length === 2 && a.x !== b.x && a.y !== b.y) {
    return `M${edge(a)}L${a.x * 17} ${a.y * 17}Q0 0 ${b.x * 17} ${b.y * 17}L${edge(b)}`
  }

  return open.map((port) => `M0 0L${edge(port)}`).join("")
}

const flange = (h: Pen, x: number, y: number, vertical: boolean) =>
  h.g
    .attrs({
      transform: `translate(${n(x)} ${n(y)}) rotate(${vertical ? 90 : 0})`,
      fill: ink.paper,
      stroke: ink.line,
      "stroke-width": "1.5",
    })
    .children(h.path.attrs({ d: "M-4 -6v-7h8v7M-4 6v7h8v-7" }), h.path.attrs({ d: "M0 -6v-7M0 6v7" }))

const tube = (h: Pen, g: Geometry, snap: Snapshot, cell: number, wet: boolean) => {
  const mask = tileMask(snap.cells[cell])
  const location = transform(g, cell)

  if (mask === null) {
    const choices = superposition(snap.cells[cell])

    return h.g
      .key(`tile-${cell}`)
      .attrs({ transform: location })
      .children(
        h.circle.attrs({ cx: "0", cy: "0", r: "15", fill: "none", stroke: ink.label, "stroke-dasharray": "2 4" }),
        h.svgText
          .class("mono")
          .attrs({ x: "0", y: "5", fill: ink.label, "font-size": "15", "text-anchor": "middle" })
          .children(choices === 0 ? "?" : n(choices))
      )
  }

  if (mask === 0) {
    return h.path
      .key(`empty-${cell}`)
      .attrs({ transform: location, d: "M-4 0h8M0 -4v8", stroke: ink.label, "stroke-width": "1" })
  }

  const d = pipePath(mask, g)
  const hub = outlets.filter(({ bit }) => hasPort(mask, bit)).length > 2
  const color = wet ? ink.teal : ink.label

  return h.g
    .key(`tube-${cell}`)
    .attrs({ transform: location, fill: "none", "stroke-linejoin": "round" })
    .children(
      h.path.attrs({ d, stroke: ink.line, "stroke-width": "21" }),
      h.path.attrs({ d, stroke: ink.paper, "stroke-width": "17" }),
      h.path.attrs({ d, stroke: color, "stroke-width": "11.5", "stroke-dasharray": wet ? "none" : "4 3" }),
      hub && h.circle.attrs({ cx: "0", cy: "0", r: "9", fill: color, stroke: ink.paper, "stroke-width": "1.5" }),
      hub && h.circle.attrs({ cx: "0", cy: "0", r: "2.7", fill: ink.paper }),
      hasPort(mask, 1) && flange(h, 0, -g.ch / 2, true),
      hasPort(mask, 8) && flange(h, -g.cw / 2, 0, false)
    )
}

const flowArrows = (h: Pen, g: Geometry, snap: Snapshot, pressure: ReadonlySet<number>) => {
  const visited = new Set<number>()

  return [...pressure].map((cell) => {
    const mask = tileMask(snap.cells[cell]) ?? 0
    const port = outlets.find(({ bit, x, y }) => hasPort(mask, bit) && visited.has(cell + x + y * g.cols))
    visited.add(cell)

    if (port === undefined) {
      return null
    }

    const prior = cell + port.x + port.y * g.cols

    return h.path.key(`pressure-${cell}`).attrs({
      transform: arrowAt(g, prior, cell),
      d: "M-3.4 -4 2 0 -3.4 4",
      fill: "none",
      stroke: ink.paper,
      "stroke-width": "2.6",
    })
  })
}

const valve = (h: Pen, g: Geometry, cell: number, inlet: boolean, closed: boolean) => {
  const x = inlet ? g.ox : g.ox + g.gridWidth
  const color = closed ? ink.red : ink.line

  return h.g
    .class("valve")
    .attrs({ transform: `translate(${x} ${n(cy(g, cell))})`, stroke: color, fill: ink.paper, "stroke-width": "2.2" })
    .children(
      h.path.attrs({ d: "M-13 -12 13 12V-12L-13 12Z" }),
      h.path.attrs({ d: "M0 0V-19M-8 -19H8", "stroke-width": "3" }),
      h.circle.attrs({ cx: "0", cy: "0", r: "4", fill: closed ? ink.red : ink.brass }),
      h.rect.attrs({ x: inlet ? "-35" : "8", y: "-10", width: "27", height: "20", fill: color, stroke: "none" }),
      h.svgText
        .class("mono")
        .attrs({
          x: inlet ? "-21.5" : "21.5",
          y: "5",
          "text-anchor": "middle",
          "font-size": "13",
          "font-weight": "700",
          fill: ink.paper,
          stroke: "none",
        })
        .children(inlet ? "IN" : "OUT")
    )
}

export const Pipes = (h: Pen, g: Geometry, snap: Snapshot) => {
  const pressure = flowCells(snap, g.cols, g.rows)
  const { inlet, outlet } = snap.marks

  return h.g.class("sheet-pipes").children(
    g.cells.map((cell) => tube(h, g, snap, cell, pressure.has(cell))),
    flowArrows(h, g, snap, pressure),
    inlet !== undefined && valve(h, g, inlet, true, snap.marks.valve !== undefined),
    outlet !== undefined && valve(h, g, outlet, false, false)
  )
}
