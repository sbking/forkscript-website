/**
 * Visual feedback for a single card play or end-turn step: pure, deterministic data derived by comparing the table
 * before and after the step. The browser animates the card flight, enemy recoil, pile pulse and floating combat
 * numbers purely from this snapshot via keyed CSS keyframes.
 */
import { Schema } from "effect"

import { cardRules, RelicCatalog } from "./Cards.ts"
import { scoreFx } from "./FxSound.ts"
import { ScheduledCue } from "./SoundScore.ts"
import { PileName } from "./Table.ts"
import { CardId, CardType, RelicId, type TurnNode, type TurnView } from "./Turn.ts"

export const PopupTone = Schema.Literals(["damage", "poison", "block", "buff", "debuff", "relic"])
export type PopupTone = typeof PopupTone.Type

export const CombatPopup = Schema.Struct({
  text: Schema.String,
  tone: PopupTone,
})
export type CombatPopup = typeof CombatPopup.Type

export const FlightDestination = Schema.Literals(["discard", "exhaust", "power", "none"])
export type FlightDestination = typeof FlightDestination.Type

export const PlayFx = Schema.Struct({
  seq: Schema.Int,
  card: Schema.NullOr(CardId),
  cardType: Schema.NullOr(CardType),
  /** Hand fan offset of the played card before it left the hand (0 = center). */
  originFan: Schema.Finite,
  destination: FlightDestination,
  enemyHit: Schema.Boolean,
  heroHit: Schema.Boolean,
  energyPulse: Schema.Boolean,
  pilePulse: Schema.NullOr(PileName),
  relicIds: Schema.Array(RelicId),
  enemyPopups: Schema.Array(CombatPopup),
  heroPopups: Schema.Array(CombatPopup),
  sound: Schema.Array(ScheduledCue),
})
export type PlayFx = typeof PlayFx.Type

/**
 * Derives the flight animation and combat feedback between `prev` and `node`. Returns `null` if nothing observable
 * happened.
 */
export const derivePlayFx = (seq: number, prev: TurnView, node: TurnNode): PlayFx | null => {
  const next = node.view
  const card = node.card
  const rules = card === null ? null : cardRules(card)

  const prevIndex =
    node.choice === null ? -1 : prev.hand.findIndex((held) => held.uid === node.choice || held.card === card)
  const middle = (prev.hand.length - 1) / 2
  const originFan = prevIndex >= 0 ? prevIndex - middle : 0

  const destination: FlightDestination =
    rules === null
      ? "none"
      : rules.exhaust || next.exhaust.length > prev.exhaust.length
        ? "exhaust"
        : rules.type === "Power"
          ? "power"
          : "discard"

  const enemyPopups: Array<CombatPopup> = []
  const heroPopups: Array<CombatPopup> = []

  const enemyDamage = Math.max(0, prev.enemy.hp - next.enemy.hp)
  const poisonDelta = next.enemy.poison - prev.enemy.poison
  const vulnDelta = next.enemy.vulnerable - prev.enemy.vulnerable
  const weakDelta = next.enemy.weak - prev.enemy.weak
  const artifactLost = prev.enemy.artifact > next.enemy.artifact

  if (card === null) {
    // End of turn: poison tick and enemy attack feedback.
    if (enemyDamage > 0) {
      enemyPopups.push({
        text: prev.enemy.poison > 0 ? `-${enemyDamage} Poison` : `-${enemyDamage}`,
        tone: prev.enemy.poison > 0 ? "poison" : "damage",
      })
    }
  } else {
    if (enemyDamage > 0) {
      enemyPopups.push({ text: `-${enemyDamage}`, tone: "damage" })
    }
    if (card === "catalyst" && poisonDelta > 0) {
      enemyPopups.push({ text: `2× Poison! (+${poisonDelta})`, tone: "poison" })
    } else if (poisonDelta > 0) {
      enemyPopups.push({ text: `+${poisonDelta} Poison`, tone: "poison" })
    }
    if (vulnDelta > 0) {
      enemyPopups.push({ text: `+${vulnDelta} Vulnerable`, tone: "debuff" })
    }
    if (weakDelta > 0) {
      enemyPopups.push({ text: `+${weakDelta} Weak`, tone: "debuff" })
    }
    if (artifactLost) {
      enemyPopups.push({ text: "Artifact Blocked", tone: "debuff" })
    }
  }

  const blockDelta = next.hero.block - prev.hero.block
  const heroDamage = Math.max(0, prev.hero.hp - next.hero.hp)
  const strengthDelta = next.hero.strength - prev.hero.strength
  const relicsFired = next.relics.filter((relic) => relic.fired)
  const relicIds = relicsFired.map((relic) => relic.id)

  if (blockDelta > 0) {
    heroPopups.push({ text: `+${blockDelta} Block`, tone: "block" })
  }
  if (strengthDelta > 0) {
    heroPopups.push({ text: `+${strengthDelta} Strength`, tone: "buff" })
  }
  if (heroDamage > 0) {
    const thornsHit = card !== null && prev.enemy.thorns > 0
    heroPopups.push({
      text: thornsHit ? `-${heroDamage} Thorns!` : `-${heroDamage} HP`,
      tone: "damage",
    })
  }
  for (const relic of relicsFired) {
    const info = RelicCatalog[relic.id]
    if (relic.id === "brass-pendulum") {
      heroPopups.push({ text: "+1 Energy · Brass Pendulum!", tone: "relic" })
    } else {
      heroPopups.push({ text: `${info.name}!`, tone: "relic" })
    }
  }
  if (node.drew.length > 0) {
    heroPopups.push({ text: `+${node.drew.length} Draw`, tone: "buff" })
  }

  const pilePulse: PileName | null =
    destination === "exhaust" ? "exhaust" : destination === "discard" ? "discard" : node.drew.length > 0 ? "draw" : null

  const enemyHit = enemyDamage > 0 || (card !== null && rules?.type === "Attack")
  const heroHit = heroDamage > 0
  const energyPulse = next.hero.energy !== prev.hero.energy || relicIds.includes("brass-pendulum")

  if (card === null && enemyPopups.length === 0 && heroPopups.length === 0 && !heroHit && !enemyHit) {
    return null
  }

  return {
    seq,
    card,
    cardType: rules?.type ?? null,
    originFan,
    destination,
    enemyHit,
    heroHit,
    energyPulse,
    pilePulse,
    relicIds,
    enemyPopups,
    heroPopups,
    sound: scoreFx({
      card,
      enemyDamage,
      heroDamage,
      lethal: next.outcome?.result === "lethal",
      thorns: heroDamage > 0 && card !== null && prev.enemy.thorns > 0,
      drew: node.drew.length,
      enemyPopups,
      heroPopups,
    }),
  }
}
