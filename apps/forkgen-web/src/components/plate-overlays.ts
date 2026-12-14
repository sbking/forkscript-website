import { discardedCells, rejectedEdges } from "#domain/replay"
import type { StepView } from "#domain/replay"
import { proofKind } from "#domain/solve"
import type { SolveReport } from "#domain/solve"

import { cx, cy, ink, n, point, rectAt, transform, x0 } from "./plate-geometry.ts"
import type { Geometry, Pen } from "./plate-geometry.ts"

export const Heat = (h: Pen, g: Geometry, view: StepView) =>
  h.g.class("heatmap").children(
    g.cells.map((cell) => {
      const count = view.heat[cell] ?? 0

      if (count === 0) {
        return null
      }

      return h.rect
        .key(`heat-${cell}`)
        .class("heat-cell")
        .attrs({
          ...rectAt(g, cell, 1.8),
          fill: ink.red,
          "fill-opacity": n(0.085 + Math.min(Math.sqrt(count) * 0.032, 0.18)),
        })
    })
  )

export const Ghosts = (h: Pen, g: Geometry, report: SolveReport, view: StepView, atEnd: boolean) => {
  const present = new Set(view.snapshot.paths.flat())

  const cells = atEnd
    ? discardedCells(report, g.cells.length)
        .filter((cell) => !present.has(cell))
        .slice(0, 14)
    : view.ghosts

  const edges = rejectedEdges(report, view)
  const stroke = edges.map(({ from, to }) => `M${point(g, from)}L${point(g, to)}`).join("")

  return h.g
    .class("rejected-ghosts")
    .attrs({
      fill: "none",
      stroke: ink.red,
      opacity: atEnd && g.sheet === "dungeon" && report.status === "solved" && report.verification.ok ? ".34" : "1",
    })
    .children(
      cells
        .filter((cell) => g.cells.includes(cell))
        .map((cell) =>
          h.rect
            .key(`ghost-${cell}`)
            .class(atEnd ? "final-ghost" : "reverted-cell")
            .attrs({
              ...rectAt(g, cell, 6),
              fill: "#F8DFD6",
              "fill-opacity": ".55",
              "stroke-width": "1.85",
              "stroke-dasharray": "5 5",
            })
        ),
      edges.length > 0 &&
        h.g
          .class("rejected-route")
          .attrs({ "data-segments": n(edges.length) })
          .children(
            h.path.attrs({ d: stroke, stroke: ink.paper, "stroke-width": "5.4" }),
            h.path.attrs({ d: stroke, "stroke-width": "3.2", "stroke-dasharray": "8 5", "stroke-linecap": "butt" })
          )
    )
}

const reticle = (h: Pen, g: Geometry, cell: number, failed: boolean) => {
  if (!g.cells.includes(cell)) {
    return null
  }

  const color = failed ? ink.red : ink.ochre

  const selection =
    g.sheet === "roster" && !failed
      ? { x: n(x0(g, cell) + 1), y: n(g.oy + 1), width: n(g.cw - 2), height: n(g.gridHeight - 2) }
      : rectAt(g, cell, 2)

  return h.g
    .class(failed ? "conflict-mark" : "decision-mark")
    .attrs({ stroke: color, fill: "none", "stroke-width": "3" })
    .children(
      h.rect.attrs({
        ...selection,
        fill: failed ? ink.red : ink.brass,
        "fill-opacity": ".14",
        "stroke-dasharray": failed ? "9 4" : "none",
      }),
      h.g.attrs({ transform: transform(g, cell) }).children(
        h.circle.attrs({ cx: "0", cy: "0", r: "17", stroke: color, fill: failed ? ink.paper : ink.pale }),
        h.path.attrs({ d: "M0 -23v10M0 13v10M-23 0h10M13 0h10", "stroke-width": "2.1" }),
        h.path.attrs({
          d: failed ? "M-7 -7L7 7M7 -7L-7 7" : "M-6 9V-8H6L1 -3L6 1H-6",
          fill: failed ? "none" : ink.brass,
          "stroke-width": "3.2",
        })
      )
    )
}

const rewindArc = (h: Pen, g: Geometry, from: number, to: number) => {
  if (!g.cells.includes(from) || !g.cells.includes(to)) {
    return null
  }

  const dx = cx(g, to) - cx(g, from)
  const dy = cy(g, to) - cy(g, from)
  const distance = Math.hypot(dx, dy)
  const bend = Math.min(88, distance * 0.35)
  const direction = cy(g, from) < g.height / 2 ? 1 : -1
  const mx = (cx(g, from) + cx(g, to)) / 2
  const my = (cy(g, from) + cy(g, to)) / 2
  const bow = direction * (dx < 0 ? -1 : 1)
  const pivotX = Math.max(40, Math.min(g.width - 40, mx - (bow * dy * bend) / Math.max(1, distance)))
  const pivotY = Math.max(40, Math.min(g.height - 40, my + (bow * dx * bend) / Math.max(1, distance)))
  const loop = `M${point(g, from)}c-44 -60 51 -57 18 -9`
  const d = from === to ? loop : `M${point(g, from)}Q${n(pivotX)} ${n(pivotY)} ${point(g, to)}`
  const angle = (Math.atan2(cy(g, to) - pivotY, cx(g, to) - pivotX) * 180) / Math.PI
  const heading = from === to ? "translate(18 -9) rotate(126)" : `rotate(${n(angle)}) translate(-6 0)`

  return h.g
    .class("rewind-vector")
    .attrs({ fill: "none", stroke: ink.red, "stroke-width": "4.6" })
    .children(
      h.path.attrs({ d, stroke: ink.paper, "stroke-width": "9" }),
      h.path.attrs({ d, "stroke-dasharray": "11 5" }),
      h.circle.attrs({ cx: n(cx(g, from)), cy: n(cy(g, from)), r: "12", fill: ink.paper, "stroke-width": "2.5" }),
      h.path.attrs({ transform: transform(g, from), d: "M-5 -5L5 5M5 -5L-5 5", "stroke-width": "3.6" }),
      h.path.attrs({
        transform: `${transform(g, to)} ${heading}`,
        d: "M-20 -11L2 0 -20 11 -15 0Z",
        fill: ink.red,
        stroke: ink.paper,
        "stroke-width": "1.3",
      })
    )
}

export const ActiveBranch = (h: Pen, g: Geometry, view: StepView) =>
  h.g
    .class("active-branch")
    .children(
      view.failCell !== null && reticle(h, g, view.failCell, true),
      view.decideCell !== null && reticle(h, g, view.decideCell, false),
      view.rewind !== null && rewindArc(h, g, view.rewind.from, view.rewind.to)
    )

const verdictText = (report: SolveReport) => {
  const proof = proofKind(report)

  if (proof === "exhausted") {
    return { title: "PROVED IMPOSSIBLE", body: `TESTED ALL ${report.forks} BRANCHES · 0 VALID SOLUTIONS` }
  }

  if (proof === "contradiction") {
    return { title: "PROVED IMPOSSIBLE", body: "CONTRADICTION PROVED · 0 VALID SOLUTIONS" }
  }

  if (report.custom) {
    return { title: "NO SOLUTION FOUND", body: `TRIED ${report.forks} BRANCHES · EDITED CODE` }
  }

  return { title: "SAMPLE EXHAUSTED", body: `TRIED ${report.forks} BRANCHES · NO SOLUTION IN SAMPLE` }
}

export const Stamp = (h: Pen, g: Geometry, report: SolveReport, docked: boolean) => {
  const proof = proofKind(report) !== "none"
  const { title, body } = verdictText(report)

  const stamp = h.g
    .class("unsat-stamp", docked && "docked", !proof && "is-sample")
    .attrs({
      transform: docked ? "translate(615 47) scale(.68)" : `translate(${g.width / 2} ${g.height / 2}) rotate(-5)`,
      "text-anchor": "middle",
      fill: ink.red,
    })
    .children(
      h.rect.attrs({
        x: "-255",
        y: "-58",
        width: "510",
        height: "116",
        fill: ink.paper,
        stroke: ink.red,
        "stroke-width": "4",
        "stroke-dasharray": proof ? "none" : "12 5",
      }),
      h.rect.attrs({
        x: "-248",
        y: "-51",
        width: "496",
        height: "102",
        fill: "none",
        stroke: ink.red,
        "stroke-width": "1.8",
      }),
      h.svgText
        .class("stamp-title")
        .attrs({ x: "0", y: "1", "font-size": "42", "font-weight": "700", "letter-spacing": "1" })
        .children(title),
      h.svgText
        .class("stamp-sub", "mono")
        .attrs({ x: "0", y: "32", "font-size": "16", "font-weight": "600" })
        .children(body)
    )

  return h.svg
    .class("proof-overlay")
    .attrs({
      viewBox: `0 0 ${g.width} ${g.height}`,
      preserveAspectRatio: "none",
      role: "img",
      "aria-label": `${title}. ${body}`,
    })
    .children(stamp)
}
