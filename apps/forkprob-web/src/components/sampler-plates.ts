import { Option, Array as Arr, Predicate } from "effect"

import { cellName, players, TIERS } from "#domain/demos"
import type { ImportanceReport, SmcReport } from "#domain/engine"

import { Caption, count, exhaustionNote, fixed, pct } from "./plate.ts"
import type { H } from "./plate.ts"

const isSkillMap = (key: string) => {
  try {
    const value: unknown = JSON.parse(key)

    if (!Predicate.isObject(value) || value === null || Array.isArray(value)) {
      return false
    }

    const entries = Object.entries(value)

    return (
      entries.length === players.length &&
      entries.every(
        ([field, tier], i) =>
          field === players[i] && Predicate.isNumber(tier) && Number.isInteger(tier) && tier >= 1 && tier <= TIERS
      )
    )
  } catch {
    return false
  }
}

const W = 560

const LEFT = 44

const RIGHT = 20

const TOP = 30

export const LABEL_GUTTER = 140

const CROSS = 1.8

export const DENSE_PARTICLES = 64

const prefixes = (names: readonly string[]): string[] => {
  for (let n = 1; n <= Math.max(1, ...names.map((name) => name.length)); n += 1) {
    const cut = names.map((name) => name.slice(0, n))

    if (new Set(cut).size === names.length) {
      return cut
    }
  }

  return [...names]
}

export const outcomeLabel = (key: string): string => {
  let value: unknown

  try {
    value = JSON.parse(key)
  } catch {
    return key.length > 14 ? `${key.slice(0, 13)}…` : key
  }

  if (Predicate.isString(value)) {
    return value
  }

  if (Predicate.isObject(value) && value !== null && !Array.isArray(value)) {
    const entries = Object.entries(value)
    const keys = entries.map(([field]) => field)

    if (
      keys.length === 2 &&
      "x" in value &&
      "y" in value &&
      Predicate.isNumber(value.x) &&
      Predicate.isNumber(value.y)
    ) {
      return cellName(value.x, value.y)
    }

    if (entries.length > 0 && entries.every(([, field]) => Predicate.isNumber(field))) {
      const short = prefixes(keys)

      return entries.map(([, field], i) => `${short[i]}${String(field)}`).join(" ")
    }
  }

  const text = JSON.stringify(value)

  return text.length > 14 ? `${text.slice(0, 13)}…` : text
}

export const DRAWN_CHECKPOINTS = 8

export const resamplingNote = (smc: SmcReport): string => {
  const n = count(smc.particles)
  const drawn = Math.min(DRAWN_CHECKPOINTS, smc.checkpoints.length)
  const extinct = smc.checkpoints.some((checkpoint) => checkpoint.extinct)

  const active =
    smc.resamples > 0
      ? `${n} copies of the model run side by side. When weights grow uneven at a checkpoint, the filter drops weak ` +
        "copies and clones strong ones mid-loop without restarting."
      : `${n} copies of the model run side by side. Here weights stayed balanced enough that no resampling was needed.`

  const lead = extinct ? `${n} copies ran side by side, and every copy was ruled out before the end.` : active

  if (smc.checkpointCount === 0) {
    return lead
  }

  const strip =
    smc.checkpointCount > drawn
      ? ` The ESS bars directly under the chart show the effective sample size (out of ${n}) for the first ${drawn} of ` +
        `${count(smc.checkpointCount)} checkpoints.`
      : ` The ESS bars directly under the chart show the effective sample size (out of ${n}) at each checkpoint.`

  return lead + strip
}

export const spreadLabels = (ys: readonly number[], minGap: number, top: number, bottom: number): number[] => {
  const order = ys
    .map((y, i) => ({ y: Math.min(bottom, Math.max(top, y)), i }))
    .toSorted((a, b) => a.y - b.y || a.i - b.i)

  for (let k = 1; k < order.length; k += 1) {
    Arr.getUnsafe(order, k).y = Math.max(Arr.getUnsafe(order, k).y, Arr.getUnsafe(order, k - 1).y + minGap)
  }

  if (order.length > 0) {
    Option.getOrThrow(Option.fromNullishOr(order.at(-1))).y = Math.min(
      Option.getOrThrow(Option.fromNullishOr(order.at(-1))).y,
      bottom
    )
  }

  for (let k = order.length - 2; k >= 0; k -= 1) {
    Arr.getUnsafe(order, k).y = Math.min(Arr.getUnsafe(order, k).y, Arr.getUnsafe(order, k + 1).y - minGap)
  }

  const out = [...ys]

  for (const { i, y } of order) {
    out[i] = y
  }

  return out
}

const checkpointLabel = (resampled: boolean) => (resampled ? "resampled" : "kept")

export const ResamplingPlate = (h: H, options: { readonly fig: string; readonly smc: SmcReport }) => {
  const { smc } = options
  const columns = smc.checkpoints.slice(0, DRAWN_CHECKPOINTS)
  const n = smc.particles
  const height = 250
  const xOf = (t: number) => LEFT + (columns.length === 0 ? 0 : (t / columns.length) * (W - LEFT - RIGHT))
  const pitch = (height - TOP - 24) / Math.max(1, n - 1)
  const yOf = (i: number) => TOP + 8 + i * pitch
  const cross = Math.max(0.6, Math.min(CROSS, pitch * 0.45))
  const dense = n > DENSE_PARTICLES
  const lines: { readonly key: string; readonly d: string; readonly fan: boolean }[] = []
  const crosses: { readonly key: string; readonly d: string }[] = []

  for (const [t, checkpoint] of columns.entries()) {
    const x0 = xOf(t)
    const x1 = xOf(t + 1)
    const survivors = new Set(checkpoint.parents)

    for (const [child, parent] of checkpoint.parents.entries()) {
      const y0 = yOf(parent)
      const y1 = yOf(child)
      const fan = checkpoint.resampled && checkpoint.parents.filter((p) => p === parent).length > 1
      lines.push({
        key: `l${t}-${child}`,
        fan,
        d: `M${fixed(x0, 1)} ${fixed(y0, 1)}C${fixed((x0 + x1) / 2, 1)} ${fixed(y0, 1)} ${fixed((x0 + x1) / 2, 1)} ${fixed(y1, 1)} ${fixed(x1, 1)} ${fixed(y1, 1)}`,
      })
    }

    if (checkpoint.resampled || checkpoint.extinct) {
      for (let i = 0; i < n; i += 1) {
        if (survivors.has(i)) {
          continue
        }

        const x = x0 + 9
        const y = yOf(i)
        const d = fixed(2 * cross, 2)
        crosses.push({
          key: `x${t}-${i}`,
          d: `M${fixed(x - cross, 2)} ${fixed(y - cross, 2)}l${d} ${d}M${fixed(x - cross, 2)} ${fixed(y + cross, 2)}l${d} -${d}`,
        })
      }
    }
  }

  const extinct = smc.checkpoints.find((checkpoint) => checkpoint.extinct)

  const ess = h.g.class("ess-strip").children(
    columns.map((checkpoint, t) => {
      const share = checkpoint.ess / Math.max(1, n)

      return h.g.key(`s${checkpoint.t}`).children(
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
    Caption(h, options.fig, "PARTICLE FILTER · RESAMPLING"),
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
          `checkpoint${smc.checkpointCount === 1 ? "" : "s"}, resampled ${smc.resamples} time${smc.resamples === 1 ? "" : "s"}${
            extinct === undefined ? "" : `; every particle died at ${extinct.label}`
          }`,
      })
      .children(
        columns.map((checkpoint, t) =>
          h.g
            .class("ck")
            .key(`c${checkpoint.t}`)
            .children(
              h.path.class("ck-rule").attrs({ d: `M${fixed(xOf(t), 1)} ${TOP - 4}V${height}` }),
              h.svgText
                .class("ck-label")
                .attrs({ x: fixed(xOf(t), 1), y: String(TOP - 12), "text-anchor": "middle" })
                .children(`t${t + 1}`),
              h.svgText
                .class("ck-sub")
                .attrs({ x: fixed(xOf(t), 1), y: String(height + 8), "text-anchor": "middle" })
                .children(checkpoint.extinct ? "extinct" : checkpointLabel(checkpoint.resampled))
            )
        ),
        h.path.class("ck-rule", "ck-end").attrs({ d: `M${fixed(xOf(columns.length), 1)} ${TOP - 4}V${height}` }),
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
          .children(crosses.map((mark) => h.path.class("lineage-abort").key(mark.key).attr("d", mark.d))),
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

export const ENDPOINT_TICK_CLEARANCE = 42

export const axisTicks = (maxN: number, xOf: (n: number) => number): number[] => {
  const powers = [1, 10, 100, 1000, 10_000].filter((n) => n <= maxN)
  const last = powers.at(-1)

  return last !== undefined && last !== maxN && xOf(maxN) - xOf(last) >= ENDPOINT_TICK_CLEARANCE
    ? [...powers, maxN]
    : powers
}

export const Y_CEILINGS = [0.08, 0.12, 0.2, 0.4, 0.6, 1] as const

export const yCeiling = (max: number): number => Y_CEILINGS.find((ceiling) => ceiling >= max * 1.15) ?? 1

export const yTicks = (ceiling: number): readonly number[] => [0, 1, 2, 3, 4].map((i) => (ceiling * i) / 4)

export const percentTick = (p: number): string => {
  const percent = Math.round(p * 1000) / 10

  return `${Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(1)}%`
}

export const traceKey = (keys: readonly string[]): string | null =>
  keys.length > 0 && keys.every(isSkillMap) ? `Key: ${players.join(" · ")} skill tier (1–${TIERS})` : null

export const convergenceNote = (importance: ImportanceReport): string =>
  importance.accepted < importance.samples
    ? "Each sample draws one random path through the model; paths that fail an observation are discarded, and the " +
      "rest are weighted by how well they fit the evidence."
    : "Each sample draws one random path through the model and weights it by how well it fits the evidence. As " +
      "samples grow, the weighted estimates settle toward the exact probabilities."

export const ConvergencePlate = (h: H, options: { readonly fig: string; readonly importance: ImportanceReport }) => {
  const { importance } = options
  const { trace } = importance
  const height = 230
  const maxN = Math.max(2, importance.samples)
  const plotRight = W - RIGHT - LABEL_GUTTER
  const xOf = (n: number) => LEFT + (Math.log(n) / Math.log(maxN)) * (plotRight - LEFT)
  let highest = 0

  for (const point of trace) {
    for (const estimate of point.estimates) {
      highest = Math.max(highest, estimate.prob)
    }
  }

  const ceiling = yCeiling(highest)
  const yOf = (p: number) => TOP + (1 - p / ceiling) * (height - TOP - 20)
  const keys = trace.at(-1)?.estimates.map((entry) => entry.key) ?? []
  const finalOf = (key: string) => trace.at(-1)?.estimates.find((entry) => entry.key === key)?.prob ?? 0

  const labelYs = spreadLabels(
    keys.map((key) => yOf(finalOf(key)) + 4),
    15,
    TOP,
    height - 6
  )

  const ticks = axisTicks(maxN, xOf)
  const legend = traceKey(keys)

  return h.div.class("sampler-plate").children(
    Caption(h, options.fig, "IMPORTANCE SAMPLING · CONVERGENCE"),
    legend !== null && h.p.class("plate-key", "trace-key").attr("id", "trace-key").children(legend),
    h.svg
      .class("trace-svg")
      .attrs({
        id: "convergence",
        viewBox: `0 0 ${W} ${height + 26}`,
        role: "img",
        "aria-label": `Importance sampling estimates over ${importance.samples} samples`,
      })
      .children(
        yTicks(ceiling).map((p) =>
          h.g.key(`y${p}`).children(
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
          const tone = Arr.getUnsafe(PALETTE, k % PALETTE.length)
          const labelY = Arr.getUnsafe(labelYs, k)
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
