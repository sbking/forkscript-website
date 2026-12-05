import type { Html } from "@effect/ui/html"

import { MoveGlyph } from "#domain/Board"
import type { Insight, Move, SearchStats, TimelineNode } from "#domain/GameState"
import { formatMs, plural } from "#domain/Timeline"

import { ExplainButton, XrayCallout, type XrayCopy } from "./Explain.ts"

/** How the Foresight block reads: idle, searching, won, dead, winnable, proven lost, or unknown. */
export type ForesightMode = "idle" | "busy" | "win" | "dead" | "lock" | "unknown"

/** A line that reads differently with a keyboard (`keys`) than on a touch screen (`touch`). */
export type Copy = string | { readonly keys: string; readonly touch: string }

export interface ForesightSummary {
  readonly mode: ForesightMode
  /** The card's status badge: READY, SEARCHING, LIVE, SOLVED, ENDED, LOCKED or PARTIAL. */
  readonly badge: string
  readonly verdict: string
  readonly detail: Copy
  readonly small: Copy | null
  readonly moves: ReadonlyArray<Move>
}

/** What a search covered: the distinct boards it reached, the branches that died, and how long it took. */
export const statsLine = (stats: SearchStats) =>
  `${plural(stats.uniqueBoards, "unique board")} · ${plural(stats.deadEndsPruned, "dead end")} · ${formatMs(
    stats.durationMs
  )}`

/** What the panel knows besides the verdict: what is on screen, and whether an earlier turn exists to rewind to. */
export interface ForesightView {
  /** A search is running for this board. */
  readonly searching: boolean
  /** The player asked to see the winning path (F or a hint); the ghost swarm alone never reveals it. */
  readonly revealed: boolean
  /** The ghost swarm's sampled futures are drawn on the board. */
  readonly ghosts: boolean
  /** The board has a parent turn: a resumed save's first turn has none, so only Restart leaves it. */
  readonly canRewind: boolean
}

/**
 * What to do from a board with no way forward: rewind when there is an earlier turn. Without one, a resumed save
 * (past turn 0) restarts the level from turn 0; a level that can't be won from its very first turn can only be edited.
 */
const recovery = (node: TimelineNode, canRewind: boolean, rewind: Copy): Copy =>
  canRewind
    ? rewind
    : node.turn > 0
      ? {
          keys: "No earlier turn in this saved link — press R to restart the level from Turn 0.",
          touch: "No earlier turn in this saved link — tap Restart to start from Turn 0.",
        }
      : {
          keys: "No earlier turn — this level can't be won from its start. Press E to edit it.",
          touch: "No earlier turn — this level can't be won from its start.",
        }

/**
 * What Foresight says about the node on screen. The verdict shows whenever it is known; the winning line's tape
 * only once the player asked for it (`revealed`), so turn 0 proves the board winnable without spoiling it. Only an
 * exhaustive search proves a soft-lock.
 */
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
      detail: "Branching this paused turn across every candidate move",
      small: null,
      moves: [],
    }
  }
  if (node.status === "win") {
    return {
      mode: "win",
      badge: "SOLVED",
      verdict: "Solved",
      detail: "This timeline reached the goal.",
      small: null,
      moves: [],
    }
  }
  if (node.status !== "playing") {
    return {
      mode: "dead",
      badge: "ENDED",
      verdict: "Dead timeline",
      detail: recovery(node, canRewind, {
        keys: "This branch ended — press Z or select a turn below to rewind.",
        touch: "This branch ended — tap Undo or any turn below to rewind.",
      }),
      small: null,
      moves: [],
    }
  }
  if (insight === undefined) {
    return {
      mode: "idle",
      badge: "READY",
      verdict: "Not searched yet",
      detail: {
        keys: "Press F to explore possible futures of this board.",
        touch: "Tap Foresight to explore possible futures of this board.",
      },
      small: null,
      moves: [],
    }
  }
  if (insight.solvable) {
    // The path button's name while the path is hidden: a verdict found on this board shows its path at once ("Show
    // Path"); one inherited from an earlier turn searches this board first, so its button reads "Foresight".
    const pathButton = insight.derived ? "Foresight" : "Show Path"
    return {
      mode: "win",
      badge: "LIVE",
      verdict: `Winnable in ${plural(insight.optimalMoves.length, "move")}`,
      detail: insight.derived ? `Still on the winning line found at turn ${insight.turn}` : statsLine(insight.stats),
      small: revealed
        ? null
        : ghosts
          ? {
              keys: "Showing sampled futures — press F to reveal the winning path.",
              touch: `Showing sampled futures — tap ${pathButton} for the route.`,
            }
          : {
              keys: "Press G to preview branching futures, or F to reveal the winning path.",
              touch: `Tap Ghost Swarm to preview futures, or ${pathButton} for the route.`,
            },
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
      small: canRewind ? (insight.derived ? null : "Every reachable board dies or runs out of turns.") : proven,
      moves: [],
    }
  }
  return {
    mode: "unknown",
    badge: "PARTIAL",
    verdict: "Unknown",
    detail: `Search budget hit after ${statsLine(insight.stats)} — not proven either way`,
    small: null,
    moves: [],
  }
}

/** A line of copy: the same everywhere, or one span for keyboards and one for touch screens. */
export const CopyLine = <M>(h: Html.H<M>, copy: Copy) =>
  typeof copy === "string"
    ? copy
    : [h.span.class("for-keys").children(copy.keys), h.span.class("for-touch").children(copy.touch)]

/** A solution tape: the next move highlighted, then the rest. */
export const MoveTape = <M>(h: Html.H<M>, moves: ReadonlyArray<Move>) =>
  h.div
    .class("tape")
    .attr("aria-label", moves.length === 0 ? "No moves" : `Moves: ${moves.join(" ")}`)
    .children(
      moves.map((move, index) =>
        h.i
          .key(`m${index}`)
          .class(index === 0 && "next")
          .children(MoveGlyph[move])
      )
    )

/** Optional contextual explain controls for the Foresight block. */
export interface ForesightExplain<M> {
  readonly active: boolean
  readonly label: string
  readonly onToggle: M
  readonly xray?: XrayCopy | undefined
}

/**
 * The Foresight block: the verdict for the board on screen, what the search covered, and (once revealed) the
 * shortest winning line.
 */
export const ForesightPanel = <M>(h: Html.H<M>, summary: ForesightSummary, explain?: ForesightExplain<M>) =>
  h.section
    .class("block", "foresight", explain?.xray !== undefined && "xray-region")
    .attrs({ "data-state": summary.mode, "aria-live": "polite" })
    .children(
      h.div.class("label").children(
        h.span("FORESIGHT"),
        h.span.class("label-right").children(
          h.span.class("badge").attr("data-badge", summary.badge).children(summary.badge),
          explain !== undefined &&
            ExplainButton(h, {
              topic: "foresight",
              label: explain.label,
              active: explain.active,
              onClick: explain.onToggle,
              compact: true,
            })
        )
      ),
      h.div.class("verdict").children(summary.verdict),
      h.div
        .class("telemetry")
        .children(CopyLine(h, summary.detail), summary.small !== null && h.small(CopyLine(h, summary.small))),
      MoveTape(h, summary.moves),
      explain?.xray !== undefined && XrayCallout(h, { copy: explain.xray, onDetails: explain.onToggle, compact: true })
    )
