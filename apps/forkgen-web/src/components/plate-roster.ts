import { rosterDays, rosterStaff } from "#domain/sheet"
import type { Constraints } from "#domain/sheet"
import type { Snapshot } from "#domain/solve"

import { cx, cy, ink, n, transform, x0 } from "./plate-geometry.ts"
import type { Geometry, Pen } from "./plate-geometry.ts"

const specialty = (person: number, slot: number) => {
  const roles = rosterStaff[person]?.roles ?? ""

  return slot % 2 === 0 ? roles.includes("LEAD") : roles.includes("ICU")
}

const assigned = (h: Pen, person: number, slot: number, verified: boolean) => {
  const match = specialty(person, slot)
  const day = slot % 2 === 0
  const color = day ? ink.cobalt : ink.teal
  const symbol = day ? "M0 -10L10 0 0 10 -10 0Z" : "M-3 -10H3V-3H10V3H3V10H-3V3H-10V-3H-3Z"

  return h.g.class("on-duty").children(
    h.rect.attrs({
      x: "-17",
      y: "-18",
      width: "34",
      height: "36",
      stroke: verified ? color : ink.ochre,
      fill: verified ? color : ink.pale,
      "stroke-width": "2",
    }),
    match
      ? h.path.attrs({ d: symbol, fill: verified ? ink.paper : ink.line })
      : h.circle.attrs({ cx: "0", cy: "0", r: "7", fill: verified ? ink.paper : ink.line })
  )
}

const entry = (h: Pen, g: Geometry, snap: Snapshot, cell: number, verified: boolean, rest: boolean) => {
  const slot = cell % g.cols
  const person = Math.floor(cell / g.cols)
  const mark = snap.cells[cell]
  const bracket = rest && slot % 2 === 1 && slot < g.cols - 1 && mark === "1"

  return h.g
    .key(`entry-${cell}`)
    .attrs({ transform: transform(g, cell) })
    .children(
      mark === "1" && assigned(h, person, slot, verified),
      mark === "0" && h.circle.attrs({ cx: "0", cy: "0", r: "1.75", fill: ink.label }),
      mark === "x" &&
        h.g
          .class("leave")
          .children(
            h.rect.attrs({ x: "-17", y: "-18", width: "34", height: "36", fill: "url(#fg-leave)", stroke: ink.label }),
            h.rect.attrs({ x: "-14", y: "-9", width: "28", height: "18", fill: ink.paper }),
            h.svgText
              .class("mono")
              .attrs({ x: "0", y: "5", "text-anchor": "middle", fill: ink.line, "font-size": "15" })
              .children("LV")
          ),
      bracket &&
        h.path.attrs({
          d: `M${n(g.cw / 2 + 5)} 22v4h${n(2 * g.cw - 10)}v-4`,
          stroke: ink.label,
          "stroke-width": "1.4",
          fill: "none",
        })
    )
}

const coverage = (h: Pen, g: Geometry, slot: number, snap: Snapshot, required: boolean) => {
  const crew = rosterStaff.flatMap((_, person) => (snap.cells[g.cols * person + slot] === "1" ? [person] : []))
  const ready = crew.length === 2 && (!required || crew.some((person) => specialty(person, slot)))
  const pending = snap.cells[slot] === "?" || snap.cells[slot] === undefined

  if (pending) {
    return null
  }

  return h.path.key(`covered-${slot}`).attrs({
    transform: `translate(${n(cx(g, slot))} ${n(g.oy + g.gridHeight + 19)})`,
    d: ready ? "M-6 0l4 4L7 -5" : "M-5 -5L5 5 M5 -5L-5 5",
    stroke: ready ? ink.teal : ink.red,
    fill: "none",
    "stroke-width": "3",
  })
}

export const Roster = (h: Pen, g: Geometry, snap: Snapshot, verified: boolean, constraints: Constraints) => {
  const slots = g.cells.slice(0, g.cols)

  return h.g
    .class("sheet-roster")
    .attrs({ fill: ink.line, "font-size": "16", "font-weight": "600" })
    .children(
      h.svgText
        .class("mono", "roster-key")
        .attrs({ x: "34", y: "47", fill: ink.label, "font-size": "15" })
        .children("◆ LEAD  ·  ✚ ICU  ·  ● CREW  ·  LV LEAVE"),
      rosterDays.map((day, index) =>
        h.g.key(day).children(
          h.svgText
            .attrs({ x: n(g.ox + (index * 2 + 1) * g.cw), y: "73", "text-anchor": "middle" })
            .children(day.toUpperCase()),
          h.path.attrs({
            d: `M${n(x0(g, index * 2))} 56V${g.oy + g.gridHeight}`,
            stroke: ink.line,
            "stroke-width": "1.45",
          })
        )
      ),
      slots.map((slot) =>
        h.g.key(`shift-${slot}`).children(
          slot % 2 === 1 &&
            h.rect.attrs({
              x: n(x0(g, slot)),
              y: n(g.oy),
              width: n(g.cw),
              height: n(g.gridHeight),
              fill: ink.teal,
              "fill-opacity": ".065",
            }),
          h.svgText
            .class("mono")
            .attrs({
              x: n(cx(g, slot)),
              y: "99",
              "text-anchor": "middle",
              fill: slot % 2 === 0 ? ink.cobalt : ink.teal,
            })
            .children(slot % 2 === 0 ? "D" : "N"),
          coverage(h, g, slot, snap, constraints.leadIcuCoverage === true)
        )
      ),
      rosterStaff.map((staff, person) =>
        h.g
          .key(staff.name)
          .attrs({ transform: `translate(34 ${n(cy(g, person * g.cols))})` })
          .children(
            h.svgText.attrs({ x: "0", y: "-1", "font-size": "18" }).children(staff.name),
            h.svgText.class("mono").attrs({ x: "0", y: "16", fill: ink.label, "font-size": "13" }).children(staff.roles)
          )
      ),
      h.svgText
        .class("mono")
        .attrs({ x: "34", y: n(g.oy + g.gridHeight + 24), fill: ink.label, "font-size": "14" })
        .children("COVERAGE"),
      h.svgText
        .class("mono")
        .attrs({ x: n(g.ox), y: n(g.height - 33), fill: ink.label, "font-size": "14" })
        .children("D   DAY    ·    N   NIGHT    ·    ⌞—⌟   REST BUFFER"),
      g.cells.map((cell) => entry(h, g, snap, cell, verified, constraints.restAfterNight === true))
    )
}
