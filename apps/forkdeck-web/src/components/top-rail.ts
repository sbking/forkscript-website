import type { Html } from "@effect/ui/html"

import { Puzzles } from "#domain/puzzles"

import { demosHref } from "../app-commands.ts"
import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { ForkCrest } from "./card-art.ts"
import { SoundToggle } from "./sound-toggle.ts"

type H = Html.H<AppMessage>

export const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

export const DemosLink = (h: H) =>
  h.a
    .class("demos-link")
    .attrs({ href: demosHref, id: "demos-link" })
    .on("click", (click) => (isPlainClick(click) ? Messages.ClickedDemosLink() : undefined), { preventDefault: true })
    .children(h.span.class("demos-long").children("← All Demos"), h.span.class("demos-short").children("← Demos"))

const puzzleStrip = (h: H, model: AppModel) =>
  h.nav
    .class("puzzle-strip")
    .attr("aria-label", "Puzzles")
    .children(
      Puzzles.map((puzzle, index) => {
        const active = puzzle.id === model.puzzleId
        const title = `${puzzle.numeral} · ${puzzle.title}`

        return h.button
          .key(puzzle.id)
          .class("puzzle-tab", active && "active", model.solved[puzzle.id] === true && "solved")
          .attrs({
            type: "button",
            "aria-label": title,
            "aria-pressed": active ? "true" : "false",
            "aria-keyshortcuts": String(index + 1),
            "data-puzzle": puzzle.id,
            title: puzzle.boss,
          })
          .on("click", Messages.RequestedPuzzle({ puzzleId: puzzle.id }))
          .children(
            h.span.class("numeral").children(puzzle.numeral),
            h.span.class("puzzle-title").children(` · ${puzzle.title}`)
          )
      })
    )

export const TopRail = (h: H, model: AppModel) =>
  h.header.class("rail").children(
    h.div.class("rail-row").children(
      DemosLink(h),
      h.div.class("brand").children(ForkCrest(h), h.span.class("wordmark").children("ForkDeck")),
      puzzleStrip(h, model),
      h.div.class("rail-tools").children(
        h.button
          .class("inspect-code")
          .attrs({ type: "button", "aria-keyshortcuts": "I", "aria-label": "Inspect Code" })
          .on("click", Messages.RequestedOpenRules())
          .children(
            h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
              h.path.attrs({
                d: "M8 6L2 12L8 18M16 6L22 12L16 18M14 3L10 21",
                stroke: "currentColor",
                "stroke-width": "1.8",
                fill: "none",
              })
            ),
            h.span("Inspect Code"),
            h.kbd.attr("aria-hidden", "true").children("I")
          ),
        SoundToggle(h, {
          enabled: model.sound,
          score: model.sfx,
          onToggle: Messages.ToggledSound(),
          onRemembered: (enabled) => Messages.LoadedSoundPreference({ enabled }),
        })
      )
    ),
    h.p
      .class("premise")
      .children(
        h.span
          .class("premise-long")
          .children(
            "Hover any card to see its ForkScript Expectimax odds, or play cards onto the felt and click any timeline bead to branch without undo code."
          ),
        h.span.class("premise-short").children("ForkScript branches mutable card combat with zero undo code.")
      )
  )
