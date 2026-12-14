import type { Html } from "@effect/ui/html"

import { playName } from "#domain/analysis"
import { pathTo } from "#domain/timeline"
import type { TurnNode } from "#domain/turn"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { root } from "../app-state.ts"

type H = Html.H<AppMessage>

const bead = (h: H, node: TurnNode | undefined, active: boolean, branch: boolean) => {
  const id = node?.id ?? root
  const name = id === root ? "Start" : playName(node?.card ?? null)

  return h.button
    .key(`bead-${id}`)
    .class("bead", active && "active", branch && "fork")
    .attrs({
      type: "button",
      "data-node": String(id),
      "aria-current": active ? "step" : undefined,
      "aria-label": branch ? `Branch to ${name}` : name,
    })
    .on("click", Messages.PickedBead({ id }))
    .children(
      branch
        ? h.span.class("fork-tag").attr("aria-hidden", "true").children("Fork")
        : h.span.class("bead-pin").attr("aria-hidden", "true"),
      name
    )
}

export const TimelineRibbon = (h: H, model: AppModel) => {
  const { timeline } = model
  const active = timeline?.activeId ?? root
  const path = timeline === null ? [] : pathTo(timeline, model.trailEnd)
  const main = new Set(path.map(({ id }) => id))

  const otherLeaves =
    timeline?.nodes.filter(
      (node) => !main.has(node.id) && !timeline.nodes.some((child) => child.parentId === node.id)
    ) ?? []

  return h.nav
    .class("timeline")
    .attr("aria-label", "Timeline")
    .children(
      h.div.class("timeline-heading").children(
        h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
          h.path.attrs({
            d: "M2 14H22M7 14L14 6H22M2 12V16M21 12V16M21 4V8",
            stroke: "currentColor",
            "stroke-width": "1.7",
            fill: "none",
          })
        ),
        h.strong("Timeline")
      ),
      h.div.class("bead-list").children(
        path.length === 0 && bead(h, undefined, true, false),
        path.map((node) => bead(h, node, active === node.id, false)),
        otherLeaves.map((node) => bead(h, node, false, true))
      ),
      h.span.class("timeline-hint").children("Click any bead to branch from that state")
    )
}
