import type { Html } from "@effect/ui/html"
import { Predicate } from "effect"

import { MoveGlyph } from "#domain/board"
import type { Insight, Move, SearchStats, TimelineNode } from "#domain/game-state"
import { formatMs, plural } from "#domain/timeline"

export type ForesightMode = "idle" | "busy" | "win" | "dead" | "lock" | "unknown"

export type Copy = string | { readonly keys: string; readonly touch: string }

export interface ForesightSummary {
  readonly mode: ForesightMode

  readonly badge: string
  readonly verdict: string
  readonly detail: Copy
  readonly small: Copy | null
  readonly moves: readonly Move[]
}

export const statsLine = (stats: SearchStats) =>
  `${plural(stats.uniqueBoards, "unique board")} · ${plural(stats.deadEndsPruned, "dead end")} · ${formatMs(
    stats.durationMs
  )}`

export interface ForesightView {
  readonly searching: boolean

  readonly revealed: boolean

  readonly ghosts: boolean

  readonly canRewind: boolean
}

const recovery = (node: TimelineNode, canRewind: boolean, rewind: Copy): Copy => {
  if (canRewind) {
    return rewind
  }

  return node.turn > 0
    ? {
        keys: "No earlier turn in this saved link — press R to restart the level from Turn 0.",
        touch: "No earlier turn in this saved link — tap Restart to start from Turn 0.",
      }
    : {
        keys: "No earlier turn — this level can't be won from its start. Press E to edit it.",
        touch: "No earlier turn — this level can't be won from its start.",
      }
}

const pathHint = (ghosts: boolean, pathButton: string) =>
  ghosts
    ? {
        keys: "Showing Ghost Trails — press F to trace the shortest route.",
        touch: `Showing Ghost Trails — tap ${pathButton} for the route.`,
      }
    : {
        keys: "Press G for Ghost Trails, or F to trace the shortest route.",
        touch: `Tap Ghost Trails to preview futures, or ${pathButton} for the route.`,
      }

export const summarizeForesight = (
  node: TimelineNode,
  insight: Insight | undefined,
  { canRewind, ghosts, revealed, searching }: ForesightView
): ForesightSummary => {
  if (searching) {
    return {
      mode: "busy",
      badge: "SEARCHING",
      verdict: "Searching…",
      detail: "Branching this paused turn across candidate moves",
      small: null,
      moves: [],
    }
  }

  if (node.status === "win") {
    return {
      mode: "win",
      badge: "SOLVED",
      verdict: "Vault unlocked",
      detail: "This branch reached the emerald seal.",
      small: null,
      moves: [],
    }
  }

  if (node.status !== "playing") {
    return {
      mode: "dead",
      badge: "ENDED",
      verdict: "Branch ended",
      detail: recovery(node, canRewind, {
        keys: "Press Z or click an earlier node below to rewind.",
        touch: "Tap Undo or an earlier node below to rewind.",
      }),
      small: null,
      moves: [],
    }
  }

  if (insight === undefined) {
    return {
      mode: "idle",
      badge: "READY",
      verdict: "Ready to search",
      detail: {
        keys: "Press F to search future timelines from this turn.",
        touch: "Tap Foresight to search future timelines.",
      },
      small: null,
      moves: [],
    }
  }

  if (insight.solvable) {
    const pathButton = insight.derived ? "Foresight" : "Show Path"

    return {
      mode: "win",
      badge: "LIVE",
      verdict: `Solvable in ${plural(insight.optimalMoves.length, "move")}`,
      detail: insight.derived ? `Still on the winning line found at turn ${insight.turn}` : statsLine(insight.stats),
      small: revealed ? null : pathHint(ghosts, pathButton),
      moves: revealed ? insight.optimalMoves : [],
    }
  }

  if (!insight.truncated) {
    const proven = insight.derived ? `proven at turn ${insight.turn}` : statsLine(insight.stats)

    return {
      mode: "lock",
      badge: "LOCKED",
      verdict: "Unwinnable from here",
      detail: recovery(node, canRewind, {
        keys: `${proven} — press Z to rewind`,
        touch: `${proven} — tap Undo to rewind`,
      }),
      small: canRewind ? "Every reachable branch hits a hazard or runs out of turns." : proven,
      moves: [],
    }
  }

  return {
    mode: "unknown",
    badge: "PARTIAL",
    verdict: "Inconclusive",
    detail: `Search budget reached after ${statsLine(insight.stats)}`,
    small: null,
    moves: [],
  }
}

export const CopyLine = <M>(h: Html.H<M>, copy: Copy) =>
  Predicate.isString(copy)
    ? copy
    : [h.span.class("for-keys").children(copy.keys), h.span.class("for-touch").children(copy.touch)]

export const MoveTape = <M>(h: Html.H<M>, moves: readonly Move[]) =>
  h.div
    .class("tape")
    .attr("aria-label", moves.length === 0 ? "No moves" : `Moves: ${moves.join(" ")}`)
    .children(
      moves.map((move, index) =>
        h.i
          .key(moves.slice(0, index + 1).join("."))
          .class(index === 0 && "next")
          .children(MoveGlyph[move])
      )
    )

export const ForesightPanel = <M>(h: Html.H<M>, summary: ForesightSummary) =>
  h.section
    .class("block", "foresight")
    .attrs({ "data-state": summary.mode, "aria-live": "polite" })
    .children(
      h.div
        .class("label")
        .children(h.span("FORESIGHT"), h.span.class("badge").attr("data-badge", summary.badge).children(summary.badge)),
      h.div.class("verdict").children(summary.verdict),
      h.div
        .class("telemetry")
        .children(CopyLine(h, summary.detail), summary.small !== null && h.small(CopyLine(h, summary.small))),
      MoveTape(h, summary.moves)
    )
