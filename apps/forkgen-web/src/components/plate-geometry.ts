import type { Html } from "@effect/ui/html"

import { sheets } from "#domain/sheet"
import type { SheetId } from "#domain/sheet"

import type { SheetWorkspaceMessage } from "../sheet-workspace-message.ts"

export type Pen = Html.H<typeof SheetWorkspaceMessage.Type>

export const ink = {
  paper: "#FAF6EE",
  line: "#102B4E",
  label: "#354F6E",
  cobalt: "#1452A8",
  teal: "#0B6E6E",
  red: "#C2351A",
  ochre: "#8F5B00",
  brass: "#C98A1A",
  pale: "#F7DFAD",
} as const

export const n = (value: number) => String(Math.round(value * 100) / 100)

export const geometryOf = (sheet: SheetId) => {
  const spec = sheets[sheet]
  const roster = sheet === "roster"
  const ox = roster ? 166 : 56
  const oy = roster ? 108 : 54
  const width = 860
  const height = 572
  const gridWidth = width - ox - (roster ? 36 : 56)
  const gridHeight = height - oy - (roster ? 80 : 54)

  return {
    sheet,
    width,
    height,
    ox,
    oy,
    gridWidth,
    gridHeight,
    cols: spec.width,
    rows: spec.height,
    cw: gridWidth / spec.width,
    ch: gridHeight / spec.height,
    cells: Array.from({ length: spec.width * spec.height }, (_, cell) => cell),
  }
}

export type Geometry = ReturnType<typeof geometryOf>

export const x0 = (g: Geometry, cell: number) => g.ox + (cell % g.cols) * g.cw

export const y0 = (g: Geometry, cell: number) => g.oy + Math.floor(cell / g.cols) * g.ch

export const cx = (g: Geometry, cell: number) => x0(g, cell) + g.cw / 2

export const cy = (g: Geometry, cell: number) => y0(g, cell) + g.ch / 2

export const point = (g: Geometry, cell: number) => `${n(cx(g, cell))},${n(cy(g, cell))}`

export const transform = (g: Geometry, cell: number) => `translate(${point(g, cell)})`

export const rectAt = (g: Geometry, cell: number, pad = 0) => ({
  x: n(x0(g, cell) + pad),
  y: n(y0(g, cell) + pad),
  width: n(g.cw - 2 * pad),
  height: n(g.ch - 2 * pad),
})

export const arrowAt = (g: Geometry, from: number, to: number) => {
  const x = (cx(g, from) + cx(g, to)) / 2
  const y = (cy(g, from) + cy(g, to)) / 2
  const deg = (Math.atan2(cy(g, to) - cy(g, from), cx(g, to) - cx(g, from)) * 180) / Math.PI

  return `translate(${n(x)} ${n(y)}) rotate(${n(deg)})`
}

export const flowTicks = (h: Pen, g: Geometry, path: readonly number[], interval = 1) =>
  h.g
    .class("flow-ticks")
    .attrs({ stroke: ink.paper, "stroke-width": "2.2", fill: "none" })
    .children(
      path.map((to, index) => {
        const from = path[index - 1]

        if (from === undefined || index % interval !== 0) {
          return null
        }

        return h.path.key(`tick-${from}-${to}`).attrs({ d: "M-3 -3.4L1.4 0 -3 3.4", transform: arrowAt(g, from, to) })
      })
    )
