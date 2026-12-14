import { cardRules } from "./cards.ts"
import { cue } from "./sound-score.ts"
import type { ScheduledCue, SoundCue } from "./sound-score.ts"
import type { CardId } from "./turn.ts"

export const FxTiming = {
  snapMs: 0,
  strikeMs: 100,
  hitStrideMs: 70,
  thornsLagMs: 45,
  popupLeadMs: 80,
  popupStaggerMs: 75,
  popupRiseMs: 173,
  popupVoiceMs: 30,
  ringMs: 120,
  drawStrideMs: 55,
  pileMs: 340,
} as const

export const HeavyStrikeDamage = 12

export const MaxDrawVoices = 3

export interface FxPopup {
  readonly tone: "damage" | "poison" | "block" | "buff" | "debuff" | "relic"
}

export interface FxFacts {
  readonly card: CardId | null
  readonly enemyDamage: number
  readonly heroDamage: number
  readonly lethal: boolean
  readonly thorns: boolean
  readonly drew: number
  readonly enemyPopups: readonly FxPopup[]
  readonly heroPopups: readonly FxPopup[]
}

type Accent = "block" | "buff" | "debuff" | "draw"

const accentOfTone = {
  damage: null,
  poison: "debuff",
  block: "block",
  buff: "buff",
  debuff: "debuff",
  relic: "buff",
} satisfies Record<FxPopup["tone"], Accent | null>

const accentCue = {
  block: "block",
  buff: "buff",
  debuff: "debuff",
  draw: "card-draw",
} satisfies Record<Accent, SoundCue>

export const popupVoiceAtMs = (index: number): number =>
  FxTiming.popupLeadMs + index * FxTiming.popupStaggerMs + FxTiming.popupVoiceMs

const strikeCue = (damage: number): SoundCue => (damage >= HeavyStrikeDamage ? "hit-heavy" : "hit-light")

const attackHits = (card: CardId | null): number => {
  if (card === null) {
    return 0
  }

  const rules = cardRules(card)

  return rules.type === "Attack" ? Math.max(1, rules.hits) : 0
}

const strikes = (facts: FxFacts): ScheduledCue[] => {
  const hits = attackHits(facts.card)
  const scored: ScheduledCue[] = []

  if (hits > 0) {
    const perHit = facts.enemyDamage / hits

    for (let hit = 0; hit < hits; hit += 1) {
      const killing = hit === hits - 1 && facts.lethal
      const name = killing ? "hit-heavy" : strikeCue(perHit)

      scored.push(cue(name, FxTiming.strikeMs + hit * FxTiming.hitStrideMs, hit === 0 ? 1 : 0.88))
    }
  } else if (facts.enemyDamage > 0 && facts.card !== null) {
    scored.push(cue(strikeCue(facts.enemyDamage), FxTiming.strikeMs, 0.9))
  }

  if (facts.heroDamage > 0) {
    const lag = facts.thorns ? FxTiming.thornsLagMs : 0

    scored.push(cue(strikeCue(facts.heroDamage), FxTiming.strikeMs + lag, facts.thorns ? 0.82 : 1))
  }

  return scored
}

const popupAccents = (facts: FxFacts): (readonly [index: number, accent: Accent])[] => {
  const drawIndex = facts.drew > 0 ? facts.heroPopups.length - 1 : -1
  const enemy = facts.enemyPopups.map((popup, index) => [index, accentOfTone[popup.tone]] as const)

  const hero = facts.heroPopups.map(
    (popup, index) => [index, index === drawIndex ? "draw" : accentOfTone[popup.tone]] as const
  )

  const accents: (readonly [number, Accent])[] = []

  for (const [index, accent] of [...enemy, ...hero]) {
    if (accent !== null) {
      accents.push([index, accent])
    }
  }

  return accents.toSorted(([left], [right]) => left - right)
}

const accents = (facts: FxFacts): ScheduledCue[] => {
  const voiced = new Set<Accent>()
  const scored: ScheduledCue[] = []

  for (const [index, accent] of popupAccents(facts)) {
    if (voiced.has(accent)) {
      continue
    }

    voiced.add(accent)

    if (accent === "draw") {
      for (let drawn = 0; drawn < Math.min(MaxDrawVoices, facts.drew); drawn += 1) {
        scored.push(cue("card-draw", FxTiming.ringMs + drawn * FxTiming.drawStrideMs, drawn === 0 ? 1 : 0.8))
      }
    } else {
      scored.push(cue(accentCue[accent], popupVoiceAtMs(index)))
    }
  }

  return scored
}

export const scoreFx = (facts: FxFacts): ScheduledCue[] => {
  const snap = cue(facts.card === null ? "end-turn" : "card-play", FxTiming.snapMs)

  return [snap, ...strikes(facts), ...accents(facts)].toSorted((left, right) => left.delayMs - right.delayMs)
}
