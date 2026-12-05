/**
 * The drafting plate: one SVG per sheet, drawn from a search step's snapshot, so the server ships the whole blueprint.
 *
 * Every plate shares the frame (double rule, registration crosshairs, the paper's blueprint grid and the marginal
 * coordinate rulers) and the search overlays (the conflict heatmap, the vermilion ghosts of placements a rewind takes
 * back, the ✕ at a conflict, the rewind vector, and the stamp of a proved-unsatisfiable search). What sits on the grid
 * is the sheet's own drafting: masonry and a verified path, double-walled conduit, copper traces, a crew matrix.
 */
import type { Html } from "@effect/ui/html"

import { discardedCells, type StepView } from "#domain/Replay"
import { rosterDays, rosterStaff, type SheetId, sheets } from "#domain/Sheet"
import { proofKind, type SolveReport, type Snapshot } from "#domain/Solve"
import { flowCells, hopsOf, superposition, tileMask } from "#domain/Verify"

export const ink = {
  table: "#0b213b",
  paper: "#102d52",
  chalk: "#eef5fc",
  label: "#b6d3ee",
  cyan: "#63e6f5",
  vermilion: "#ff7e47",
  vermilionText: "#ff9868",
  /** The GATE tag's word: warm chalk inside its vermilion outline, as crisp as the other tags at phone size. */
  gateText: "#ffe6d6",
  /** The conflict-count pills' text: 10:1 on the table ink they sit on. */
  pillText: "#ffb894",
  minor: "rgba(238, 245, 252, 0.07)",
  major: "rgba(238, 245, 252, 0.15)",
  rule: "rgba(238, 245, 252, 0.28)",
} as const

/** Net colors for the copper plate, A–E. */
export const netInks: ReadonlyArray<string> = ["#eef5fc", "#8fd3ff", "#7ef0c2", "#f6d365", "#c8b6ff"]

const n = (value: number): string => String(Math.round(value * 100) / 100)

/** Where the grid sits on the plate, in SVG units. */
interface Geometry {
  readonly sheet: SheetId
  readonly cols: number
  readonly rows: number
  readonly cw: number
  readonly ch: number
  readonly ox: number
  readonly oy: number
  readonly width: number
  readonly height: number
}

/**
 * How much lower the bottom ruler's labels sit than the top's, so a callout hung under a bottom-row cell (its tag ends
 * 18 below the grid) clears the column letters beneath it. The plate grows by the same amount, keeping the bottom
 * margin, crosshairs and border where they sit relative to the ruler.
 */
const rulerDrop = 14

const geometryOf = (sheet: SheetId): Geometry => {
  const spec = sheets[sheet]
  if (sheet === "roster") {
    // Taller rows than columns: the matrix fills a landscape frame instead of floating in it.
    const cw = 46
    const ch = 60
    const ox = 196
    const oy = 78
    return {
      sheet,
      cols: spec.width,
      rows: spec.height,
      cw,
      ch,
      ox,
      oy,
      width: ox + cw * spec.width + 36,
      height: oy + ch * spec.height + 112,
    }
  }
  const cell = sheet === "wfc" ? 62 : 56
  const ox = sheet === "wfc" ? 78 : 44
  const oy = 48
  return {
    sheet,
    cols: spec.width,
    rows: spec.height,
    cw: cell,
    ch: cell,
    ox,
    oy,
    width: ox * 2 + cell * spec.width,
    // A little more paper under the grid than over it: a bottom-row callout hangs below its cell, over the ruler.
    height: oy * 2 + cell * spec.height + rulerDrop,
  }
}

const cx = (g: Geometry, cell: number) => g.ox + ((cell % g.cols) + 0.5) * g.cw
const cy = (g: Geometry, cell: number) => g.oy + (Math.floor(cell / g.cols) + 0.5) * g.ch
const x0 = (g: Geometry, cell: number) => g.ox + (cell % g.cols) * g.cw
const y0 = (g: Geometry, cell: number) => g.oy + Math.floor(cell / g.cols) * g.ch

// ---------------------------------------------------------------------------------------------------------------
// Shared drafting: defs, paper, grid, rulers, frame
// ---------------------------------------------------------------------------------------------------------------

const Defs = <M>(h: Html.H<M>) =>
  h.defs.children(
    h.radialGradient
      .attrs({ id: "fg-exposure", cx: "50%", cy: "42%", r: "75%" })
      .children(
        h.stop.attrs({ offset: "0%", "stop-color": "#173b68" }),
        h.stop.attrs({ offset: "62%", "stop-color": ink.paper }),
        h.stop.attrs({ offset: "100%", "stop-color": "#0d2647" })
      ),
    // Masonry: 45° chalk hatching.
    h.pattern.attrs({ id: "fg-hatch", width: "7", height: "7", patternUnits: "userSpaceOnUse" }).children(
      h.path.attrs({
        d: "M-1,1 l2,-2 M0,7 l7,-7 M6,8 l2,-2",
        stroke: "rgba(238, 245, 252, 0.34)",
        "stroke-width": "0.8",
      })
    ),
    // Bedrock and keep-out: dense cross-hatching.
    h.pattern.attrs({ id: "fg-cross", width: "6", height: "6", patternUnits: "userSpaceOnUse" }).children(
      h.path.attrs({
        d: "M-1,1 l2,-2 M0,6 l6,-6 M5,7 l2,-2 M-1,5 l2,2 M0,0 l6,6 M5,-1 l2,2",
        stroke: "rgba(238, 245, 252, 0.42)",
        "stroke-width": "0.7",
      })
    ),
    // Leave on the roster: sparse vermilion-free hatching.
    h.pattern.attrs({ id: "fg-leave", width: "9", height: "9", patternUnits: "userSpaceOnUse" }).children(
      h.path.attrs({
        d: "M-1,1 l2,-2 M0,9 l9,-9 M8,10 l2,-2",
        stroke: "rgba(182, 211, 238, 0.45)",
        "stroke-width": "0.8",
      })
    )
  )

const Paper = <M>(h: Html.H<M>, g: Geometry) =>
  h.g.class("paper").children(
    h.rect.attrs({ x: "0", y: "0", width: n(g.width), height: n(g.height), fill: "url(#fg-exposure)" }),
    h.rect.attrs({
      x: "5",
      y: "5",
      width: n(g.width - 10),
      height: n(g.height - 10),
      fill: "none",
      stroke: ink.rule,
      "stroke-width": "1.2",
    }),
    h.rect.attrs({
      x: "9",
      y: "9",
      width: n(g.width - 18),
      height: n(g.height - 18),
      fill: "none",
      stroke: "rgba(238, 245, 252, 0.16)",
      "stroke-width": "0.6",
    })
  )

const Grid = <M>(h: Html.H<M>, g: Geometry) => {
  const right = g.ox + g.cols * g.cw
  const bottom = g.oy + g.rows * g.ch
  const lines: Array<string> = []
  const minor: Array<string> = []
  for (let c = 0; c <= g.cols; c++) {
    const x = g.ox + c * g.cw
    lines.push(`M${n(x)},${n(g.oy)}V${n(bottom)}`)
    if (c < g.cols) minor.push(`M${n(x + g.cw / 2)},${n(g.oy)}V${n(bottom)}`)
  }
  for (let r = 0; r <= g.rows; r++) {
    const y = g.oy + r * g.ch
    lines.push(`M${n(g.ox)},${n(y)}H${n(right)}`)
    if (r < g.rows) minor.push(`M${n(g.ox)},${n(y + g.ch / 2)}H${n(right)}`)
  }
  return h.g
    .class("grid")
    .attr("aria-hidden", "true")
    .children(
      h.path.attrs({ d: minor.join(""), stroke: ink.minor, "stroke-width": "0.6", fill: "none" }),
      h.path.attrs({ d: lines.join(""), stroke: ink.major, "stroke-width": "0.8", fill: "none" })
    )
}

/** Rulers on the plate's margins; a row a port's valve sits beside keeps its label off that side. */
const Rulers = <M>(h: Html.H<M>, g: Geometry, ports: { readonly left?: number; readonly right?: number } = {}) => {
  const spec = sheets[g.sheet]
  const right = g.ox + g.cols * g.cw
  const bottom = g.oy + g.rows * g.ch
  const ticks: Array<string> = []
  for (let c = 0; c <= g.cols; c++) {
    const x = g.ox + c * g.cw
    ticks.push(`M${n(x)},${n(g.oy - 9)}v5M${n(x)},${n(bottom + 4)}v5`)
  }
  for (let r = 0; r <= g.rows; r++) {
    const y = g.oy + r * g.ch
    ticks.push(`M${n(g.ox - 9)},${n(y)}h5M${n(right + 4)},${n(y)}h5`)
  }
  const roster = g.sheet === "roster"
  return h.g.class("rulers").children(
    h.path.attrs({ d: ticks.join(""), stroke: ink.label, "stroke-width": "0.8", "stroke-opacity": "0.7" }),
    roster
      ? []
      : spec.columns.map((label, c) =>
          h.g.key(`col-${label}`).children(
            h.svgText
              .class("mono", "ruler")
              .attrs({ x: n(g.ox + (c + 0.5) * g.cw), y: n(g.oy - 16), "text-anchor": "middle" })
              .children(label),
            h.svgText
              .class("mono", "ruler")
              .attrs({ x: n(g.ox + (c + 0.5) * g.cw), y: n(bottom + 30 + rulerDrop), "text-anchor": "middle" })
              .children(label)
          )
        ),
    roster
      ? []
      : spec.rows.map((label, r) =>
          h.g.key(`row-${label}`).children(
            ports.left !== r &&
              h.svgText
                .class("mono", "ruler")
                .attrs({ x: n(g.ox - 14), y: n(g.oy + (r + 0.5) * g.ch + 4), "text-anchor": "end" })
                .children(label),
            ports.right !== r &&
              h.svgText
                .class("mono", "ruler")
                .attrs({ x: n(right + 14), y: n(g.oy + (r + 0.5) * g.ch + 4), "text-anchor": "start" })
                .children(label)
          )
        )
  )
}

/** The four registration crosshairs at the plate's corners. */
const Registration = <M>(h: Html.H<M>, g: Geometry) =>
  h.g
    .class("registration")
    .attr("aria-hidden", "true")
    .children(
      [
        [22, 22],
        [g.width - 22, 22],
        [22, g.height - 22],
        [g.width - 22, g.height - 22],
      ].map(([x, y]) =>
        h.g.key(`reg-${x}-${y}`).children(
          h.circle.attrs({ cx: n(x!), cy: n(y!), r: "6.5", fill: "none", stroke: ink.chalk, "stroke-width": "0.9" }),
          h.path.attrs({
            d: `M${n(x! - 11)},${n(y!)}h22M${n(x!)},${n(y! - 11)}v22`,
            stroke: ink.chalk,
            "stroke-width": "0.7",
          })
        )
      )
    )

// ---------------------------------------------------------------------------------------------------------------
// 01 · Dungeon
// ---------------------------------------------------------------------------------------------------------------

const featureNames: Readonly<Record<string, string>> = {
  E: "ENTRY",
  X: "EXIT",
  K: "KEY ALCOVE",
  G: "LOCKED GATE",
  V: "VAULT",
}

const KeyIcon = <M>(h: Html.H<M>, x: number, y: number, color: string) =>
  h.g.class("icon-key").children(
    h.circle.attrs({ cx: n(x - 8), cy: n(y), r: "5", fill: "none", stroke: color, "stroke-width": "1.6" }),
    h.path.attrs({
      d: `M${n(x - 3)},${n(y)}H${n(x + 11)}M${n(x + 5)},${n(y)}v5M${n(x + 9)},${n(y)}v4`,
      stroke: color,
      "stroke-width": "1.6",
      fill: "none",
      "stroke-linecap": "round",
    })
  )

const LockIcon = <M>(h: Html.H<M>, x: number, y: number, color: string) =>
  h.g.class("icon-lock").children(
    h.path.attrs({
      d: `M${n(x - 5)},${n(y - 1)}V${n(y - 6)}A5,5 0 0 1 ${n(x + 5)},${n(y - 6)}V${n(y - 1)}`,
      fill: "none",
      stroke: color,
      "stroke-width": "1.6",
    }),
    h.rect.attrs({
      x: n(x - 8),
      y: n(y - 1),
      width: "16",
      height: "12",
      rx: "1.5",
      fill: ink.paper,
      stroke: color,
      "stroke-width": "1.6",
    }),
    h.circle.attrs({ cx: n(x), cy: n(y + 4), r: "1.7", fill: color })
  )

const VaultIcon = <M>(h: Html.H<M>, x: number, y: number, color: string) =>
  h.g.class("icon-vault").children(
    h.rect.attrs({
      x: n(x - 10),
      y: n(y - 10),
      width: "20",
      height: "20",
      fill: "none",
      stroke: color,
      "stroke-width": "1.4",
    }),
    h.circle.attrs({ cx: n(x), cy: n(y), r: "5.5", fill: "none", stroke: color, "stroke-width": "1.3" }),
    h.path.attrs({
      d: `M${n(x)},${n(y - 5.5)}v-2.5M${n(x)},${n(y + 5.5)}v2.5M${n(x - 5.5)},${n(y)}h-2.5M${n(x + 5.5)},${n(y)}h2.5`,
      stroke: color,
      "stroke-width": "1.2",
    })
  )

/** EXIT: an arrow into a bar, `>|`. */
const ExitIcon = <M>(h: Html.H<M>, x: number, y: number, color: string) =>
  h.path.attrs({
    d: `M${n(x - 9)},${n(y - 7)}L${n(x + 3)},${n(y)}L${n(x - 9)},${n(y + 7)}M${n(x + 6)},${n(y - 8)}v16`,
    fill: "none",
    stroke: color,
    "stroke-width": "1.8",
    "stroke-linejoin": "round",
  })

/** ENTRY: a bar, then an arrow leaving it, `|>`. */
const EntryIcon = <M>(h: Html.H<M>, x: number, y: number, color: string) =>
  h.path.attrs({
    d: `M${n(x - 8)},${n(y - 8)}v16M${n(x - 3)},${n(y - 7)}L${n(x + 9)},${n(y)}L${n(x - 3)},${n(y + 7)}`,
    fill: "none",
    stroke: color,
    "stroke-width": "1.8",
    "stroke-linejoin": "round",
  })

/** Callout words: short, so a callout fits its cell's width and clears its neighbours' count pills. */
const calloutNames: Readonly<Record<string, string>> = { E: "ENTRY", X: "EXIT", K: "KEY", G: "GATE", V: "VAULT" }

/**
 * A labelled tag under a feature cell, over the top edge of the cell below. Count pills sit in each cell's bottom-right
 * corner, except on a labelled cell, whose pill moves to its top-right corner, clear of its own tag: a tag hung under
 * its cell never covers a pill, and never touches its own cell's. (No two labelled cells stack in a column.)
 */
const Callout = <M>(
  h: Html.H<M>,
  g: Geometry,
  cell: number,
  text: string,
  color: string,
  textColor: string = color
) => {
  const x = cx(g, cell)
  const y = y0(g, cell) + g.ch + 14
  const width = text.length * 7 + 10
  const left = Math.min(Math.max(x - width / 2, g.ox - 30), g.ox + g.cols * g.cw + 30 - width)
  return h.g.class("callout").children(
    h.rect.attrs({
      x: n(left),
      y: n(y - 11),
      width: n(width),
      height: "15",
      fill: ink.paper,
      stroke: color,
      "stroke-width": "0.7",
      "stroke-opacity": "0.8",
    }),
    h.svgText
      .class("mono", "callout-text")
      .attrs({ x: n(left + width / 2), y: n(y), "text-anchor": "middle", fill: textColor })
      .children(text)
  )
}

/** The dungeon's ground: masonry, bedrock and cut floor. The heatmap washes over it, under the route and features. */
const DungeonGround = <M>(h: Html.H<M>, g: Geometry, snap: Snapshot) => {
  const cells = snap.cells
  const tiles = Array.from({ length: g.cols * g.rows }, (_, cell) => cell)
  return h.g.class("masonry").children(
    tiles.map((cell) => {
      const char = cells[cell] ?? "#"
      if (char === "#" || char === "|") {
        return h.rect.key(`m-${cell}`).attrs({
          x: n(x0(g, cell)),
          y: n(y0(g, cell)),
          width: n(g.cw),
          height: n(g.ch),
          fill: "url(#fg-hatch)",
          stroke: char === "|" ? "rgba(238, 245, 252, 0.4)" : "rgba(238, 245, 252, 0.12)",
          "stroke-width": char === "|" ? "1.2" : "0.6",
        })
      }
      if (char === "R") {
        return h.rect.key(`m-${cell}`).attrs({
          x: n(x0(g, cell) + 1),
          y: n(y0(g, cell) + 1),
          width: n(g.cw - 2),
          height: n(g.ch - 2),
          fill: "url(#fg-cross)",
          stroke: "rgba(238, 245, 252, 0.3)",
          "stroke-width": "0.8",
        })
      }
      // Cut floor: a chamber outline inset from the masonry.
      return h.rect.key(`m-${cell}`).attrs({
        x: n(x0(g, cell) + 3),
        y: n(y0(g, cell) + 3),
        width: n(g.cw - 6),
        height: n(g.ch - 6),
        fill: "rgba(16, 45, 82, 0.85)",
        stroke: "rgba(238, 245, 252, 0.22)",
        "stroke-width": "0.6",
        "stroke-dasharray": "2 3",
      })
    })
  )
}

const DungeonPlate = <M>(h: Html.H<M>, g: Geometry, snap: Snapshot, solved: boolean) => {
  const cells = snap.cells
  const route = snap.paths[0] ?? []
  const tiles = Array.from({ length: g.cols * g.rows }, (_, cell) => cell)
  const routeD = route.map((cell, i) => `${i === 0 ? "M" : "L"}${n(cx(g, cell))},${n(cy(g, cell))}`).join("")
  const chevrons = route.flatMap((cell, i) => {
    if (i === 0 || i % 2 === 1) return []
    const prev = route[i - 1]!
    const angle = (Math.atan2(cy(g, cell) - cy(g, prev), cx(g, cell) - cx(g, prev)) * 180) / Math.PI
    const mx = (cx(g, cell) + cx(g, prev)) / 2
    const my = (cy(g, cell) + cy(g, prev)) / 2
    return [`M${n(mx - 4)},${n(my - 4)}L${n(mx + 2)},${n(my)}L${n(mx - 4)},${n(my + 4)}|${n(angle)}|${n(mx)}|${n(my)}`]
  })
  const routeInk = solved ? ink.cyan : "rgba(99, 230, 245, 0.78)"
  return h.g.class("sheet-dungeon").children(
    route.length > 1 &&
      h.g.class("golden-route", solved && "verified").children(
        h.path.attrs({
          d: routeD,
          fill: "none",
          stroke: routeInk,
          "stroke-width": "9",
          "stroke-opacity": "0.16",
          "stroke-linejoin": "round",
          "stroke-linecap": "round",
        }),
        h.path.attrs({
          d: routeD,
          fill: "none",
          stroke: routeInk,
          "stroke-width": "2.6",
          "stroke-linejoin": "round",
          "stroke-linecap": "round",
        }),
        chevrons.map((entry, i) => {
          const [d, angle, mx, my] = entry.split("|")
          return h.path.key(`chev-${i}`).attrs({
            d: d!,
            fill: "none",
            stroke: routeInk,
            "stroke-width": "1.6",
            transform: `rotate(${angle} ${mx} ${my})`,
          })
        })
      ),
    h.g.class("features").children(
      tiles
        .filter((cell) => featureNames[cells[cell] ?? ""] !== undefined)
        .map((cell) => {
          const char = cells[cell]!
          const x = cx(g, cell)
          const color = char === "G" ? ink.vermilionText : ink.chalk
          // The square sits low in the cell: the top-right corner is the count pill's (y0 + 2 to y0 + 15), so the square
          // starts 5 below it, and ends 9 above the tag hung beneath.
          const square = { x: x0(g, cell) + 5, y: y0(g, cell) + 20, w: g.cw - 10, h: g.ch - 26 }
          const iy = square.y + square.h / 2
          return h.g
            .key(`f-${cell}`)
            .class("feature")
            .attr("data-feature", featureNames[char]!)
            .children(
              h.rect.attrs({
                x: n(square.x),
                y: n(square.y),
                width: n(square.w),
                height: n(square.h),
                fill: ink.paper,
                stroke: color,
                "stroke-width": "1.3",
              }),
              char === "K"
                ? KeyIcon(h, x, iy, ink.chalk)
                : char === "G"
                  ? LockIcon(h, x, iy - 2, color)
                  : char === "V"
                    ? VaultIcon(h, x, iy, ink.chalk)
                    : char === "E"
                      ? EntryIcon(h, x, iy, ink.chalk)
                      : ExitIcon(h, x, iy, ink.chalk)
            )
        })
    )
  )
}

/** The dungeon's callouts, drawn in the labels layer over every overlay. */
const DungeonLabels = <M>(h: Html.H<M>, g: Geometry, snap: Snapshot) =>
  h.g.class("callouts").children(
    Array.from({ length: g.cols * g.rows }, (_, cell) => cell)
      .filter((cell) => calloutNames[snap.cells[cell] ?? ""] !== undefined)
      .map((cell) => {
        const char = snap.cells[cell]!
        return h.g
          .key(`c-${cell}`)
          .attr("data-callout", calloutNames[char]!)
          .children(
            char === "G"
              ? Callout(h, g, cell, calloutNames[char]!, ink.vermilionText, ink.gateText)
              : Callout(h, g, cell, calloutNames[char]!, ink.chalk)
          )
      })
  )

// ---------------------------------------------------------------------------------------------------------------
// 02 · WFC pipes
// ---------------------------------------------------------------------------------------------------------------

const pipeSides = [
  { bit: 1, dx: 0, dy: -1 },
  { bit: 2, dx: 1, dy: 0 },
  { bit: 4, dx: 0, dy: 1 },
  { bit: 8, dx: -1, dy: 0 },
] as const

const Valve = <M>(h: Html.H<M>, x: number, y: number, label: string, shut: boolean) => {
  const color = shut ? ink.vermilion : ink.chalk
  return h.g.class("valve", shut && "shut").children(
    h.path.attrs({
      d: `M${n(x - 11)},${n(y - 8)}L${n(x + 11)},${n(y + 8)}L${n(x + 11)},${n(y - 8)}L${n(x - 11)},${n(y + 8)}Z`,
      fill: ink.paper,
      stroke: color,
      "stroke-width": "1.5",
      "stroke-linejoin": "round",
    }),
    shut
      ? h.path.attrs({ d: `M${n(x)},${n(y - 14)}v28`, stroke: ink.vermilion, "stroke-width": "3" })
      : h.path.attrs({ d: `M${n(x)},${n(y)}v-13M${n(x - 6)},${n(y - 13)}h12`, stroke: color, "stroke-width": "1.4" }),
    h.svgText
      .class("mono", "valve-label")
      .attrs({ x: n(x), y: n(y + 24), "text-anchor": "middle", fill: shut ? ink.vermilionText : ink.label })
      .children(label)
  )
}

const WfcPlate = <M>(h: Html.H<M>, g: Geometry, snap: Snapshot, solved: boolean) => {
  const tiles = Array.from({ length: g.cols * g.rows }, (_, cell) => cell)
  const flow = flowCells(snap, g.cols, g.rows)
  const inlet = snap.marks["inlet"]
  const outlet = snap.marks["outlet"]
  const junction = snap.marks["junction"]
  const shut = snap.marks["valve"] !== undefined
  const half = g.cw / 2
  const body: Array<string> = []
  const bore: Array<string> = []
  const flowLines: Array<string> = []
  const flanges: Array<string> = []
  const caps: Array<string> = []
  for (const cell of tiles) {
    const mask = tileMask(snap.cells[cell])
    if (mask === null || mask === 0) continue
    const x = cx(g, cell)
    const y = cy(g, cell)
    const open = pipeSides.filter((side) => (mask & side.bit) !== 0)
    for (const side of open) {
      const ex = x + side.dx * half
      const ey = y + side.dy * half
      body.push(`M${n(x)},${n(y)}L${n(ex)},${n(ey)}`)
      if (flow.has(cell)) flowLines.push(`M${n(x)},${n(y)}L${n(ex)},${n(ey)}`)
      // A flange: a short collar across the pipe just inside the cell edge.
      const fx = x + side.dx * (half - 6)
      const fy = y + side.dy * (half - 6)
      flanges.push(side.dx === 0 ? `M${n(fx - 10)},${n(fy)}h20` : `M${n(fx)},${n(fy - 10)}v20`)
    }
    bore.push(`M${n(x)},${n(y)}h0.01`)
    if (open.length === 1) {
      const side = open[0]!
      caps.push(side.dx === 0 ? `M${n(x - 9)},${n(y)}h18` : `M${n(x)},${n(y - 9)}v18`)
    }
  }
  return h.g.class("sheet-wfc").children(
    h.g.class("superposition").children(
      tiles
        .filter((cell) => tileMask(snap.cells[cell]) === null)
        .map((cell) =>
          h.g.key(`s-${cell}`).children(
            h.circle.attrs({
              cx: n(cx(g, cell)),
              cy: n(cy(g, cell)),
              r: "13",
              fill: "none",
              stroke: "rgba(182, 211, 238, 0.4)",
              "stroke-width": "0.8",
              "stroke-dasharray": "2 2.5",
            }),
            h.svgText
              .class("mono", "entropy")
              .attrs({ x: n(cx(g, cell)), y: n(cy(g, cell) + 4), "text-anchor": "middle" })
              .children(String(superposition(snap.cells[cell])))
          )
        )
    ),
    h.g
      .class("ground")
      .children(
        tiles
          .filter((cell) => tileMask(snap.cells[cell]) === 0)
          .map((cell) =>
            h.circle
              .key(`z-${cell}`)
              .attrs({ cx: n(cx(g, cell)), cy: n(cy(g, cell)), r: "1.4", fill: "rgba(182, 211, 238, 0.45)" })
          )
      ),
    // Double-walled conduit: a wide chalk stroke with a narrower paper stroke over it leaves two clean walls.
    h.path
      .class("pipe-walls")
      .attrs({ d: body.join(""), stroke: ink.chalk, "stroke-width": "17", "stroke-linecap": "square", fill: "none" }),
    h.path.class("pipe-bore").attrs({
      d: body.join("") + bore.join(""),
      stroke: ink.paper,
      "stroke-width": "13.2",
      "stroke-linecap": "square",
      fill: "none",
    }),
    h.path.class("pipe-flanges").attrs({ d: flanges.join(""), stroke: ink.label, "stroke-width": "1.1", fill: "none" }),
    h.path.class("pipe-caps").attrs({ d: caps.join(""), stroke: ink.chalk, "stroke-width": "3", fill: "none" }),
    flowLines.length > 0 &&
      h.g.class("flow", solved && "verified").children(
        h.path.attrs({
          d: flowLines.join(""),
          stroke: ink.cyan,
          "stroke-width": "9",
          "stroke-opacity": "0.18",
          "stroke-linecap": "round",
          fill: "none",
        }),
        h.path.attrs({
          d: flowLines.join(""),
          stroke: ink.cyan,
          "stroke-width": "3.2",
          "stroke-linecap": "round",
          fill: "none",
        })
      ),
    junction !== undefined &&
      h.circle.class("junction").attrs({
        cx: n(cx(g, junction)),
        cy: n(cy(g, junction)),
        r: "20",
        fill: "none",
        stroke: ink.label,
        "stroke-width": "0.9",
        "stroke-dasharray": "3 3",
      }),
    inlet !== undefined && Valve(h, g.ox - 34, cy(g, inlet), shut ? "INLET · SHUT" : "INLET", shut),
    outlet !== undefined && Valve(h, g.ox + g.cols * g.cw + 34, cy(g, outlet), "OUTLET", false),
    inlet !== undefined &&
      h.path.attrs({
        d: `M${n(g.ox - 23)},${n(cy(g, inlet))}H${n(g.ox)}`,
        stroke: shut ? ink.vermilion : ink.cyan,
        "stroke-width": "3",
      }),
    outlet !== undefined &&
      // As long as the inlet's: the stub meets the valve's bowtie flush, 23 units out from the border.
      h.path.attrs({
        d: `M${n(g.ox + g.cols * g.cw)},${n(cy(g, outlet))}h23`,
        stroke: flow.has(outlet) ? ink.cyan : ink.chalk,
        "stroke-width": "3",
      })
  )
}

// ---------------------------------------------------------------------------------------------------------------
// 03 · PCB
// ---------------------------------------------------------------------------------------------------------------

const PcbPlate = <M>(h: Html.H<M>, g: Geometry, snap: Snapshot) => {
  const tiles = Array.from({ length: g.cols * g.rows }, (_, cell) => cell)
  const keepOut = tiles.filter((cell) => snap.cells[cell] === "#")
  const nets = "ABCDE".split("")
  return h.g.class("sheet-pcb").children(
    h.g
      .class("drill-grid")
      .children(
        tiles.map((cell) =>
          h.circle
            .key(`d-${cell}`)
            .attrs({ cx: n(cx(g, cell)), cy: n(cy(g, cell)), r: "1.1", fill: "rgba(182, 211, 238, 0.35)" })
        )
      ),
    keepOut.length > 0 &&
      h.g.class("keep-out").children(
        h.rect.attrs({
          x: n(Math.min(...keepOut.map((cell) => x0(g, cell))) + 2),
          y: n(Math.min(...keepOut.map((cell) => y0(g, cell))) + 2),
          width: n(g.cw * 2 - 4),
          height: n(g.ch * 2 - 4),
          fill: "url(#fg-cross)",
          stroke: ink.label,
          "stroke-width": "1",
          "stroke-dasharray": "5 3",
        }),
        h.rect.attrs({
          x: n(Math.min(...keepOut.map((cell) => x0(g, cell))) + g.cw - 36),
          y: n(Math.min(...keepOut.map((cell) => y0(g, cell))) + g.ch - 9),
          width: "72",
          height: "18",
          fill: ink.paper,
        }),
        h.svgText
          .class("mono", "keepout-label")
          .attrs({
            x: n(Math.min(...keepOut.map((cell) => x0(g, cell))) + g.cw),
            y: n(Math.min(...keepOut.map((cell) => y0(g, cell))) + g.ch + 4),
            "text-anchor": "middle",
          })
          .children("KEEP-OUT")
      ),
    h.g.class("traces").children(
      nets.map((net, index) => {
        const path = snap.paths[index] ?? []
        if (path.length < 2) return h.g.key(`t-${net}`)
        const d = path.map((cell, i) => `${i === 0 ? "M" : "L"}${n(cx(g, cell))},${n(cy(g, cell))}`).join("")
        return h.g
          .key(`t-${net}`)
          .class("trace")
          .attr("data-net", net)
          .children(
            h.path.attrs({
              d,
              fill: "none",
              stroke: netInks[index]!,
              "stroke-width": "10",
              "stroke-opacity": "0.14",
              "stroke-linejoin": "bevel",
            }),
            h.path.attrs({
              d,
              fill: "none",
              stroke: netInks[index]!,
              "stroke-width": "4.2",
              "stroke-linejoin": "bevel",
              "stroke-linecap": "round",
            })
          )
      })
    ),
    h.g.class("vias").children(
      tiles
        .filter((cell) => snap.cells[cell] === "*")
        .map((cell) =>
          h.g
            .key(`v-${cell}`)
            .class("via")
            .children(
              h.circle.attrs({
                cx: n(cx(g, cell)),
                cy: n(cy(g, cell)),
                r: "8.5",
                fill: ink.paper,
                stroke: ink.chalk,
                "stroke-width": "1.6",
              }),
              h.circle.attrs({
                cx: n(cx(g, cell)),
                cy: n(cy(g, cell)),
                r: "3.2",
                fill: "none",
                stroke: ink.chalk,
                "stroke-width": "1.1",
              }),
              h.path.attrs({
                d: `M${n(cx(g, cell) - 12)},${n(cy(g, cell))}h24M${n(cx(g, cell))},${n(cy(g, cell) - 12)}v24`,
                stroke: ink.chalk,
                "stroke-width": "0.6",
              })
            )
        ),
      // The trace a via carries crosses on the far layer: a dashed span over the via.
      nets.flatMap((net, index) =>
        hopsOf(snap.paths[index] ?? [], g.cols).map((cell) =>
          h.path.key(`hop-${net}-${cell}`).attrs({
            d: `M${n(cx(g, cell) - g.cw * 0.5)},${n(cy(g, cell))}h${n(g.cw)}`,
            stroke: netInks[index]!,
            "stroke-width": "2",
            "stroke-dasharray": "3 2",
            transform: (snap.paths[index] ?? []).some(
              (c, i, all) => i > 0 && Math.abs(c - all[i - 1]!) === 2 * g.cols && (c + all[i - 1]!) / 2 === cell
            )
              ? `rotate(90 ${n(cx(g, cell))} ${n(cy(g, cell))})`
              : "",
          })
        )
      )
    ),
    h.g.class("pads").children(
      nets.flatMap((net, index) =>
        [1, 2].flatMap((pin) => {
          const cell = snap.marks[`${net}${pin}`]
          if (cell === undefined) return []
          return [
            h.g
              .key(`p-${net}${pin}`)
              .class("pad")
              .attr("data-pad", `${net}${pin}`)
              .children(
                h.rect.attrs({
                  x: n(cx(g, cell) - 13),
                  y: n(cy(g, cell) - 13),
                  width: "26",
                  height: "26",
                  rx: "2",
                  fill: ink.paper,
                  stroke: netInks[index]!,
                  "stroke-width": "2",
                }),
                h.circle.attrs({
                  cx: n(cx(g, cell)),
                  cy: n(cy(g, cell)),
                  r: "4.2",
                  fill: "none",
                  stroke: netInks[index]!,
                  "stroke-width": "1.4",
                }),
                h.svgText
                  .class("mono", "pad-label")
                  .attrs({ x: n(cx(g, cell) + 15), y: n(cy(g, cell) - 15), fill: netInks[index]! })
                  .children(`${net}${pin}`)
              ),
          ]
        })
      )
    )
  )
}

// ---------------------------------------------------------------------------------------------------------------
// 04 · Roster
// ---------------------------------------------------------------------------------------------------------------

const rosterLeads = [0, 2]
const rosterIcu = [0, 1, 5]

const RosterPlate = <M>(
  h: Html.H<M>,
  g: Geometry,
  snap: Snapshot,
  solved: boolean,
  constraints: Readonly<Record<string, boolean>>
) => {
  const on = (person: number, slot: number) => snap.cells[person * g.cols + slot] === "1"
  const slots = Array.from({ length: g.cols }, (_, slot) => slot)
  const people = Array.from({ length: g.rows }, (_, person) => person)
  const bottom = g.oy + g.rows * g.ch
  const covered = (slot: number) => {
    const crew = people.filter((person) => on(person, slot))
    const decided = people.every((person) => snap.cells[person * g.cols + slot] !== "?")
    if (!decided) return null
    const role = slot % 2 === 0 ? rosterLeads : rosterIcu
    return (
      crew.length === 2 && (constraints["leadIcuCoverage"] !== true || crew.some((person) => role.includes(person)))
    )
  }
  return h.g.class("sheet-roster").children(
    // Day headers, with a Day/Night tick per shift column.
    rosterDays.map((day, index) =>
      h.g.key(`day-${day}`).children(
        h.svgText
          .class("sans", "day-label")
          .attrs({ x: n(g.ox + (index * 2 + 1) * g.cw), y: n(g.oy - 34), "text-anchor": "middle" })
          .children(day.toUpperCase()),
        h.path.attrs({ d: `M${n(g.ox + index * 2 * g.cw)},${n(g.oy - 46)}v46`, stroke: ink.major, "stroke-width": "1" })
      )
    ),
    slots.map((slot) =>
      h.svgText
        .key(`dn-${slot}`)
        .class("mono", "shift-tick")
        .attrs({ x: n(g.ox + (slot + 0.5) * g.cw), y: n(g.oy - 12), "text-anchor": "middle" })
        .children(slot % 2 === 0 ? "D ☀" : "N ☾")
    ),
    // Staff names and roles in the left margin.
    people.map((person) =>
      h.g.key(`staff-${person}`).children(
        h.svgText
          .class("sans", "staff-name")
          .attrs({ x: "26", y: n(g.oy + (person + 0.5) * g.ch - 2) })
          .children(rosterStaff[person]!.name),
        h.svgText
          .class("mono", "staff-role")
          .attrs({ x: "26", y: n(g.oy + (person + 0.5) * g.ch + 13) })
          .children(`[${rosterStaff[person]!.roles}]`)
      )
    ),
    h.g.class("night-band").children(
      slots
        .filter((slot) => slot % 2 === 1)
        .map((slot) =>
          h.rect.key(`nb-${slot}`).attrs({
            x: n(g.ox + slot * g.cw),
            y: n(g.oy),
            width: n(g.cw),
            height: n(g.rows * g.ch),
            fill: "rgba(11, 33, 59, 0.35)",
          })
        )
    ),
    h.g.class("duty").children(
      people.flatMap((person) =>
        slots.map((slot) => {
          const char = snap.cells[person * g.cols + slot] ?? "?"
          const x = g.ox + slot * g.cw
          const y = g.oy + person * g.ch
          const key = `c-${person}-${slot}`
          if (char === "1") {
            return h.g
              .key(key)
              .class("on-duty")
              .children(
                h.rect.attrs({
                  x: n(x + 5),
                  y: n(y + 9),
                  width: n(g.cw - 10),
                  height: n(g.ch - 18),
                  fill: solved ? "rgba(99, 230, 245, 0.2)" : "rgba(238, 245, 252, 0.14)",
                  stroke: solved ? ink.cyan : ink.chalk,
                  "stroke-width": "1.3",
                }),
                h.svgText
                  .class("mono", "duty-glyph")
                  .attrs({
                    x: n(x + g.cw / 2),
                    y: n(y + g.ch / 2 + 4),
                    "text-anchor": "middle",
                    fill: solved ? ink.cyan : ink.chalk,
                  })
                  .children(
                    rosterLeads.includes(person) && slot % 2 === 0
                      ? "◆"
                      : rosterIcu.includes(person) && slot % 2 === 1
                        ? "✚"
                        : "●"
                  )
              )
          }
          if (char === "x") {
            return h.g
              .key(key)
              .class("leave")
              .children(
                h.rect.attrs({
                  x: n(x + 4),
                  y: n(y + 8),
                  width: n(g.cw - 8),
                  height: n(g.ch - 16),
                  fill: "url(#fg-leave)",
                  stroke: "rgba(182, 211, 238, 0.5)",
                  "stroke-width": "0.8",
                }),
                // A paper pill under the label, so it reads over the hatching.
                h.rect.attrs({
                  x: n(x + g.cw / 2 - 12),
                  y: n(y + g.ch / 2 - 8),
                  width: "24",
                  height: "15",
                  rx: "2",
                  fill: ink.paper,
                }),
                h.svgText
                  .class("mono", "leave-label")
                  .attrs({ x: n(x + g.cw / 2), y: n(y + g.ch / 2 + 4), "text-anchor": "middle" })
                  .children("LV")
              )
          }
          if (char === "?") {
            return h.rect.key(key).attrs({
              x: n(x + 8),
              y: n(y + 12),
              width: n(g.cw - 16),
              height: n(g.ch - 24),
              fill: "none",
              stroke: "rgba(182, 211, 238, 0.35)",
              "stroke-width": "0.8",
              "stroke-dasharray": "2 3",
            })
          }
          return h.circle
            .key(key)
            .attrs({ cx: n(x + g.cw / 2), cy: n(y + g.ch / 2), r: "1.4", fill: "rgba(182, 211, 238, 0.4)" })
        })
      )
    ),
    // Rest brackets: the two shifts off after each night on duty.
    constraints["restAfterNight"] === true &&
      h.g.class("rest").children(
        people.flatMap((person) =>
          slots
            .filter((slot) => slot % 2 === 1 && on(person, slot) && slot + 1 < g.cols)
            .map((slot) => {
              const x1 = g.ox + (slot + 1) * g.cw + 4
              const x2 = g.ox + Math.min(g.cols, slot + 3) * g.cw - 4
              const y = g.oy + (person + 1) * g.ch - 6
              return h.path.key(`r-${person}-${slot}`).attrs({
                d: `M${n(x1)},${n(y - 4)}v4H${n(x2)}v-4`,
                fill: "none",
                stroke: ink.label,
                "stroke-width": "0.9",
                "stroke-opacity": "0.75",
              })
            })
        )
      ),
    // Coverage verification ticks under each shift; the heatmap's pills hang between them and the matrix.
    h.svgText
      .class("mono", "coverage-label")
      .attrs({ x: "26", y: n(bottom + 44) })
      .children("COVERAGE"),
    slots.map((slot) => {
      const ok = covered(slot)
      return h.svgText
        .key(`cov-${slot}`)
        .class("mono", "coverage-tick", ok === false && "bad")
        .attrs({
          x: n(g.ox + (slot + 0.5) * g.cw),
          y: n(bottom + 44),
          "text-anchor": "middle",
          fill: ok === null ? "rgba(182, 211, 238, 0.5)" : ok ? ink.cyan : ink.vermilionText,
        })
        .children(ok === null ? "·" : ok ? "✓" : "✕")
    }),
    // The drafting symbol key.
    h.path.attrs({ d: `M26,${n(bottom + 62)}H${n(g.width - 26)}`, stroke: ink.rule, "stroke-width": "0.8" }),
    // Flush with the matrix's first column, clear of the registration crosshairs in the corners.
    h.svgText
      .class("mono", "roster-key")
      .attrs({ x: n(g.ox), y: n(bottom + 84) })
      .children("◆ LEAD  ·  ✚ ICU  ·  ● CREW  ·  LV LEAVE  ·  └─┘ 2-SHIFT REST")
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Search overlays
// ---------------------------------------------------------------------------------------------------------------

/** The cell rectangle an overlay covers: a cell, or for the roster's slot-level choices, a shift column. */
const overlayBox = (g: Geometry, cell: number, column: boolean) =>
  column
    ? { x: g.ox + (cell % g.cols) * g.cw, y: g.oy, w: g.cw, h: g.rows * g.ch }
    : { x: x0(g, cell), y: y0(g, cell), w: g.cw, h: g.ch }

/**
 * Conflicts per heated spot: a cell, or on the roster a whole shift column, since a roster conflict is a shift nobody
 * could cover, not one person's square.
 */
const heatSpots = (g: Geometry, heat: Readonly<Record<string, number>>) => {
  const spots = new Map<number, number>()
  for (const [key, count] of Object.entries(heat)) {
    const cell = Number(key)
    if (!(cell >= 0 && cell < g.cols * g.rows)) continue
    const spot = g.sheet === "roster" ? cell % g.cols : cell
    spots.set(spot, (spots.get(spot) ?? 0) + count)
  }
  const max = Math.max(1, ...spots.values())
  return { spots: [...spots.entries()], max }
}

/** How strongly a spot glows: capped, and gentle when the most-fought spot fought only once or twice. */
const heatOpacity = (count: number, max: number) => Math.min(0.42, 0.1 + 0.32 * (count / Math.max(4, max)))

/** The heatmap's washes: under the drafting, so pipes, traces, pads and icons stay sharp on top. */
const HeatFills = <M>(h: Html.H<M>, g: Geometry, heat: Readonly<Record<string, number>>) => {
  const { max, spots } = heatSpots(g, heat)
  const roster = g.sheet === "roster"
  return h.g.class("heatmap").children(
    spots.map(([spot, count]) => {
      const box = roster ? overlayBox(g, spot, true) : overlayBox(g, spot, false)
      return h.rect
        .key(`heat-${spot}`)
        .class("heat-cell")
        .attrs({
          "data-heat": String(count),
          x: n(box.x + 1),
          y: n(box.y + 1),
          width: n(box.w - 2),
          height: n(box.h - 2),
          fill: ink.vermilion,
          "fill-opacity": n(heatOpacity(count, max)),
          stroke: ink.vermilion,
          "stroke-opacity": "0.5",
          "stroke-width": "0.8",
        })
    })
  )
}

/**
 * A count pill: table-ink ground, light vermilion figures, right-aligned at `right` with its baseline at `base`. A
 * shorter pill keeps its figures centred: the baseline rises by half of what the pill loses.
 */
const Pill = <M>(h: Html.H<M>, key: string, right: number, base: number, text: string, height = 14) => {
  const width = text.length * 6.2 + 8
  const top = base - 10.5
  return h.g
    .key(key)
    .class("heat-pill")
    .children(
      h.rect.attrs({
        x: n(right - width),
        y: n(top),
        width: n(width),
        height: n(height),
        rx: "2",
        fill: ink.table,
        stroke: "rgba(255, 126, 71, 0.55)",
        "stroke-width": "0.7",
      }),
      h.svgText
        .class("mono", "heat-count")
        .attrs({ x: n(right - 4), y: n(base - (14 - height) / 2), "text-anchor": "end", fill: ink.pillText })
        .children(text)
    )
}

/**
 * The heatmap's counts, over everything: each in its cell's bottom-right corner, or under its roster column. A
 * labelled dungeon room's count sits in its top-right corner instead, away from the room's tag below the cell: a
 * 13-high pill at y0 + 2, clear of the room's square, which starts at y0 + 20.
 */
const HeatPills = <M>(
  h: Html.H<M>,
  g: Geometry,
  heat: Readonly<Record<string, number>>,
  labelled: ReadonlySet<number>
) => {
  const { spots } = heatSpots(g, heat)
  const roster = g.sheet === "roster"
  return h.g
    .class("heat-pills")
    .children(
      spots.map(([spot, count]) =>
        roster
          ? Pill(h, `pill-${spot}`, g.ox + (spot + 1) * g.cw - 3, g.oy + g.rows * g.ch + 18, `×${count}`)
          : labelled.has(spot)
            ? Pill(h, `pill-${spot}`, x0(g, spot) + g.cw - 3, y0(g, spot) + 12.5, `×${count}`, 13)
            : Pill(h, `pill-${spot}`, x0(g, spot) + g.cw - 3, y0(g, spot) + g.ch - 4, `×${count}`)
      )
    )
}

/** The dungeon cells that carry a room tag (ENTRY, KEY, VAULT, GATE, EXIT) at this step. */
const labelledCells = (g: Geometry, snap: Snapshot): ReadonlySet<number> =>
  g.sheet !== "dungeon"
    ? new Set()
    : new Set(
        Array.from({ length: g.cols * g.rows }, (_, cell) => cell).filter(
          (cell) => calloutNames[snap.cells[cell] ?? ""] !== undefined
        )
      )

const Cross = <M>(h: Html.H<M>, x: number, y: number, size: number) =>
  h.g.class("conflict-mark").children(
    h.circle.attrs({
      cx: n(x),
      cy: n(y),
      r: n(size + 5),
      fill: ink.paper,
      "fill-opacity": "0.75",
      stroke: ink.vermilion,
      "stroke-width": "1.4",
    }),
    h.path.attrs({
      d: `M${n(x - size)},${n(y - size)}L${n(x + size)},${n(y + size)}M${n(x + size)},${n(y - size)}L${n(x - size)},${n(y + size)}`,
      stroke: ink.vermilion,
      "stroke-width": "3",
      "stroke-linecap": "round",
    })
  )

const inGrid = (g: Geometry) => (cell: number) => cell >= 0 && cell < g.cols * g.rows

const SearchOverlay = <M>(
  h: Html.H<M>,
  g: Geometry,
  report: SolveReport,
  view: StepView,
  atEnd: boolean,
  options: { readonly heatmap: boolean; readonly ghosts: boolean }
) => {
  const roster = g.sheet === "roster"
  const rewind = view.rewind
  const decide = view.decideCell
  return h.g.class("search-overlay").children(
    options.ghosts &&
      h.g.class("ghosts").children(
        view.ghosts.filter(inGrid(g)).map((cell) =>
          h.rect
            .key(`ghost-${cell}`)
            .class("ghost")
            .attrs({
              x: n(x0(g, cell) + 4),
              y: n(y0(g, cell) + 4),
              width: n(g.cw - 8),
              height: n(g.ch - 8),
              fill: "rgba(255, 126, 71, 0.12)",
              stroke: ink.vermilion,
              "stroke-width": "1.5",
              "stroke-dasharray": "4 3",
            })
        )
      ),
    // On a finished plate the ghosts are the cells the rewinds took back most: fainter than a live rewind's.
    options.ghosts &&
      atEnd &&
      h.g.class("ghosts", "is-final").children(
        discardedCells(report)
          .filter(inGrid(g))
          .map((cell) =>
            h.rect
              .key(`final-ghost-${cell}`)
              .class("ghost", "final-ghost")
              .attrs({
                x: n(x0(g, cell) + 7),
                y: n(y0(g, cell) + 7),
                width: n(g.cw - 14),
                height: n(g.ch - 14),
                fill: "none",
                stroke: ink.vermilion,
                "stroke-opacity": "0.62",
                "stroke-width": "1.2",
                "stroke-dasharray": "3 3",
              })
          )
      ),
    decide !== null &&
      (() => {
        const box = overlayBox(g, decide, roster)
        return h.rect.class("decide-mark").attrs({
          x: n(box.x + 2),
          y: n(box.y + 2),
          width: n(box.w - 4),
          height: n(box.h - 4),
          fill: "none",
          stroke: ink.cyan,
          "stroke-width": "2",
          "stroke-dasharray": "6 3",
        })
      })(),
    // A rewind back to the cell that failed has no direction to draw: a quiet ring marks the cell instead of an arrow.
    rewind !== null &&
      rewind.from === rewind.to &&
      !roster &&
      h.rect.class("rewind-site").attrs({
        x: n(x0(g, rewind.to) + 2),
        y: n(y0(g, rewind.to) + 2),
        width: n(g.cw - 4),
        height: n(g.ch - 4),
        fill: "none",
        stroke: ink.vermilion,
        "stroke-opacity": "0.7",
        "stroke-width": "1.4",
      }),
    rewind !== null &&
      (rewind.from !== rewind.to || roster) &&
      (() => {
        const to = roster
          ? { x: g.ox + ((rewind.to % g.cols) + 0.5) * g.cw, y: g.oy - 4 }
          : { x: cx(g, rewind.to), y: cy(g, rewind.to) }
        const from = { x: cx(g, rewind.from), y: cy(g, rewind.from) }
        const angle = Math.atan2(to.y - from.y, to.x - from.x)
        const head = (sign: number) =>
          `${n(to.x - 11 * Math.cos(angle + sign * 0.45))},${n(to.y - 11 * Math.sin(angle + sign * 0.45))}`
        return h.g.class("rewind-vector").children(
          h.path.attrs({
            d: `M${n(from.x)},${n(from.y)}L${n(to.x)},${n(to.y)}`,
            stroke: ink.vermilion,
            "stroke-width": "2",
            "stroke-dasharray": "5 4",
            fill: "none",
          }),
          h.path.attrs({
            d: `M${head(1)}L${n(to.x)},${n(to.y)}L${head(-1)}`,
            stroke: ink.vermilion,
            "stroke-width": "2",
            fill: "none",
            "stroke-linejoin": "round",
          }),
          h.circle.attrs({ cx: n(to.x), cy: n(to.y), r: "4", fill: ink.vermilion })
        )
      })(),
    view.failCell !== null && Cross(h, cx(g, view.failCell), cy(g, view.failCell), 8)
  )
}

/**
 * The stamp of a search that explored every world it offered and found none valid. A complete search of a sheet's own
 * generator is a proof, and the stamp says which kind: every branch tested, or (where a choice was sampled) a
 * contradiction the generator proved with `g.unsat`. A search that sampled its options without one found no solution
 * in its sample, and an edited generator's search proves nothing about the sheet (it may have skipped options, or
 * vouched for a contradiction that isn't one), so each says so instead of claiming a proof.
 */
const UnsatStamp = <M>(h: Html.H<M>, g: Geometry, report: SolveReport, docked: boolean) => {
  const width = Math.min(g.width - 180, 440)
  const height = 92
  // On the dungeon, a little west of centre: the EXIT box on the east edge stays clear.
  const x = docked ? g.width - 18 - width * 0.62 : (g.width - width) / 2 - (g.sheet === "dungeon" ? 20 : 0)
  const y = docked ? 14 : (g.height - height) / 2
  const scale = docked ? 0.62 : 1
  const proof = proofKind(report)
  const proved = proof !== "none"
  const title = proved ? "PROVED IMPOSSIBLE" : report.custom ? "NO SOLUTION FOUND" : "SAMPLE EXHAUSTED"
  const sub =
    proof === "exhausted"
      ? `TESTED ALL ${report.forks} BRANCHES · 0 VALID SOLUTIONS`
      : proof === "contradiction"
        ? "CONTRADICTION PROVED · 0 VALID SOLUTIONS"
        : report.custom
          ? `TRIED ${report.forks} BRANCHES · EDITED CODE`
          : `TRIED ${report.forks} BRANCHES · NO SOLUTION IN SAMPLE`
  return h.g
    .class("unsat-stamp", docked && "docked", !proved && "is-sample")
    .attrs({
      transform: docked
        ? `translate(${n(x)} ${n(y)}) scale(${scale})`
        : `rotate(-4 ${n(g.width / 2)} ${n(g.height / 2)}) translate(${n(x)} ${n(y)})`,
      role: "status",
    })
    .children(
      h.rect.attrs({
        x: "0",
        y: "0",
        width: n(width),
        height: n(height),
        fill: ink.paper,
        "fill-opacity": "0.97",
        stroke: ink.vermilion,
        "stroke-width": "3",
        ...(proved ? {} : { "stroke-dasharray": "10 5" }),
      }),
      h.rect.attrs({
        x: "6",
        y: "6",
        width: n(width - 12),
        height: n(height - 12),
        fill: "none",
        stroke: ink.vermilion,
        "stroke-width": "1.2",
      }),
      h.svgText
        .class("sans", "stamp-title")
        .attrs({ x: n(width / 2), y: "40", "text-anchor": "middle" })
        .children(title),
      h.svgText
        .class("mono", "stamp-sub")
        .attrs({ x: n(width / 2), y: "68", "text-anchor": "middle" })
        .children(sub)
    )
}

/** What lies under the heatmap: the dungeon's masonry. Other sheets draw on the paper itself. */
const SheetGround = <M>(h: Html.H<M>, g: Geometry, snap: Snapshot) =>
  g.sheet === "dungeon" ? DungeonGround(h, g, snap) : null

/** Which sheet's drafting goes on the grid, over the heatmap. */
const SheetDrafting = <M>(
  h: Html.H<M>,
  g: Geometry,
  snap: Snapshot,
  solved: boolean,
  constraints: Readonly<Record<string, boolean>>
) => {
  switch (g.sheet) {
    case "dungeon":
      return DungeonPlate(h, g, snap, solved)
    case "wfc":
      return WfcPlate(h, g, snap, solved)
    case "pcb":
      return PcbPlate(h, g, snap)
    case "roster":
      return RosterPlate(h, g, snap, solved, constraints)
  }
}

export interface PlateOptions {
  readonly heatmap: boolean
  readonly ghosts: boolean
}

/** The plate for one step of a search. */
export const Plate = <M>(h: Html.H<M>, report: SolveReport, view: StepView, options: PlateOptions) => {
  const g = geometryOf(report.sheet)
  const atEnd = view.event?.k === "solved" || view.event?.k === "exhausted" || view.event?.k === "budget"
  const solved = report.status === "solved" && report.verification.ok && atEnd
  const spec = sheets[report.sheet]
  return h.svg
    .class("plate-svg", `plate-${report.sheet}`)
    .attrs({
      viewBox: `0 0 ${n(g.width)} ${n(g.height)}`,
      role: "img",
      "aria-label": `${spec.title} plate, seed ${report.seed}, step ${view.index + 1} of ${report.events.length}`,
      "data-sheet": report.sheet,
      "data-step": String(view.index),
    })
    .children(
      // Bottom to top: paper and grid, the ground, the heatmap's washes, the drafting, the search's marks, then every
      // label and count pill, so nothing drawn later hides a figure.
      Defs(h),
      Paper(h, g),
      Grid(h, g),
      Rulers(h, g, portRows(report.sheet, g, view.snapshot)),
      SheetGround(h, g, view.snapshot),
      options.heatmap && HeatFills(h, g, view.heat),
      SheetDrafting(h, g, view.snapshot, solved, report.constraints),
      SearchOverlay(h, g, report, view, atEnd, options),
      report.sheet === "dungeon" && DungeonLabels(h, g, view.snapshot),
      options.heatmap && HeatPills(h, g, view.heat, labelledCells(g, view.snapshot)),
      report.status === "unsatisfiable" && UnsatStamp(h, g, report, !atEnd),
      Registration(h, g)
    )
}

/** The rows the WFC plate's inlet and outlet valves sit beside. */
const portRows = (sheet: SheetId, g: Geometry, snap: Snapshot) => {
  if (sheet !== "wfc") return {}
  const inlet = snap.marks["inlet"]
  const outlet = snap.marks["outlet"]
  return {
    ...(inlet === undefined ? {} : { left: Math.floor(inlet / g.cols) }),
    ...(outlet === undefined ? {} : { right: Math.floor(outlet / g.cols) }),
  }
}

/** Why a plate has nothing to draw: its opening solve failed. */
export interface PlateFailure {
  readonly kind: string
  readonly message: string
  readonly line: number | null
}

/** Cuts `text` to `max` characters, with an ellipsis when it was longer. */
const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

/** The error card on a plate whose opening solve failed: what broke, where, and the way out. */
const ErrorCard = <M>(h: Html.H<M>, g: Geometry, seed: number, failure: PlateFailure) => {
  const width = Math.min(g.width - 80, 620)
  const height = 112
  const x = (g.width - width) / 2
  const y = (g.height - height) / 2
  const heading =
    failure.line === null
      ? `SEED ${seed} · ${failure.kind.toUpperCase()} ERROR`
      : `SEED ${seed} · ${failure.kind.toUpperCase()} ERROR · LINE ${failure.line}`
  return h.g
    .class("error-card")
    .attrs({ transform: `translate(${n(x)} ${n(y)})`, role: "alert" })
    .children(
      h.rect.attrs({
        x: "0",
        y: "0",
        width: n(width),
        height: n(height),
        fill: ink.paper,
        "fill-opacity": "0.97",
        stroke: ink.vermilion,
        "stroke-width": "2",
      }),
      h.rect.attrs({ x: "0", y: "0", width: "4", height: n(height), fill: ink.vermilion }),
      h.svgText.class("sans", "error-title").attrs({ x: "22", y: "34", fill: ink.vermilionText }).children(heading),
      h.svgText
        .class("mono", "error-message")
        .attrs({ x: "22", y: "62", fill: ink.chalk })
        .children(clip(failure.message, Math.floor((width - 44) / 7.4))),
      h.svgText
        .class("mono", "error-hint")
        .attrs({ x: "22", y: "90", fill: ink.label })
        .children("NO PLATE · FIX THE CODE AND RUN, OR RESET TO THE SHEET'S OWN GENERATOR")
    )
}

/** An empty plate for a sheet whose first solve is still running, or whose first solve failed. */
export const BlankPlate = <M>(h: Html.H<M>, sheet: SheetId, seed: number, failure: PlateFailure | null = null) => {
  const g = geometryOf(sheet)
  return h.svg
    .class("plate-svg", `plate-${sheet}`, "blank", failure !== null && "is-error")
    .attrs({
      viewBox: `0 0 ${n(g.width)} ${n(g.height)}`,
      role: "img",
      "aria-label":
        failure === null ? `${sheets[sheet].title} plate, solving` : `${sheets[sheet].title} plate, solve failed`,
      "data-sheet": sheet,
    })
    .children(
      Defs(h),
      Paper(h, g),
      Grid(h, g),
      Rulers(h, g),
      failure === null
        ? h.svgText
            .class("sans", "blank-label")
            .attrs({ x: n(g.width / 2), y: n(g.height / 2), "text-anchor": "middle" })
            .children(`SOLVING SEED ${seed}…`)
        : ErrorCard(h, g, seed, failure),
      Registration(h, g)
    )
}
