import type { Html } from "@effect/ui/html"

import { numberText, resultText } from "#domain/analysis"
import type { Analysis } from "#domain/analysis"
import { RelicCatalog } from "#domain/cards"
import { FxTiming } from "#domain/fx-sound"
import type { CombatPopup } from "#domain/play-fx"
import type { Puzzle } from "#domain/puzzles"
import type { RelicState, TurnView } from "#domain/turn"

import type { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { Astrolabe, RelicGlyph, StatusIcon } from "./card-art.ts"
import { HandControls, HandFan } from "./hand-fan.ts"
import { StatusPills, Tip } from "./table-tips.ts"
import { TimelineRibbon } from "./timeline-ribbon.ts"

type H = Html.H<AppMessage>

const popups = (h: H, owner: "enemy" | "hero", seq: number, items: readonly CombatPopup[]) =>
  h.div
    .key(`${owner}-${seq}`)
    .class("popups")
    .attr("aria-hidden", "true")
    .children(
      items.map((item, index) =>
        h.span
          .key(item.text)
          .class("popup", `popup-${item.tone}`)
          .style({ "--lag": `${FxTiming.popupLeadMs + index * FxTiming.popupStaggerMs}ms` })
          .children(item.text)
      )
    )

const bossHealth = (h: H, view: TurnView, analysis: Analysis) => {
  const hp = Math.max(0, view.enemy.hp)
  const predicted = analysis.opening?.enemyHp ?? hp
  const max = view.enemy.maxHp
  const loss = Math.max(0, hp - predicted)

  return h.div.class("boss-health").children(
    h.div
      .class("hp-track")
      .attrs({
        role: "meter",
        "aria-label": "Enemy health",
        "aria-valuemin": "0",
        "aria-valuemax": String(max),
        "aria-valuenow": String(hp),
        "aria-valuetext": `${hp} of ${max} HP. Projected loss ${numberText(loss)}.`,
      })
      .children(
        h.div.class("hp-fill").style({ width: `${(hp / max) * 100}%` }),
        h.div.class("hp-hatch").style({ width: `${(loss / max) * 100}%`, left: `${(predicted / max) * 100}%` })
      ),
    h.strong.class("hp-text").children(`${hp} / ${max} HP`)
  )
}

const boss = (h: H, model: AppModel, puzzle: Puzzle, view: TurnView, analysis: Analysis) => {
  const { intent } = view.enemy
  const attack = intent.hits > 1 ? `${intent.hits} × ${intent.damage}` : String(intent.damage)
  const fx = model.playFx
  const title = view.outcome === null ? puzzle.title : resultText(view.outcome)

  return h.section
    .class("boss")
    .attr("aria-label", puzzle.boss)
    .children(
      h.div.class("boss-portrait").children(
        Astrolabe(h),
        h.div
          .key(`boss-${puzzle.id}-${model.fxSeq}`)
          .class("bust", fx?.enemyHit === true && "recoil", view.enemy.hp <= 0 && "vanquished")
          .attrs({ "data-boss": puzzle.id, "aria-hidden": "true" }),
        fx !== null && popups(h, "enemy", fx.seq, fx.enemyPopups)
      ),
      h.div.class("boss-info").children(
        h.div.class("puzzle-caption").children(`Puzzle ${puzzle.numeral} · ${title}`),
        h.h1.class("boss-name").children(puzzle.boss),
        bossHealth(h, view, analysis),
        h.div.class("threat").children(
          view.outcome === null &&
            Tip(h, model, {
              key: "intent",
              className: "intent",
              label: `Intent: Strike ${attack}`,
              text: `The enemy attacks for ${attack} damage at the end of your turn if still alive.`,
              children: [StatusIcon(h, "intent"), h.span("Incoming"), h.strong(attack)],
            }),
          StatusPills(h, model, "enemy", view)
        ),
        h.p.class("brief").children(puzzle.brief)
      )
    )
}

const relic = (h: H, model: AppModel, state: RelicState) => {
  const info = RelicCatalog[state.id]
  const progress = state.every > 1 ? ` · ${state.counter}/${state.every}` : ""

  return Tip(h, model, {
    key: state.id,
    label: info.name,
    text: info.text,
    className: state.fired ? "relic fired" : "relic",
    children: [
      h.span.class("socket").children(RelicGlyph(h, state.id)),
      h.span
        .class("relic-details")
        .children(
          h.b.class("relic-name").children(`${info.name}${progress}`),
          h.span.class("relic-short").children(info.short)
        ),
    ],
  })
}

const hero = (h: H, model: AppModel, view: TurnView) => {
  const { hero: player, relics } = view
  const fx = model.playFx

  return h.section
    .class("hero-row")
    .attr("aria-label", "Hero")
    .children(
      h.div
        .class("hero-vitals")
        .children(
          h.div.class("avatar").attr("aria-hidden", "true").children(h.span.class("hero-portrait")),
          h.div
            .class("vitals")
            .children(
              h.span
                .class("vitality")
                .children(
                  h.svg
                    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
                    .children(h.path.attrs({ d: "M12 21L3 12C-3 4 7 0 12 6C17 0 27 4 21 12Z", fill: "currentColor" })),
                  h.strong(`${Math.max(0, player.hp)} / ${player.maxHp}`),
                  " HP"
                ),
              h.span.class("block").children(StatusIcon(h, "block"), `${player.block} Block`)
            ),
          StatusPills(h, model, "hero", view),
          fx !== null && popups(h, "hero", fx.seq, fx.heroPopups)
        ),
      h.div
        .class("energy")
        .attr("aria-label", `${player.energy} of ${player.maxEnergy} energy`)
        .children(
          h.span
            .key(`energy-${model.fxSeq}`)
            .class("orb", fx?.energyPulse === true && "pulse")
            .children(
              h.span.class("orb-inner").children(h.strong(String(player.energy)), h.span(`/${player.maxEnergy}`))
            ),
          h.span("Energy")
        ),
      h.div
        .class("bound-relics")
        .attrs({ "aria-label": "Bound relics", "data-count": String(relics.length) })
        .children(
          relics.map((state) => relic(h, model, state)),
          relics.length === 0 && h.span.class("no-relics").children("No relics")
        )
    )
}

export const TableArena = (h: H, model: AppModel, puzzle: Puzzle, view: TurnView, analysis: Analysis) =>
  h.div
    .class("arena")
    .style({ "--impact": `${FxTiming.strikeMs}ms` })
    .children(
      boss(h, model, puzzle, view, analysis),
      hero(h, model, view),
      HandFan(h, model, view, analysis),
      HandControls(h, model, view, analysis),
      TimelineRibbon(h, model)
    )
