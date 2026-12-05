import { Switch } from "@effect/ui-kit"

/**
 * FIG. 02: the sonar hunt. An 8×8 bathymetric grid whose cells shade with the probability that the submarine is
 * there now, concentric vermilion rings for each ping's noisy range reading, and, under the particle filter, the live
 * particles. Clicking a cell drops a ping there; once the hunt has used every ping, the cells stop being buttons and the
 * hint says how to start again, so no click is silently ignored.
 */
import { cellName, columns, GRID, MAX_PINGS, MAX_STEPS, type SonarState, subAt } from "#domain/Demos"
import type { EngineReport } from "#domain/Engine"

import { AppMessage, type ExplainTopic } from "../AppMessage.ts"
import { ExplainButton, scenarioQuestion } from "./Explain.ts"
import { CaptionHead, fixed, type H, pct, RulerTicks } from "./Plate.ts"

const LEFT = 34
const TOP = 30
const CELL = 50
const SIZE = GRID * CELL
const center = (i: number, origin: number) => origin + i * CELL + CELL / 2

const isCell = (value: unknown): value is { readonly x: number; readonly y: number } =>
  typeof value === "object" &&
  value !== null &&
  "x" in value &&
  "y" in value &&
  typeof value.x === "number" &&
  typeof value.y === "number"

/** A deterministic offset inside a cell for the `i`th particle, so particles in one cell don't stack. */
const jitter = (i: number, salt: number): number => {
  const s = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453
  return (s - Math.floor(s) - 0.5) * CELL * 0.62
}

const clampTo = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/**
 * The last ping's reading as a paper badge on a leader line. Past column E the badge flips to the left of the ping,
 * and it is kept inside the grid either way, so it never runs off the right edge; the badge's paper sits over any
 * particle beneath it.
 */
export const pingNoteBox = (ping: { readonly x: number; readonly y: number; readonly d: number }, sigma: number) => {
  const text = `d ≈ ${ping.d.toFixed(1)} ± ${sigma.toFixed(1)}`
  const width = Math.round(text.length * 7.6 + 12)
  const height = 19
  const cx = center(ping.x, LEFT)
  const cy = center(ping.y, TOP)
  const left = ping.x >= 5
  const x = clampTo(left ? cx - 34 - width : cx + 34, LEFT + 4, LEFT + SIZE - 4 - width)
  const y = clampTo(cy - 30 - height / 2, TOP + 4, TOP + SIZE - 4 - height)
  return { text, left, cx, cy, x, y, width, height, anchorX: left ? x + width : x, anchorY: y + height / 2 }
}

/** What the hint beside the grid says: how to ping, or, at the limit, how to start a new hunt. */
export const sonarHint = (atLimit: boolean): string =>
  atLimit
    ? `Maximum ${MAX_PINGS} pings reached — click Clear Pings to start a new hunt.`
    : "Click any cell on the grid to drop a sonar ping."

export const SonarPlate = (
  h: H,
  options: {
    readonly state: SonarState
    readonly report: EngineReport | null
    readonly reveal: boolean
    /** Whether the run on screen is of the user's edited code: the note on pings and drift describes the bundled model. */
    readonly edited: boolean
    /** Active inline explain popover topic, if any. */
    readonly activeExplain?: ExplainTopic | null
  }
) => {
  const { state, report } = options
  // A cell's probability is the sum over every outcome at it: an edited model may return more than the position. The
  // engine sums `cells` over the whole support, so a cell shared by more outcomes than the posterior list keeps still
  // reads 100%; a report without them sums the posterior list it has.
  const mass = new Map<string, number>()
  if (report !== null && report.cells.length > 0) {
    for (const cell of report.cells) mass.set(`${cell.x},${cell.y}`, cell.prob)
  } else {
    for (const entry of report?.posterior ?? []) {
      if (!isCell(entry.value)) continue
      const key = `${entry.value.x},${entry.value.y}`
      mass.set(key, (mass.get(key) ?? 0) + entry.prob)
    }
  }
  // The most likely cell is the one holding the most of that summed probability.
  let peak = 0
  let bestCell: string | null = null
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const prob = mass.get(`${x},${y}`) ?? 0
      if (prob > peak) {
        peak = prob
        bestCell = cellName(x, y)
      }
    }
  }
  const [subX, subY] = subAt(state.steps)
  const finals = report?.smc?.finals ?? []
  const lastPing = state.pings[state.pings.length - 1]
  const note = lastPing === undefined ? null : pingNoteBox(lastPing, state.sigma)
  const atLimit = state.pings.length >= MAX_PINGS
  const cells = []
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const prob = mass.get(`${x},${y}`) ?? 0
      const shade = peak > 0 ? Math.sqrt(prob / peak) : 0
      const name = cellName(x, y)
      const cell = h.rect
        .class("cell", atLimit && "is-at-limit")
        .key(`${x},${y}`)
        .attrs({
          x: String(LEFT + x * CELL),
          y: String(TOP + y * CELL),
          width: String(CELL),
          height: String(CELL),
          "fill-opacity": (0.04 + shade * 0.86).toFixed(3),
          "data-cell": name,
          // At the limit a cell is a readout, not a button: no role, no tab stop, no click that does nothing.
          ...(atLimit
            ? { "aria-label": `Cell ${name}: posterior ${pct(prob)} (ping limit reached)` }
            : { role: "button", tabindex: "0", "aria-label": `Ping ${name}: probability ${pct(prob)}` }),
        })
      cells.push(
        atLimit
          ? cell
          : cell
              .on("click", AppMessage.ClickedCell({ x, y }))
              .on("keydown", ({ key }) =>
                key === "Enter" || key === " " ? AppMessage.ClickedCell({ x, y }) : undefined
              )
      )
    }
  }
  return h.div.class("fig", "fig-sonar").children(
    CaptionHead(h, "FIG. 02", "Sonar submarine tracking", {
      topic: "primary",
      label: "Explain the sonar heatmap",
      active: options.activeExplain === "primary",
    }),
    !options.edited &&
      h.p.class("scenario-lead").attr("id", "scenario-lead").children(scenarioQuestion("sonar", "medical")),
    h.div.class("sonar-layout").children(
      h.svg
        .class("sonar-svg")
        .attrs({
          id: "sonar-grid",
          viewBox: `0 0 ${LEFT + SIZE + 12} ${TOP + SIZE + 12}`,
          role: "group",
          "aria-label":
            `Sonar grid. Most likely position ${bestCell ?? "unknown"}. ` +
            (atLimit ? "Ping limit reached." : "Click a cell to ping it."),
        })
        .children(
          h.defs.children(
            h.clipPath
              .attr("id", "sonar-clip")
              .children(h.rect.attrs({ x: String(LEFT), y: String(TOP), width: String(SIZE), height: String(SIZE) }))
          ),
          h.rect
            .class("sonar-water")
            .attrs({ x: String(LEFT), y: String(TOP), width: String(SIZE), height: String(SIZE) }),
          h.g.class("cells").children(cells),
          h.path.class("grid-lines").attrs({
            d: Array.from(
              { length: GRID + 1 },
              (_, i) => `M${LEFT + i * CELL} ${TOP}v${SIZE}M${LEFT} ${TOP + i * CELL}h${SIZE}`
            ).join(""),
            "aria-hidden": "true",
          }),
          RulerTicks(h, { axis: "x", at: TOP, from: LEFT, to: LEFT + SIZE, units: GRID, minor: 5, outward: -1 }),
          RulerTicks(h, { axis: "y", at: LEFT, from: TOP, to: TOP + SIZE, units: GRID, minor: 5, outward: -1 }),
          h.g
            .class("axis-labels")
            .attr("aria-hidden", "true")
            .children(
              columns.split("").map((letter, i) =>
                h.svgText
                  .key(letter)
                  .attrs({ x: String(center(i, LEFT)), y: String(TOP - 12), "text-anchor": "middle" })
                  .children(letter)
              ),
              Array.from({ length: GRID }, (_, i) =>
                h.svgText
                  .key(`r${i}`)
                  .attrs({ x: String(LEFT - 12), y: String(center(i, TOP) + 4), "text-anchor": "end" })
                  .children(String(i + 1))
              )
            ),
          h.g
            .class("pings")
            .attrs({ "clip-path": "url(#sonar-clip)", "aria-hidden": "true" })
            .children(
              state.pings.map((ping, index) => {
                const current = ping.t === state.steps
                const cx = center(ping.x, LEFT)
                const cy = center(ping.y, TOP)
                const r = Math.max(2, ping.d * CELL)
                return h.g
                  .class("ping", current ? "ping-current" : "ping-past")
                  .key(`p${index}`)
                  .children(
                    h.circle
                      .class("ping-ring", "ping-ring-inner")
                      .attrs({ cx: String(cx), cy: String(cy), r: fixed(Math.max(2, r - CELL * 0.35), 1) }),
                    h.circle.class("ping-ring").attrs({ cx: String(cx), cy: String(cy), r: fixed(r, 1) }),
                    h.circle
                      .class("ping-ring", "ping-ring-outer")
                      .attrs({ cx: String(cx), cy: String(cy), r: fixed(r + CELL * 0.35, 1) }),
                    h.circle.class("ping-dot").attrs({ cx: String(cx), cy: String(cy), r: "5" })
                  )
              })
            ),
          finals.length > 0 &&
            h.g
              .class("particles")
              .attr("aria-hidden", "true")
              .children(
                finals.flatMap((particle, i) =>
                  isCell(particle.value)
                    ? [
                        h.circle
                          .class("particle")
                          .key(`q${i}`)
                          .attrs({
                            cx: fixed(center(particle.value.x, LEFT) + jitter(i, 1), 1),
                            cy: fixed(center(particle.value.y, TOP) + jitter(i, 2), 1),
                            r: "3.2",
                          }),
                      ]
                    : []
                )
              ),
          note !== null &&
            h.g
              .class("ping-note", note.left && "ping-note-left")
              .attrs({ id: "ping-note", "aria-hidden": "true" })
              .children(
                h.line.attrs({
                  x1: String(note.cx),
                  y1: String(note.cy),
                  x2: fixed(note.anchorX, 1),
                  y2: fixed(note.anchorY, 1),
                }),
                h.rect.class("ping-note-badge").attrs({
                  x: fixed(note.x, 1),
                  y: fixed(note.y, 1),
                  width: String(note.width),
                  height: String(note.height),
                  rx: "2",
                }),
                h.svgText.attrs({ x: fixed(note.x + 6, 1), y: fixed(note.y + 13.5, 1) }).children(note.text)
              ),
          options.reveal &&
            h.g
              .class("sub")
              .attrs({ id: "sub-marker", "aria-hidden": "true" })
              .children(
                h.circle
                  .class("sub-halo")
                  .attrs({ cx: String(center(subX, LEFT)), cy: String(center(subY, TOP)), r: "13" }),
                h.circle
                  .class("sub-dot")
                  .attrs({ cx: String(center(subX, LEFT)), cy: String(center(subY, TOP)), r: "7" })
              )
        ),
      h.div.class("sonar-side").children(
        h.p
          .class("apparatus-hint", "sonar-hint", atLimit && "is-at-limit")
          .attrs({ id: "sonar-hint", "aria-live": "polite" })
          .children(sonarHint(atLimit)),
        h.dl
          .class("sonar-facts")
          .children(
            h.dt.children("MOST LIKELY"),
            h.dd.id("sonar-best").children(bestCell === null ? "—" : `${bestCell} · ${pct(peak)}`),
            h.dt.children("PINGS"),
            h.dd.id("sonar-pings").children(`${state.pings.length} of ${MAX_PINGS}`),
            h.dt.children("SUB HAS MOVED"),
            h.dd.children(`${state.steps} of ${MAX_STEPS} steps`),
            options.reveal && h.dt.children("TRUE POSITION"),
            options.reveal && h.dd.id("sub-true").children(cellName(subX, subY))
          ),
        options.edited
          ? h.p.class("marginalia").children("Showing cell probabilities from your custom model.")
          : h.p
              .class("marginalia")
              .children(
                "Each ping weighs candidate positions by how closely their distance matches the noisy reading. Between ",
                "pings, the model lets the submarine drift one cell per step inside a standard loop."
              )
      )
    ),
    h.div.class("controls").children(
      h.button
        .class("btn", "btn-primary")
        .attrs({ id: "step-sub", type: "button" })
        .disabled(state.steps >= MAX_STEPS || state.pings.length >= MAX_PINGS)
        .on("click", AppMessage.ClickedStepSubmarine())
        .children("Step Submarine"),
      h.button
        .class("btn")
        .attrs({ id: "clear-pings", type: "button" })
        .disabled(state.pings.length === 0 && state.steps === 0)
        .on("click", AppMessage.ClickedClearPings())
        .children("Clear Pings"),
      h.label.class("slider").children(
        h.span.class("slider-label").children("Noise σ ", h.strong.children(state.sigma.toFixed(2))),
        h.input
          .attrs({
            id: "noise",
            type: "range",
            min: "0.3",
            max: "1.6",
            step: "0.05",
            "aria-label": "Sensor noise sigma",
          })
          .value(String(state.sigma))
          .on("input", ({ value }) => AppMessage.MovedNoiseSlider({ value }))
      ),
      Switch(h, {
        props: { checked: options.reveal },
        onToggle: ({ checked }) => AppMessage.ToggledRevealSub({ checked }),
        view: (parts) =>
          h.label
            .class("switch")
            .children(
              parts
                .root(h.button.class("switch-track").id("reveal-sub"))
                .children(parts.thumb(h.span.class("switch-thumb"))),
              h.span.children("Reveal Sub")
            ),
      }),
      ExplainButton(h, {
        topic: "evidence",
        label: "Explain sonar steps and sensor noise",
        active: options.activeExplain === "evidence",
      })
    )
  )
}
