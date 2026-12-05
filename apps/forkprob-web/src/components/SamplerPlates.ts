/**
 * The companion figures for the two sampling solvers.
 *
 * Under the particle filter: the resampling ancestry. Each column is one `p.observe` or `p.factor` every particle
 * reached and waited at; each line runs from a particle to the particle it became after resampling. Vermilion crosses
 * are particles the filter dropped; fans are clones of one particle, made mid-loop. When every particle dies at a
 * checkpoint, its column ends in crosses and nothing goes on to the end. The ESS bars directly under the chart are the
 * effective sample size at each checkpoint, out of the population.
 *
 * Under importance sampling: the convergence trace, each tracked answer's estimate against the number of weighted
 * samples, with the effective sample size. Each trace is named in a few characters: a word as it is, a sonar cell by
 * its grid name (`E3`), a player-skill map by initials and tier (`A4 B3 G4 L3`).
 */
import { cellName, players, TIERS } from "#domain/Demos"
import type { ImportanceReport, SmcReport } from "#domain/Engine"

import type { ExplainTopic } from "../AppMessage.ts"
import { CaptionHead, count, exhaustionNote, fixed, type H, pct } from "./Plate.ts"

const W = 560
const LEFT = 44
const RIGHT = 20
const TOP = 30
/**
 * The convergence plot's right gutter, which holds each answer's end label: the widest, a player-skill map and its
 * share (`A4 B3 G4 L3 12.3%`, 17 characters of 11px monospace), with room to spare.
 */
export const LABEL_GUTTER = 140
/** Half the size of an aborted particle's cross at most: 3.6 px tall inside a 4.2 px particle pitch at 48 particles. */
const CROSS = 1.8
/** Above this many particles the ribbons are drawn finer, so the fabric of lineages stays legible. */
export const DENSE_PARTICLES = 64

/** The shortest prefix of each name that tells every name apart: `A`, `B`, `G`, `L` for the four players. */
const prefixes = (names: ReadonlyArray<string>): Array<string> => {
  for (let n = 1; n <= Math.max(1, ...names.map((name) => name.length)); n++) {
    const cut = names.map((name) => name.slice(0, n))
    if (new Set(cut).size === names.length) return cut
  }
  return [...names]
}

/**
 * An outcome's JSON key as a short, unique label: a string as it is, a grid cell `{ x, y }` by its name (`E3`), a map
 * of numbers by each field's shortest distinguishing prefix and its value (`A4 B3 G4 L3`), anything else as compact
 * JSON, cut to fit.
 */
export const outcomeLabel = (key: string): string => {
  let value: unknown
  try {
    value = JSON.parse(key)
  } catch {
    return key.length > 14 ? `${key.slice(0, 13)}…` : key
  }
  if (typeof value === "string") return value
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const entries = Object.entries(value)
    const keys = entries.map(([field]) => field)
    if (keys.length === 2 && keys.includes("x") && keys.includes("y")) {
      const cell = value as { readonly x: unknown; readonly y: unknown }
      if (typeof cell.x === "number" && typeof cell.y === "number") return cellName(cell.x, cell.y)
    }
    if (entries.length > 0 && entries.every(([, field]) => typeof field === "number")) {
      const short = prefixes(keys)
      return entries.map(([, field], i) => `${short[i]}${String(field)}`).join(" ")
    }
  }
  const text = JSON.stringify(value)
  return text.length > 14 ? `${text.slice(0, 13)}…` : text
}

/** How many checkpoints the figure draws: the first eight. */
export const DRAWN_CHECKPOINTS = 8

/**
 * What the particle filter's figure says beneath it: whether every copy died, else whether it resampled at all; then
 * what the ESS strip covers — every checkpoint, the first eight of more, or nothing when there were none.
 */
export const resamplingNote = (smc: SmcReport): string => {
  const n = count(smc.particles)
  const drawn = Math.min(DRAWN_CHECKPOINTS, smc.checkpoints.length)
  const extinct = smc.checkpoints.some((checkpoint) => checkpoint.extinct)
  const lead = extinct
    ? `${n} copies ran side by side, and every copy was ruled out before the end.`
    : smc.resamples > 0
      ? `${n} copies of the model run side by side. When weights grow uneven at a checkpoint, the filter drops weak ` +
        "copies and clones strong ones mid-loop without restarting."
      : `${n} copies of the model run side by side. Here weights stayed balanced enough that no resampling was needed.`
  const strip =
    smc.checkpointCount > drawn
      ? ` The ESS bars directly under the chart show the effective sample size (out of ${n}) for the first ${drawn} of ` +
        `${count(smc.checkpointCount)} checkpoints.`
      : smc.checkpointCount > 0
        ? ` The ESS bars directly under the chart show the effective sample size (out of ${n}) at each checkpoint.`
        : ""
  return lead + strip
}

/**
 * Spreads end labels so no two sit closer than `minGap`, keeping each as near its own line as it can: a pass down
 * pushes crowded labels apart, a pass up pulls any that ran past `bottom` back in. Returns the new y of each label,
 * in the order given.
 */
export const spreadLabels = (ys: ReadonlyArray<number>, minGap: number, top: number, bottom: number): Array<number> => {
  const order = ys.map((y, i) => ({ y: Math.min(bottom, Math.max(top, y)), i })).sort((a, b) => a.y - b.y || a.i - b.i)
  for (let k = 1; k < order.length; k++) order[k]!.y = Math.max(order[k]!.y, order[k - 1]!.y + minGap)
  if (order.length > 0) order[order.length - 1]!.y = Math.min(order[order.length - 1]!.y, bottom)
  for (let k = order.length - 2; k >= 0; k--) order[k]!.y = Math.min(order[k]!.y, order[k + 1]!.y - minGap)
  const out = new Array<number>(ys.length)
  for (const { i, y } of order) out[i] = y
  return out
}

export const ResamplingPlate = (
  h: H,
  options: { readonly fig: string; readonly smc: SmcReport; readonly activeExplain?: ExplainTopic | null }
) => {
  const { smc } = options
  const columns = smc.checkpoints.slice(0, DRAWN_CHECKPOINTS)
  const n = smc.particles
  const height = 250
  const xOf = (t: number) => LEFT + (columns.length === 0 ? 0 : (t / columns.length) * (W - LEFT - RIGHT))
  const pitch = (height - TOP - 24) / Math.max(1, n - 1)
  const yOf = (i: number) => TOP + 8 + i * pitch
  // A cross fits its particle's pitch, down to a legible floor.
  const cross = Math.max(0.6, Math.min(CROSS, pitch * 0.45))
  const dense = n > DENSE_PARTICLES
  const lines: Array<{ readonly key: string; readonly d: string; readonly fan: boolean }> = []
  const crosses: Array<{ readonly key: string; readonly d: string }> = []
  columns.forEach((checkpoint, t) => {
    const x0 = xOf(t)
    const x1 = xOf(t + 1)
    const survivors = new Set(checkpoint.parents)
    checkpoint.parents.forEach((parent, child) => {
      const y0 = yOf(parent)
      const y1 = yOf(child)
      const fan = checkpoint.resampled && checkpoint.parents.filter((p) => p === parent).length > 1
      lines.push({
        key: `l${t}-${child}`,
        fan,
        d: `M${fixed(x0, 1)} ${fixed(y0, 1)}C${fixed((x0 + x1) / 2, 1)} ${fixed(y0, 1)} ${fixed((x0 + x1) / 2, 1)} ${fixed(y1, 1)} ${fixed(x1, 1)} ${fixed(y1, 1)}`,
      })
    })
    // Resampling drops the particles nobody descends from; extinction drops them all, with no offspring.
    if (checkpoint.resampled || checkpoint.extinct) {
      for (let i = 0; i < n; i++) {
        if (survivors.has(i)) continue
        const x = x0 + 9
        const y = yOf(i)
        const d = fixed(2 * cross, 2)
        crosses.push({
          key: `x${t}-${i}`,
          d: `M${fixed(x - cross, 2)} ${fixed(y - cross, 2)}l${d} ${d}M${fixed(x - cross, 2)} ${fixed(y + cross, 2)}l${d} -${d}`,
        })
      }
    }
  })
  const extinct = smc.checkpoints.find((checkpoint) => checkpoint.extinct)
  const ess = h.g.class("ess-strip").children(
    columns.map((checkpoint, t) => {
      const share = checkpoint.ess / Math.max(1, n)
      return h.g.key(`s${t}`).children(
        h.rect
          .class("ess-bar")
          .attrs({ x: fixed(xOf(t) - 14, 1), y: String(height + 14), width: fixed(28 * share, 1), height: "8" }),
        h.rect.class("ess-track").attrs({ x: fixed(xOf(t) - 14, 1), y: String(height + 14), width: "28", height: "8" }),
        h.svgText
          .class("ess-text")
          .attrs({ x: fixed(xOf(t), 1), y: String(height + 36), "text-anchor": "middle" })
          .children(fixed(checkpoint.ess, 1))
      )
    })
  )
  return h.div.class("sampler-plate").children(
    CaptionHead(h, options.fig, "Particle filter · resampling", {
      topic: "trace",
      label: "Explain the particle filter chart",
      active: options.activeExplain === "trace",
    }),
    h.p
      .class("plate-key")
      .attr("aria-hidden", "true")
      .children(
        h.span.class("key-keep").children("kept"),
        " · ",
        h.span.class("key-clone").children("cloned"),
        " · ",
        h.span.class("key-abort").children("× dropped")
      ),
    h.svg
      .class("resample-svg", dense && "is-dense")
      .attrs({
        id: "resampling",
        viewBox: `0 0 ${W} ${height + 44}`,
        role: "img",
        "aria-label":
          `${smc.particles} particles across ${smc.checkpointCount} ` +
          `checkpoint${smc.checkpointCount === 1 ? "" : "s"}, resampled ${smc.resamples} time${smc.resamples === 1 ? "" : "s"}` +
          (extinct === undefined ? "" : `; every particle died at ${extinct.label}`),
      })
      .children(
        columns.map((checkpoint, t) =>
          h.g
            .class("ck")
            .key(`c${t}`)
            .children(
              h.path.class("ck-rule").attrs({ d: `M${fixed(xOf(t), 1)} ${TOP - 4}V${height}` }),
              h.svgText
                .class("ck-label")
                .attrs({ x: fixed(xOf(t), 1), y: String(TOP - 12), "text-anchor": "middle" })
                .children(`t${t + 1}`),
              h.svgText
                .class("ck-sub")
                .attrs({ x: fixed(xOf(t), 1), y: String(height + 8), "text-anchor": "middle" })
                .children(checkpoint.extinct ? "extinct" : checkpoint.resampled ? "resampled" : "kept")
            )
        ),
        h.path.class("ck-rule", "ck-end").attrs({ d: `M${fixed(xOf(columns.length), 1)} ${TOP - 4}V${height}` }),
        // The preview's right edge is the end of the run only when the run had no more checkpoints than it draws.
        h.svgText
          .class("ck-label")
          .attrs({ x: fixed(xOf(columns.length), 1), y: String(TOP - 12), "text-anchor": "middle" })
          .children(smc.checkpointCount > columns.length ? `t${columns.length + 1}…` : "end"),
        h.g.class("lineages").children(
          lines.map((line) =>
            h.path
              .class("lineage", line.fan ? "lineage-clone" : "lineage-keep")
              .key(line.key)
              .attr("d", line.d)
          )
        ),
        h.g
          .class("aborts")
          .children(crosses.map((cross) => h.path.class("lineage-abort").key(cross.key).attr("d", cross.d))),
        h.svgText
          .class("ess-caption")
          .attrs({ x: "4", y: String(height + 22) })
          .children("ESS"),
        ess
      ),
    h.dl
      .class("sampler-facts")
      .children(
        h.dt.children("PARTICLES"),
        h.dd.children(count(smc.particles)),
        h.dt.children("CHECKPOINTS"),
        h.dd.children(count(smc.checkpointCount)),
        h.dt.children("RESAMPLES"),
        h.dd.id("smc-resamples").children(count(smc.resamples)),
        h.dt.children("CLONED"),
        h.dd.id("smc-clones").children(count(smc.clones))
      ),
    extinct !== undefined &&
      h.p
        .class("plate-alert")
        .attr("id", "smc-extinct")
        .children(
          `0 / ${count(smc.particles)} particles survived: every particle died at t${extinct.t} (${extinct.label}). `,
          exhaustionNote
        ),
    h.p.class("marginalia").attr("id", "smc-note").children(resamplingNote(smc))
  )
}

const PALETTE = ["trace-a", "trace-b", "trace-c", "trace-d"] as const

/** How far the endpoint tick must sit from the last power-of-ten tick for both labels to read. */
export const ENDPOINT_TICK_CLEARANCE = 42

/**
 * The convergence plot's x ticks: the powers of ten up to `maxN`, and `maxN` itself where it sits at least
 * `ENDPOINT_TICK_CLEARANCE` clear of the last of them.
 */
export const axisTicks = (maxN: number, xOf: (n: number) => number): Array<number> => {
  const powers = [1, 10, 100, 1000, 10000].filter((n) => n <= maxN)
  const last = powers[powers.length - 1]
  return last !== undefined && last !== maxN && xOf(maxN) - xOf(last) >= ENDPOINT_TICK_CLEARANCE
    ? [...powers, maxN]
    : powers
}

/** The convergence plot's possible y ceilings: the plot takes the smallest that clears every estimate with headroom. */
export const Y_CEILINGS = [0.08, 0.12, 0.2, 0.4, 0.6, 1] as const

/** The y ceiling for a trace whose highest estimate is `max`: the smallest that leaves 15% headroom over it. */
export const yCeiling = (max: number): number => Y_CEILINGS.find((ceiling) => ceiling >= max * 1.15) ?? 1

/** The y axis's ticks: zero to the ceiling in four even steps (0, 3, 6, 9, 12% under a 12% ceiling). */
export const yTicks = (ceiling: number): ReadonlyArray<number> => [0, 1, 2, 3, 4].map((i) => (ceiling * i) / 4)

/** A y tick's label: a whole percent where it is one, else one decimal place. */
export const percentTick = (p: number): string => {
  const percent = Math.round(p * 1000) / 10
  return `${Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(1)}%`
}

/**
 * The key a trace's short labels need, when they are TrueSkill's player-skill maps (`A4 B3 G4 L3`): each initial is a
 * player, each number the player's tier. `null` for any other outcome, which its label already names in full.
 */
export const traceKey = (keys: ReadonlyArray<string>): string | null => {
  const isSkillMap = (key: string) => {
    try {
      const value: unknown = JSON.parse(key)
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false
      const entries = Object.entries(value)
      return (
        entries.length === players.length &&
        entries.every(
          ([field, tier], i) =>
            field === players[i] && typeof tier === "number" && Number.isInteger(tier) && tier >= 1 && tier <= TIERS
        )
      )
    } catch {
      return false
    }
  }
  return keys.length > 0 && keys.every(isSkillMap) ? `Key: ${players.join(" · ")} skill tier (1–${TIERS})` : null
}

/** What the convergence figure says beneath it, by whether any sample failed an observation. */
export const convergenceNote = (importance: ImportanceReport): string =>
  importance.accepted < importance.samples
    ? "Each sample draws one random path through the model; paths that fail an observation are discarded, and the " +
      "rest are weighted by how well they fit the evidence."
    : "Each sample draws one random path through the model and weights it by how well it fits the evidence. As " +
      "samples grow, the weighted estimates settle toward the exact probabilities."

export const ConvergencePlate = (
  h: H,
  options: { readonly fig: string; readonly importance: ImportanceReport; readonly activeExplain?: ExplainTopic | null }
) => {
  const { importance } = options
  const trace = importance.trace
  const height = 230
  const maxN = Math.max(2, importance.samples)
  const plotRight = W - RIGHT - LABEL_GUTTER
  const xOf = (n: number) => LEFT + (Math.log(n) / Math.log(maxN)) * (plotRight - LEFT)
  // The y axis fits the estimates: a few percent apiece (TrueSkill's skill maps) fill the plot instead of hugging zero.
  let highest = 0
  for (const point of trace) for (const estimate of point.estimates) highest = Math.max(highest, estimate.prob)
  const ceiling = yCeiling(highest)
  const yOf = (p: number) => TOP + (1 - p / ceiling) * (height - TOP - 20)
  const keys = trace[trace.length - 1]?.estimates.map((entry) => entry.key) ?? []
  const finalOf = (key: string) => trace[trace.length - 1]?.estimates.find((entry) => entry.key === key)?.prob ?? 0
  // Tied or close answers end at the same height: their labels are spread at least 13px apart, each with a leader
  // back to its own line when it had to move.
  const labelYs = spreadLabels(
    keys.map((key) => yOf(finalOf(key)) + 4),
    15,
    TOP,
    height - 6
  )
  const ticks = axisTicks(maxN, xOf)
  const key = traceKey(keys)
  return h.div.class("sampler-plate").children(
    CaptionHead(h, options.fig, "Importance sampling · convergence", {
      topic: "trace",
      label: "Explain the convergence trace",
      active: options.activeExplain === "trace",
    }),
    key !== null && h.p.class("plate-key", "trace-key").attr("id", "trace-key").children(key),
    h.svg
      .class("trace-svg")
      .attrs({
        id: "convergence",
        viewBox: `0 0 ${W} ${height + 26}`,
        role: "img",
        "aria-label": `Importance sampling estimates over ${importance.samples} samples`,
      })
      .children(
        yTicks(ceiling).map((p, i) =>
          h.g.key(`y${i}`).children(
            h.path.class("trace-rule").attrs({ d: `M${LEFT} ${fixed(yOf(p), 1)}H${plotRight}` }),
            h.svgText
              .class("trace-axis")
              .attrs({ x: String(LEFT - 6), y: fixed(yOf(p) + 4, 1), "text-anchor": "end" })
              .children(percentTick(p))
          )
        ),
        ticks.map((n) =>
          h.svgText
            .class("trace-axis")
            .key(`x${n}`)
            .attrs({ x: fixed(xOf(n), 1), y: String(height + 4), "text-anchor": "middle" })
            .children(`n=${n}`)
        ),
        keys.map((key, k) => {
          const points = trace.map((point) => {
            const estimate = point.estimates.find((entry) => entry.key === key)?.prob ?? 0
            return `${fixed(xOf(point.n), 1)} ${fixed(yOf(estimate), 1)}`
          })
          const last = finalOf(key)
          const tone = PALETTE[k % PALETTE.length]!
          const labelY = labelYs[k]!
          const moved = Math.abs(labelY - (yOf(last) + 4)) > 1
          return h.g.key(key).children(
            h.path.class("trace-line", tone).attrs({ d: `M${points.join("L")}` }),
            moved &&
              h.path.class("trace-leader", tone).attrs({
                d: `M${fixed(plotRight + 2, 1)} ${fixed(yOf(last), 1)}L${fixed(plotRight + 8, 1)} ${fixed(labelY - 4, 1)}`,
              }),
            h.svgText
              .class("trace-label", tone)
              .attrs({ x: String(plotRight + 10), y: fixed(labelY, 1), "data-key": key })
              .children(`${outcomeLabel(key)} ${pct(last)}`)
          )
        })
      ),
    h.dl
      .class("sampler-facts")
      .children(
        h.dt.children("SAMPLES"),
        h.dd.children(count(importance.samples)),
        h.dt.children("MATCHED EVIDENCE"),
        h.dd.children(count(importance.accepted)),
        h.dt.children("EFFECTIVE SAMPLES"),
        h.dd.id("is-ess").children(fixed(importance.ess, 1))
      ),
    h.p.class("marginalia").attr("id", "is-note").children(convergenceNote(importance))
  )
}
