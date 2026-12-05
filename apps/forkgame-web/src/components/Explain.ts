import { Component, Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect } from "effect"

import type { Insight, TimelineNode } from "#domain/GameState"
import { type Level, Tile } from "#domain/Level"

import { AppMessage, ExplainTopic } from "../AppMessage.ts"

export { ExplainTopic }

export type H = Html.H<AppMessage>

export interface ExplainEntry {
  readonly eyebrow: string
  readonly title: string
  readonly lookingAt: string
  readonly forkscript: string
  readonly tryThis: string
}

export interface ExplainContext {
  readonly level: Level
  readonly node: TimelineNode
  readonly insight: Insight | undefined
  readonly showInsight: boolean
  readonly ghosts: boolean
  readonly turnsInTree: number
}

export interface XrayCopy {
  readonly num: string
  readonly title: string
  readonly body: string
  readonly topic: ExplainTopic
}

/** Plain-English 1-sentence objective for each level, displayed cleanly without clipping or truncation. */
export const levelObjective = (level: Level): string => {
  switch (level.id) {
    case "first-step":
      return "Push the crate south to block the laser beam, then step onto the emerald goal pad."
    case "bridge-burn":
      return "Sandstone tiles crumble into pits behind you — push the crate to shield the laser without stranding yourself."
    case "counterweight":
      return "Park the crate on the copper switch to unlock the door while staying clear of both laser beams."
    case "crossfire":
      return "Use both crates to cut through crossing lasers and cross the crumbling tile to reach the goal."
    case "the-sentinel":
      return "Hold the copper switch to open the door, then time your steps — or Wait (Space) — past the patrolling sentinel."
    case "paradox-vault":
      return "Cover both copper switches to unlock the vault, block the crossfire, and slip past the sentinel."
    default:
      return "Reach the emerald goal pad within the turn limit while avoiding lasers, pits, and sentinels."
  }
}

/** Concise symbol legend tailored to the tiles actually present on `level`. */
export const boardSymbolLegend = (level: Level): string => {
  const tiles = level.grid.join("")
  const items = ["Brass pawn = you", "Emerald pad = goal"]
  if (tiles.includes(Tile.Crate)) items.push("Crate = pushable & blocks lasers")
  if (/[<>^v]/.test(tiles)) items.push("Red beam = instant laser hazard")
  if (tiles.includes(Tile.Crumble)) items.push("Sandstone = crumbles to a pit once stepped off")
  if (tiles.includes(Tile.Switch)) items.push("Copper ring = switch that opens doors")
  if ((level.tracks?.length ?? 0) > 0) items.push("Red sentinel = steps along its patrol track each turn")
  return items.join(" · ")
}

/** Concise one-sentence callouts shown when global `? Explain` guide mode is active. */
export const xrayCopyFor = (ctx: ExplainContext): Record<ExplainTopic, XrayCopy> => ({
  board: {
    num: "1",
    title: "Puzzle Board & Tile Symbols",
    body: boardSymbolLegend(ctx.level),
    topic: "board",
  },
  readout: {
    num: "2",
    title: "Turn Budget & Par",
    body: `Shows your current turn out of ${ctx.level.maxTurns}, the shortest proven par, and your personal best for ${ctx.level.name}.`,
    topic: "readout",
  },
  foresight: {
    num: "3",
    title: "Foresight Solver & Verdict",
    body: "Live breadth-first proof from this exact turn: winnable move count, explored boards, and the optimal tape when revealed.",
    topic: "foresight",
  },
  powers: {
    num: "4",
    title: "ForkScript Powers & Controls",
    body: "Preview branching futures (G), reveal the shortest path (F), take a hint (H), freeze this turn into a link (⇧S), or undo/restart.",
    topic: "powers",
  },
  timeline: {
    num: "5",
    title: "Branching Timeline",
    body: "Every turn stays live in memory as a clickable node — rewind and try a new move to branch without erasing earlier paths.",
    topic: "timeline",
  },
})

/** Accessible `aria-label` for each inline `?` button. */
export const explainTriggerLabel = (topic: ExplainTopic): string => {
  switch (topic) {
    case "board":
      return "Explain the puzzle board and symbols"
    case "readout":
      return "Explain the turn budget and par readout"
    case "foresight":
      return "Explain the live solver and verdict"
    case "powers":
      return "Explain the puzzle powers and controls"
    case "timeline":
      return "Explain the branching timeline"
  }
}

/** Rich three-part contextual explainer for every major pane on the play screen. */
export const explainEntryFor = (topic: ExplainTopic, ctx: ExplainContext): ExplainEntry => {
  switch (topic) {
    case "board": {
      const overlayNote =
        ctx.showInsight && ctx.ghosts
          ? "Right now you are seeing both the translucent Ghost Swarm paths and the glowing emerald shortest winning route."
          : ctx.showInsight
            ? "The glowing emerald arrow path on the tiles traces the shortest winning route from this turn."
            : ctx.ghosts
              ? "The translucent trails fanning across the board are Ghost Swarm futures: green lines win, crimson lines die, and pale blue lines stay alive."
              : "Move with WASD/arrows or by clicking any aligned tile (click the pawn or press Space to wait one turn)."
      return {
        eyebrow: `PUZZLE BOARD · ${ctx.level.name.toUpperCase()}`,
        title: "Grid Rules, Hazards & Overlays",
        lookingAt: `${levelObjective(ctx.level)} Symbols on this board: ${boardSymbolLegend(ctx.level)}. ${overlayNote}`,
        forkscript:
          "The puzzle rules are ordinary imperative code that mutates the player position, crate array, and collapsed tiles directly. Each turn pauses at Game.nextMove(board) via Fx.define, and ForkScript's copy-on-write state isolates every forked move automatically — so rewinding and future search work with zero undoMove() code.",
        tryThis:
          ctx.level.id === "first-step"
            ? "Press S to push the crate south into the laser beam, then press G to watch sampled futures fan out from your new position."
            : "Make a couple of moves on the grid, then press G to preview branching futures or Z to snap back instantly.",
      }
    }
    case "readout":
      return {
        eyebrow: "LEVEL & TURN READOUT",
        title: "Turn Counter, Pips, Par & Best",
        lookingAt: `You are on ${ctx.level.name} at Turn ${ctx.node.turn} of ${ctx.level.maxTurns}. Each brass pip fills as a turn passes (pips outline red when 3 or fewer turns remain). PAR is the shortest proven solution (${ctx.level.par === null ? "unrated" : `${ctx.level.par} moves`}), BEST stores your fewest-turn solve on this device, and LEFT counts turns before timeout.`,
        forkscript:
          "Every built-in level's par is computed directly by running ForkScript's breadth-first search with multi-shot k.resume over the exact same playLevel loop you play — no separate solver model and no hand-maintained solution table.",
        tryThis:
          "Click any level plate in the top bar (or press keys 1–6) to jump cleanly to another puzzle at Turn 0, or press E to edit a board and click Prove Solvable to compute a new par.",
      }
    case "foresight":
      return {
        eyebrow: "FORESIGHT SOLVER",
        title: "Live Solvability Proof & Move Tape",
        lookingAt:
          "The badge summarizes this turn's status (LIVE = winnable, LOCKED = proven dead-end soft-lock, SOLVED = goal reached, ENDED = hit a hazard). Underneath, telemetry reports how many unique boards and dead ends the search checked and how fast it finished. Once revealed with F, the emerald tape lists the exact optimal moves with the next move highlighted.",
        forkscript:
          "Foresight wraps playLevel with Fx.define and runs breadth-first search by calling multi-shot k.resume(move) for WAIT, N, S, E, and W from this paused turn. Copy-on-write state keeps every branch isolated without cloning the game by hand or writing undoMove(), proving either the shortest win or an exhaustive soft-lock.",
        tryThis:
          "Press F to toggle the winning move tape on the board, or push a crate into a dead corner and press F to watch Foresight prove “Unwinnable from here” and pulse Undo.",
      }
    case "powers":
      return {
        eyebrow: "POWERS & CONTROLS",
        title: "What Each ForkScript Power Does",
        lookingAt:
          "Ghost Swarm (G) previews sampled branching futures on the tiles without spoiling the solution. Show Path / Foresight (F) toggles the shortest winning route. Step Hint (H) takes one optimal move for you. Share URL (⇧S) freezes this exact mid-game turn into a portable link. Below them, Undo (Z), Redo (⇧Z), Wait (Space), and Restart (R) step through turns cleanly.",
        forkscript:
          "All four powers and instant Undo come from the same Fx.define pause point. Multi-shot k.resume explores futures for Ghost Swarm, Foresight, and Step Hint; jumping between saved turn handles powers Undo and Redo without undoMove(); and serializing the paused turn produces a self-contained Share URL that resumes mid-loop without replaying moves.",
        tryThis:
          "Press G to watch Ghost Swarm futures fan out, then press I (or click Code in the top bar) to read the exact ForkScript puzzle loop and breadth-first search powering these buttons.",
      }
    case "timeline":
      return {
        eyebrow: "BRANCHING TIMELINE",
        title: "Non-Destructive History & Instant Jumps",
        lookingAt:
          "Turns run left to right along the numbered axis up to the dashed red turn limit. Each circle is a turn you reached: solid brass is your current turn, hollow circles are live paused turns, emerald ✓ is a win, crimson ✕ is a hazard, and a dashed amber ring marks a proven unwinnable turn. Undoing and taking a different move opens a parallel lane instead of overwriting history.",
        forkscript:
          "Because ForkScript keeps every paused turn live in memory with copy-on-write state, each circle in the tree points straight to its own paused game state. Clicking any circle jumps directly to that turn — even across branches — with zero replay and zero undoMove() logic.",
        tryThis:
          "Take two moves, press Z to undo, then step a different way to create a second branch — then click any earlier circle in the timeline to hop between branches instantly.",
      }
  }
}

/** Rich three-part contextual explainer inside the Code dialog, tailored to the active tab. */
export const codeExplainEntry = (tab: "loop" | "search"): ExplainEntry =>
  tab === "loop"
    ? {
        eyebrow: "CODE EXPLAINED · PUZZLE LOOP",
        title: "Mutable Game Code With One Pause Point",
        lookingAt:
          "This is the actual puzzle loop: plain mutable arrays (grid, crates, collapsed, history) and a standard while (turnsLeft > 0) loop. Notice there is no snapshot serializer, no immutable reducer, and no undoMove() function anywhere in the file.",
        forkscript:
          'Fx.define("Game") turns Game.nextMove(board) inside playLevel into a pause point. Whenever a handler resumes from that pause with multi-shot k.resume, ForkScript\'s copy-on-write state gives each branch its own isolated copy of crates, grid, and player automatically.',
        tryThis:
          "Switch to the Future Search tab right above to see the 30-line breadth-first search that forks this exact loop without changing a single line of playLevel.",
      }
    : {
        eyebrow: "CODE EXPLAINED · FUTURE SEARCH",
        title: "Breadth-First Search via Multi-Shot Resume",
        lookingAt:
          "solve(level) runs playLevel once until its first Game.nextMove pause, then queues paused turns and tries all five moves (WAIT, N, S, E, W) level by level. A Set of board fingerprints skips duplicate positions so the search stays fast.",
        forkscript:
          "Fx.handler(Game, { nextMove: (board, game) => ({ board, game }) }) captures each paused turn as a value. Calling turn.game.resume(move) forks an isolated copy of the running loop for every move using copy-on-write state — turning ordinary game code into an exact puzzle solver without writing undoMove().",
        tryThis:
          "Close this dialog (Esc), press F on the board to see this search prove the shortest path live, or press G to watch its explored branches as Ghost Swarm trails.",
      }

/**
 * Positions the fixed explain popover beside its `[data-explain-trigger="<topic>"]` button, clamped strictly inside
 * the viewport on both desktop and mobile (zero clipping). Escape dismissal is handled by `App`'s document shortcut.
 */
export const PositionExplainPopover = Mount.make(
  "PositionExplainPopover",
  { args: { topic: ExplainTopic } },
  (popover: HTMLElement, { topic }) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const win = popover.ownerDocument.defaultView
        const place = () => {
          if (win === null) return
          const trigger = popover.ownerDocument.querySelector(`[data-explain-trigger="${topic}"]`)
          const vw = win.innerWidth
          const vh = win.innerHeight
          const margin = 12
          const gap = 10
          const rect = popover.getBoundingClientRect()
          const width = Math.min(rect.width || 376, vw - margin * 2)
          const height = Math.min(rect.height || 260, vh - margin * 2)

          if (trigger === null) {
            const left = Math.max(margin, (vw - width) / 2)
            const top = Math.max(margin, Math.min(vh - margin - height, 72))
            popover.style.left = `${Math.round(left)}px`
            popover.style.top = `${Math.round(top)}px`
            popover.setAttribute("data-placement", "center")
            return
          }

          const t = trigger.getBoundingClientRect()
          const spaceBelow = vh - t.bottom - margin
          const spaceAbove = t.top - margin
          let placement: "bottom" | "top" = "bottom"
          let top: number
          if (spaceBelow >= height + gap || spaceBelow >= spaceAbove) {
            placement = "bottom"
            top = Math.min(vh - margin - height, t.bottom + gap)
          } else {
            placement = "top"
            top = Math.max(margin, t.top - gap - height)
          }
          top = Math.max(margin, Math.min(vh - margin - height, top))

          const preferRight = t.left + t.width / 2 > vw * 0.55
          const rawLeft = preferRight ? t.right - width + 10 : t.left - 10
          const left = Math.max(margin, Math.min(vw - margin - width, rawLeft))
          const arrowX = Math.max(18, Math.min(width - 18, t.left + t.width / 2 - left))

          popover.style.left = `${Math.round(left)}px`
          popover.style.top = `${Math.round(top)}px`
          popover.style.setProperty("--arrow-x", `${Math.round(arrowX)}px`)
          popover.setAttribute("data-placement", placement)
        }

        place()
        let raf = 0
        if (win !== null) {
          raf = win.requestAnimationFrame(place)
          win.addEventListener("resize", place, { passive: true })
          win.addEventListener("scroll", place, { passive: true, capture: true })
        }
        return () => {
          if (win !== null) {
            if (raf !== 0) win.cancelAnimationFrame(raf)
            win.removeEventListener("resize", place)
            win.removeEventListener("scroll", place, true)
          }
        }
      }),
      (cleanup) => Effect.sync(cleanup)
    ).pipe(Effect.as(Component.noop))
)

/** Subtle, high-contrast circular `?` icon trigger placed on every major pane and concept. */
export const ExplainButton = <M>(
  h: Html.H<M>,
  options: {
    readonly topic: string
    readonly label: string
    readonly active: boolean
    readonly onClick: M
    readonly compact?: boolean
    readonly extraClass?: string
  }
) =>
  h.button
    .class("explain-btn", options.active && "is-open", options.compact && "is-compact", options.extraClass ?? false)
    .attrs({
      type: "button",
      "data-explain-trigger": options.topic,
      "aria-label": options.label,
      "aria-expanded": options.active ? "true" : "false",
      "aria-haspopup": "dialog",
      title: options.label,
    })
    .on("click", options.onClick)
    .children("?")

/** Top-bar global `? Explain` toggle pill. Starts OFF by default. */
export const ExplainToggle = (h: H, active: boolean) =>
  h.button
    .class("explain-toggle", active && "is-active")
    .attrs({
      id: "explain-toggle",
      type: "button",
      "aria-pressed": active ? "true" : "false",
      "aria-keyshortcuts": "?",
      title: active ? "Turn off screen guide (Esc)" : "Explain every pane on this screen (?)",
    })
    .on("click", AppMessage.ToggledExplainGuide())
    .children(h.span.class("explain-toggle-icon").attr("aria-hidden", "true").children("?"), h.span("Explain"))

/** Compact numbered X-ray callout card docked cleanly in-flow to a region when global `? Explain` is active. */
export const XrayCallout = <M>(
  h: Html.H<M>,
  options: {
    readonly copy: XrayCopy
    readonly onDetails: M
    readonly compact?: boolean
  }
) =>
  h.div
    .class("xray-card", options.compact && "is-compact")
    .attrs({
      "data-xray": options.copy.topic,
      role: "note",
    })
    .children(
      h.div.class("xray-card-head").children(
        h.span.class("xray-num").attr("aria-hidden", "true").children(options.copy.num),
        h.strong.class("xray-title").children(options.copy.title),
        h.button
          .class("xray-more")
          .attrs({
            type: "button",
            "data-xray-detail": options.copy.topic,
            "aria-label": `Details: ${options.copy.title}`,
          })
          .on("click", options.onDetails)
          .children("Details →")
      ),
      h.p.class("xray-body").children(options.copy.body)
    )

/** Slim guide header strip shown beneath the top bar when global `? Explain` guide mode is active. */
export const ExplainGuideBar = (h: H, options: { readonly hasPopover: boolean; readonly onPlay: boolean }) =>
  h.section
    .class("explain-guide")
    .attrs({ id: "explain-guide", "aria-label": "Screen guide" })
    .children(
      h.div
        .class("explain-guide-lead")
        .children(
          h.span.class("explain-guide-badge").children("GUIDE"),
          h.span
            .class("explain-guide-text")
            .children(
              options.onPlay
                ? "Five key regions are illuminated below. Click any Details → or ? button for a breakdown, or press Esc."
                : "Click any ? button on the play screen to explore how ForkScript runs this puzzle, or press Esc to close."
            )
        ),
      h.div
        .class("explain-guide-actions")
        .children(
          h.button
            .class("explain-guide-code")
            .attrs({ type: "button", "aria-haspopup": "dialog" })
            .on("click", AppMessage.RequestedOpenCodeModal())
            .children("Inspect Code (I)"),
          h.button
            .class("explain-guide-close")
            .attrs({ id: "close-explain-guide", type: "button" })
            .on("click", AppMessage.ToggledExplainGuide())
            .children("Done (Esc)")
        )
    )

/** Crisp, viewport-clamped anchored popover card opened by any inline `?` trigger or X-ray `Details →` button. */
export const ExplainPopover = (h: H, topic: ExplainTopic, ctx: ExplainContext) => {
  const entry = explainEntryFor(topic, ctx)
  return h.div.class("explain-layer").children(
    h.div
      .class("explain-backdrop")
      .attrs({ id: "explain-backdrop", "aria-hidden": "true" })
      .on("click", AppMessage.ClosedExplain()),
    h.div
      .class("explain-popover")
      .key(topic)
      .attrs({
        id: "explain-popover",
        role: "dialog",
        "aria-modal": "false",
        "aria-labelledby": "explain-popover-title",
        "data-explain-topic": topic,
      })
      .onMount(PositionExplainPopover({ topic }))
      .children(
        h.div
          .class("explain-pop-head")
          .children(
            h.div
              .class("explain-pop-titles")
              .children(
                h.p.class("explain-pop-eyebrow").children(entry.eyebrow),
                h.h3.class("explain-pop-title").attr("id", "explain-popover-title").children(entry.title)
              ),
            h.button
              .class("explain-pop-close")
              .attrs({ id: "close-explain-popover", type: "button", "aria-label": "Close explanation" })
              .on("click", AppMessage.ClosedExplain())
              .children("×")
          ),
        h.div
          .class("explain-pop-body")
          .children(
            h.div
              .class("explain-pop-section")
              .children(
                h.h4.class("explain-pop-label").children("WHAT YOU'RE LOOKING AT"),
                h.p.class("explain-pop-text").children(entry.lookingAt)
              ),
            h.div
              .class("explain-pop-section")
              .children(
                h.h4.class("explain-pop-label").children("WHAT FORKSCRIPT IS DOING HERE"),
                h.p.class("explain-pop-text").children(entry.forkscript)
              ),
            h.div
              .class("explain-pop-section", "is-try")
              .children(
                h.h4.class("explain-pop-label").children("TRY THIS"),
                h.p.class("explain-pop-text").children(entry.tryThis)
              )
          )
      )
  )
}
