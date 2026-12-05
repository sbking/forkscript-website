/**
 * Contextual "Explain This" UX for ForkDeck: four inline `?` buttons opening rich, non-clipped popovers and a global
 * `? Explain` guide mode. Pure view helpers over `AppMessage` so they add no extra component instances and keep
 * SSR/hydration crisp.
 */
import type { Html } from "@effect/ui/html"
import { Schema } from "effect"

export const ExplainTopic = Schema.Literals(["arena", "modes", "folio", "code"])
export type ExplainTopic = typeof ExplainTopic.Type

export interface ExplainEntry {
  readonly topic: ExplainTopic
  readonly title: string
  readonly badge: string
  readonly short: string
  readonly lookingAt: string
  readonly forkscript: string
  readonly tryThis: string
}

export const ExplainContent: { readonly [K in ExplainTopic]: ExplainEntry } = {
  arena: {
    topic: "arena",
    title: "Tabletop, Enemy & Relics",
    badge: "1 · Tabletop",
    short: "Live HP, statuses, Intent, piles, and bound Relics — every number comes from running the real turn code.",
    lookingAt:
      "One lethal-puzzle turn against an adversary with fixed HP, active statuses (Vulnerable, Poison, Thorns, Artifact), and an announced attack. Your Energy, Block, pile counts, and bound Relics sit across the middle of the felt.",
    forkscript:
      "Every live damage value printed on your cards, every Relic counter, and every hatched HP projection is computed directly by running the combat rules in ForkScript — never a hand-written preview formula.",
    tryThis:
      "Click any status pill, Intent badge, or Relic medallion to read its exact rule, or click Draw, Discard, or Exhaust to inspect the cards inside.",
  },
  modes: {
    topic: "modes",
    title: "Play Modes & Hand Controls",
    badge: "2 · Modes & Hand",
    short: "Drive the same turn by hand with branching rewind, rank optimal orders, or price face-down draws.",
    lookingAt:
      "Three ways to explore the exact same puzzle: play cards yourself with instant branching rewind (Play by Hand), follow the solver's ranked card orders (Optimal Line), or evaluate unseen draws (Expectimax).",
    forkscript:
      "In Optimal Line and Expectimax, ForkScript branches the paused turn in memory to test every legal sequence — and on Puzzle V, every face-down draw — without writing rollback logic.",
    tryThis:
      "Press Step Next or Auto-Play to watch the winning line animate card by card, or switch to Play by Hand, play two cards, and click an earlier timeline bead to branch.",
  },
  folio: {
    topic: "folio",
    title: "Solver Lines, Log & Piles",
    badge: "3 · Folio",
    short: "Ranked sequences, runner-up branches, full combat log, and pile inspector for the active turn.",
    lookingAt:
      "The grimoire sidebar ranks the best sequences from the current board state, records every hit and Relic trigger in order, and reveals every card waiting in Draw, Discard, or Exhaust.",
    forkscript:
      "Picking a runner-up line updates the order badges on your hand and the enemy HP hatch, and Step Next follows that chosen branch rather than snapping back to line 1.",
    tryThis:
      "Select line 2 in Optimal Line to see how swapping a single card changes the outcome, then open Log & Piles to trace every Relic and status trigger.",
  },
  code: {
    topic: "code",
    title: "Inside playTurn()",
    badge: "4 · ForkScript Code",
    short: "Ordinary mutable combat code pauses at Turn.chooseCard() and Turn.drawCard() so the solver can branch.",
    lookingAt:
      "Real lines pulled straight from the combat engine with their source line numbers — ordinary mutable code that splices your hand, spends Energy, and deals damage in place.",
    forkscript:
      "When execution reaches Turn.chooseCard() or Turn.drawCard(), ForkScript pauses the running function and forks its memory snapshot so each future runs in isolation — zero undoMove() calls required.",
    tryThis:
      "Click Full source → (or press I) to open the full combat engine and jump directly between its highlighted pause points.",
  },
}

/** An inline engraved brass `?` button anchored to a region. */
export const ExplainAnchor = <M>(
  h: Html.H<M>,
  options: {
    readonly topic: ExplainTopic
    readonly open: boolean
    readonly onToggle: M
  }
) => {
  const entry = ExplainContent[options.topic]
  return h.button
    .class("explain-q", options.open && "on")
    .attrs({
      type: "button",
      "data-explain-trigger": options.topic,
      "aria-label": `Explain ${entry.title}`,
      "aria-expanded": options.open ? "true" : "false",
      title: `Explain ${entry.title}`,
    })
    .on("click", options.onToggle)
    .children("?")
}

/** Top-level floating popover for the active inline `?` topic so it can never be clipped by scroll/overflow containers. */
export const ExplainPopover = <M>(
  h: Html.H<M>,
  options: {
    readonly topic: ExplainTopic
    readonly onClose: M
  }
) => {
  const entry = ExplainContent[options.topic]
  return h.div
    .class("explain-popover", `explain-popover-${options.topic}`)
    .attrs({ role: "dialog", "aria-label": entry.title, "data-explain-popover": options.topic })
    .children(
      h.header.class("explain-pop-head").children(
        h.div
          .class("explain-pop-title-group")
          .children(
            h.span.class("explain-callout-badge").children(entry.badge),
            h.h2.class("explain-pop-title").children(entry.title)
          ),
        h.button
          .class("explain-pop-close")
          .attrs({ type: "button", "aria-label": `Close ${entry.title} explanation` })
          .on("click", options.onClose)
          .children("×")
      ),
      h.dl
        .class("explain-sections")
        .children(
          h.div.children(h.dt("What you're looking at"), h.dd(entry.lookingAt)),
          h.div.children(h.dt("What ForkScript is doing here"), h.dd(entry.forkscript)),
          h.div.children(h.dt("Try this"), h.dd(entry.tryThis))
        ),
      h.footer
        .class("explain-pop-foot")
        .children(h.span.children("Click outside or press ", h.span.class("kbd").children("Esc"), " to close"))
    )
}

/** A concise, non-overlapping in-region callout card shown when global `? Explain` mode is active. */
export const ExplainCallout = <M>(
  h: Html.H<M>,
  options: {
    readonly topic: ExplainTopic
    readonly onDeepDive: M
  }
) => {
  const entry = ExplainContent[options.topic]
  return h.aside
    .class("explain-callout")
    .attrs({ "data-explain-callout": options.topic, "aria-label": `${entry.title} guide` })
    .children(
      h.div
        .class("explain-callout-head")
        .children(
          h.span.class("explain-callout-badge").children(entry.badge),
          h.button
            .class("explain-callout-more")
            .attrs({ type: "button" })
            .on("click", options.onDeepDive)
            .children("Details →")
        ),
      h.p.class("explain-callout-body").children(entry.short)
    )
}
