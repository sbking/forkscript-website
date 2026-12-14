import { Schema } from "effect"

import { cardRules, RelicCatalog } from "./cards.ts"
import { scoreFx } from "./fx-sound.ts"
import { ScheduledCueSchema } from "./sound-score.ts"
import { HandCardSchema } from "./turn.ts"
import type { CardId, TurnNode, TurnView } from "./turn.ts"

export const PopupToneSchema = Schema.Literals(["damage", "poison", "block", "buff", "debuff", "relic"])

export type PopupTone = typeof PopupToneSchema.Type

export const CombatPopupSchema = Schema.Struct({
  text: Schema.String,
  tone: PopupToneSchema,
})

export type CombatPopup = typeof CombatPopupSchema.Type

export const PlayFxSchema = Schema.Struct({
  seq: Schema.Int,
  card: Schema.NullOr(HandCardSchema),
  index: Schema.Int,
  handSize: Schema.Int,
  enemyHit: Schema.Boolean,
  energyPulse: Schema.Boolean,
  enemyPopups: Schema.Array(CombatPopupSchema),
  heroPopups: Schema.Array(CombatPopupSchema),
  sound: Schema.Array(ScheduledCueSchema),
})

export type PlayFx = typeof PlayFxSchema.Type

const enemyFeedback = (prev: TurnView, next: TurnView, card: CardId | null, enemyDamage: number) => {
  const enemyPopups: CombatPopup[] = []
  const poisonDelta = next.enemy.poison - prev.enemy.poison
  const vulnDelta = next.enemy.vulnerable - prev.enemy.vulnerable
  const weakDelta = next.enemy.weak - prev.enemy.weak
  const artifactLost = prev.enemy.artifact > next.enemy.artifact

  if (card === null) {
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

  return enemyPopups
}

const heroFeedback = (prev: TurnView, node: TurnNode, heroDamage: number) => {
  const { view: next, card } = node
  const heroPopups: CombatPopup[] = []
  const blockDelta = next.hero.block - prev.hero.block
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

  return { heroPopups, relicIds }
}

export const derivePlayFx = (seq: number, prev: TurnView, node: TurnNode): PlayFx | null => {
  const { view: next, card } = node
  const rules = card === null ? null : cardRules(card)
  const index = prev.hand.findIndex((held) => held.uid === node.choice)
  const heroDamage = Math.max(0, prev.hero.hp - next.hero.hp)
  const enemyDamage = Math.max(0, prev.enemy.hp - next.enemy.hp)
  const enemyPopups = enemyFeedback(prev, next, card, enemyDamage)
  const { heroPopups, relicIds } = heroFeedback(prev, node, heroDamage)
  const enemyHit = enemyDamage > 0 || rules?.type === "Attack"
  const energyPulse = next.hero.energy !== prev.hero.energy || relicIds.includes("brass-pendulum")

  if (card === null && enemyPopups.length === 0 && heroPopups.length === 0) {
    return null
  }

  return {
    seq,
    card: prev.hand[index] ?? null,
    index,
    handSize: prev.hand.length,
    enemyHit,
    energyPulse,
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
