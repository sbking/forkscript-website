import type { Html } from "@effect/ui/html"

import { keyOf, TreeMode } from "#domain/studio-state"
import { heatOf, layoutTree } from "#domain/tree-layout"
import type { Point } from "#domain/tree-layout"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { Studio } from "../app-state.ts"
import { FollowSelection } from "./follow-selection.ts"
import { glyph } from "./glyph.ts"
import { badges, tally } from "./stat-badges.ts"

type H = Html.H<AppMessage>

const treeHead = (h: H, { model, search }: Studio) => {
  const { zoom } = model.selection

  return h.div.class("pane-head", "tree-head").children(
    h.h2.children(glyph(h, "tree", 17), "SCHEDULE TREE"),
    h.div
      .class("segments", "tree-mode")
      .attrs({ role: "group", "aria-label": "Tree mode" })
      .children(
        TreeMode.literals.map((treeMode) =>
          h.button
            .key(treeMode)
            .attrs({ type: "button", "aria-pressed": search.treeMode === treeMode ? "true" : "false" })
            .on("click", Messages.SelectedView({ code: false, tab: "tree", treeMode }))
            .children(treeMode === "tree" ? "Tree" : "Timeline")
        )
      ),
    h.button
      .class("tool", "find-all")
      .attrs({ type: "button", "aria-pressed": search.findAll ? "true" : "false" })
      .on("click", Messages.ToggledFindAll())
      .children(h.span.class("check-box").children(search.findAll && glyph(h, "pass", 12)), "Find All"),
    search.treeMode === "tree" &&
      h.div.class("zoom").children(
        h.button
          .attrs({ type: "button", "aria-label": "Zoom in" })
          .disabled(zoom >= 3)
          .on("click", Messages.Zoomed({ scale: zoom * 1.25 }))
          .children("+"),
        h.button
          .attrs({ type: "button", "aria-label": "Zoom out" })
          .disabled(zoom <= 0.5)
          .on("click", Messages.Zoomed({ scale: zoom / 1.25 }))
          .children("−"),
        h.button
          .attrs({ type: "button", "aria-label": "Fit" })
          .on("click", Messages.Zoomed({ scale: 1, fit: true }))
          .children(glyph(h, "fit", 14), h.span("Fit"))
      )
  )
}

const symbols = {
  schedule: "S",
  choice: "?",
  async: "A",
  pass: "✓",
  fail: "✗",
  truncated: "⋯",
  pruned: "∅",
  pending: "+",
}

const marker = (h: H, point: Point) => {
  const { kind, current } = point

  return h.svg
    .class("fork-glyph")
    .attrs({ viewBox: "0 0 48 48", width: "48", height: "48", "aria-hidden": "true" })
    .children(
      current && h.circle.class("playhead").attrs({ cx: "24", cy: "24", r: "21" }),
      kind === "choice"
        ? h.path.class("node-fill").attr("d", "M22 9Q24 7 26 9L39 22Q41 24 39 26L26 39Q24 41 22 39L9 26Q7 24 9 22Z")
        : h.circle.class("node-fill").attrs({ cx: "24", cy: "24", r: "14" }),
      kind === "choice"
        ? h.path.class("choice-glyph").attrs({
            d: "M21 21A3 3 0 0 1 27 21C27 23.5 24 23.5 24 26M24 29v.1",
            fill: "none",
            "stroke-linecap": "round",
            "stroke-width": "1.8",
          })
        : h.svgText.attrs({ x: "24", y: "24", "text-anchor": "middle", dy: "0.35em" }).children(symbols[kind])
    )
}

const treeNode = (h: H, point: Point, pending: string | null) => {
  const { key, edge, kind, current, lit, traced, prompt } = point
  const caption = [edge, prompt || kind].filter(Boolean).join(" · ")

  return h.div
    .key(`branch:${key}`)
    .class(
      "tree-item",
      kind,
      point.x < 0.5 && "left",
      lit && "lit",
      traced && "traced",
      current && "current",
      pending === key && "busy"
    )
    .style({ left: `${point.x * 100}%`, top: `${point.y * 100}%` })
    .children(
      h.button
        .class("node")
        .attrs({
          type: "button",
          "data-node": key,
          "aria-current": current ? "step" : undefined,
          "aria-label": caption,
          title: caption,
        })
        .on("click", Messages.SelectedNode({ key }))
        .children(marker(h, point), edge !== "" && h.span.class("edge-label").children(edge)),
      point.collapsed &&
        h.button
          .class("rollup")
          .attrs({ type: "button", "data-expand": key, title: caption })
          .on("click", Messages.ExpandedNode({ key }))
          .children(badges(h, point.stat))
    )
}

const wires = (h: H, layout: ReturnType<typeof layoutTree>, findAll: boolean) =>
  h.svg
    .class("wires")
    .attrs({ viewBox: "0 0 1000 1000", preserveAspectRatio: "none", "aria-hidden": "true" })
    .children(
      layout.edges.map(({ target, d }) => {
        const heat = findAll ? heatOf(target) : 0

        return h.path
          .key(`wire:${target.key}`)
          .class("wire", target.kind, target.lit && "lit", target.traced && "traced", heat > 0 && "hot")
          .style({ "--heat": `${Math.round(45 + 55 * heat)}%` })
          .attrs({ d, "vector-effect": "non-scaling-stroke", fill: "none", "data-prefix": target.key })
      })
    )

const diagram = (h: H, { trace, run, model, search }: Studio) => {
  if (run === null) {
    return h.div.class("tree-well")
  }

  const layout = layoutTree(run, model.selection, trace.activeKey)
  const { zoom } = model.selection

  return h.div
    .class("tree-well", "graticule")
    .onMount(
      FollowSelection({
        active: trace.activeKey,
        zoom,
        view: search.tab,
        total: layout.points.length,
        fit: model.selection.fit,
      })
    )
    .children(
      h.div
        .class("diagram", layout.slots > 8 && "dense", layout.fan && "fan")
        .style({
          "--zoom": String(zoom),
          "--slots": String(layout.slots),
          "--rows": String(Math.ceil((layout.points.length - 1) / 2)),
          "--levels": String(layout.levels),
        })
        .children(
          h.div.class("plot").children(
            Array.from({ length: layout.levels + 1 }, (_, level) =>
              h.span
                .key(`level-${level}`)
                .class("depth")
                .style({ top: `${(level * 100) / Math.max(1, layout.levels)}%` })
                .children(String(level).padStart(2, "0"))
            ),
            wires(h, layout, search.findAll),
            layout.points.map((point) => treeNode(h, point, model.pending))
          )
        )
    )
}

const timeline = (h: H, { trace, search }: Studio) => {
  const { spine, activeKey } = trace

  if (spine === null) {
    return h.div.class("tree-well")
  }

  const leaf = keyOf(spine.terminal.branchPath)

  return h.div
    .class("timeline", "graticule")
    .onMount(FollowSelection({ active: activeKey, view: search.tab, zoom: 1, fit: false, total: spine.spine.length }))
    .children(
      spine.spine.map((fork) => {
        const key = keyOf(fork.prefixBefore)

        return h.div
          .key(`fork:${key}`)
          .class("moment", fork.kind)
          .children(
            h.button
              .class("prompt")
              .attrs({ type: "button", "aria-current": activeKey === key ? "step" : undefined })
              .on("click", Messages.SelectedNode({ key }))
              .children(h.i.class("symbol").children(symbols[fork.kind]), fork.prompt),
            h.div.class("options").children(
              fork.options.map((option) => {
                const target = keyOf([...fork.prefixBefore, option.index])

                return h.button
                  .key(target)
                  .class("tool")
                  .attrs({ type: "button", "aria-pressed": option.index === fork.chosenIndex ? "true" : "false" })
                  .on("click", Messages.SelectedNode({ key: target }))
                  .children(option.label)
              })
            )
          )
      }),
      h.button
        .class("terminal", spine.terminal.kind)
        .attrs({ type: "button", "aria-current": activeKey === leaf ? "step" : undefined })
        .on("click", Messages.SelectedNode({ key: leaf }))
        .children(symbols[spine.terminal.kind], " ", spine.terminal.message)
    )
}

const legend = ["schedule", "choice", "async", "pass", "fail"] as const

export const DecisionTreeView = (h: H, studio: Studio) =>
  h.section
    .class("tree", "pane")
    .attrs({ "aria-label": "Schedule tree", "data-mode": studio.search.treeMode })
    .children(
      treeHead(h, studio),
      studio.search.treeMode === "tree" ? diagram(h, studio) : timeline(h, studio),
      h.div.class("tree-key").children(
        legend.map((kind) =>
          h.span.key(kind).class("key-item", kind).children(h.i.class("symbol").children(symbols[kind]), kind)
        ),
        studio.run?.options.findAll === true && h.span.class("tally").children(tally(studio.run.result))
      )
    )
