import type { Snapshot } from "#domain/solve"

import { flowTicks, ink, n, point, rectAt, transform, x0, y0 } from "./plate-geometry.ts"
import type { Geometry, Pen } from "./plate-geometry.ts"

const solid = (name: string | undefined) => name === "#" || name === "R" || name === "|"

const cliffEdges = (g: Geometry, snap: Snapshot) => {
  let outline = ""
  let inset = ""

  for (const cell of g.cells) {
    if (!solid(snap.cells[cell])) {
      continue
    }

    const x = x0(g, cell)
    const y = y0(g, cell)
    const end = x + g.cw
    const base = y + g.ch

    if (cell >= g.cols && !solid(snap.cells[cell - g.cols])) {
      outline += `M${x} ${y}H${end}`
      inset += `M${x} ${y + 4}H${end}`
    }

    if (cell < (g.rows - 1) * g.cols && !solid(snap.cells[cell + g.cols])) {
      outline += `M${x} ${base}H${end}`
      inset += `M${x} ${base - 4}H${end}`
    }

    if (cell % g.cols > 0 && !solid(snap.cells[cell - 1])) {
      outline += `M${x} ${y}V${base}`
      inset += `M${x + 4} ${y}V${base}`
    }

    if (cell % g.cols < g.cols - 1 && !solid(snap.cells[cell + 1])) {
      outline += `M${end} ${y}V${base}`
      inset += `M${end - 4} ${y}V${base}`
    }
  }

  return { outline, inset }
}

const divider = (h: Pen, g: Geometry, cell: number) =>
  h.g
    .key(`pier-${cell}`)
    .class("gate-pier")
    .attrs({ transform: transform(g, cell) })
    .children(
      h.rect.attrs({
        x: "-25",
        y: "-29",
        width: "50",
        height: "58",
        fill: "url(#fg-gate)",
        stroke: ink.line,
        "stroke-width": "2",
      }),
      h.path.attrs({ d: "M-21 -29v58M21 -29v58", stroke: ink.paper, "stroke-width": "1.1" }),
      h.path.attrs({
        d: "M-28 -29h56v5h-56zM-28 24h56v5h-56z",
        fill: "#AEBECC",
        stroke: ink.line,
        "stroke-width": "1.5",
      })
    )

const bedrock = (h: Pen, g: Geometry, cell: number, pinned: boolean) =>
  h.g
    .key(`rock-${cell}`)
    .class("bedrock", pinned && "is-pinned")
    .attrs({ transform: transform(g, cell) })
    .children(
      h.path.attrs({ d: "M-30 -23l4 -3h52l5 5v43l-5 5h-52l-4 -4Z", fill: ink.line }),
      h.path.attrs({
        d: "M-30 -23l4 -3h50l4 4v41l-5 5h-49l-4 -4Z",
        fill: pinned ? "url(#fg-pin)" : "url(#fg-cross)",
        stroke: ink.line,
        "stroke-width": "1.7",
      }),
      h.path.attrs({ d: "M-26 18v-37l3-3h46", fill: "none", stroke: ink.paper, "stroke-width": "1.4" })
    )

export const DungeonGround = (h: Pen, g: Geometry, snap: Snapshot, pins: readonly number[]) => {
  const edges = cliffEdges(g, snap)

  return h.g.class("masonry").children(
    g.cells.map((cell) => {
      if (pins.includes(cell)) {
        return bedrock(h, g, cell, true)
      }

      switch (snap.cells[cell] ?? "") {
        case "|": {
          return divider(h, g, cell)
        }

        case "R": {
          return bedrock(h, g, cell, false)
        }

        case "#": {
          return h.rect.key(`stone-${cell}`).attrs({ ...rectAt(g, cell), fill: "url(#fg-hatch)" })
        }

        default: {
          return null
        }
      }
    }),
    h.path.attrs({
      d: edges.outline,
      stroke: ink.line,
      "stroke-width": "3.8",
      "stroke-linecap": "square",
      fill: "none",
    }),
    h.path.attrs({ d: edges.inset, stroke: ink.line, "stroke-width": ".9", fill: "none" })
  )
}

const waypoints = {
  E: { label: "ENTRY", glyph: "M-12 0h19M1 -6l6 6 -6 6M-4 -10h14v20h-14", width: 56 },
  X: { label: "EXIT", glyph: "M-4 0h17M7 -6l6 6 -6 6M4 -10h-14v20h14", width: 48 },
  K: { label: "KEY", glyph: "M-3 -1a5 5 0 1 1 -10 0a5 5 0 1 1 10 0M-3 -1h16v5M8 -1v4", width: 42 },
  G: { label: "GATE", glyph: "M-8 -2h16v12h-16zM-5 -2v-4a5 5 0 0 1 10 0v4M0 2v4", width: 50 },
  V: {
    label: "VAULT",
    glyph: "M-10 -10h20v20h-20zM5 0a5 5 0 1 1 -10 0a5 5 0 1 1 10 0M0 -7v4M0 3v4M-7 0h4M3 0h4",
    width: 56,
  },
} as const

const waypoint = (code: string | undefined) =>
  code === "E" || code === "X" || code === "G" || code === "K" || code === "V" ? waypoints[code] : null

const feature = (h: Pen, g: Geometry, cell: number, code: string | undefined, hasBadge: boolean) => {
  const landmark = waypoint(code)

  if (landmark === null) {
    return null
  }

  const port = code === "E" || code === "X"
  const fill = port ? ink.line : ink.brass
  const color = port ? ink.paper : ink.line
  const { width } = landmark

  return h.g
    .key(`feature-${cell}`)
    .class("landmark")
    .attr("data-callout", landmark.label)
    .attrs({ transform: transform(g, cell) })
    .children(
      h.g.attr("transform", hasBadge ? "translate(-18 -11) scale(.72)" : "translate(0 -6)").children(
        h.circle.attrs({ cx: "0", cy: "0", r: "17.5", stroke: ink.line, "stroke-width": "1.7", fill }),
        h.path.attrs({
          d: landmark.glyph,
          stroke: color,
          "stroke-width": "2.5",
          "stroke-linejoin": "round",
          "stroke-linecap": "round",
          fill: "none",
        })
      ),
      h.rect.attrs({
        x: n(-width / 2),
        y: "8",
        width: n(width),
        height: "18",
        stroke: ink.line,
        "stroke-width": "1.6",
        fill,
      }),
      h.svgText
        .class("mono", "callout-text")
        .attrs({ x: "0", y: "22", "text-anchor": "middle", "font-size": "15", "font-weight": "700", fill: color })
        .children(landmark.label)
    )
}

const pin = (h: Pen, g: Geometry, cell: number) =>
  h.g
    .key(`pin-${cell}`)
    .class("wall-pin")
    .attrs({ transform: transform(g, cell), stroke: ink.line, "stroke-width": "2" })
    .children(
      h.path.attrs({ d: "M-2 -1L0 20 5 -1", fill: ink.line }),
      h.circle.attrs({ cx: "0", cy: "-4", r: "13", fill: ink.brass }),
      h.circle.attrs({ cx: "0", cy: "-4", r: "8.8", fill: ink.pale }),
      h.path.attrs({ d: "M-4 -4H4M0 -8V0", "stroke-width": "2.5" })
    )

export const Dungeon = (
  h: Pen,
  g: Geometry,
  snap: Snapshot,
  verified: boolean,
  pins: readonly number[],
  hasBadge: (cell: number) => boolean
) => {
  const path = snap.paths[0] ?? []
  const route = path.map((cell) => point(g, cell)).join(" ")
  const color = verified ? ink.cobalt : ink.ochre

  return h.g.class("sheet-dungeon").children(
    path.length > 1 &&
      h.g
        .class(verified ? "golden-route" : "candidate-route")
        .attrs({ fill: "none", "stroke-linejoin": "round", "stroke-linecap": "round" })
        .children(
          h.polyline.attrs({ points: route, stroke: ink.paper, "stroke-width": "14" }),
          h.polyline.attrs({ points: route, stroke: color, "stroke-width": "8.7" }),
          flowTicks(h, g, path)
        ),
    g.cells.map((cell) =>
      pins.includes(cell) ? pin(h, g, cell) : feature(h, g, cell, snap.cells[cell], hasBadge(cell))
    )
  )
}
